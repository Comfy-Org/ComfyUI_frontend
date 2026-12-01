import { expect, mergeTests } from '@playwright/test'

import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { webSocketFixture } from '@e2e/fixtures/ws'
import { agentTest } from '@e2e/tests/agent/agentPanelMocks'

import { COMPOSER_MODEL_FIXTURE } from '@/workbench/extensions/agent/components/agent/composer/composerModelFixture'
import type { AgentRunModePreference } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import { zAgentRunMode } from '@/workbench/extensions/agent/schemas/agentApiSchema'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

const test = mergeTests(agentTest, webSocketFixture)
const defaultModelLabel = COMPOSER_MODEL_FIXTURE[0].label
const askTriggerLabel = `${defaultModelLabel} | ${enMessages.agent.runModeTriggerAsk}`
const autoTriggerLabel = `${defaultModelLabel} | ${enMessages.agent.runModeTriggerAuto}`

test.describe('Agent run permissions popover', { tag: '@cloud' }, () => {
  test.use({ connectWebSocketToServer: false })

  test('Tab reaches each composer action in its visual order', async ({
    agentPanel,
    comfyPage
  }) => {
    await agentPanel.open()
    const panel = agentPanel.root
    const composer = panel.getByRole('textbox', {
      name: enMessages.agent.placeholder.split(',')[0]
    })
    const addToPrompt = panel.getByRole('button', {
      name: enMessages.agent.addToPrompt
    })
    const reference = panel.getByRole('button', {
      name: enMessages.agent.reference,
      exact: true
    })
    const runMode = panel.getByRole('button', {
      name: askTriggerLabel,
      exact: true
    })
    const send = panel.getByRole('button', {
      name: enMessages.agent.send,
      exact: true
    })

    await expect(composer).toBeVisible()
    await expect(addToPrompt).toBeVisible()
    await expect(reference).toBeVisible()
    await expect(runMode).toBeVisible()
    await expect(send).toBeVisible()
    await composer.fill('Make the image warmer')
    await composer.focus()
    await comfyPage.page.keyboard.press('Tab')
    await expect(addToPrompt).toBeFocused()
    await comfyPage.page.keyboard.press('Tab')
    await expect(reference).toBeFocused()
    await comfyPage.page.keyboard.press('Tab')
    await expect(runMode).toBeFocused()
    await comfyPage.page.keyboard.press('Tab')
    await expect(send).toBeFocused()
  })

  test('discloses the expanded state of composer menus', async ({
    agentPanel,
    comfyPage
  }) => {
    await agentPanel.open()
    const panel = agentPanel.root
    const addToPrompt = panel.getByLabel(enMessages.agent.addToPrompt, {
      exact: true
    })
    const runMode = panel.getByRole('button', {
      name: askTriggerLabel,
      exact: true
    })
    const attachFiles = comfyPage.page.getByRole('menuitem', {
      name: enMessages.agent.attachFiles
    })

    await expect(addToPrompt).toBeVisible()
    await expect(runMode).toBeVisible()

    await expect(addToPrompt).toHaveAttribute('aria-expanded', 'false')
    await addToPrompt.click()
    await expect(addToPrompt).toHaveAttribute('aria-expanded', 'true')
    await expect(attachFiles).toBeVisible()

    await comfyPage.page.keyboard.press('Escape')
    await expect(addToPrompt).toHaveAttribute('aria-expanded', 'false')
    await expect(runMode).toHaveAttribute('aria-expanded', 'false')
    await runMode.click()
    await expect(runMode).toHaveAttribute('aria-expanded', 'true')
    await comfyPage.page.keyboard.press('Escape')
    await expect(runMode).toHaveAttribute('aria-expanded', 'false')
  })

  test('Escape dismisses the run permissions popover', async ({
    agentPanel,
    comfyPage
  }) => {
    const page = comfyPage.page

    await agentPanel.open()
    const panel = agentPanel.root

    const popoverHeading = page.getByText(enMessages.agent.runPermissions, {
      exact: true
    })
    const trigger = panel.getByRole('button', {
      name: askTriggerLabel,
      exact: true
    })

    await expect(popoverHeading).toBeHidden()

    await test.step('The trigger opens the popover', async () => {
      await expect(trigger).toBeVisible()
      await trigger.click()
      await expect(popoverHeading).toBeVisible()
    })

    await test.step('Escape dismisses it', async () => {
      await page.keyboard.press('Escape')
      await expect(popoverHeading).toBeHidden()
    })
  })

  test('Arrow keys browse the modes and Enter applies the focused one', async ({
    agentPanel,
    comfyPage
  }) => {
    const page = comfyPage.page
    const savedModes: string[] = []
    await page.route('**/api/agent/run-mode', async (route) => {
      const request = route.request()
      if (request.method() !== 'PUT')
        return route.fulfill(
          jsonRoute({
            mode: 'ask_approval',
            credit_limit: null
          } satisfies AgentRunModePreference)
        )
      const saved = zAgentRunMode.parse(request.postDataJSON())
      savedModes.push(saved.mode)
      return route.fulfill(jsonRoute(saved))
    })

    await agentPanel.open()
    const panel = agentPanel.root

    const askTrigger = panel.getByRole('button', {
      name: askTriggerLabel,
      exact: true
    })
    const askOption = page.getByRole('menuitemradio', {
      name: new RegExp(enMessages.agent.runModeAsk)
    })
    const autoOption = page.getByRole('menuitemradio', {
      name: new RegExp(enMessages.agent.runModeAuto)
    })

    await askTrigger.click()
    await expect(
      page.getByText(enMessages.agent.runPermissions, { exact: true })
    ).toBeVisible()

    await test.step('moving focus leaves the saved mode alone', async () => {
      await page.keyboard.press('ArrowUp')
      await expect(autoOption).toBeFocused()
      await page.keyboard.press('ArrowUp')
      await expect(askOption).toBeFocused()
      await page.keyboard.press('ArrowDown')
      await expect(autoOption).toBeFocused()
      await expect(askOption).toBeChecked()
      expect(savedModes).toEqual([])
    })

    await test.step('Enter applies the focused mode with no save step', async () => {
      await page.keyboard.press('Enter')
      await expect(
        panel.getByRole('button', {
          name: autoTriggerLabel,
          exact: true
        })
      ).toBeVisible()
      expect(savedModes).toEqual(['auto'])
    })
  })

  test('An auth-rejected save can be retried from the keyboard', async ({
    agentPanel,
    comfyPage
  }) => {
    const page = comfyPage.page
    const savedModes: string[] = []
    let rejectNext = true
    let rejectTheWrite: () => void = () => {}
    const held = new Promise<void>((resolve) => {
      rejectTheWrite = resolve
    })
    await page.route('**/api/agent/run-mode', async (route) => {
      const request = route.request()
      if (request.method() !== 'PUT')
        return route.fulfill(
          jsonRoute({
            mode: 'ask_approval',
            credit_limit: null
          } satisfies AgentRunModePreference)
        )
      const saved = zAgentRunMode.parse(request.postDataJSON())
      savedModes.push(saved.mode)
      if (rejectNext) {
        rejectNext = false
        await held
        return route.fulfill({
          ...jsonRoute({
            accepted: ['bearer_jwt', 'x_api_key'],
            error: {
              type: 'auth_type_not_allowed',
              message:
                'Authentication method not allowed for this endpoint. Accepted: bearer_jwt, x_api_key'
            }
          }),
          status: 403
        })
      }
      return route.fulfill(jsonRoute(saved))
    })

    await agentPanel.open()
    const panel = agentPanel.root
    const autoOption = page.getByRole('menuitemradio', {
      name: new RegExp(enMessages.agent.runModeAuto)
    })

    await panel
      .getByRole('button', {
        name: askTriggerLabel,
        exact: true
      })
      .click()
    await page.keyboard.press('ArrowUp')
    await expect(autoOption).toBeFocused()

    await test.step('the in-flight write keeps focus on the picked option', async () => {
      await page.keyboard.press('Enter')
      await expect(autoOption).toHaveAttribute('aria-disabled', 'true')
      await expect(autoOption).toHaveAttribute('aria-busy', 'true')
      await expect(autoOption).toBeFocused()
      rejectTheWrite()
    })

    await test.step('the rejected pick keeps the menu, focus and old mode', async () => {
      await expect(
        comfyPage.toast.withText(enMessages.agent.runModeSaveFailed)
      ).toBeVisible()
      await expect(autoOption).toBeFocused()
      await expect(autoOption).not.toBeChecked()
      await expect(autoOption).not.toHaveAttribute('aria-disabled')
      expect(savedModes).toEqual(['auto'])
    })

    await test.step('Enter retries it without re-navigating', async () => {
      await page.keyboard.press('Enter')
      await expect(
        panel.getByRole('button', {
          name: autoTriggerLabel,
          exact: true
        })
      ).toBeVisible()
      expect(savedModes).toEqual(['auto', 'auto'])
    })
  })

  test('a mode picked while a message is still in flight is saved after it', async ({
    agentPanel,
    comfyPage
  }) => {
    const page = comfyPage.page
    const reachedServer: string[] = []
    let holdTheSend = false
    let releaseTheSend: () => void = () => {}
    const sendHeld = new Promise<void>((resolve) => {
      releaseTheSend = resolve
    })

    await page.route('**/api/workflows?*', async (route) => {
      if (holdTheSend) await sendHeld
      await route.fallback()
    })
    await page.route('**/api/agent/threads/*/messages', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      if (holdTheSend) await sendHeld
      await route.fallback()
      reachedServer.push('message')
    })
    await page.route('**/api/agent/run-mode', async (route) => {
      const request = route.request()
      if (request.method() !== 'PUT')
        return route.fulfill(
          jsonRoute({
            mode: 'ask_approval',
            credit_limit: null
          } satisfies AgentRunModePreference)
        )
      reachedServer.push('run-mode')
      return route.fulfill(
        jsonRoute(zAgentRunMode.parse(request.postDataJSON()))
      )
    })

    await agentPanel.open()
    const panel = agentPanel.root
    const askTrigger = panel.getByRole('button', {
      name: askTriggerLabel,
      exact: true
    })
    const autoTrigger = panel.getByRole('button', {
      name: autoTriggerLabel,
      exact: true
    })
    await expect(askTrigger).toBeVisible()

    holdTheSend = true
    await agentPanel.sendMessage('run the wf')

    await test.step('switching mode now does not overtake the message', async () => {
      await askTrigger.click()
      await page
        .getByRole('menuitemradio', {
          name: new RegExp(enMessages.agent.runModeAuto)
        })
        .click()

      await expect(
        page.getByRole('menuitemradio', {
          name: new RegExp(enMessages.agent.runModeAuto)
        })
      ).toHaveAttribute('aria-busy', 'true')
      expect(reachedServer).toEqual([])

      releaseTheSend()
      await expect(autoTrigger).toBeVisible()
      await expect.poll(() => reachedServer).toEqual(['message', 'run-mode'])
    })
  })
})
