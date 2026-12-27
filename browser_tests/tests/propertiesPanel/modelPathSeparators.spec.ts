import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import { TestIds } from '@e2e/fixtures/selectors'
import { windowsModelPathsTest as test } from '@e2e/fixtures/windowsModelPathsFixture'

test.describe(
  'Model paths saved with another separator',
  { tag: ['@ui', '@widget'] },
  () => {
    test.use({
      initialSettings: { 'Comfy.RightSidePanel.ShowErrorsTab': true },
    })

    test('opens a forward-slash path on a backslash server without a missing-model warning', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow('default', {
        nodes: {
          4: { widgets_values: ['studio/portrait.safetensors'] },
        },
      })
      const widget = await (
        await comfyPage.nodeOps.getNodeRefById(4)
      ).getWidgetByName('ckpt_name')

      await expect
        .poll(() => widget.getValue())
        .toBe('studio\\portrait.safetensors')
      await expect
        .poll(() => comfyPage.workflow.isCurrentWorkflowModified())
        .toBe(true)
      await expect(
        comfyPage.page.getByTestId(TestIds.dialogs.errorOverlay),
      ).toBeHidden()
    })

    test('still warns about a model the server does not list', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow('default', {
        nodes: {
          4: { widgets_values: ['studio/landscape.safetensors'] },
        },
      })

      await expect(
        comfyPage.page.getByTestId(TestIds.dialogs.errorOverlay),
      ).toBeVisible()
    })
  },
)
