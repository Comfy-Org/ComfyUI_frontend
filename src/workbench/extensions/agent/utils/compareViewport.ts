export interface CompareView {
  /** Zoom relative to the fitted size, 1–8. */
  zoom: number
  x: number
  y: number
}

export interface Size {
  width: number
  height: number
}

const MIN_ZOOM = 1
const MAX_ZOOM = 8

function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))
}

export function fitScale(natural: Size, viewport: Size): number {
  if (natural.width <= 0 || natural.height <= 0) return 1
  return Math.min(
    viewport.width / natural.width,
    viewport.height / natural.height
  )
}

function clampAxis(offset: number, content: number, viewport: number) {
  if (content <= viewport) return (viewport - content) / 2
  return Math.min(0, Math.max(viewport - content, offset))
}

function clampView(
  view: CompareView,
  natural: Size,
  viewport: Size
): CompareView {
  const zoom = clampZoom(view.zoom)
  const scale = fitScale(natural, viewport) * zoom
  return {
    zoom,
    x: clampAxis(view.x, natural.width * scale, viewport.width),
    y: clampAxis(view.y, natural.height * scale, viewport.height)
  }
}

export function fittedView(natural: Size, viewport: Size): CompareView {
  return clampView({ zoom: 1, x: 0, y: 0 }, natural, viewport)
}

/** Zooms to `zoom` keeping the image point under `anchor` (viewport px) still. */
export function zoomAt(
  view: CompareView,
  zoom: number,
  anchor: { x: number; y: number },
  natural: Size,
  viewport: Size
): CompareView {
  const next = clampZoom(zoom)
  const ratio = next / view.zoom
  return clampView(
    {
      zoom: next,
      x: anchor.x - (anchor.x - view.x) * ratio,
      y: anchor.y - (anchor.y - view.y) * ratio
    },
    natural,
    viewport
  )
}

export function panBy(
  view: CompareView,
  delta: { x: number; y: number },
  natural: Size,
  viewport: Size
): CompareView {
  return clampView(
    { ...view, x: view.x + delta.x, y: view.y + delta.y },
    natural,
    viewport
  )
}

/**
 * Where a screen-space divider at `dividerX` (viewport px) falls inside the
 * container, in natural px, clamped to the image.
 */
export function dividerInImage(
  dividerX: number,
  view: CompareView,
  natural: Size,
  viewport: Size
): number {
  const scale = fitScale(natural, viewport) * view.zoom
  const local = (dividerX - view.x) / scale
  return Math.min(natural.width, Math.max(0, local))
}

/**
 * Viewport position, in percent, of a divider sitting at `percent` of the
 * fitted image's width.
 */
export function imageToViewportPercent(
  percent: number,
  natural: Size,
  viewport: Size
): number {
  if (natural.width <= 0 || viewport.width <= 0) return percent
  const view = fittedView(natural, viewport)
  const width = natural.width * fitScale(natural, viewport)
  return ((view.x + (percent / 100) * width) / viewport.width) * 100
}

/**
 * Percent of the image width under a divider at `percent` of the viewport width,
 * clamped to the image.
 */
export function viewportToImagePercent(
  percent: number,
  view: CompareView,
  natural: Size,
  viewport: Size
): number {
  if (natural.width <= 0 || viewport.width <= 0) return percent
  const dividerX = (percent / 100) * viewport.width
  return (
    (dividerInImage(dividerX, view, natural, viewport) / natural.width) * 100
  )
}
