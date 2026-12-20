import { expect } from '@playwright/test'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import {
  outsidePilotShareId,
  outsidePilotSharedApp,
} from '@e2e/fixtures/data/outsidePilotSharedApp'
import { TestIds } from '@e2e/fixtures/selectors'
import { APP_URL } from '@e2e/fixtures/utils/cloudAppSetup'
import {
  activeWorkflowMode,
  mockPublishedWorkflow,
  recordSignedOutShareRequests,
} from '@e2e/fixtures/utils/sharedWorkflowLink'

test.describe('Share link outside the pilot', { tag: '@cloud' }, () => {
  test('signed out without preview=1 goes to sign-in and never asks the signed-out share API', async ({
    page,
  }) => {
    const signedOutRequests = recordSignedOutShareRequests(page)

    await page.goto(
      new URL(`/?share=${outsidePilotShareId}`, APP_URL).toString(),
    )

    await expect(page).toHaveURL(/\/cloud\/login/, { timeout: 10_000 })
    await expect(
      page.getByRole('heading', { name: 'Log in to your account' }),
    ).toBeVisible()
    expect(signedOutRequests).toEqual([])
  })

  test.describe('signed in on a phone-width screen', () => {
    test.use({
      viewport: { width: 390, height: 844 },
      initialUrl: `/?share=${outsidePilotShareId}`,
    })

    test.beforeEach(async ({ page }) => {
      await mockPublishedWorkflow(page, outsidePilotSharedApp)
    })

    test('a shared app asks to open, then opens in the editor', async ({
      comfyPage,
    }) => {
      const { page } = comfyPage

      const dialog = page.getByTestId(TestIds.dialogs.openSharedWorkflow)
      await expect(
        dialog.getByTestId(TestIds.dialogs.openSharedWorkflowTitle),
      ).toBeVisible()

      await dialog
        .getByTestId(TestIds.dialogs.openSharedWorkflowConfirm)
        .click()

      await expect(dialog).toBeHidden()
      await expect
        .poll(() =>
          page.evaluate(() => window.app!.graph.nodes.map((node) => node.type)),
        )
        .toEqual(['SaveImage'])
      await expect.poll(() => activeWorkflowMode(page)).toBe('graph')
      await expect(comfyPage.canvas).toBeVisible()
      await expect(page.getByTestId(TestIds.linear.mobile)).toBeHidden()
    })
  })
})
