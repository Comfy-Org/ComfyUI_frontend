import {
  comfyPageFixture as test,
  comfyExpect as expect
} from '@e2e/fixtures/ComfyPage'
import { TestIds } from '@e2e/fixtures/selectors'
import {
  addLegacyBleedProbe,
  classicBleedProbeGeometry,
  readBleedProbeMouseCalls
} from '@e2e/fixtures/utils/legacyBleedProbe'
import {
  isMagenta,
  magentaPixel,
  screenPixelAt
} from '@e2e/fixtures/utils/screenPixel'

test.describe(
  'Legacy widget drawing past its row',
  { tag: ['@vue-nodes', '@widget'] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.nodeOps.clearGraph()
    })

    test('shows a marker drawn across the widget corner while the widget above keeps its clicks', async ({
      comfyPage
    }, testInfo) => {
      const nodeId = await addLegacyBleedProbe(comfyPage.page)
      const node = comfyPage.vueNodes.getNodeLocator(nodeId)
      const canvas = node.getByTestId(TestIds.widgets.legacyCanvas)
      const hitArea = node.getByTestId(TestIds.widgets.legacyHitArea)
      const neighbour = node.getByRole('textbox', { name: 'neighbour' })
      await expect(hitArea).toBeVisible()
      await expect(neighbour).toBeVisible()

      await test.step('paints the marker outside the widget rect', async () => {
        const widgetBox = (await hitArea.boundingBox())!
        await expect
          .poll(() =>
            screenPixelAt(comfyPage.page, {
              x: widgetBox.x - 2,
              y: widgetBox.y - 2
            })
          )
          .toEqual(magentaPixel)
      })

      await test.step('capture the bleed region on Nodes 2.0', async () => {
        const nodeBox = (await node.boundingBox())!
        await testInfo.attach('nodes-2.0-legacy-widget-bleed', {
          body: await comfyPage.page.screenshot({
            clip: {
              x: nodeBox.x - 16,
              y: nodeBox.y - 16,
              width: nodeBox.width + 32,
              height: nodeBox.height + 32
            }
          }),
          contentType: 'image/png'
        })
      })

      await test.step('a click on the widget above inside the bleed reaches that widget', async () => {
        const neighbourBox = (await neighbour.boundingBox())!
        const widgetBox = (await hitArea.boundingBox())!
        const canvasBox = (await canvas.boundingBox())!
        const point = {
          x: neighbourBox.x + neighbourBox.width - 16,
          y: neighbourBox.y + neighbourBox.height - 1
        }
        expect(
          point.y,
          'click point is below the top of the bleed canvas'
        ).toBeGreaterThan(canvasBox.y)
        expect(
          point.y,
          'click point is above the legacy widget rect'
        ).toBeLessThan(widgetBox.y)

        await comfyPage.page.mouse.click(point.x, point.y)

        await expect(neighbour).toBeFocused()
        expect(await readBleedProbeMouseCalls(comfyPage.page, nodeId)).toBe(0)
      })
    })

    test('paints the bleed under the widget below and leaves its clicks to it', async ({
      comfyPage
    }, testInfo) => {
      const nodeId = await addLegacyBleedProbe(comfyPage.page)
      const node = comfyPage.vueNodes.getNodeLocator(nodeId)
      const canvas = node.getByTestId(TestIds.widgets.legacyCanvas)
      const hitArea = node.getByTestId(TestIds.widgets.legacyHitArea)
      const below = node.getByRole('textbox', { name: 'below' })
      await expect(hitArea).toBeVisible()
      await expect(below).toBeVisible()
      const widgetBox = (await hitArea.boundingBox())!
      await expect
        .poll(() =>
          screenPixelAt(comfyPage.page, {
            x: widgetBox.x - 2,
            y: widgetBox.y - 2
          })
        )
        .toEqual(magentaPixel)
      const belowBox = (await below.boundingBox())!
      const canvasBox = (await canvas.boundingBox())!
      const bleedBottom = canvasBox.y + canvasBox.height
      const insideBelow = { x: belowBox.x + 8, y: belowBox.y + 2 }
      const gapAboveBelow = { x: belowBox.x + 8, y: belowBox.y - 2 }

      await test.step('the widget below covers the bleed', async () => {
        expect(
          insideBelow.y,
          'sample inside the widget below lies within the bleed canvas'
        ).toBeLessThan(bleedBottom)
        expect(await screenPixelAt(comfyPage.page, insideBelow)).not.toEqual(
          magentaPixel
        )
      })

      await test.step('record the bleed above the widget below', async () => {
        const pixel = await screenPixelAt(comfyPage.page, gapAboveBelow)
        testInfo.annotations.push({
          type: 'nodes-2.0-gap-above-below',
          description: JSON.stringify({ pixel, magenta: isMagenta(pixel) })
        })
      })

      await test.step('capture the bleed below on Nodes 2.0', async () => {
        const nodeBox = (await node.boundingBox())!
        await testInfo.attach('nodes-2.0-legacy-widget-bleed-below', {
          body: await comfyPage.page.screenshot({
            clip: {
              x: nodeBox.x - 16,
              y: nodeBox.y - 16,
              width: nodeBox.width + 32,
              height: nodeBox.height + 32
            }
          }),
          contentType: 'image/png'
        })
      })

      await test.step('a click on the widget below inside the bleed reaches that widget', async () => {
        const point = {
          x: belowBox.x + belowBox.width - 16,
          y: belowBox.y + 1
        }
        expect(
          point.y,
          'click point lies within the bleed canvas'
        ).toBeLessThan(bleedBottom)

        await comfyPage.page.mouse.click(point.x, point.y)

        await expect(below).toBeFocused()
        expect(await readBleedProbeMouseCalls(comfyPage.page, nodeId)).toBe(0)
      })
    })
  }
)

test.describe(
  'Legacy widget drawing past its row on the classic canvas',
  { tag: ['@canvas', '@widget'] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.nodeOps.clearGraph()
    })

    test('records whether the widget below overdraws the bleed', async ({
      comfyPage
    }, testInfo) => {
      const nodeId = await addLegacyBleedProbe(comfyPage.page)
      await comfyPage.page.evaluate(() => {
        window.app!.canvas.ds.offset = [0, 0]
        window.app!.canvas.ds.scale = 1
        window.app!.canvas.setDirty(true, true)
      })
      await comfyPage.nextFrame()
      const { region, belowControl, gapAboveBelow } =
        await classicBleedProbeGeometry(comfyPage.page, nodeId)

      const screenshot = await comfyPage.page.screenshot({ clip: region })
      await testInfo.attach('classic-legacy-widget-bleed', {
        body: screenshot,
        contentType: 'image/png'
      })
      const belowControlPixel = await screenPixelAt(
        comfyPage.page,
        belowControl
      )
      const gapPixel = await screenPixelAt(comfyPage.page, gapAboveBelow)
      testInfo.annotations.push(
        {
          type: 'classic-below-control',
          description: JSON.stringify({
            pixel: belowControlPixel,
            overdrawnByWidgetBelow: !isMagenta(belowControlPixel)
          })
        },
        {
          type: 'classic-gap-above-below',
          description: JSON.stringify({
            pixel: gapPixel,
            magenta: isMagenta(gapPixel)
          })
        }
      )

      expect(screenshot.byteLength).toBeGreaterThan(0)
    })
  }
)
