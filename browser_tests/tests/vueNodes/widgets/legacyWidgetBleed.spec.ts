import {
  comfyPageFixture as test,
  comfyExpect as expect,
} from '@e2e/fixtures/ComfyPage'
import {
  bleedProbeMarkerReach,
  openBleedProbe,
  readBleedProbeMouseCalls,
} from '@e2e/fixtures/utils/legacyBleedProbe'
import { requireBoundingBox } from '@e2e/fixtures/utils/locatorBox'
import { magentaPixel, screenPixelAt } from '@e2e/fixtures/utils/screenPixel'

import { LEGACY_CANVAS_BLEED } from '@/renderer/extensions/vueNodes/widgets/utils/legacyWidgetCanvasGeometry'

test.describe(
  'Legacy widget drawing past its row',
  { tag: ['@vue-nodes', '@widget'] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.nodeOps.clearGraph()
    })

    test('shows a marker drawn past the corner of its row, under the widget below', async ({
      comfyPage,
    }) => {
      const { markerRow, below } = await openBleedProbe(comfyPage)

      await test.step('paints the marker outside the row', async () => {
        await expect
          .poll(async () => {
            const { x, y } = await requireBoundingBox(markerRow)
            return screenPixelAt(comfyPage.page, { x: x - 2, y: y - 2 })
          })
          .toEqual(magentaPixel)
      })

      await test.step('the widget below covers the bleed', async () => {
        const rowBox = await requireBoundingBox(markerRow)
        const belowBox = await requireBoundingBox(below)
        const insideBelow = { x: belowBox.x + 8, y: belowBox.y + 2 }
        expect(
          insideBelow.y,
          'sample inside the widget below lies within the bleed',
        ).toBeLessThan(rowBox.y + rowBox.height + LEGACY_CANVAS_BLEED)
        expect(
          insideBelow.x,
          'sample inside the widget below lies under the marker',
        ).toBeLessThan(rowBox.x + bleedProbeMarkerReach)
        expect(await screenPixelAt(comfyPage.page, insideBelow)).not.toEqual(
          magentaPixel,
        )
      })
    })

    test('a click inside the row reaches the widget', async ({ comfyPage }) => {
      const { nodeId, markerRow } = await openBleedProbe(comfyPage)
      const rowBox = await requireBoundingBox(markerRow)

      await comfyPage.page.mouse.click(
        rowBox.x + rowBox.width / 2,
        rowBox.y + rowBox.height / 2,
      )

      await expect
        .poll(() => readBleedProbeMouseCalls(comfyPage.page, nodeId))
        .toBeGreaterThan(0)
    })

    test('a click just above the row reaches the widget above', async ({
      comfyPage,
    }) => {
      const { nodeId, markerRow, neighbor } = await openBleedProbe(comfyPage)
      const rowBox = await requireBoundingBox(markerRow)
      const neighborBox = await requireBoundingBox(neighbor)
      const point = {
        x: neighborBox.x + neighborBox.width - 16,
        y: neighborBox.y + neighborBox.height - 1,
      }
      expect(point.y, 'click point is above the row').toBeLessThan(rowBox.y)
      expect(
        rowBox.y - point.y,
        'click point is within the bleed above the row',
      ).toBeLessThanOrEqual(LEGACY_CANVAS_BLEED)

      await comfyPage.page.mouse.click(point.x, point.y)

      await expect(neighbor).toBeFocused()
      expect(await readBleedProbeMouseCalls(comfyPage.page, nodeId)).toBe(0)
    })

    test('a click just below the row reaches the widget below', async ({
      comfyPage,
    }) => {
      const { nodeId, markerRow, below } = await openBleedProbe(comfyPage)
      const rowBox = await requireBoundingBox(markerRow)
      const belowBox = await requireBoundingBox(below)
      const point = {
        x: belowBox.x + belowBox.width - 16,
        y: belowBox.y + 1,
      }
      expect(
        point.y,
        'click point is within the bleed below the row',
      ).toBeLessThan(rowBox.y + rowBox.height + LEGACY_CANVAS_BLEED)

      await comfyPage.page.mouse.click(point.x, point.y)

      await expect(below).toBeFocused()
      expect(await readBleedProbeMouseCalls(comfyPage.page, nodeId)).toBe(0)
    })
  },
)
