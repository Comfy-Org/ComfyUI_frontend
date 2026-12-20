import { expect } from '@playwright/test'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { apiKeyAuthFixture } from '@e2e/fixtures/apiKeyAuthFixture'
import { ApiSignin } from '@e2e/fixtures/components/ApiSignin'
import { TestIds } from '@e2e/fixtures/selectors'
import type { WorkspaceStore } from '@e2e/types/globals'

declare global {
  interface Window {
    __promptQueueings?: number
  }
}

const PARTNER_WORKFLOW = 'partner_api_node'
const PARTNER_NODE_DISPLAY_NAME = 'Flux 1.1 [pro] Ultra Image'

test.describe('Partner nodes run gate (local, signed out)', () => {
  test('replaces Run with "Sign in to run" and opens the partner sign-in dialog', async ({
    comfyPage,
  }) => {
    const page = comfyPage.page

    await expect(page.getByTestId(TestIds.topbar.queueButton)).toBeVisible()

    await comfyPage.workflow.loadWorkflow(PARTNER_WORKFLOW)

    const signInButton = page.getByTestId(
      TestIds.partnerNodes.signInToRunButton,
    )
    await expect(signInButton).toBeVisible()
    await expect(page.getByTestId(TestIds.topbar.queueButton)).toHaveCount(0)
    await expect(
      page.getByTestId(TestIds.partnerNodes.runGateCaption),
    ).toContainText('Partner nodes require an account')

    await signInButton.click()
    const dialog = page.getByTestId(TestIds.dialogs.apiSignin)
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText(PARTNER_NODE_DISPLAY_NAME)).toBeVisible()

    await new ApiSignin(page).close()
    await expect(dialog).toBeHidden()
    await expect(signInButton).toBeVisible()

    await comfyPage.command.executeCommand('Comfy.NewBlankWorkflow')
    await expect(page.getByTestId(TestIds.topbar.queueButton)).toBeVisible()
    await expect(signInButton).toHaveCount(0)
  })

  test('does not auto-queue a gated graph when Run (on change) is already active', async ({
    comfyPage,
  }) => {
    const page = comfyPage.page

    await page.evaluate(() => {
      ;(window.app!.extensionManager as WorkspaceStore).queueSettings.mode =
        'change'
    })

    await comfyPage.workflow.loadWorkflow(PARTNER_WORKFLOW)
    await expect(
      page.getByTestId(TestIds.partnerNodes.signInToRunButton),
    ).toBeVisible()

    await page.evaluate(() => {
      window.__promptQueueings = 0
      window.app!.api.addEventListener('promptQueueing', () => {
        window.__promptQueueings!++
      })
    })

    const changed = await page.evaluate(() => {
      const node = window.app!.graph._nodes.find(
        (n) => n.widgets && n.widgets.length > 0,
      )
      const widget = node?.widgets?.[0]
      if (!widget) return false
      widget.value =
        typeof widget.value === 'number' ? widget.value + 1 : 'gated-change'
      ;(
        window.app!.extensionManager as WorkspaceStore
      ).workflow.activeWorkflow?.changeTracker.captureCanvasState()
      return true
    })
    expect(changed, 'partner node must expose a widget to mutate').toBe(true)
    await comfyPage.nextFrame()

    const queueAttempts = await page.evaluate(() => window.__promptQueueings)
    expect(
      queueAttempts,
      'promptQueueing fires synchronously after the partner gate, so a count of 0 means no queue attempt was made, not one still in flight',
    ).toBe(0)
  })
})

apiKeyAuthFixture.describe('Partner nodes run gate (local, API key)', () => {
  apiKeyAuthFixture(
    'keeps Run while a stored API key is still validating',
    async ({ comfyPage }) => {
      const page = comfyPage.page
      let releaseValidation = () => {}
      const validation = new Promise<void>((resolve) => {
        releaseValidation = resolve
      })
      await page.route('**/customers', async (route) => {
        if (route.request().method() !== 'POST') return route.fallback()
        await validation
        return route.fulfill({ status: 201, json: { id: 'api-key-user-e2e' } })
      })

      await comfyPage.goto()
      await comfyPage.waitForAppReady()
      await comfyPage.workflow.loadWorkflow(PARTNER_WORKFLOW)
      await comfyPage.nextFrame()

      const signInButton = page.getByTestId(
        TestIds.partnerNodes.signInToRunButton,
      )
      await expect(page.getByTestId(TestIds.topbar.queueButton)).toBeVisible()
      await expect(signInButton).toHaveCount(0)

      const validationResponse = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          response.url().endsWith('/customers') &&
          response.status() === 201,
      )
      releaseValidation()
      await validationResponse
      await comfyPage.nextFrame()
      await expect(page.getByTestId(TestIds.topbar.queueButton)).toBeVisible()
      await expect(signInButton).toHaveCount(0)
    },
  )
})
