import { shallowReactive } from 'vue'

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
  const key = JSON.stringify(value)
  const url = rendered.get(key)
  if (url) return [url]
  startRender(key, value)
  return previewImageUrls(sourceImage(value))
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
    return image
      ? canvasOf(image, image.naturalWidth, image.naturalHeight)
      : undefined
  }
  if (value.kind === 'filter') {
    const source = await renderToCanvas(value.source)
    return source && applyFilter(source, value.filter, value.params)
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

function canvasOf(
  source: CanvasImageSource,
  width: number,
  height: number,
  filter = 'none'
): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (context) {
    context.filter = filter
    context.drawImage(source, 0, 0)
  }
  return canvas
}

function applyFilter(
  source: HTMLCanvasElement,
  filter: string,
  params: Readonly<Record<string, unknown>>
): HTMLCanvasElement {
  if (filter === 'invert') return invertColors(source)
  if (filter === 'blur') {
    const sigma = Number(params.sigma)
    return Number.isFinite(sigma) && sigma > 0
      ? canvasOf(source, source.width, source.height, `blur(${sigma}px)`)
      : source
  }
  return source
}

function invertColors(canvas: HTMLCanvasElement): HTMLCanvasElement {
  const context = canvas.getContext('2d')
  const pixels = readPixels(context, canvas)
  if (!context || !pixels) return canvas
  const { data } = pixels
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 255 - data[i]
    data[i + 1] = 255 - data[i + 1]
    data[i + 2] = 255 - data[i + 2]
  }
  context.putImageData(pixels, 0, 0)
  return canvas
}

function readPixels(
  context: CanvasRenderingContext2D | null,
  canvas: HTMLCanvasElement
): ImageData | undefined {
  try {
    return context?.getImageData(0, 0, canvas.width, canvas.height)
  } catch {
    return undefined
  }
}
