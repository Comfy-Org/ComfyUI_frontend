import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { ExecutionHelper } from '@e2e/fixtures/helpers/ExecutionHelper'
import { fitToViewInstant } from '@e2e/fixtures/utils/fitToView'
import { imagePixel, isInverted } from '@e2e/fixtures/utils/imagePixel'
import {
  getPromotedWidgetNames,
  getPromotedWidgetCountByName,
} from '@e2e/fixtures/utils/promotedWidgets'
import { expectRegionScreenshot } from '@e2e/fixtures/utils/screenshotRegion'
import { VueNodeFixture } from '@e2e/fixtures/utils/vueNodeFixtures'
import { webSocketFixture } from '@e2e/fixtures/ws'
import { expect, mergeTests } from '@playwright/test'
import type { Locator } from '@playwright/test'
const wstest = mergeTests(test, webSocketFixture)

test.describe('Vue Nodes Image Preview', { tag: '@vue-nodes' }, () => {
  async function loadImageOnNode(comfyPage: ComfyPage) {
    await comfyPage.nodeOps.clearGraph()
    await comfyPage.searchBoxV2.addNode('Load Image')

    const loadImageNode = (
      await comfyPage.nodeOps.getNodeRefsByType('LoadImage')
    )[0]
    const { x, y } = await loadImageNode.getPosition()

    await comfyPage.dragDrop.dragAndDropFile('image64x64.webp', {
      dropPosition: { x, y },
      waitForUpload: true,
    })

    const node = await comfyPage.vueNodes.getFixtureByTitle('Load Image')
    await node.waitForImageLoaded('image64x64.webp')
    await expect(node.imagePreview).toContainText('64 x 64')

    return node
  }

  test('restores an image preview with Undo and removes it again with Redo', async ({
    comfyPage,
  }) => {
    const node = await loadImageOnNode(comfyPage)
    await node.title.click()
    await comfyPage.keyboard.delete()
    await expect(comfyPage.vueNodes.nodes).toHaveCount(0)

    await comfyPage.keyboard.undo()
    await node.waitForImageLoaded('image64x64.webp')
    await expect(node.imagePreview).toContainText('64 x 64')
    await node.title.click()

    await comfyPage.keyboard.redo()
    await expect(comfyPage.vueNodes.nodes).toHaveCount(0)
  })

  test('opens mask editor from image preview button', async ({ comfyPage }) => {
    const { imagePreview } = await loadImageOnNode(comfyPage)

    await imagePreview.getByRole('region').hover()
    await comfyPage.page.getByLabel('Edit or mask image').click()

    await expect(
      comfyPage.page.getByRole('heading', { name: 'Mask Editor' }),
    ).toBeVisible()
  })

  test('hides mask and download buttons when image is missing', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('missing/missing_media_single')

    const { imagePreview } =
      await comfyPage.vueNodes.getFixtureByTitle('Load Image')

    await expect(imagePreview).toBeVisible()
    await expect(imagePreview.getByTestId('error-loading-image')).toBeVisible()

    await imagePreview.getByRole('region').hover()

    await expect(imagePreview.getByLabel('Edit or mask image')).toHaveCount(0)
    await expect(imagePreview.getByLabel('Download image')).toHaveCount(0)
  })

  test('shows image context menu options', async ({ comfyPage }) => {
    const node = await loadImageOnNode(comfyPage)

    const contextMenu = await comfyPage.contextMenu.openForVueNode(node.header)
    await contextMenu.assertHasItems([
      'Open Image',
      'Copy Image',
      'Save Image',
      'Open in Mask Editor',
    ])
  })

  test(
    'renders promoted image previews for each subgraph node',
    { tag: '@screenshot' },
    async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow(
        'subgraphs/subgraph-with-multiple-promoted-previews',
      )

      const firstSubgraphNode = comfyPage.vueNodes.getNodeLocator('7')
      const secondSubgraphNode = comfyPage.vueNodes.getNodeLocator('8')

      await expect(firstSubgraphNode).toBeVisible()
      await expect(secondSubgraphNode).toBeVisible()

      await expect
        .poll(() => getPromotedWidgetNames(comfyPage, '7'))
        .toEqual(['$$canvas-image-preview', '$$canvas-image-preview'])
      await expect
        .poll(() => getPromotedWidgetNames(comfyPage, '8'))
        .toEqual(['$$canvas-image-preview'])

      await expect
        .poll(() =>
          getPromotedWidgetCountByName(
            comfyPage,
            '7',
            '$$canvas-image-preview',
          ),
        )
        .toBe(2)
      await expect
        .poll(() =>
          getPromotedWidgetCountByName(
            comfyPage,
            '8',
            '$$canvas-image-preview',
          ),
        )
        .toBe(1)

      await expect(firstSubgraphNode.locator('.lg-node-widgets')).toHaveCount(0)
      await expect(secondSubgraphNode.locator('.lg-node-widgets')).toHaveCount(
        0,
      )

      await comfyPage.command.executeCommand('Comfy.Canvas.FitView')
      await comfyPage.command.executeCommand('Comfy.QueuePrompt')

      const firstPreviewImages = firstSubgraphNode.locator('.image-preview img')
      const secondPreviewImages =
        secondSubgraphNode.locator('.image-preview img')

      await expect(firstPreviewImages).toHaveCount(2, { timeout: 30_000 })
      await expect(secondPreviewImages).toHaveCount(1, { timeout: 30_000 })

      await expect(firstPreviewImages.first()).toBeVisible({ timeout: 30_000 })
      await expect(firstPreviewImages.nth(1)).toBeVisible({ timeout: 30_000 })
      await expect(secondPreviewImages.first()).toBeVisible({ timeout: 30_000 })

      await comfyPage.settings.setSetting('Comfy.Minimap.Visible', false)
      await fitToViewInstant(comfyPage, { zoom: 0.6 })
      await expectRegionScreenshot(
        comfyPage.page,
        [firstSubgraphNode, secondSubgraphNode],
        'vue-node-multiple-promoted-previews.png',
      )
    },
  )

  wstest(
    'Displays previews inside subgraphs received while workflow inactive',
    async ({ comfyPage, getWebSocket }) => {
      const execution = new ExecutionHelper(comfyPage, await getWebSocket())
      const previewLocator = comfyPage.vueNodes.getNodeByTitle('Preview Image')
      const previewImage = new VueNodeFixture(previewLocator)
      const subgraphLocator = comfyPage.vueNodes.getNodeByTitle('New Subgraph')
      const subgraphNode = new VueNodeFixture(subgraphLocator)

      await test.step('Add node', async () => {
        await comfyPage.command.executeCommand('Comfy.NewBlankWorkflow')

        await comfyPage.searchBoxV2.addNode('Preview Image')
        await expect(previewImage.root).toBeVisible()
      })

      await test.step('Create subgraph', async () => {
        await previewImage.title.click()
        await comfyPage.page.keyboard.press('Control+Shift+e')
        await expect(subgraphNode.root).toBeVisible()
      })

      await test.step('Inject Previews from different tab', async () => {
        const jobId = await execution.run()
        await comfyPage.menu.topbar.getTab(0).click()
        await expect(comfyPage.vueNodes.nodes).toHaveCount(7)

        const images = [{ filename: 'example.png', type: 'input' }]
        execution.executed(jobId, '2:1', { images })
        await comfyPage.nextFrame()

        await comfyPage.menu.topbar.getTab(1).click()
      })

      await expect(subgraphNode.imagePreview.locator('img')).toHaveCount(1)
    },
  )
})

async function countColumns(locator: Locator) {
  return await locator.locator('img').evaluateAll((images) => {
    const yOffsets = images.map((image) => image.getBoundingClientRect().y)
    return yOffsets.filter((yOffset) => yOffset === yOffsets[0]).length
  })
}

test.describe('Vue Nodes Batch Image Preview', { tag: '@vue-nodes' }, () => {
  wstest(
    'Image previews tile to fit node',
    async ({ comfyMouse, comfyPage, getWebSocket }) => {
      const execution = new ExecutionHelper(comfyPage, await getWebSocket())

      await test.step('Add node', async () => {
        await comfyPage.command.executeCommand('Comfy.NewBlankWorkflow')

        await comfyPage.searchBoxV2.addNode('Preview Image')
        const previewImage = comfyPage.vueNodes.getNodeByTitle('Preview Image')
        await expect(previewImage).toBeVisible()
      })

      const node = await comfyPage.vueNodes.getFixtureByTitle('Preview Image')

      await test.step('Inject multiple previews', async () => {
        const file = { filename: 'example.png', type: 'input' }
        const images = Array.from({ length: 100 }, () => file)
        const jobId = await execution.run()
        execution.executed(jobId, '1', { images })
        await expect(node.imageGrid.locator('img')).toHaveCount(100)
      })

      const { bottomRight } = node.resize
      await expect.poll(() => countColumns(node.imageGrid)).toBeGreaterThan(1)
      const initialColumns = await countColumns(node.imageGrid)
      await comfyMouse.dragElementBy(bottomRight, { x: 200 })
      await expect
        .poll(() => countColumns(node.imageGrid))
        .toBeGreaterThan(initialColumns)
      await comfyMouse.dragElementBy(bottomRight, { x: -200, y: 200 })
      await expect
        .poll(() => countColumns(node.imageGrid))
        .toBeLessThan(initialColumns)
    },
  )

  wstest(
    'requests lightweight thumbnail URLs for grid cells',
    async ({ comfyPage, getWebSocket }) => {
      const execution = new ExecutionHelper(comfyPage, await getWebSocket())

      await test.step('Add node', async () => {
        await comfyPage.command.executeCommand('Comfy.NewBlankWorkflow')

        await comfyPage.searchBoxV2.addNode('Preview Image')
        const previewImage = comfyPage.vueNodes.getNodeByTitle('Preview Image')
        await expect(previewImage).toBeVisible()
      })

      const node = await comfyPage.vueNodes.getFixtureByTitle('Preview Image')
      const gridImages = node.imageGrid.locator('img')

      await test.step('Inject a multi-image grid', async () => {
        const images = Array.from({ length: 4 }, (_, index) => ({
          filename: `grid-${index}.png`,
          subfolder: '',
          type: 'output',
        }))
        const jobId = await execution.run()
        execution.executed(jobId, '1', { images })
        await expect(gridImages).toHaveCount(4)
      })

      await expect
        .poll(() =>
          gridImages.evaluateAll((images: HTMLImageElement[]) =>
            images.map((image) => {
              const { searchParams } = new URL(image.src)
              return {
                filename: searchParams.get('filename'),
                preview: searchParams.get('preview'),
              }
            }),
          ),
        )
        .toEqual(
          ['grid-0.png', 'grid-1.png', 'grid-2.png', 'grid-3.png'].map(
            (filename) => ({ filename, preview: 'webp;75' }),
          ),
        )
    },
  )
})

test.describe(
  'Vue Nodes Image Preview — before running',
  { tag: ['@vue-nodes', '@widget'] },
  () => {
    test('Preview Image shows an unrun filter’s result, then the executed one', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow(
        'widgets/preview_image_through_filter',
      )
      const loadedImage = comfyPage.vueNodes.getNodeLocator('1').locator('img')
      const preview = comfyPage.vueNodes.getNodeLocator('3').locator('img')
      const expectInvertedPreview = () =>
        expect
          .poll(
            async () =>
              isInverted(
                await imagePixel(loadedImage, 0.5, 0.5),
                await imagePixel(preview, 0.5, 0.5),
              ),
            {
              message:
                'Preview Image shows Load Image with its colours inverted',
            },
          )
          .toBe(true)

      await test.step('Open the workflow without running it', async () => {
        await expectInvertedPreview()
      })

      await test.step('Mute Invert Image Colors with Ctrl+M', async () => {
        await comfyPage.vueNodes.selectNode('2')
        await comfyPage.page.keyboard.press('Control+m')
        await expect(
          preview,
          'a muted node passes nothing through',
        ).toHaveCount(0)
      })

      await test.step('Unmute Invert Image Colors with Ctrl+M', async () => {
        await comfyPage.page.keyboard.press('Control+m')
        await expectInvertedPreview()
      })

      await test.step('Run the workflow', async () => {
        await comfyPage.runButton.click()
        await expect(
          preview,
          'the executed image replaces the live preview',
        ).toHaveAttribute('src', /\/view\?.*type=temp/, { timeout: 30_000 })
        await expectInvertedPreview()
      })
    })

    test('Preview Image follows an If/Else Switch driven by Contains Text', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow(
        'widgets/preview_image_through_text_switch',
      )
      const loadedImage = comfyPage.vueNodes.getNodeLocator('1').locator('img')
      const preview = comfyPage.vueNodes.getNodeLocator('3').locator('img')
      const substring = comfyPage.vueNodes
        .getNodeLocator('5')
        .getByRole('textbox', { name: 'substring' })
      const text = comfyPage.vueNodes.getNodeLocator('5').getByRole('textbox', {
        name: 'string',
        exact: true,
      })

      const expectInverted = () =>
        expect
          .poll(
            async () =>
              isInverted(
                await imagePixel(loadedImage, 0.5, 0.5),
                await imagePixel(preview, 0.5, 0.5),
              ),
            { message: 'the Switch passes on Invert Image Colors' },
          )
          .toBe(true)

      await test.step('Open the workflow and see the inverted image', async () => {
        await expectInverted()
      })

      await test.step('Search for dog and see the original image', async () => {
        await substring.fill('dog')
        await expect
          .poll(() => imagePixel(preview, 0.5, 0.5), {
            message: 'the Switch passes on Load Image',
          })
          .toEqual(await imagePixel(loadedImage, 0.5, 0.5))
      })

      await test.step('Add dog to the text and see the inverted image again', async () => {
        await text.fill('a cat and a dog on a mat')
        await expectInverted()
      })
    })

    test('Preview Image shows an unrun rotation of the loaded image', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow(
        'widgets/preview_image_through_rotate',
      )
      const loadedImage = comfyPage.vueNodes.getNodeLocator('1').locator('img')
      const preview = comfyPage.vueNodes.getNodeLocator('3').locator('img')
      const naturalSize = (image: Locator) =>
        image.evaluate(async (el: HTMLImageElement) => {
          await el.decode()
          return [el.naturalWidth, el.naturalHeight]
        })

      await expect(preview, 'the rotated image renders').toBeVisible()
      const [width, height] = await naturalSize(loadedImage)
      await expect
        .poll(() => naturalSize(preview), {
          message: 'a quarter turn swaps width and height',
        })
        .toEqual([height, width])
      await expect
        .poll(async () => imagePixel(preview, 0, 0), {
          message: 'the top-left of the preview is the loaded bottom-left',
        })
        .toEqual(await imagePixel(loadedImage, 0, (height - 0.5) / height))
    })

    test('Preview Image shows an unrun crop of a filtered image as the crop changes', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow(
        'widgets/preview_image_through_crop',
      )
      await fitToViewInstant(comfyPage, { zoom: 0.85 })
      const loadedImage = comfyPage.vueNodes.getNodeLocator('1').locator('img')
      const crop = comfyPage.vueNodes.getNodeLocator('3')
      const preview = comfyPage.vueNodes.getNodeLocator('4').locator('img')
      const naturalSize = (image: Locator) =>
        image.evaluate(async (el: HTMLImageElement) => {
          await el.decode()
          return [el.naturalWidth, el.naturalHeight]
        })
      const loadedPixel = async (x: number, y: number) => {
        const [width, height] = await naturalSize(loadedImage)
        return imagePixel(loadedImage, (x + 0.5) / width, (y + 0.5) / height)
      }
      const expectCroppedPreview = (region: {
        x: number
        y: number
        width: number
        height: number
      }) =>
        expect
          .poll(
            async () => {
              const [width, height] = await naturalSize(preview)
              const topLeft = await imagePixel(
                preview,
                0.5 / width,
                0.5 / height,
              )
              return {
                size: [width, height],
                inverted: isInverted(
                  await loadedPixel(region.x, region.y),
                  topLeft,
                ),
              }
            },
            {
              message: `Preview Image shows the inverted ${region.width}×${region.height} region at ${region.x},${region.y}`,
            },
          )
          .toEqual({ size: [region.width, region.height], inverted: true })
      const setCropField = async (field: 'x' | 'width', value: number) => {
        const input = crop.getByTestId(`bounding-box-${field}`).locator('input')
        await input.fill(String(value))
        await input.press('Enter')
      }

      await test.step('Open the workflow without running it', async () => {
        await expectCroppedPreview({ x: 40, y: 30, width: 120, height: 80 })
      })

      await test.step('Type a new Width into Crop Image', async () => {
        await setCropField('width', 60)
        await expectCroppedPreview({ x: 40, y: 30, width: 60, height: 80 })
      })

      await test.step('Type a new X into Crop Image', async () => {
        await setCropField('x', 150)
        await expectCroppedPreview({ x: 150, y: 30, width: 60, height: 80 })
      })

      await test.step('Run the workflow', async () => {
        await comfyPage.runButton.click()
        await expect(
          preview,
          'the executed image replaces the live preview',
        ).toHaveAttribute('src', /\/view\?.*type=temp/, { timeout: 30_000 })
        await expectCroppedPreview({ x: 150, y: 30, width: 60, height: 80 })
      })
    })
  },
)
