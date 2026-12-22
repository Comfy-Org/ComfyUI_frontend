import type { ReadOnlyRect } from '@comfyorg/shared-frontend-utils/geometry'

const CHROME_INSET = { top: 88, right: 16, bottom: 72, left: 16 }
const VIEW_ZOOM = 0.75

export interface ScreenRect {
  x: number
  y: number
  width: number
  height: number
}

interface CanvasView {
  offset: readonly [number, number]
  scale: number
}

export function toScreenRect(
  { offset, scale }: CanvasView,
  [x, y, width, height]: ReadOnlyRect,
): ScreenRect {
  return {
    x: (x + offset[0]) * scale,
    y: (y + offset[1]) * scale,
    width: width * scale,
    height: height * scale,
  }
}

export function insideChrome([x, y, width, height]: ReadOnlyRect): ScreenRect {
  return {
    x: x + CHROME_INSET.left,
    y: y + CHROME_INSET.top,
    width: Math.max(0, width - CHROME_INSET.left - CHROME_INSET.right),
    height: Math.max(0, height - CHROME_INSET.top - CHROME_INSET.bottom),
  }
}

/** True once a third of the node, or a third of the view for a larger node, is on screen. */
export function isInView(rect: ScreenRect, view: ScreenRect): boolean {
  const overlapX =
    Math.min(rect.x + rect.width, view.x + view.width) -
    Math.max(rect.x, view.x)
  const overlapY =
    Math.min(rect.y + rect.height, view.y + view.height) -
    Math.max(rect.y, view.y)
  if (overlapX <= 0 || overlapY <= 0) return false
  const smallerArea = Math.min(
    rect.width * rect.height,
    view.width * view.height,
  )
  return overlapX * overlapY >= smallerArea / 3
}

export function distanceToTopLeft(rect: ScreenRect, view: ScreenRect): number {
  return Math.hypot(rect.x - view.x, rect.y - view.y)
}

/** Framing that fits `bounds` in the view without zooming in past 100%. */
export function framingFor(
  [x, y, width, height]: ReadOnlyRect,
  viewport: ReadOnlyRect,
): { bounds: ReadOnlyRect; zoom: number; viewport: ReadOnlyRect } {
  const paddedWidth = Math.max(width, viewport[2] * VIEW_ZOOM)
  const paddedHeight = Math.max(height, viewport[3] * VIEW_ZOOM)
  return {
    bounds: [
      x - (paddedWidth - width) / 2,
      y - (paddedHeight - height) / 2,
      paddedWidth,
      paddedHeight,
    ],
    zoom: VIEW_ZOOM,
    viewport,
  }
}
