import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { TestIds } from '@e2e/fixtures/selectors'
import {
  expectElementScreenshot,
  expectRegionScreenshot,
} from '@e2e/fixtures/utils/screenshotRegion'
import { expect } from '@playwright/test'

test.describe(
  'Mobile Baseline Snapshots',
  { tag: ['@mobile', '@screenshot'] },
  () => {
    test('@mobile empty canvas', async ({ comfyPage }) => {
      await comfyPage.settings.setSetting('Comfy.ConfirmClear', false)
      await comfyPage.command.executeCommand('Comfy.ClearWorkflow')
      await comfyPage.expectNodeCount(0)
      await expectElementScreenshot(comfyPage.canvas, 'mobile-empty-canvas.png')
    })

    test('@mobile default workflow', async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('default')
      await expectElementScreenshot(
        comfyPage.canvas,
        'mobile-default-workflow.png',
      )
    })

    test('@mobile graph canvas toolbar visible', async ({ comfyPage }) => {
      await comfyPage.settings.setSetting('Comfy.Graph.CanvasMenu', true)

      const minimapButton = comfyPage.page.getByTestId(
        TestIds.canvas.toggleMinimapButton,
      )
      await expect(minimapButton).toBeVisible()

      await expectElementScreenshot(
        comfyPage.canvas,
        'mobile-graph-canvas-toolbar.png',
      )
    })

    test('@mobile settings dialog', async ({ comfyPage }) => {
      await comfyPage.settingDialog.open()
      await comfyPage.settingDialog.root.getByRole('button').first().focus()
      await expectElementScreenshot(
        comfyPage.settingDialog.root,
        'mobile-settings-dialog.png',
        {
          mask: [
            comfyPage.settingDialog.root.getByTestId(
              TestIds.user.currentUserIndicator,
            ),
          ],
        },
      )

      await test.step('keeps the light theme switches unchanged', async () => {
        const switchFor = (settingId: string) =>
          comfyPage.settingDialog.root
            .locator(`[data-setting-id="${settingId}"]`)
            .getByRole('switch')
        const offSwitch = switchFor('Comfy.VueNodes.Enabled')
        const onSwitch = switchFor('Comfy.NodeBadge.ShowApiPricing')

        await comfyPage.settings.setSetting('Comfy.ColorPalette', 'light')
        await expect(comfyPage.page.locator('html')).toHaveCSS(
          'color-scheme',
          'light',
        )
        await expect(offSwitch).not.toBeChecked()
        await expect(onSwitch).toBeChecked()
        await expectRegionScreenshot(
          comfyPage.page,
          [offSwitch, onSwitch],
          'mobile-settings-light-switches.png',
          { padding: 8 },
        )
      })
    })
  },
)
