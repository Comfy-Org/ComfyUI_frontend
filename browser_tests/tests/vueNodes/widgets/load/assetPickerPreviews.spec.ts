import { expect } from '@playwright/test'

import { createCloudAssetsFixture } from '@e2e/fixtures/assetApiFixture'
import { WidgetSelectDropdownFixture } from '@e2e/fixtures/components/WidgetSelectDropdown'
import {
  AGENT_VIDEO_ASSET,
  STABLE_CHECKPOINT_2
} from '@e2e/fixtures/data/assetFixtures'
import {
  HDR_PICKER_INPUT,
  PREVIEW_CHECKPOINT
} from '@e2e/fixtures/data/pickerPreviewAssets'
import { assetPath } from '@e2e/fixtures/utils/paths'

const modelTest = createCloudAssetsFixture([
  STABLE_CHECKPOINT_2,
  PREVIEW_CHECKPOINT
]).extend({
  page: async ({ page }, use) => {
    await page.route('**/api/features', (route) =>
      route.fulfill({ json: { firebase_env: 'dev' } })
    )
    await use(page)
  }
})
const mediaTest = createCloudAssetsFixture([
  AGENT_VIDEO_ASSET,
  HDR_PICKER_INPUT
]).extend({
  page: async ({ page }, use) => {
    await page.route('**/api/features', (route) =>
      route.fulfill({ json: { firebase_env: 'dev' } })
    )
    await use(page)
  }
})

modelTest.describe(
  'Model picker preview journey',
  { tag: ['@cloud', '@vue-nodes', '@widget'] },
  () => {
    modelTest.setTimeout(60_000)

    modelTest.beforeEach(async ({ page }) => {
      await page.route(
        '**/api/view?filename=checkpoint-preview.png*',
        (route) =>
          route.fulfill({
            path: assetPath('test_upload_image.png'),
            contentType: 'image/png'
          })
      )
    })

    modelTest.afterEach(async ({ comfyPage }) => {
      await comfyPage.workflow.deleteWorkflow('model-picker-preview')
    })

    modelTest(
      'selects a model with an explicit preview and retains it after saving and reloading',
      async ({ comfyPage }) => {
        await comfyPage.workflow.loadWorkflow('inputs/checkpoint_loader', {
          nodes: { 4: { widgets_values: [STABLE_CHECKPOINT_2.name] } }
        })
        const picker = WidgetSelectDropdownFixture.fromTrigger(
          comfyPage.vueNodes
            .getNodeByTitle('Load Checkpoint')
            .getByRole('button', { name: 'ckpt_name', exact: true })
        )

        await modelTest.step(
          'inspect the model preview before choosing it',
          async () => {
            await expect(picker.selection).toHaveText(STABLE_CHECKPOINT_2.name)
            await picker.open()
            const preview = picker.menu.getByRole('img', {
              name: PREVIEW_CHECKPOINT.name,
              exact: true
            })
            await expect(preview).toBeVisible()
            await expect
              .poll(() =>
                preview.evaluate(
                  (image: HTMLImageElement) => image.naturalWidth
                )
              )
              .toBeGreaterThan(0)
            await picker.menu
              .getByText(PREVIEW_CHECKPOINT.name, { exact: true })
              .click()
            await expect(picker.menu).toBeHidden()
            await expect(picker.selection).toHaveText(PREVIEW_CHECKPOINT.name)
          }
        )

        await modelTest.step(
          'save and restore the selected model',
          async () => {
            await comfyPage.menu.topbar.saveWorkflow('model-picker-preview')
            await comfyPage.workflow.reloadAndWaitForApp()
            await expect(picker.selection).toHaveText(PREVIEW_CHECKPOINT.name)
            const [loader] = await comfyPage.nodeOps.getNodeRefsByType(
              'CheckpointLoaderSimple'
            )
            const widget = await loader.getWidgetByName('ckpt_name')
            await expect
              .poll(() => widget.getValue())
              .toBe(PREVIEW_CHECKPOINT.name)
          }
        )
      }
    )
  }
)

mediaTest.describe(
  'Media picker preview journeys',
  { tag: ['@cloud', '@vue-nodes', '@widget'] },
  () => {
    mediaTest.setTimeout(60_000)

    mediaTest.beforeEach(async ({ page }) => {
      await page.route(
        /\/api\/view\?(.*&)?filename=blake3%3A2{64}(&.*)?$/,
        (route) =>
          route.fulfill({
            path: assetPath('plain_video.mp4'),
            contentType: 'video/mp4'
          })
      )
    })

    mediaTest.afterEach(async ({ comfyPage }) => {
      await comfyPage.workflow.deleteWorkflow('video-picker-preview')
      await comfyPage.workflow.deleteWorkflow('hdr-picker-preview')
    })

    mediaTest(
      'decodes a video without preview URLs and retains the chosen output',
      async ({ comfyPage }) => {
        await comfyPage.workflow.newBlankWorkflow()
        await comfyPage.searchBoxV2.addNode('Load Video')
        const picker = WidgetSelectDropdownFixture.fromTrigger(
          comfyPage.vueNodes
            .getNodeByTitle('Load Video')
            .getByRole('button', { name: 'file', exact: true })
        )

        await mediaTest.step(
          'see a decoded first frame before selecting the video',
          async () => {
            await picker.open()
            const video = picker.menu.getByLabel(AGENT_VIDEO_ASSET.name, {
              exact: true
            })
            await expect(video).toBeVisible()
            await expect
              .poll(() =>
                video.evaluate(
                  (element: HTMLVideoElement) => element.readyState
                )
              )
              .toBeGreaterThanOrEqual(2)
            await expect
              .poll(() =>
                video.evaluate(
                  (element: HTMLVideoElement) => element.videoWidth
                )
              )
              .toBeGreaterThan(0)
            await video.click()
            await expect(picker.menu).toBeHidden()
            await expect(picker.selection).toHaveText(AGENT_VIDEO_ASSET.name)
          }
        )

        await mediaTest.step(
          'save and restore the output identity',
          async () => {
            await comfyPage.menu.topbar.saveWorkflow('video-picker-preview')
            await comfyPage.workflow.reloadAndWaitForApp()
            await expect(picker.selection).toHaveText(AGENT_VIDEO_ASSET.name)
            const [loader] =
              await comfyPage.nodeOps.getNodeRefsByType('LoadVideo')
            const widget = await loader.getWidgetByName('file')
            await expect
              .poll(() => widget.getValue())
              .toBe(
                'blake3:2222222222222222222222222222222222222222222222222222222222222222 [output]'
              )
          }
        )
      }
    )

    mediaTest(
      'shows an HDR placeholder without fetching the EXR and retains the chosen input',
      async ({ comfyPage }) => {
        await comfyPage.workflow.loadWorkflow('widgets/load_image_widget', {
          nodes: { 10: { widgets_values: ['', 'image'] } }
        })
        const picker = WidgetSelectDropdownFixture.fromTrigger(
          comfyPage.vueNodes
            .getNodeByTitle('Load Image')
            .getByRole('button', { name: 'image', exact: true })
        )
        const rawExrRequests: string[] = []
        await comfyPage.page.route(
          '**/api/view?filename=studio-light.exr*',
          (route) => {
            rawExrRequests.push(route.request().url())
            return route.fulfill({ path: assetPath('test_upload_image.exr') })
          }
        )

        await mediaTest.step(
          'inspect the HDR placeholder without downloading the original',
          async () => {
            await picker.open()
            await expect(
              picker.menu.getByText(HDR_PICKER_INPUT.name, { exact: true })
            ).toBeVisible()
            await expect(
              picker.menu.getByTestId('dropdown-item-media-placeholder')
            ).toHaveCount(1)
            await expect(
              picker.menu.getByRole('img', {
                name: HDR_PICKER_INPUT.name,
                exact: true
              })
            ).toHaveCount(0)
            expect(rawExrRequests).toEqual([])
            await picker.menu
              .getByText(HDR_PICKER_INPUT.name, { exact: true })
              .click()
            await expect(picker.menu).toBeHidden()
            await expect(picker.selection).toHaveText(HDR_PICKER_INPUT.name)
          }
        )

        await mediaTest.step(
          'save and restore the input identity',
          async () => {
            await comfyPage.menu.topbar.saveWorkflow('hdr-picker-preview')
            await comfyPage.workflow.reloadAndWaitForApp()
            await expect(picker.selection).toHaveText(HDR_PICKER_INPUT.name)
            const [loader] =
              await comfyPage.nodeOps.getNodeRefsByType('LoadImage')
            const widget = await loader.getWidgetByName('image')
            await expect
              .poll(() => widget.getValue())
              .toBe(
                'blake3:1111111111111111111111111111111111111111111111111111111111111111'
              )
          }
        )
      }
    )
  }
)
