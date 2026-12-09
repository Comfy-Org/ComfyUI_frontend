import { shallowReactive } from 'vue'

import { applyFilter, canApplyFilter } from '@/core/graph/preview/imageFilters'
import { sourceImage } from '@/core/graph/preview/previewRegistry'
import type { PreviewValue } from '@/core/graph/preview/previewRegistry'

const MAX_RENDERED = 64

const rendered = shallowReactive(new Map<string, string>())
const pending = new Set<string>()

/** Image URLs that show a preview: a recipe's rendered image, or its source until the render lands. */
export function previewImageUrls(
  value: PreviewValue | undefined
): readonly string[] | undefined {
  if (!value) return undefined
  if (value.kind === 'image') return value.urls
  return renderOnce(value) ?? previewImageUrls(sourceImage(value))
}

/** Image URLs of exactly what a preview describes: undefined until its recipe renders, or when the client cannot render it. */
export function renderedImageUrls(
  value: PreviewValue | undefined
): readonly string[] | undefined {
  if (!value) return undefined
  if (value.kind === 'image') return value.urls
  return isExact(value) ? renderOnce(value) : undefined
}

function isExact(value: PreviewValue): boolean {
  if (value.kind === 'image') return true
  if (value.kind === 'filter')
    return canApplyFilter(value.filter, value.params) && isExact(value.source)
  return isExact(value.base) && isExact(value.overlay)
}

function renderOnce(value: PreviewValue): readonly string[] | undefined {
  const key = JSON.stringify(value)
  const url = rendered.get(key)
  if (url) return [url]
  startRender(key, value)
  return undefined
}

function startRender(key: string, value: PreviewValue) {
  if (pending.has(key)) return
  pending.add(key)
  void renderToObjectUrl(value).then((url) => {
    pending.delete(key)
    if (url) remember(key, url)
  })
}

function remember(key: string, url: string) {
  rendered.set(key, url)
  if (rendered.size <= MAX_RENDERED) return
  const [oldestKey, oldestUrl] = rendered.entries().next().value ?? []
  if (!oldestKey || !oldestUrl) return
  rendered.delete(oldestKey)
  URL.revokeObjectURL(oldestUrl)
}

async function renderToObjectUrl(
  value: PreviewValue
): Promise<string | undefined> {
  const canvas = await renderToCanvas(value)
  const blob =
    canvas &&
    (await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/png')
    ))
  return blob ? URL.createObjectURL(blob) : undefined
}

async function renderToCanvas(
  value: PreviewValue
): Promise<HTMLCanvasElement | undefined> {
  if (value.kind === 'image') {
    const image = value.urls[0] && (await loadImage(value.urls[0]))
    return image ? canvasOf(image) : undefined
  }
  if (value.kind === 'filter') {
    const source = await renderToCanvas(value.source)
    return source && filterCanvas(source, value.filter, value.params)
  }
  const [base, overlay] = await Promise.all([
    renderToCanvas(value.base),
    renderToCanvas(value.overlay)
  ])
  if (!base) return undefined
  if (overlay)
    base.getContext('2d')?.drawImage(overlay, 0, 0, base.width, base.height)
  return base
}

function loadImage(url: string): Promise<HTMLImageElement | undefined> {
  return new Promise((resolve) => {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = () => resolve(undefined)
    image.src = url
  })
}

function canvasOf(image: HTMLImageElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  canvas.getContext('2d')?.drawImage(image, 0, 0)
  return canvas
}

function filterCanvas(
  canvas: HTMLCanvasElement,
  filter: string,
  params: Readonly<Record<string, unknown>>
): HTMLCanvasElement {
  const context = canvas.getContext('2d', { willReadFrequently: true })
  const pixels = context && readPixels(context, canvas)
  const filtered = pixels && applyFilter(pixels, filter, params)
  if (!context || !filtered) return canvas
  canvas.width = filtered.width
  canvas.height = filtered.height
  context.putImageData(
    new ImageData(filtered.data, filtered.width, filtered.height),
    0,
    0
  )
  return canvas
}

function readPixels(
  context: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement
): ImageData | undefined {
  try {
    return context.getImageData(0, 0, canvas.width, canvas.height)
  } catch {
    return undefined
  }
}
