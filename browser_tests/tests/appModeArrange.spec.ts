import {
  comfyPageFixture as test,
  comfyExpect as expect
} from '@e2e/fixtures/ComfyPage'
import { setupBuilder } from '@e2e/fixtures/utils/builderTestUtils'
import { assetPath } from '@e2e/fixtures/utils/paths'

const SAVE_IMAGE_NODE_ID = '9'
const ARRANGE_OUTPUT = 'arrange-fit-widescreen.webp'

test.describe('App mode arrange step', { tag: '@ui' }, () => {
  test.use({
    initialSettings: { 'Comfy.AppBuilder.VueNodeSwitchDismissed': true }
  })

  test('Placeholder is shown when outputs are configured but no run has happened', async ({
    comfyPage
  }) => {
    const { appMode } = comfyPage

    await setupBuilder(comfyPage)
    await appMode.steps.goToPreview()

    await expect(appMode.steps.previewButton).toHaveAttribute(
      'aria-current',
      'step'
    )
    await expect(appMode.arrangePreview).toBeVisible()
    await expect(appMode.arrangeNoOutputs).toBeHidden()
  })

  test('No-outputs state navigates to the Outputs step via "Switch to Outputs"', async ({
    comfyPage
  }) => {
    const { appMode } = comfyPage

    await appMode.enterBuilder()
    await appMode.steps.goToPreview()

    await expect(appMode.arrangeNoOutputs).toBeVisible()
    await expect(appMode.arrangePreview).toBeHidden()

    await appMode.arrangeSwitchToOutputsButton.click()

    await expect(appMode.steps.outputsButton).toHaveAttribute(
      'aria-current',
      'step'
    )
    await expect(appMode.arrangeNoOutputs).toBeHidden()
  })

  test('Connect-output popover from preview step navigates to the Outputs step', async ({
    comfyPage
  }) => {
    const { appMode } = comfyPage

    await appMode.enterBuilder()
    // From a non-select step (preview/arrange), the popover surfaces a
    // "Switch to Outputs" shortcut alongside cancel.
    await appMode.steps.goToPreview()

    await appMode.footer.saveAsButton.click()
    await expect(appMode.connectOutputPopover).toBeVisible()
    await expect(appMode.connectOutputSwitchButton).toBeVisible()

    await appMode.connectOutputSwitchButton.click()
    await expect(appMode.connectOutputPopover).toBeHidden()
    await expect(appMode.steps.outputsButton).toHaveAttribute(
      'aria-current',
      'step'
    )
  })

  // PR #24952 review: the arrange step pads the output preview. The zoom pane
  // measured its content box while positioning the image from its padding
  // edge, so the fitted image sat 48px left of and 96px above centre.
  test('Existing output is centred inside the padded arrange preview', async ({
    comfyPage
  }) => {
    const { page } = comfyPage
    await page.route(`**/view?*filename=${ARRANGE_OUTPUT}*`, (route) =>
      route.fulfill({
        path: assetPath('images/picker-widescreen-1280x720.webp'),
        contentType: 'image/webp'
      })
    )

    await setupBuilder(comfyPage)
    await comfyPage.appMode.steps.goToPreview()
    await page.evaluate(
      ({ nodeId, filename }) => {
        window.app!.nodeOutputs[nodeId] = {
          images: [{ filename, subfolder: '', type: 'output' }]
        }
      },
      { nodeId: SAVE_IMAGE_NODE_ID, filename: ARRANGE_OUTPUT }
    )

    const image = page.locator(`img[src*="${ARRANGE_OUTPUT}"]`)
    await expect(image).toBeVisible()
    await expect(image).toHaveJSProperty('complete', true)
    const pane = image.locator('xpath=..')

    await expect
      .poll(async () => {
        const [imageBox, paneBox] = await Promise.all([
          image.boundingBox(),
          pane.boundingBox()
        ])
        if (!imageBox || !paneBox) return null
        return {
          x: Math.round(
            imageBox.x + imageBox.width / 2 - (paneBox.x + paneBox.width / 2)
          ),
          y: Math.round(
            imageBox.y + imageBox.height / 2 - (paneBox.y + paneBox.height / 2)
          )
        }
      })
      .toEqual({ x: 0, y: 0 })
  })
})
