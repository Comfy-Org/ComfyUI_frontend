export interface CanvasBannerInsets {
  left: number
  right: number
  bottom: number
}

interface CanvasBannerObstacles {
  panel: DOMRectReadOnly
  bannerHeight: number
  minimap?: DOMRectReadOnly
  toastStack?: DOMRectReadOnly
}

const SIDE_INSET = 8
const BOTTOM_INSET = 32
const GAP = 8
const MIN_CENTERED_WIDTH = 360
const MIN_BANNER_WIDTH = 240

function isRendered(
  rect: DOMRectReadOnly | undefined,
): rect is DOMRectReadOnly {
  return rect !== undefined && rect.width > 0 && rect.height > 0
}

function minimapReserve(
  panel: DOMRectReadOnly,
  minimap: DOMRectReadOnly | undefined,
): number {
  if (!isRendered(minimap)) return SIDE_INSET
  if (minimap.left >= panel.right || minimap.right <= panel.left)
    return SIDE_INSET
  return Math.max(SIDE_INSET, panel.right - minimap.left + GAP)
}

function toastClearance(
  panel: DOMRectReadOnly,
  toastStack: DOMRectReadOnly | undefined,
  bannerHeight: number,
): number {
  if (
    !isRendered(toastStack) ||
    toastStack.top - GAP - bannerHeight < panel.top
  )
    return BOTTOM_INSET
  return Math.max(BOTTOM_INSET, panel.bottom - toastStack.top + GAP)
}

/** Insets inside the graph canvas panel that keep a bottom canvas banner clear of the minimap and the bottom toast stack. */
export function canvasBannerInsets({
  panel,
  bannerHeight,
  minimap,
  toastStack,
}: CanvasBannerObstacles): CanvasBannerInsets {
  const bottom = toastClearance(panel, toastStack, bannerHeight)
  const reserve = minimapReserve(panel, minimap)
  if (panel.width - 2 * reserve >= MIN_CENTERED_WIDTH)
    return { left: reserve, right: reserve, bottom }
  if (panel.width - reserve - SIDE_INSET >= MIN_BANNER_WIDTH)
    return { left: SIDE_INSET, right: reserve, bottom }
  return { left: SIDE_INSET, right: SIDE_INSET, bottom }
}
