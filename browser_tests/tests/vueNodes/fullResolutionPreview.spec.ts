import type { Locator } from '@playwright/test'

import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'
import { createLargePng } from '@e2e/fixtures/data/largePng'
import { TestIds } from '@e2e/fixtures/selectors'

const FILENAME = 'full_resolution_toggle.png'

function shownImage(image: Locator) {
  return image.evaluate((img: HTMLImageElement) => ({
    source: img.src.startsWith('blob:') ? 'display copy' : img.src,
    width: img.complete ? img.naturalWidth : 0,
    height: img.complete ? img.naturalHeight : 0
  }))
}

const displayCopy = { source: 'display copy', width: 1024, height: 576 }
const original = {
  source: expect.stringContaining(`filename=${FILENAME}`),
  width: 4096,
  height: 2304
}

test.describe(
  'Full-resolution image preview toggle',
  { tag: ['@node', '@vue-nodes'] },
  () => {
    test('switches a single image between the display copy and the original', async ({
      comfyPage,
      comfyFiles
    }) => {
      comfyFiles.deleteAfterTest({ filename: FILENAME, type: 'input' })
      const upload = await comfyPage.page.request.post(
        `${comfyPage.url}/api/upload/image`,
        {
          multipart: {
            image: {
              name: FILENAME,
              mimeType: 'image/png',
              buffer: createLargePng(4096, 2304)
            },
            overwrite: 'true',
            type: 'input'
          }
        }
      )
      expect(upload.ok()).toBe(true)
      await comfyPage.workflow.loadWorkflow('nodes/load_image_with_ksampler', {
        nodes: {
          1: { pos: [90, 150], widgets_values: [FILENAME, 'image'] },
          2: { pos: [540, 150] }
        }
      })
      const node = comfyPage.vueNodes.getNodeByTitle('Load Image')
      const image = node.getByTestId(TestIds.node.mainImage)
      const sampler = await comfyPage.vueNodes.getFixtureByTitle('KSampler')
      await comfyPage.canvasOps.setScale(1)

      await test.step('Shows the downscaled display copy with two expanded nodes in view', async () => {
        await expect(sampler.header).toBeInViewport()
        await expect
          .poll(() => shownImage(image), { timeout: 15_000 })
          .toEqual(displayCopy)
        expect(await comfyPage.workflow.isCurrentWorkflowModified()).toBe(false)
      })

      await test.step('Zooming in until the other node leaves view shows the original without saving a pin', async () => {
        await comfyPage.canvasOps.setScale(3)
        await expect(sampler.header).not.toBeInViewport()
        await expect.poll(() => shownImage(image)).toEqual(original)
        const workflow = await comfyPage.workflow.getExportedWorkflow()
        expect(
          workflow.nodes.find(({ id }) => id === 1)?.flags
        ).not.toHaveProperty('fullResolutionPreview')
        await comfyPage.canvasOps.setScale(1)
        await expect(sampler.header).toBeInViewport()
        await expect.poll(() => shownImage(image)).toEqual(displayCopy)
      })

      await test.step('Automatically shows the original when the other visible node is collapsed', async () => {
        await sampler.toggleCollapse()
        await expect.poll(() => shownImage(image)).toEqual(original)
        await sampler.toggleCollapse()
        await expect.poll(() => shownImage(image)).toEqual(displayCopy)
      })

      await test.step('Always Show Full Resolution pins the original', async () => {
        await comfyPage.contextMenu.openForVueNode(node)
        await comfyPage.contextMenu.clickMenuItemExact(
          'Always Show Full Resolution'
        )
        await expect.poll(() => shownImage(image)).toEqual(original)
        expect(await comfyPage.workflow.isCurrentWorkflowModified()).toBe(true)
      })

      await test.step('The choice survives saving and reloading the workflow', async () => {
        const saved = await comfyPage.workflow.getExportedWorkflow()
        await comfyPage.workflow.loadGraphData(saved)
        await expect.poll(() => shownImage(image)).toEqual(original)
      })

      await test.step('Use Automatic Preview returns to the display copy with both nodes in view', async () => {
        await comfyPage.contextMenu.openForVueNode(node)
        await comfyPage.contextMenu.clickMenuItemExact('Use Automatic Preview')
        await expect.poll(() => shownImage(image)).toEqual(displayCopy)
      })

      await test.step('Turning off downscaling globally renders the original without the toggle', async () => {
        await comfyPage.settings.setSetting(
          'Comfy.Node.DownscaleImagePreviews',
          false
        )
        await expect.poll(() => shownImage(image)).toEqual(original)
        await comfyPage.contextMenu.openForVueNode(node)
        await expect(
          comfyPage.contextMenu.menuItem('Always Show Full Resolution')
        ).toBeHidden()
      })
    })

    test('shows the original of an image within the pixel budget beside other nodes', async ({
      comfyPage,
      comfyFiles
    }) => {
      const filename = 'within_pixel_budget.png'
      comfyFiles.deleteAfterTest({ filename, type: 'input' })
      const upload = await comfyPage.page.request.post(
        `${comfyPage.url}/api/upload/image`,
        {
          multipart: {
            image: {
              name: filename,
              mimeType: 'image/png',
              buffer: createLargePng(2048, 1024)
            },
            overwrite: 'true',
            type: 'input'
          }
        }
      )
      expect(upload.ok()).toBe(true)
      await comfyPage.workflow.loadWorkflow('nodes/load_image_with_ksampler', {
        nodes: {
          1: { pos: [90, 150], widgets_values: [filename, 'image'] },
          2: { pos: [540, 150] }
        }
      })
      const image = comfyPage.vueNodes
        .getNodeByTitle('Load Image')
        .getByTestId(TestIds.node.mainImage)
      const sampler = await comfyPage.vueNodes.getFixtureByTitle('KSampler')
      await comfyPage.canvasOps.setScale(1)

      await expect(sampler.header).toBeInViewport()
      await expect
        .poll(() => shownImage(image), { timeout: 15_000 })
        .toEqual({
          source: expect.stringContaining(`filename=${filename}`),
          width: 2048,
          height: 1024
        })
      expect(await comfyPage.workflow.isCurrentWorkflowModified()).toBe(false)
    })
  }
)
