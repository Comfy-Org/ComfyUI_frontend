import { reportError } from '@comfyorg/telemetry/reportError'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { effectScope, nextTick, ref, shallowRef } from 'vue'
import type { EffectScope } from 'vue'

import type { ImageFilterRequest } from '@/core/graph/preview/imageFilterMessages'
import { applyFilter } from '@/core/graph/preview/imageFilters'
import {
  usePreviewImageUrls,
  useRenderedImageUrls,
} from '@/core/graph/preview/previewImageUrls'
import type { PreviewValue } from '@/core/graph/preview/previewRegistry'
import {
  createMockCanvasRenderingContext2D,
  stubCanvasGetContext,
} from '@/utils/__tests__/canvasTestUtils'

vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: vi.fn(),
}))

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

describe('filtering off the main thread', () => {
  const SOURCE = [10, 20, 30, 255]

  class FakeWorker {
    onmessage: ((event: MessageEvent) => void) | null = null
    onerror: (() => void) | null = null
    onmessageerror: (() => void) | null = null
    terminated = false
    request?: ImageFilterRequest

    postMessage(request: ImageFilterRequest, transfer: Transferable[]) {
      this.request = structuredClone(request, { transfer })
    }

    terminate() {
      this.terminated = true
    }

    finish() {
      const { pixels, filter, params } = this.request!
      this.onmessage?.(
        new MessageEvent('message', {
          data: applyFilter(pixels, filter, params),
        }),
      )
    }
  }

  function stubWorkers(): FakeWorker[] {
    const workers: FakeWorker[] = []
    vi.stubGlobal(
      'Worker',
      class extends FakeWorker {
        constructor() {
          super()
          workers.push(this)
        }
      },
    )
    return workers
  }

  function stubCanvasPixels(): Map<string, number[]> {
    let pixels = SOURCE
    const encoded = new Map<Blob, number[]>()
    const shown = new Map<string, number[]>()
    vi.stubGlobal(
      'ImageData',
      class {
        constructor(
          readonly data: Uint8ClampedArray<ArrayBuffer>,
          readonly width: number,
          readonly height: number,
        ) {}
      },
    )
    stubCanvasGetContext(
      createMockCanvasRenderingContext2D({
        getImageData: () => new ImageData(new Uint8ClampedArray(SOURCE), 1, 1),
        putImageData: (image: ImageData) => {
          pixels = [...image.data]
        },
      }),
    )
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation(
      (callback) => {
        const blob = new Blob(['png'])
        encoded.set(blob, pixels)
        callback(blob)
      },
    )
    vi.mocked(URL.createObjectURL).mockImplementation((blob) => {
      const url = `blob:render-${objectUrls++}`
      if (blob instanceof Blob) shown.set(url, encoded.get(blob) ?? [])
      return url
    })
    return shown
  }

  function brightened(factor: number): PreviewValue {
    return {
      kind: 'filter',
      filter: 'brightness',
      params: { factor },
      source: image('/cat.png'),
    }
  }

  it('shows the pixels its worker filtered', async () => {
    const shown = stubCanvasPixels()
    const workers = stubWorkers()
    const { result: urls } = mount(() => useRenderedImageUrls(brightened(2)))
    await settle()
    expect([workers.length, urls.value]).toEqual([1, undefined])

    workers[0].finish()
    await settle()

    expect(shown.get(urls.value?.[0] ?? '')).toEqual([20, 40, 60, 255])
    expect(workers[0].terminated).toBe(true)
  })

  it('stops a superseded filter, whose late result never replaces the newer one', async () => {
    const shown = stubCanvasPixels()
    const workers = stubWorkers()
    const recipe = shallowRef(brightened(2))
    const { result: urls } = mount(() => useRenderedImageUrls(recipe))
    await settle()

    vi.useFakeTimers()
    recipe.value = brightened(3)
    await vi.runAllTimersAsync()
    await settle()
    expect(workers.map(({ terminated }) => terminated)).toEqual([true, false])
    workers[1].finish()
    await settle()
    workers[0].finish()
    await settle()

    expect(shown.get(urls.value?.[0] ?? '')).toEqual([30, 60, 90, 255])
    expect(objectUrls).toBe(1)
  })

  it('stops filtering when its scope ends', async () => {
    stubCanvasPixels()
    const workers = stubWorkers()
    const { scope } = mount(() => useRenderedImageUrls(brightened(2)))
    await settle()

    scope.stop()
    await settle()

    expect(workers[0].terminated).toBe(true)
    expect(objectUrls).toBe(0)
  })

  it.for([
    [
      'cannot be created',
      class {
        constructor() {
          throw new DOMException('Worker unavailable')
        }
      },
    ],
    [
      'fails to load',
      class extends FakeWorker {
        override postMessage(
          request: ImageFilterRequest,
          transfer: Transferable[],
        ) {
          super.postMessage(request, transfer)
          queueMicrotask(() => this.onerror?.())
        }
      },
    ],
    [
      'sends a result that cannot be read',
      class extends FakeWorker {
        override postMessage(
          request: ImageFilterRequest,
          transfer: Transferable[],
        ) {
          super.postMessage(request, transfer)
          queueMicrotask(() => this.onmessageerror?.())
        }
      },
    ],
    [
      'cannot receive the pixels',
      class extends FakeWorker {
        override postMessage() {
          throw new DOMException('Could not be cloned', 'DataCloneError')
        }
      },
    ],
    ['does not exist', undefined],
  ] as const)(
    'filters on the main thread and reports it when a worker %s',
    async ([, WorkerStub]) => {
      const shown = stubCanvasPixels()
      vi.stubGlobal('Worker', WorkerStub)

      const { result: urls } = mount(() => useRenderedImageUrls(brightened(2)))
      await settle()

      expect(shown.get(urls.value?.[0] ?? '')).toEqual([20, 40, 60, 255])
      expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
        surface: 'graph',
        errorType: 'failure_filtering_preview_in_worker',
        level: 'warning',
        sentryMode: 'once_per_page',
        tags: { outcome: 'degraded', filter: 'brightness' },
      })
    },
  )
})
