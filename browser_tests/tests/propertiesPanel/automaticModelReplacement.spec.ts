import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import { openErrorsTab } from '@e2e/fixtures/helpers/ErrorsTabHelper'
import { TestIds } from '@e2e/fixtures/selectors'
import { windowsModelPathsTest as test } from '@e2e/fixtures/windowsModelPathsFixture'

test.describe(
  'Automatic replacement of missing models',
  { tag: ['@ui', '@widget'] },
  () => {
    test.use({
      initialSettings: { 'Comfy.RightSidePanel.ShowErrorsTab': true },
    })

    test('replaces a checkpoint moved into a subfolder once Exact name is on', async ({
      comfyPage,
    }) => {
      const errorOverlay = comfyPage.page.getByTestId(
        TestIds.dialogs.errorOverlay,
      )
      const movedCheckpoint = {
        nodes: { 4: { widgets_values: ['portrait.safetensors'] } },
      }

      await test.step('Open a workflow whose checkpoint moved into a subfolder', async () => {
        await comfyPage.workflow.loadWorkflow('default', movedCheckpoint)

        await expect(errorOverlay).toBeVisible()
        await comfyPage.page
          .getByTestId(TestIds.dialogs.errorOverlayDismiss)
          .click()
        await expect(errorOverlay).toBeHidden()
      })

      await test.step('Set Replace missing models automatically to Exact name', async () => {
        await comfyPage.settingDialog.open()
        await comfyPage.settingDialog.searchBox.fill('Replace missing models')
        await expect(
          comfyPage.settingDialog.contentArea.getByRole('combobox'),
        ).toHaveCount(1)
        await comfyPage.settingDialog.selectSetting(
          'Comfy.ErrorSystem.AutoReplaceMissingModels',
          'Exact name',
        )
        await comfyPage.settingDialog.close()
      })

      await test.step('Open the workflow again', async () => {
        await comfyPage.workflow.loadWorkflow('default', movedCheckpoint)
        const widget = await (
          await comfyPage.nodeOps.getNodeRefById(4)
        ).getWidgetByName('ckpt_name')

        await expect(
          comfyPage.toast.withText(
            'portrait.safetensors → studio\\portrait.safetensors',
          ),
        ).toBeVisible()
        await expect
          .poll(() => widget.getValue())
          .toBe('studio\\portrait.safetensors')
        await expect(errorOverlay).toBeHidden()
        await expect
          .poll(() => comfyPage.workflow.isCurrentWorkflowModified())
          .toBe(true)
      })

      await test.step('Undo back to the original model without replacing it again', async () => {
        await comfyPage.keyboard.undo()
        const widget = await (
          await comfyPage.nodeOps.getNodeRefById(4)
        ).getWidgetByName('ckpt_name')

        await expect.poll(() => widget.getValue()).toBe('portrait.safetensors')
        await expect(
          comfyPage.toast.withText(
            'portrait.safetensors → studio\\portrait.safetensors',
          ),
        ).toHaveCount(1)
      })

      await test.step('Apply the replacement again from the Errors tab', async () => {
        await openErrorsTab(comfyPage)
        await comfyPage.page
          .getByTestId(TestIds.dialogs.missingModelUseReplacement)
          .click()
        const widget = await (
          await comfyPage.nodeOps.getNodeRefById(4)
        ).getWidgetByName('ckpt_name')

        await expect
          .poll(() => widget.getValue())
          .toBe('studio\\portrait.safetensors')
      })
    })
  },
)
