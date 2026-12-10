import type { Locator } from '@playwright/test'

import {
  comfyPageFixture as test,
  comfyExpect as expect
} from '@e2e/fixtures/ComfyPage'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { TestIds } from '@e2e/fixtures/selectors'
import {
  addLegacyBleedProbe,
  classicBleedProbeGeometry,
  legacyCanvasBleed,
  readBleedProbeMouseCalls
} from '@e2e/fixtures/utils/legacyBleedProbe'
import {
  isMagenta,
  magentaPixel,
  screenPixelAt
} from '@e2e/fixtures/utils/screenPixel'

async function openBleedProbe(comfyPage: ComfyPage) {
  const nodeId = await addLegacyBleedProbe(comfyPage.page)
  const node = comfyPage.vueNodes.getNodeLocator(nodeId)
  const markerRow = node
    .getByTestId(TestIds.widgets.widget)
    .and(comfyPage.page.locator('[data-widget-name="marker"]'))
  const neighbour = node.getByRole('textbox', { name: 'neighbour' })
  const below = node.getByRole('textbox', { name: 'below' })
  await expect(markerRow).toBeVisible()
  await expect(neighbour).toBeVisible()
  await expect(below).toBeVisible()
  return { nodeId, node, markerRow, neighbour, below }
}

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox()
  if (!box) throw new Error('Element has no bounding box')
  return box
}

test.describe(
  'Legacy widget drawing past its row',
  { tag: ['@vue-nodes', '@widget'] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.nodeOps.clearGraph()
    })

    test('shows a marker drawn past the corner of its row, under the widget below', async ({
      comfyPage
    }, testInfo) => {
      const { node, markerRow, below } = await openBleedProbe(comfyPage)
      const rowBox = await boxOf(markerRow)

      await test.step('paints the marker outside the row', async () => {
        await expect
          .poll(() =>
            screenPixelAt(comfyPage.page, {
              x: rowBox.x - 2,
              y: rowBox.y - 2
            })
          )
          .toEqual(magentaPixel)
      })

      await test.step('the widget below covers the bleed', async () => {
        const belowBox = await boxOf(below)
        const insideBelow = { x: belowBox.x + 8, y: belowBox.y + 2 }
        expect(
          insideBelow.y,
          'sample inside the widget below lies within the bleed'
        ).toBeLessThan(rowBox.y + rowBox.height + legacyCanvasBleed)
        expect(await screenPixelAt(comfyPage.page, insideBelow)).not.toEqual(
          magentaPixel
        )
        const gapPixel = await screenPixelAt(comfyPage.page, {
          x: belowBox.x + 8,
          y: belowBox.y - 2
        })
        testInfo.annotations.push({
          type: 'nodes-2.0-gap-above-below',
          description: JSON.stringify({
            pixel: gapPixel,
            magenta: isMagenta(gapPixel)
          })
        })
      })

      const nodeBox = await boxOf(node)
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

    test('a click just above the row reaches the widget above', async ({
      comfyPage
    }) => {
      const { nodeId, markerRow, neighbour } = await openBleedProbe(comfyPage)
      const rowBox = await boxOf(markerRow)
      const neighbourBox = await boxOf(neighbour)
      const point = {
        x: neighbourBox.x + neighbourBox.width - 16,
        y: neighbourBox.y + neighbourBox.height - 1
      }
      expect(point.y, 'click point is above the row').toBeLessThan(rowBox.y)
      expect(
        rowBox.y - point.y,
        'click point is within the bleed above the row'
      ).toBeLessThanOrEqual(legacyCanvasBleed)

      await comfyPage.page.mouse.click(point.x, point.y)

      await expect(neighbour).toBeFocused()
      expect(await readBleedProbeMouseCalls(comfyPage.page, nodeId)).toBe(0)
    })

    test('a click just below the row reaches the widget below', async ({
      comfyPage
    }) => {
      const { nodeId, markerRow, below } = await openBleedProbe(comfyPage)
      const rowBox = await boxOf(markerRow)
      const belowBox = await boxOf(below)
      const point = {
        x: belowBox.x + belowBox.width - 16,
        y: belowBox.y + 1
      }
      expect(
        point.y,
        'click point is within the bleed below the row'
      ).toBeLessThan(rowBox.y + rowBox.height + legacyCanvasBleed)

      await comfyPage.page.mouse.click(point.x, point.y)

      await expect(below).toBeFocused()
      expect(await readBleedProbeMouseCalls(comfyPage.page, nodeId)).toBe(0)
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
