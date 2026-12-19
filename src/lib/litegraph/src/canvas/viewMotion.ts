import type { LGraphCanvas } from '@comfyorg/graph-model/entityRegistry'

const SETTLE_MS = 150

interface ViewState {
  scale: number
  x: number
  y: number
  movedAt: number
  settle?: ReturnType<typeof setTimeout>
}

const views = new WeakMap<LGraphCanvas, ViewState>()

/**
 * Whether the view is panning or zooming: its scale or offset changed within
 * the last {@link SETTLE_MS} ms. When it comes to rest, the canvas is redrawn
 * once, so a still view is always drawn live and exactly.
 */
export function isViewMoving(lgCanvas: LGraphCanvas): boolean {
  const { scale, offset } = lgCanvas.ds
  const now = performance.now()
  const view = views.get(lgCanvas)
  if (!view) {
    views.set(lgCanvas, {
      scale,
      x: offset[0],
      y: offset[1],
      movedAt: -Infinity
    })
    return false
  }
  if (view.scale !== scale || view.x !== offset[0] || view.y !== offset[1]) {
    view.scale = scale
    view.x = offset[0]
    view.y = offset[1]
    view.movedAt = now
    clearTimeout(view.settle)
    view.settle = setTimeout(() => lgCanvas.setDirty(true, true), SETTLE_MS)
  }
  return now - view.movedAt < SETTLE_MS
}
