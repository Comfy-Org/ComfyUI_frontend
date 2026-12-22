import type { ReadOnlyRect } from '@comfyorg/shared-frontend-utils/geometry'
import { clamp } from 'es-toolkit'

const CHROME_INSET = { top: 88, right: 16, bottom: 72, left: 16 }
const EDGE_MARGIN = 12

export interface ScreenRect {
  x: number
  y: number
  width: number
  height: number
}

export type EdgeSide = 'left' | 'right' | 'top' | 'bottom'

interface EdgePosition {
  side: EdgeSide
  x: number
  y: number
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

/** The point on the edge of the view that is nearest the target, with room for a pointer centered on it. */
export function pinToEdge(
  view: ScreenRect,
  target: ScreenRect,
  halfPointer: { width: number; height: number },
): EdgePosition {
  const centerX = view.x + view.width / 2
  const centerY = view.y + view.height / 2
  const targetX = target.x + target.width / 2
  const targetY = target.y + target.height / 2
  const isSideways =
    Math.abs(targetX - centerX) * view.height >=
    Math.abs(targetY - centerY) * view.width

  if (isSideways) {
    const y = clampInside(targetY, view.y, view.height, halfPointer.height)
    return targetX > centerX
      ? { side: 'right', x: view.x + view.width - EDGE_MARGIN, y }
      : { side: 'left', x: view.x + EDGE_MARGIN, y }
  }
  const x = clampInside(targetX, view.x, view.width, halfPointer.width)
  return targetY > centerY
    ? { side: 'bottom', x, y: view.y + view.height - EDGE_MARGIN }
    : { side: 'top', x, y: view.y + EDGE_MARGIN }
}

function clampInside(
  value: number,
  start: number,
  length: number,
  margin: number,
): number {
  if (length <= margin * 2) return start + length / 2
  return clamp(value, start + margin, start + length - margin)
}

/** Moves a pinned pointer up past any obstacle it would sit under. */
export function aboveObstacles(
  position: EdgePosition,
  halfPointer: { width: number; height: number },
  obstacles: readonly ScreenRect[],
): EdgePosition {
  const { side, x } = position
  const width = halfPointer.width * 2
  const height = halfPointer.height * 2
  const pinnedX = {
    left: x,
    right: x - width,
    top: x - width / 2,
    bottom: x - width / 2,
  }[side]
  const topOffset = {
    left: height / 2,
    right: height / 2,
    top: 0,
    bottom: height,
  }[side]
  const pointerY = [...obstacles]
    .sort((a, b) => b.y - a.y)
    .reduce((y, obstacle) => {
      const overlaps =
        pinnedX < obstacle.x + obstacle.width &&
        pinnedX + width > obstacle.x &&
        y < obstacle.y + obstacle.height &&
        y + height > obstacle.y
      return overlaps ? obstacle.y - height : y
    }, position.y - topOffset)
  return { side, x, y: pointerY + topOffset }
}
