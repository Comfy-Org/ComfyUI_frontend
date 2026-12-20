import { clamp } from 'es-toolkit'

export type PanelSize = { width: number; height: number }

export type PanelSide = 'top' | 'bottom'

export type ResizeHandle =
  | 'left-corner'
  | 'right-corner'
  | 'left-edge'
  | 'free-edge'

const MIN_PANEL_SIZE: PanelSize = { width: 320, height: 320 }
const VIEWPORT_PADDING = 8

const HANDLE_AXES: Record<ResizeHandle, { x: -1 | 0 | 1; y: boolean }> = {
  'left-corner': { x: -1, y: true },
  'right-corner': { x: 1, y: true },
  'left-edge': { x: -1, y: false },
  'free-edge': { x: 0, y: true },
}

export function resizePanel(
  start: PanelSize,
  pointer: { x: number; y: number },
  {
    handle,
    growsUp,
    max,
  }: { handle: ResizeHandle; growsUp: boolean; max: PanelSize },
): PanelSize {
  const axes = HANDLE_AXES[handle]
  const dy = axes.y ? (growsUp ? -pointer.y : pointer.y) : 0
  return {
    width: clamp(
      start.width + axes.x * pointer.x,
      MIN_PANEL_SIZE.width,
      max.width,
    ),
    height: clamp(start.height + dy, MIN_PANEL_SIZE.height, max.height),
  }
}

export function roomInViewport(
  rect: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>,
  viewport: PanelSize,
  { handle, growsUp }: { handle: ResizeHandle; growsUp: boolean },
): PanelSize {
  const axes = HANDLE_AXES[handle]
  const widthRoom = {
    [-1]: rect.right - VIEWPORT_PADDING,
    0: Infinity,
    1: viewport.width - VIEWPORT_PADDING - rect.left,
  }[axes.x]
  const heightRoom = !axes.y
    ? Infinity
    : growsUp
      ? rect.bottom - VIEWPORT_PADDING
      : viewport.height - VIEWPORT_PADDING - rect.top
  return { width: widthRoom, height: heightRoom }
}

export function atLeastMinimumSize(size: PanelSize): PanelSize {
  return {
    width: Math.max(size.width, MIN_PANEL_SIZE.width),
    height: Math.max(size.height, MIN_PANEL_SIZE.height),
  }
}

export function growsRight(handle: ResizeHandle): boolean {
  return HANDLE_AXES[handle].x === 1
}
