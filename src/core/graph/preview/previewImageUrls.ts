import { computed, onScopeDispose, shallowRef, toValue, watch } from 'vue'
import type { ComputedRef, MaybeRefOrGetter } from 'vue'

import { filterPixels } from '@/core/graph/preview/filterPixels'
import { rendersExactly } from '@/core/graph/preview/imageFilters'
import { sourceImage } from '@/core/graph/preview/previewRegistry'
import type { PreviewValue } from '@/core/graph/preview/previewRegistry'

type Recipe = Extract<PreviewValue, { kind: 'filter' | 'composite' }>

const RECIPE_SETTLE_MS = 120

/** Image URLs that show a preview: its rendered recipe, or the image the recipe starts from until the render lands. */
export function usePreviewImageUrls(
  value: MaybeRefOrGetter<PreviewValue | undefined>,
): ComputedRef<readonly string[] | undefined> {
  const rendered = useRenderedRecipe(() => recipeOf(toValue(value)))
  return computed(() => {
    const preview = toValue(value)
    if (preview?.kind === 'image') return preview.urls
    const recipe = recipeOf(preview)
    return recipe && (rendered.value ?? baseImage(recipe))
  })
}

/** Image URLs of exactly what a preview describes: undefined until its recipe renders, or when the client cannot render it. */
export function useRenderedImageUrls(
  value: MaybeRefOrGetter<PreviewValue | undefined>,
): ComputedRef<readonly string[] | undefined> {
  const exactRecipe = () => {
    const recipe = recipeOf(toValue(value))
    return recipe && isExact(recipe) ? recipe : undefined
  }
  const rendered = useRenderedRecipe(exactRecipe)
  return computed(() => {
    const preview = toValue(value)
    if (preview?.kind === 'image') return preview.urls
    return exactRecipe() && rendered.value
  })
}

/** The first image a preview describes, drawn on a canvas the caller owns; undefined when the client cannot render it exactly. */
export function renderPreviewCanvas(
  value: PreviewValue | undefined,
): Promise<HTMLCanvasElement | undefined> {
  return value && isExact(value)
    ? renderToCanvas(value, 0, new AbortController().signal)
    : Promise.resolve(undefined)
}

function recipeOf(value: PreviewValue | undefined): Recipe | undefined {
  return value?.kind === 'filter' || value?.kind === 'composite'
    ? value
    : undefined
}

function baseImage(value: Recipe): readonly string[] | undefined {
  const source = sourceImage(value)
  if (source.kind === 'image') return source.urls
  const recipe = recipeOf(source)
  return recipe && baseImage(recipe)
}

function isRenderable(
  value: PreviewValue,
): value is Recipe | Extract<PreviewValue, { kind: 'image' }> {
  return value.kind !== 'value' && value.kind !== 'requiresRun'
}

function isExact(value: PreviewValue): boolean {
  if (!isRenderable(value)) return false
  if (value.kind === 'image') return true
  if (value.kind === 'filter')
    return rendersExactly(value.filter, value.params) && isExact(value.source)
  return isExact(value.base) && isExact(value.overlay)
}

function useRenderedRecipe(
  recipe: () => Recipe | undefined,
): ComputedRef<readonly string[] | undefined> {
  const key = computed(() => {
    const current = recipe()
    return current && JSON.stringify(current)
  })
  const rendered = shallowRef<readonly string[]>()

  function show(urls: readonly string[] | undefined) {
    rendered.value?.forEach((url) => URL.revokeObjectURL(url))
    rendered.value = urls
  }

  watch(
    key,
    (next, previous, onCleanup) => {
      const current = recipe()
      if (!next || !current) return show(undefined)
      const superseded = new AbortController()
      const start = () =>
        void renderToObjectUrls(current, superseded.signal).then((urls) => {
          if (superseded.signal.aborted)
            urls?.forEach((url) => URL.revokeObjectURL(url))
          else show(urls)
        })
      const timer = previous ? setTimeout(start, RECIPE_SETTLE_MS) : undefined
      if (!timer) start()
      onCleanup(() => {
        superseded.abort()
        clearTimeout(timer)
      })
    },
    { immediate: true },
  )
  onScopeDispose(() => show(undefined))

  return computed(() => (key.value ? rendered.value : undefined))
}

async function renderToObjectUrls(
  value: PreviewValue,
  superseded: AbortSignal,
): Promise<readonly string[] | undefined> {
  const urls = await Promise.all(
    Array.from({ length: batchSize(value) }, (_, index) =>
      renderToObjectUrl(value, index, superseded),
    ),
  )
  const complete = urls.filter((url) => url !== undefined)
  if (complete.length === urls.length && complete.length > 0) return complete
  complete.forEach((url) => URL.revokeObjectURL(url))
  return undefined
}

function batchSize(value: PreviewValue): number {
  if (!isRenderable(value)) return 0
  return value.kind === 'image'
    ? value.urls.length
    : batchSize(sourceImage(value))
}

async function renderToObjectUrl(
  value: PreviewValue,
  index: number,
  superseded: AbortSignal,
): Promise<string | undefined> {
  const canvas = await renderToCanvas(value, index, superseded)
  const blob =
    canvas &&
    !superseded.aborted &&
    (await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/png'),
    ))
  return blob ? URL.createObjectURL(blob) : undefined
}

async function renderToCanvas(
  value: PreviewValue,
  index: number,
  superseded: AbortSignal,
): Promise<HTMLCanvasElement | undefined> {
  if (!isRenderable(value) || superseded.aborted) return undefined
  if (value.kind === 'image') {
    const url = value.urls[Math.min(index, value.urls.length - 1)]
    const image = url && (await loadImage(url))
    return image ? canvasOf(image) : undefined
  }
  if (value.kind === 'filter') {
    const source = await renderToCanvas(value.source, index, superseded)
    return (
      source && filterCanvas(source, value.filter, value.params, superseded)
    )
  }
  const [base, overlay] = await Promise.all([
    renderToCanvas(value.base, index, superseded),
    renderToCanvas(value.overlay, index, superseded),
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

async function filterCanvas(
  canvas: HTMLCanvasElement,
  filter: string,
  params: Readonly<Record<string, unknown>>,
  superseded: AbortSignal,
): Promise<HTMLCanvasElement | undefined> {
  const context = canvas.getContext('2d', { willReadFrequently: true })
  const filtered =
    context &&
    (await filterPixels(
      () => readPixels(context, canvas),
      filter,
      params,
      superseded,
    ))
  if (superseded.aborted) return undefined
  if (!context || !filtered) return canvas
  canvas.width = filtered.width
  canvas.height = filtered.height
  context.putImageData(
    new ImageData(filtered.data, filtered.width, filtered.height),
    0,
    0,
  )
  return canvas
}

function readPixels(
  context: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
): ImageData | undefined {
  try {
    return context.getImageData(0, 0, canvas.width, canvas.height)
  } catch {
    return undefined
  }
}
