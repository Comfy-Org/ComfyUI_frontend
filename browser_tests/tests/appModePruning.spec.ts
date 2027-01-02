import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import {
  comfyPageFixture as test,
  comfyExpect as expect,
} from '@e2e/fixtures/ComfyPage'
import { setupBuilder } from '@e2e/fixtures/utils/builderTestUtils'
import { fitToViewInstant } from '@e2e/fixtures/utils/fitToView'

const RESIZE_NODE_TITLE = 'Resize Image/Mask'
const RESIZE_NODE_ID = '1'
const SAVE_IMAGE_NODE_ID = '9'

async function setupDynamicComboBuilder(comfyPage: ComfyPage) {
  const { appMode } = comfyPage
  await comfyPage.workflow.loadWorkflow('inputs/dynamic_combo')
  await fitToViewInstant(comfyPage)
  await appMode.enterBuilder()
  await appMode.steps.goToInputs()
  await appMode.select.selectInputWidget(RESIZE_NODE_TITLE, 'resize_type.width')
  await appMode.steps.goToOutputs()
  await appMode.select.selectOutputNode('Save Image')
}

test.describe('App Mode Pruning', { tag: ['@ui'] }, () => {
  test.use({
    initialSettings: { 'Comfy.AppBuilder.VueNodeSwitchDismissed': true },
  })

  test('prunes deleted outputs', async ({ comfyPage }) => {
    const { appMode } = comfyPage

    await setupBuilder(comfyPage)

    await appMode.footer.saveAsButton.click()
    await expect(appMode.saveAs.dialog).toBeVisible()
    await appMode.saveAs.dialog.press('Escape')

    await appMode.footer.exitBuilder()
    await comfyPage.vueNodes.deleteNode(SAVE_IMAGE_NODE_ID)
    await expect(
      comfyPage.vueNodes.getNodeLocator(SAVE_IMAGE_NODE_ID),
    ).not.toBeAttached()

    await appMode.enterBuilder()
    await appMode.steps.goToOutputs()
    await expect(
      appMode.outputPlaceholder,
      're-entering the builder pruned the stale SaveImage output',
    ).toBeVisible()

    await appMode.footer.saveAsButton.click()
    await expect(appMode.connectOutputPopover).toBeVisible()
  })

  test('does not prune missing widgets when node still exists for dynamic widgets', async ({
    comfyPage,
  }) => {
    const { appMode } = comfyPage

    await setupDynamicComboBuilder(comfyPage)
    await appMode.footer.exitBuilder()
    await fitToViewInstant(comfyPage)

    await test.step('switch to scale by multiplier, which removes the width and height widgets and adds factor', () =>
      comfyPage.vueNodes.selectComboOption(
        RESIZE_NODE_TITLE,
        'resize_type',
        'scale by multiplier',
      ))

    await appMode.enterBuilder()
    await appMode.steps.goToInputs()

    const subtitle = appMode.select.getInputItemSubtitle('resize_type.width')
    await expect(subtitle).toHaveText('Widget not visible')
  })

  test('prunes missing widgets when node deleted', async ({ comfyPage }) => {
    const { appMode } = comfyPage

    await setupDynamicComboBuilder(comfyPage)
    await appMode.footer.exitBuilder()

    await comfyPage.vueNodes.deleteNode(RESIZE_NODE_ID)

    await appMode.enterBuilder()
    await appMode.steps.goToInputs()
    await expect(appMode.select.inputItems).toHaveCount(0)
  })
})
