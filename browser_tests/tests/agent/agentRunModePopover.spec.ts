import { expect, mergeTests } from '@playwright/test'

import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { webSocketFixture } from '@e2e/fixtures/ws'
import { agentTest } from '@e2e/tests/agent/agentPanelMocks'

import type { AgentRunModePreference } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import { zAgentRunMode } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import type {
  AgentModelFeatureSelection,
  AgentModelFeatures,
  AgentModelSelectionSaved,
} from '@/workbench/extensions/agent/schemas/agentModelFeaturesSchema'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

const test = mergeTests(agentTest, webSocketFixture)
const askTriggerLabel = enMessages.agent.runModeTriggerAsk
const autoTriggerLabel = enMessages.agent.runModeTriggerAuto

const DEFAULT_MODEL_SELECTION: AgentModelFeatureSelection = {
  id: 'default',
  kind: 'option',
  label: 'Default',
  description: 'Recommended, high intelligence',
  send: { model_id: 'opus-5-5-v1', option_id: 'default' },
}

const FAST_MODEL_SELECTION: AgentModelFeatureSelection = {
  id: 'fast',
  kind: 'option',
  label: 'Fast',
  description: '90% cheaper',
  send: { model_id: 'deepseek-v4.1-flash-v1', option_id: 'fast' },
}

const MODEL_FEATURES: AgentModelFeatures = {
  max_age_s: 300,
  enabled: true,
  default_selection: 'default',
  selections: [DEFAULT_MODEL_SELECTION, FAST_MODEL_SELECTION],
}

test.describe('Agent run permissions popover', { tag: '@cloud' }, () => {
  test.use({
    connectWebSocketToServer: false,
    initialLocalStorage: {
      'Comfy.AgentPanel.activationVisits': '2',
    },
  })

  test('Tab reaches each composer action in its visual order', async ({
    agentPanel,
    comfyPage,
  }) => {
    await agentPanel.open()
    const panel = agentPanel.root
    const composer = panel.getByRole('textbox', {
      name: enMessages.agent.placeholder.split(',')[0],
    })
    const addToPrompt = panel.getByRole('button', {
      name: enMessages.agent.addToPrompt,
    })
    const skills = panel.getByRole('button', {
      name: enMessages.agent.skills,
      exact: true,
    })
    const runMode = panel.getByRole('button', {
      name: askTriggerLabel,
      exact: true,
    })
    const send = panel.getByRole('button', {
      name: enMessages.agent.send,
      exact: true,
    })

    await expect(composer).toBeVisible()
    await expect(addToPrompt).toBeVisible()
    await expect(skills).toBeVisible()
    await expect(runMode).toBeVisible()
    await expect(send).toBeVisible()
    await composer.fill('Make the image warmer')
    await composer.focus()
    await comfyPage.page.keyboard.press('Tab')
    await expect(addToPrompt).toBeFocused()
    await comfyPage.page.keyboard.press('Tab')
    await expect(skills).toBeFocused()
    await comfyPage.page.keyboard.press('Tab')
    await expect(runMode).toBeFocused()
    await comfyPage.page.keyboard.press('Tab')
    await expect(send).toBeFocused()
  })

  test('discloses the expanded state of composer menus', async ({
    agentPanel,
    comfyPage,
  }) => {
    await agentPanel.open()
    const panel = agentPanel.root
    const addToPrompt = panel.getByLabel(enMessages.agent.addToPrompt, {
      exact: true,
    })
    const runMode = panel.getByRole('button', {
      name: askTriggerLabel,
      exact: true,
    })
    const attachFiles = comfyPage.page.getByRole('menuitem', {
      name: enMessages.agent.attachFiles,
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
    comfyPage,
  }) => {
    const page = comfyPage.page

    await agentPanel.open()
    const panel = agentPanel.root

    const popoverHeading = page.getByText(enMessages.agent.runPermissions, {
      exact: true,
    })
    const trigger = panel.getByRole('button', {
      name: askTriggerLabel,
      exact: true,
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
    comfyPage,
  }) => {
    const page = comfyPage.page
    const savedModes: string[] = []
    await page.route('**/api/agent/run-mode', async (route) => {
      const request = route.request()
      if (request.method() !== 'PUT')
        return route.fulfill(
          jsonRoute({
            mode: 'ask_approval',
            credit_limit: null,
          } satisfies AgentRunModePreference),
        )
      const saved = zAgentRunMode.parse(request.postDataJSON())
      savedModes.push(saved.mode)
      return route.fulfill(jsonRoute(saved))
    })

    await agentPanel.open()
    const panel = agentPanel.root

    const askTrigger = panel.getByRole('button', {
      name: askTriggerLabel,
      exact: true,
    })
    const askOption = page.getByRole('menuitemradio', {
      name: new RegExp(enMessages.agent.runModeAsk),
    })
    const autoOption = page.getByRole('menuitemradio', {
      name: new RegExp(enMessages.agent.runModeAuto),
    })

    await askTrigger.click()
    await expect(
      page.getByText(enMessages.agent.runPermissions, { exact: true }),
    ).toBeVisible()

    await test.step('moving focus leaves the saved mode alone', async () => {
      await page.keyboard.press('ArrowDown')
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
          exact: true,
        }),
      ).toBeVisible()
      expect(savedModes).toEqual(['auto'])
    })
  })

  test('An auth-rejected save can be retried from the keyboard', async ({
    agentPanel,
    comfyPage,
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
            credit_limit: null,
          } satisfies AgentRunModePreference),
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
                'Authentication method not allowed for this endpoint. Accepted: bearer_jwt, x_api_key',
            },
          }),
          status: 403,
        })
      }
      return route.fulfill(jsonRoute(saved))
    })

    await agentPanel.open()
    const panel = agentPanel.root
    const autoOption = page.getByRole('menuitemradio', {
      name: new RegExp(enMessages.agent.runModeAuto),
    })

    await panel
      .getByRole('button', {
        name: askTriggerLabel,
        exact: true,
      })
      .click()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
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
        comfyPage.toast.withText(enMessages.agent.runModeSaveFailed),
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
          exact: true,
        }),
      ).toBeVisible()
      expect(savedModes).toEqual(['auto', 'auto'])
    })
  })

  test('a mode picked while a message is still in flight is saved after it', async ({
    agentPanel,
    comfyPage,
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
            credit_limit: null,
          } satisfies AgentRunModePreference),
        )
      reachedServer.push('run-mode')
      return route.fulfill(
        jsonRoute(zAgentRunMode.parse(request.postDataJSON())),
      )
    })

    await agentPanel.open()
    const panel = agentPanel.root
    const askTrigger = panel.getByRole('button', {
      name: askTriggerLabel,
      exact: true,
    })
    const autoTrigger = panel.getByRole('button', {
      name: autoTriggerLabel,
      exact: true,
    })
    await expect(askTrigger).toBeVisible()

    holdTheSend = true
    await agentPanel.sendMessage('run the wf')

    await test.step('switching mode now does not overtake the message', async () => {
      await askTrigger.click()
      await page
        .getByRole('menuitemradio', {
          name: new RegExp(enMessages.agent.runModeAuto),
        })
        .click()

      await expect(
        page.getByRole('menuitemradio', {
          name: new RegExp(enMessages.agent.runModeAuto),
        }),
      ).toHaveAttribute('aria-busy', 'true')
      expect(reachedServer).toEqual([])

      releaseTheSend()
      await expect(autoTrigger).toBeVisible()
      await expect.poll(() => reachedServer).toEqual(['message', 'run-mode'])
    })
  })

  test('combined trigger shows the shared tooltip and persists a model pick', async ({
    agentPanel,
    comfyPage,
  }) => {
    const page = comfyPage.page
    const savedSelections: string[] = []
    await page.route('**/api/agent/features*', (route) =>
      route.fulfill(jsonRoute(MODEL_FEATURES)),
    )
    await page.route('**/api/agent/model-preference', (route) => {
      const body = route.request().postDataJSON() as { option_id: string }
      savedSelections.push(body.option_id)
      return route.fulfill(
        jsonRoute({
          selection: body.option_id,
        } satisfies AgentModelSelectionSaved),
      )
    })

    await agentPanel.open()
    const panel = agentPanel.root
    const trigger = panel.getByRole('button', {
      name: `Default | ${askTriggerLabel}`,
      exact: true,
    })

    await expect(trigger).toBeVisible()
    await trigger.hover()
    await expect(page.getByRole('tooltip')).toHaveText(
      enMessages.agent.modelRunControlTooltip,
    )

    await trigger.click()
    await page.getByRole('menuitemradio', { name: /Fast/ }).click()

    await expect(
      panel.getByRole('button', {
        name: `Fast | ${askTriggerLabel}`,
        exact: true,
      }),
    ).toBeVisible()
    expect(savedSelections).toEqual(['fast'])
  })

  test('hides models on 503 and quietly re-fetches when opening the menu', async ({
    agentPanel,
    comfyPage,
  }) => {
    const page = comfyPage.page
    let featureAttempts = 0
    let failFeatures = true
    await page.route('**/api/agent/features*', (route) => {
      featureAttempts += 1
      if (failFeatures) {
        return route.fulfill({
          ...jsonRoute({ error: 'temporarily unavailable' }),
          headers: { 'retry-after': '60' },
          status: 503,
        })
      }
      return route.fulfill(jsonRoute(MODEL_FEATURES))
    })

    const initialFailure = page.waitForResponse(
      (response) =>
        response.url().includes('/api/agent/features') &&
        response.status() === 503,
    )
    await agentPanel.open()
    await initialFailure
    const panel = agentPanel.root
    const askTrigger = panel.getByRole('button', {
      name: askTriggerLabel,
      exact: true,
    })

    await expect(askTrigger).toBeVisible()
    await expect(askTrigger.getByTestId('run-mode-chevron')).toBeVisible()
    await askTrigger.hover()
    await expect(page.getByRole('tooltip')).toHaveText(
      enMessages.agent.runModeTriggerAskTooltip,
    )
    failFeatures = false
    await askTrigger.click()

    await expect(
      page.getByRole('group', { name: enMessages.agent.model }),
    ).toBeVisible()
    await expect(
      panel.getByRole('button', {
        name: `Default | ${askTriggerLabel}`,
        exact: true,
      }),
    ).toBeVisible()
    expect(featureAttempts).toBe(2)
  })

  test('flag-off (enabled: false) renders the original RunModePopover control, tooltip, and menu', async ({
    agentPanel,
    comfyPage,
  }) => {
    const page = comfyPage.page
    await page.route('**/api/agent/features*', (route) =>
      route.fulfill(jsonRoute({ enabled: false })),
    )

    const featuresLoaded = page.waitForResponse(
      (response) =>
        response.url().includes('/api/agent/features') &&
        response.status() === 200,
    )
    await agentPanel.open()
    await featuresLoaded
    const panel = agentPanel.root
    const askTrigger = panel.getByRole('button', {
      name: askTriggerLabel,
      exact: true,
    })

    await expect(askTrigger).toBeVisible()
    await expect(askTrigger.getByTestId('run-mode-chevron')).toBeVisible()
    await askTrigger.hover()
    await expect(page.getByRole('tooltip')).toHaveText(
      enMessages.agent.runModeTriggerAskTooltip,
    )

    await askTrigger.click()
    await expect(
      page.getByText(enMessages.agent.runPermissionsDescription, {
        exact: true,
      }),
    ).toBeVisible()
    await expect(
      page.getByRole('menuitemradio', {
        name: new RegExp(enMessages.agent.runModeAsk),
      }),
    ).toBeChecked()
    await expect(
      page.getByRole('group', { name: enMessages.agent.model }),
    ).toBeHidden()
  })

  test('silently refreshes and retries once with default on 422 model_unavailable send', async ({
    agentPanel,
    comfyPage,
  }) => {
    const page = comfyPage.page
    let featureAttempts = 0
    const postedModelSelections: unknown[] = []
    await page.route('**/api/agent/features*', (route) => {
      featureAttempts += 1
      if (featureAttempts === 1) {
        return route.fulfill(
          jsonRoute({
            ...MODEL_FEATURES,
            selected: { selection: 'fast', source: 'saved_default' },
          } satisfies AgentModelFeatures),
        )
      }
      return route.fulfill(
        jsonRoute({
          ...MODEL_FEATURES,
          selections: [DEFAULT_MODEL_SELECTION],
        } satisfies AgentModelFeatures),
      )
    })
    await page.route('**/api/agent/threads/*/messages', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      const body = route.request().postDataJSON() as Record<string, unknown>
      postedModelSelections.push(body.model_selection)
      if (postedModelSelections.length === 1) {
        return route.fulfill({
          ...jsonRoute({
            code: 'model_unavailable',
            error: 'the requested model is not available',
          }),
          status: 422,
        })
      }
      return route.fallback()
    })

    await agentPanel.open()
    const panel = agentPanel.root
    await expect(
      panel.getByRole('button', {
        name: `Fast | ${askTriggerLabel}`,
        exact: true,
      }),
    ).toBeVisible()

    await agentPanel.sendMessage('run with fallback')

    await expect
      .poll(() => postedModelSelections)
      .toEqual([
        { model_id: 'deepseek-v4.1-flash-v1', option_id: 'fast' },
        undefined,
      ])
    await expect(
      panel.getByRole('button', {
        name: `Default | ${askTriggerLabel}`,
        exact: true,
      }),
    ).toBeVisible()
    await expect(
      panel.getByText(new RegExp(enMessages.agent.sendFailed)),
    ).toBeHidden()
  })
})
