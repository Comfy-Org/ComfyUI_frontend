import { clamp } from 'es-toolkit/math'

import type { Point2D, Size2D } from './geometry'

export interface ImageView extends Point2D {
  zoom: number
}

const MIN_ZOOM = 1
const MAX_ZOOM = 8

function clampZoom(zoom: number): number {
  return clamp(zoom, MIN_ZOOM, MAX_ZOOM)
}

export function fitScale(natural: Size2D, viewport: Size2D): number {
  if (natural.width <= 0 || natural.height <= 0) return 1
  return Math.min(
    viewport.width / natural.width,
    viewport.height / natural.height,
  )
}

function clampAxis(offset: number, content: number, viewport: number) {
  if (content <= viewport) return (viewport - content) / 2
  return Math.min(0, Math.max(viewport - content, offset))
}

function clampView(
  view: ImageView,
  natural: Size2D,
  viewport: Size2D,
): ImageView {
  const zoom = clampZoom(view.zoom)
  const scale = fitScale(natural, viewport) * zoom
  return {
    zoom,
    x: clampAxis(view.x, natural.width * scale, viewport.width),
    y: clampAxis(view.y, natural.height * scale, viewport.height),
  }
}

export function fittedView(natural: Size2D, viewport: Size2D): ImageView {
  return clampView({ zoom: 1, x: 0, y: 0 }, natural, viewport)
}

/** Zooms to `zoom` keeping the image point under `anchor` (viewport px) still. */
export function zoomAt(
  view: ImageView,
  zoom: number,
  anchor: Point2D,
  natural: Size2D,
  viewport: Size2D,
): ImageView {
  const next = clampZoom(zoom)
  const ratio = next / view.zoom
  return clampView(
    {
      zoom: next,
      x: anchor.x - (anchor.x - view.x) * ratio,
      y: anchor.y - (anchor.y - view.y) * ratio,
    },
    natural,
    viewport,
  )
}

export function panBy(
  view: ImageView,
  delta: Point2D,
  natural: Size2D,
  viewport: Size2D,
): ImageView {
  return clampView(
    { ...view, x: view.x + delta.x, y: view.y + delta.y },
    natural,
    viewport,
  )
}

export function imageToViewportPercent(
  percent: number,
  view: ImageView,
  natural: Size2D,
  viewport: Size2D,
): number {
  const width = natural.width * fitScale(natural, viewport) * view.zoom
  return width > 0 ? (100 * view.x + percent * width) / viewport.width : percent
}

export function viewportToImagePercent(
  percent: number,
  view: ImageView,
  natural: Size2D,
  viewport: Size2D,
): number {
  const width = natural.width * fitScale(natural, viewport) * view.zoom
  return width > 0
    ? clamp((percent * viewport.width - 100 * view.x) / width, 0, 100)
    : percent
}
