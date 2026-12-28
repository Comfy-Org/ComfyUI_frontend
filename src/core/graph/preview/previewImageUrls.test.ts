import { stubCanvasGetContext } from '@comfyorg/litegraph/__fixtures__/canvasTestUtils'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import type { EffectScope } from 'vue'

import {
  usePreviewImageUrls,
  useRenderedImageUrls,
} from '@/core/graph/preview/previewImageUrls'
import type { PreviewValue } from '@/core/graph/preview/previewRegistry'

function image(url: string): PreviewValue {
  return { kind: 'image', urls: [url] }
}

function composite(base: string, overlay: string): PreviewValue {
  return { kind: 'composite', base: image(base), overlay: image(overlay) }
}

class LoadedImage {
  onload: (() => void) | null = null
  crossOrigin = ''
  naturalWidth = 4
  naturalHeight = 4
  set src(_url: string) {
    queueMicrotask(() => this.onload?.())
  }
}

let objectUrls = 0
const live = new Set<string>()

beforeEach(() => {
  objectUrls = 0
  live.clear()
  vi.stubGlobal('Image', LoadedImage)
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    const url = `blob:render-${objectUrls++}`
    live.add(url)
    return url
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => {
    live.delete(url)
  })
  stubCanvasGetContext()
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(
    (callback) => callback(new Blob(['png'])),
  )
})

async function settle() {
  for (let i = 0; i < 20; i++) await nextTick()
}

function mount<T>(run: () => T): { scope: EffectScope; result: T } {
  const scope = effectScope()
  const result = scope.run(run)!
  onTestFinished(() => scope.stop())
  return { scope, result }
}

describe('useRenderedImageUrls', () => {
  it('keeps every mounted preview rendered once, however many are mounted', async () => {
    const previews = Array.from(
      { length: 80 },
      (_, index) =>
        mount(() =>
          useRenderedImageUrls(composite(`/base-${index}.png`, '/paint.png')),
        ).result,
    )
    await settle()

    const shown = previews.map((urls) => urls.value?.[0])
    expect(shown.every((url) => url && live.has(url))).toBe(true)
    expect(objectUrls).toBe(80)
  })

  it('revokes its render when the recipe changes and when its scope ends', async () => {
    const recipe = ref(composite('/cat.png', '/first-stroke.png'))
    const { scope, result: urls } = mount(() => useRenderedImageUrls(recipe))
    await settle()
    const first = urls.value?.[0]

    vi.useFakeTimers()
    recipe.value = composite('/cat.png', '/second-stroke.png')
    await vi.runAllTimersAsync()
    await settle()
    const second = urls.value?.[0]
    expect([live.has(first!), second && live.has(second)]).toEqual([
      false,
      true,
    ])

    scope.stop()
    expect(live.size).toBe(0)
  })

  it('keeps showing the previous render while a newer recipe waits to render', async () => {
    const recipe = ref(composite('/cat.png', '/stroke-0.png'))
    const { result: urls } = mount(() => useRenderedImageUrls(recipe))
    await settle()
    vi.useFakeTimers()

    recipe.value = composite('/cat.png', '/stroke-1.png')
    await vi.advanceTimersByTimeAsync(50)

    expect(urls.value).toEqual(['blob:render-0'])
  })

  it('renders only the last of several quick recipe changes', async () => {
    const recipe = ref(composite('/cat.png', '/stroke-0.png'))
    const { result: urls } = mount(() => useRenderedImageUrls(recipe))
    await settle()
    vi.useFakeTimers()

    recipe.value = composite('/cat.png', '/stroke-1.png')
    await vi.advanceTimersByTimeAsync(50)
    recipe.value = composite('/cat.png', '/stroke-2.png')
    await vi.runAllTimersAsync()
    await settle()

    expect([objectUrls, urls.value]).toEqual([2, ['blob:render-1']])
  })

  it('shows nothing for a quantized image, whose palette differs from the backend', async () => {
    const { result: urls } = mount(() =>
      useRenderedImageUrls({
        kind: 'filter',
        filter: 'quantize',
        params: { colors: 16, dither: 'none' },
        source: image('/cat.png'),
      }),
    )
    await settle()

    expect(urls.value).toBe(undefined)
  })

  it('shows nothing for a recipe it cannot render exactly', async () => {
    const { result: urls } = mount(() =>
      useRenderedImageUrls({
        kind: 'filter',
        filter: 'unknown',
        params: {},
        source: image('/cat.png'),
      }),
    )
    await settle()

    expect(urls.value).toBe(undefined)
    expect(objectUrls).toBe(0)
  })
})

describe('usePreviewImageUrls', () => {
  it('shows the image a recipe starts from until its render lands', async () => {
    const { result: urls } = mount(() =>
      usePreviewImageUrls(composite('/cat.png', '/stroke.png')),
    )
    expect(urls.value).toEqual(['/cat.png'])

    await settle()

    expect(urls.value).toEqual(['blob:render-0'])
  })
})
