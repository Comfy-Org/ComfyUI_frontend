import {
  TEAM_WORKSPACE,
  TEAM_WORKSPACE_NAME,
} from '@e2e/fixtures/data/workspaceSwitcher'
import { webSessionTest as test } from '@e2e/fixtures/webSessionFixture'
import { expect } from '@playwright/test'

test.describe(
  'Open ComfyUI from app.comfy.org',
  { tag: ['@cloud', '@ui'] },
  () => {
    test.use({
      firebaseLogin: false,
      initialUrl: `/?workspace=${TEAM_WORKSPACE.id}&workspace_open=1&workspace_sign_in=1&utm_source=comfy_platform`,
    })

    test('opens the editor in the requested workspace when the launch has no opener tab', async ({
      comfyPage,
    }) => {
      const { page } = comfyPage

      await expect(comfyPage.canvas).toBeVisible()
      await comfyPage.toast.closeToasts()
      await page.getByRole('button', { name: 'Current user' }).click()
      await expect(
        page.getByTestId('workspace-switcher-trigger'),
      ).toContainText(TEAM_WORKSPACE_NAME)
      expect(new URL(page.url()).pathname).toBe('/')
    })
  },
)
