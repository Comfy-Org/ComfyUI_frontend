import { SELECTION_BOUNDS_PADDING } from '@/base/common/selectionBounds'
import type { LGraphCanvas, Rectangle } from '@/lib/litegraph/src/litegraph'
import { createBounds } from '@/lib/litegraph/src/litegraph'
import { useApp } from '@/scripts/appInstance'
import type { ComfyExtension } from '@/types/comfy'

function drawSelectionBorder(
  ctx: CanvasRenderingContext2D,
  canvas: LGraphCanvas,
) {
  const selectedItems = canvas.selectedItems

  if (selectedItems.size <= 1) return

  const bounds = createBounds(selectedItems, SELECTION_BOUNDS_PADDING)
  if (!bounds) return

  const [x, y, width, height] = bounds

  ctx.save()

  const borderWidth = 2 / canvas.ds.scale
  ctx.lineWidth = borderWidth
  ctx.strokeStyle =
    getComputedStyle(document.documentElement)
      .getPropertyValue('--border')
      .trim() || '#ffffff66'

  const dashSize = 5 / canvas.ds.scale
  ctx.setLineDash([dashSize, dashSize])

  ctx.beginPath()
  ctx.roundRect(x, y, width, height, 8 / canvas.ds.scale)
  ctx.stroke()

  ctx.restore()
}

export const selectionBorderExtension: ComfyExtension = {
  name: 'Comfy.SelectionBorder',

  async init() {
    const originalDrawForeground = useApp().canvas.onDrawForeground

    useApp().canvas.onDrawForeground = function (
      ctx: CanvasRenderingContext2D,
      visibleArea: Rectangle,
    ) {
      originalDrawForeground?.call(this, ctx, visibleArea)

      drawSelectionBorder(ctx, useApp().canvas)
    }
  },
}
