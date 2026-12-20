import { expect } from '@playwright/test'

import { TestIds } from '@e2e/fixtures/selectors'
import {
  API_KEY_BALANCE_DISPLAY,
  API_KEY_WORKSPACE,
  apiKeyAuthFixture as test,
} from '@e2e/fixtures/apiKeyAuthFixture'

test.describe('API-key login billing surfaces', () => {
  test('shows the key workspace context, balance, and activity from the workspace rail', async ({
    comfyPage,
  }) => {
    const page = comfyPage.page

    await page.getByTestId(TestIds.user.currentUserButton).click()
    const popover = page.getByTestId(TestIds.user.currentUserPopover)
    await expect(popover).toBeVisible()

    const workspaceRow = popover.getByTestId('workspace-context-row')
    await expect(workspaceRow).toContainText(API_KEY_WORKSPACE.name)
    await expect(popover.getByTestId('workspace-switcher-trigger')).toHaveCount(
      0,
    )
    await expect(popover).toContainText(API_KEY_BALANCE_DISPLAY)
    await popover.getByTestId('credits-menu-item').hover()
    await expect(page.getByTestId('add-credits-button')).toBeVisible()

    await popover.getByTestId('workspace-settings-menu-item').click()

    const settingsDialog = comfyPage.settingDialog
    await settingsDialog.waitForVisible()
    await expect(
      settingsDialog.root.getByRole('heading', {
        name: API_KEY_WORKSPACE.name,
      }),
    ).toBeVisible()
    await expect(settingsDialog.contentArea).toContainText(
      API_KEY_BALANCE_DISPLAY,
    )

    await settingsDialog.contentArea
      .getByRole('button', { name: 'Activity' })
      .click()
    await expect(settingsDialog.contentArea).toContainText('Credits Added')
  })
})
