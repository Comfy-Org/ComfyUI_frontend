import { useTelemetry } from '@comfyorg/telemetry'
import { assert, describe, expect, it, vi } from 'vitest'

import { clearNodeMediaPreview } from '@/composables/node/nodePreviewLifetime'
import {
  MEDIA_LOAD_TIMEOUT,
  useNodeImage,
  useNodeVideo,
  videoFailureMessageKey,
} from '@/composables/node/useNodeImage'
import { LGraph } from '@/lib/litegraph/src/litegraph'
import { useCanvasInteractions } from '@/renderer/core/canvas/useCanvasInteractions'
import { useDOMWidgetTestNodes } from '@/renderer/extensions/vueNodes/widgets/composables/domWidgetTestUtils'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'

const createDOMWidgetNode = useDOMWidgetTestNodes()

vi.mock(import('@/scripts/app'))
vi.mock(import('@/renderer/core/canvas/useCanvasInteractions'))
vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/platform/telemetry/imageFailureDiagnostics'), () => ({
  describeImageLoadFailure: vi.fn(async () => ({
    source: 'node_image_preview' as const,
    probe_outcome: 'probed' as const,
    status: 404,
  })),
}))
vi.mock(import('@/utils/imageUtil'), () => ({
  fitDimensionsToNodeWidth: () => ({ minHeight: 256, minWidth: 256 }),
}))

function stubImages() {
  const created: HTMLImageElement[] = []
  vi.stubGlobal(
    'Image',
    class extends Image {
      constructor() {
        super()
        created.push(this)
      }
    },
  )
  return created
}

describe('useNodeVideo', () => {
  async function setup() {
    vi.clearAllMocks()

    vi.mocked(useNodeOutputStore().getNodeImageUrls).mockReturnValue([
      'http://video/1.mp4',
    ])
    const node = createDOMWidgetNode({
      size: [400, 400],
      graph: new LGraph(),
    })

    const createdVideos: HTMLVideoElement[] = []
    const realCreateElement = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation(
      (tag: string, opts?: ElementCreationOptions) => {
        const el = realCreateElement(tag, opts)
        if (el instanceof HTMLVideoElement) createdVideos.push(el)
        return el
      },
    )

    const imagePreview = useNodeImage(node)
    const { showPreview } = useNodeVideo(node)
    showPreview()

    const video = createdVideos[0]
    video.onloadeddata?.(new Event('loadeddata'))
    await vi.runAllTimersAsync()

    return { node, video, imagePreview, createdVideos }
  }

  it('retires a managed video when an existing image loader publishes', async () => {
    const { node, video, imagePreview } = await setup()
    const images = stubImages()
    vi.mocked(useNodeOutputStore().getNodeImageUrls).mockReturnValue([
      'one.png',
    ])
    imagePreview.showPreview()
    expect(video.hasAttribute('src')).toBe(true)
    images[0].dispatchEvent(new Event('load'))
    await vi.advanceTimersByTimeAsync(1)

    expect(node.imgs?.[0]).toBe(images[0])
    expect(video.hasAttribute('src')).toBe(false)
    expect(node.videoContainer).toBeUndefined()
    expect(node.previewMediaType).toBe('image')
    expect(
      node.widgets?.some((widget) => widget.name === 'video-preview'),
    ).toBe(false)
  })

  it('keeps one set of node callbacks across preview replacements', async () => {
    const { node, createdVideos } = await setup()
    const retired = node.widgets?.find((w) => w.name === 'video-preview')
    assert.exists(retired)
    const resize = vi.fn()
    Object.assign(retired.options, { beforeResize: resize })
    const { onAdded, onRemoved, onResize } = node
    node.onResize?.(node.size)
    expect(resize).toHaveBeenCalledOnce()
    clearNodeMediaPreview(node)
    node.onResize?.(node.size)
    expect(resize).toHaveBeenCalledOnce()

    useNodeVideo(node).showPreview()
    const replacement = createdVideos[1]
    replacement.dispatchEvent(new Event('loadeddata'))
    await vi.advanceTimersByTimeAsync(1)
    expect(node.videoContainer?.firstChild).toBe(replacement)
    expect(node.onAdded).toBe(onAdded)
    expect(node.onRemoved).toBe(onRemoved)
    expect(node.onResize).toBe(onResize)
    node.graph?.remove(node)
    expect(replacement.hasAttribute('src')).toBe(false)
  })

  it('retires loaded and pending videos when the preview is cleared', async () => {
    const { node, video, createdVideos } = await setup()
    const preview = useNodeVideo(node)
    preview.showPreview()
    const pending = createdVideos[1]
    clearNodeMediaPreview(node)
    pending.dispatchEvent(new Event('loadeddata'))
    await vi.advanceTimersByTimeAsync(1)

    expect(video.hasAttribute('src')).toBe(false)
    expect(pending.hasAttribute('src')).toBe(false)
    expect(node.videoContainer).toBeUndefined()
    expect(
      node.widgets?.some((widget) => widget.name === 'video-preview'),
    ).toBe(false)
  })

  it('creates a video-preview widget and forwards canvas events while alive', async () => {
    const { node, video } = await setup()

    expect(node.widgets?.[0]?.name).toBe('video-preview')

    video.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))
    video.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }))
    video.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))

    expect(useCanvasInteractions().handleWheel).toHaveBeenCalledTimes(1)
    expect(useCanvasInteractions().handlePointerMove).toHaveBeenCalledTimes(1)
    expect(useCanvasInteractions().handlePointerDown).toHaveBeenCalledTimes(1)
  })

  it('detaches every listener when the widget is removed', async () => {
    const { node, video } = await setup()

    node.widgets?.[0]?.onRemove?.()

    video.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))
    video.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }))
    video.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))

    expect(useCanvasInteractions().handleWheel).not.toHaveBeenCalled()
    expect(useCanvasInteractions().handlePointerMove).not.toHaveBeenCalled()
    expect(useCanvasInteractions().handlePointerDown).not.toHaveBeenCalled()
  })
})

describe('canvas node media failure telemetry', () => {
  // Advances just enough to drain microtasks. `runAllTimersAsync` would fire
  // the 8192ms media timeout and turn an error into a spurious stall.
  const flush = () => vi.advanceTimersByTimeAsync(1)

  it('reports one failure per url after retries are spent, not one per attempt', async () => {
    vi.mocked(useNodeOutputStore().getNodeImageUrls).mockReturnValue([
      '/api/view?filename=gone.png&type=output',
    ])
    const created = stubImages()
    const node = createDOMWidgetNode({
      size: [400, 400],
      graph: new LGraph(),
    })

    const { showPreview } = useNodeImage(node)
    showPreview()

    await flush()
    created[0].onerror?.(new Event('error'))
    await flush()
    created[1].onerror?.(new Event('error'))
    await flush()

    expect(created.length).toBe(2)
    expect(useTelemetry()?.trackImageLoadFailed).toHaveBeenCalledTimes(1)
    expect(useTelemetry()?.trackImageLoadFailed).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'canvas_node_image',
        attempts: 2,
        timed_out: false,
      }),
    )
  })

  it('distinguishes a stalled load from a rejected one', async () => {
    vi.mocked(useNodeOutputStore().getNodeImageUrls).mockReturnValue([
      '/api/view?filename=slow.png&type=output',
    ])
    const created = stubImages()
    const node = createDOMWidgetNode({
      size: [400, 400],
      graph: new LGraph(),
    })

    const { showPreview } = useNodeImage(node)
    showPreview()
    await vi.advanceTimersByTimeAsync(MEDIA_LOAD_TIMEOUT)
    expect(created).toHaveLength(2)
    expect(created[0].hasAttribute('src')).toBe(false)
    expect(created[0].onload).toBeNull()
    await vi.advanceTimersByTimeAsync(MEDIA_LOAD_TIMEOUT)
    expect(created[1].hasAttribute('src')).toBe(false)

    expect(useTelemetry()?.trackImageLoadFailed).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'canvas_node_image', timed_out: true }),
    )
  })

  it('stays silent when the image loads', async () => {
    vi.mocked(useNodeOutputStore().getNodeImageUrls).mockReturnValue([
      '/api/view?filename=ok.png&type=output',
    ])
    const created = stubImages()
    const node = createDOMWidgetNode({
      size: [400, 400],
      graph: new LGraph(),
    })

    const { showPreview } = useNodeImage(node)
    showPreview()
    await flush()
    created[0].onload?.(new Event('load'))
    await flush()

    expect(created[0].onload).toBeNull()
    expect(created[0].onerror).toBeNull()
    expect(node.imgs).toEqual([created[0]])
    expect(useTelemetry()?.trackImageLoadFailed).not.toHaveBeenCalled()
  })

  it.for([
    { loaded: false },
    {
      loaded: true,
      finish: (image: HTMLImageElement) =>
        image.dispatchEvent(new Event('load')),
    },
  ])(
    'cancels the older load before a newer preview can publish (loaded=$loaded)',
    async ({ finish }) => {
      const getUrls = vi.mocked(useNodeOutputStore().getNodeImageUrls)
      const created = stubImages()
      const node = createDOMWidgetNode({ graph: new LGraph() })
      const callback = vi.fn()
      getUrls.mockReturnValue(['/api/view?filename=old.png'])
      useNodeImage(node, callback).showPreview()

      finish?.(created[0])
      getUrls.mockReturnValue(['/api/view?filename=current.png'])
      useNodeImage(node, callback).showPreview()
      expect(created[0].onload).toBeNull()
      created[1].dispatchEvent(new Event('load'))
      await flush()
      expect(created[0].hasAttribute('src')).toBe(false)
      created[0].dispatchEvent(new Event('load'))
      await vi.runAllTimersAsync()

      expect(node.imgs).toEqual([created[1]])
      expect(callback).toHaveBeenCalledTimes(1)
      expect(created).toHaveLength(2)
      expect(useTelemetry()?.trackImageLoadFailed).not.toHaveBeenCalled()
    },
  )

  it('cancels on node removal while preserving the previous preview reference', async () => {
    vi.mocked(useNodeOutputStore().getNodeImageUrls).mockReturnValue([
      '/api/view?filename=pending.png',
      '/api/view?filename=already-loaded.png',
    ])
    const graph = new LGraph()
    const previous = document.createElement('img')
    previous.src = '/api/view?filename=previous.png'
    const node = createDOMWidgetNode({ graph, imgs: [previous] })
    const created = stubImages()
    const callback = vi.fn()
    useNodeImage(node, callback).showPreview({ block: true })
    created[1].dispatchEvent(new Event('load'))
    await flush()

    graph.remove(node)
    expect(created[0].hasAttribute('src')).toBe(false)
    await vi.runAllTimersAsync()
    expect(created[1].hasAttribute('src')).toBe(false)
    expect(node.imgs).toEqual([previous])
    expect(previous.hasAttribute('src')).toBe(true)
    expect(node.isLoading).toBe(false)
    expect(callback).not.toHaveBeenCalled()
    expect(useTelemetry()?.trackImageLoadFailed).not.toHaveBeenCalled()
  })
})

describe('videoFailureMessageKey', () => {
  it('says the browser cannot play the video only when an attempt reported an unsupported source', () => {
    expect(videoFailureMessageKey([2, 4])).toBe('g.videoFormatNotSupported')
    expect(videoFailureMessageKey([2, undefined])).toBe('g.videoFailedToLoad')
  })
})
