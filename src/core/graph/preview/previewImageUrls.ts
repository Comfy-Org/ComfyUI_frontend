import { shallowReactive } from 'vue'

import { applyFilter, canApplyFilter } from '@/core/graph/preview/imageFilters'
import { sourceImage } from '@/core/graph/preview/previewRegistry'
import type { PreviewValue } from '@/core/graph/preview/previewRegistry'

const MAX_RENDERED = 64

const rendered = shallowReactive(new Map<string, readonly string[]>())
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
  const urls = rendered.get(key)
  if (urls) return urls
  startRender(key, value)
  return undefined
}

function startRender(key: string, value: PreviewValue) {
  if (pending.has(key)) return
  pending.add(key)
  void renderToObjectUrls(value).then((urls) => {
    pending.delete(key)
    if (urls) remember(key, urls)
  })
}

function remember(key: string, urls: readonly string[]) {
  rendered.set(key, urls)
  if (rendered.size <= MAX_RENDERED) return
  const [oldestKey, oldestUrls] = rendered.entries().next().value ?? []
  if (!oldestKey || !oldestUrls) return
  rendered.delete(oldestKey)
  oldestUrls.forEach((url) => URL.revokeObjectURL(url))
}

async function renderToObjectUrls(
  value: PreviewValue
): Promise<readonly string[] | undefined> {
  const urls = await Promise.all(
    Array.from({ length: batchSize(value) }, (_, index) =>
      renderToObjectUrl(value, index)
    )
  )
  const complete = urls.filter((url) => url !== undefined)
  if (complete.length === urls.length && complete.length > 0) return complete
  complete.forEach((url) => URL.revokeObjectURL(url))
  return undefined
}

function batchSize(value: PreviewValue): number {
  return value.kind === 'image'
    ? value.urls.length
    : batchSize(sourceImage(value))
}

async function renderToObjectUrl(
  value: PreviewValue,
  index: number
): Promise<string | undefined> {
  const canvas = await renderToCanvas(value, index)
  const blob =
    canvas &&
    (await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/png')
    ))
  return blob ? URL.createObjectURL(blob) : undefined
}

async function renderToCanvas(
  value: PreviewValue,
  index: number
): Promise<HTMLCanvasElement | undefined> {
  if (value.kind === 'image') {
    const url = value.urls[Math.min(index, value.urls.length - 1)]
    const image = url && (await loadImage(url))
    return image ? canvasOf(image) : undefined
  }
  if (value.kind === 'filter') {
    const source = await renderToCanvas(value.source, index)
    return source && filterCanvas(source, value.filter, value.params)
  }
  const [base, overlay] = await Promise.all([
    renderToCanvas(value.base, index),
    renderToCanvas(value.overlay, index)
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
