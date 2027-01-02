import { useTelemetry } from '@comfyorg/telemetry'
import type { ImageLoadFailureMetadata } from '@comfyorg/telemetry/types'

import { useChainCallback } from '@/composables/functional/useChainCallback'
import {
  activePreviewLoads,
  managedVideoWidgets,
  removeManagedVideoWidget,
} from '@/composables/node/nodePreviewLifetime'
import { VIDEO_PREVIEW_WIDGET } from '@/core/graph/subgraph/preview/mediaPreviewName'
import { t } from '@/i18n'
import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { describeImageLoadFailure } from '@/platform/telemetry/imageFailureDiagnostics'
import { useCanvasInteractions } from '@/renderer/core/canvas/useCanvasInteractions'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { getHdrPreviewUrl } from '@/utils/hdrFormatUtil'
import { fitDimensionsToNodeWidth } from '@/utils/imageUtil'

const VIDEO_DEFAULT_OPTIONS = {
  playsInline: true,
  controls: true,
  loop: true,
} as const
export const MEDIA_LOAD_TIMEOUT = 8192
const MAX_RETRIES = 1
const DEFAULT_VIDEO_SIZE = 256
const MEDIA_ERR_SRC_NOT_SUPPORTED = 4

/** Message for a failed video load, from the media error codes of its attempts. */
export function videoFailureMessageKey(errorCodes: (number | undefined)[]) {
  return errorCodes.includes(MEDIA_ERR_SRC_NOT_SUPPORTED)
    ? 'g.videoFormatNotSupported'
    : 'g.videoFailedToLoad'
}

type MediaElement = HTMLImageElement | HTMLVideoElement

interface NodePreviewOptions<T extends MediaElement> {
  loadElement: (url: string, signal: AbortSignal) => Promise<T | null>
  onLoadStart?: () => void
  onLoaded?: (elements: T[]) => void
  onFailedLoading?: () => void
  /** Which canvas surface this is, so the failure can be attributed. */
  telemetrySource: Extract<
    ImageLoadFailureMetadata['source'],
    'canvas_node_image' | 'canvas_node_video'
  >
}

interface ShowPreviewOptions {
  /** If true, blocks new loading operations until the current operation is complete. */
  block?: boolean
}

const createContainer = () => {
  const container = document.createElement('div')
  container.classList.add('comfy-img-preview')
  return container
}

const managedVideos = new WeakSet<HTMLVideoElement>()

function releaseMediaElement(element: MediaElement) {
  element.removeAttribute('src')
  if (element instanceof HTMLVideoElement) element.load()
}

function releaseManagedVideo(container: HTMLElement) {
  const video = container.firstElementChild
  if (video instanceof HTMLVideoElement && managedVideos.delete(video)) {
    releaseMediaElement(video)
  }
}

function loadMediaElement<T extends MediaElement>(
  element: T,
  url: string,
  signal: AbortSignal,
  onError?: () => void,
): Promise<T | null> {
  if (signal.aborted) return Promise.resolve(null)

  return new Promise((resolve) => {
    const video = element instanceof HTMLVideoElement ? element : undefined
    const finish = (result: T | null) => {
      element.onload = element.onerror = null
      if (video) video.onloadeddata = null
      signal.removeEventListener('abort', abort)
      resolve(result)
    }
    const abort = () => {
      finish(null)
      releaseMediaElement(element)
    }
    const loaded = () => finish(element)
    if (video) video.onloadeddata = loaded
    else element.onload = loaded
    element.onerror = () => {
      onError?.()
      finish(null)
    }
    signal.addEventListener('abort', abort, { once: true })
    element.src = url
  })
}

const useNodePreview = <T extends MediaElement>(
  node: LGraphNode,
  options: NodePreviewOptions<T>,
) => {
  const {
    loadElement,
    onLoadStart,
    onLoaded,
    onFailedLoading,
    telemetrySource,
  } = options
  const nodeOutputStore = useNodeOutputStore()

  const loadElementWithTimeout = async (
    url: string,
    signal: AbortSignal,
    retryCount = 0,
  ): Promise<T | null> => {
    const wasCanceled = () => signal.aborted
    if (wasCanceled()) return null

    const attempt = new AbortController()
    const abort = () => attempt.abort()
    signal.addEventListener('abort', abort, { once: true })
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      abort()
    }, MEDIA_LOAD_TIMEOUT)
    let result: T | null
    try {
      result = await loadElement(url, attempt.signal)
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
    }

    if (wasCanceled()) {
      if (result) releaseMediaElement(result)
      return null
    }

    if (result === null && retryCount < MAX_RETRIES) {
      return loadElementWithTimeout(url, signal, retryCount + 1)
    }

    if (result === null) {
      void describeImageLoadFailure(url).then((diagnostics) => {
        if (wasCanceled()) return
        useTelemetry()?.trackImageLoadFailed({
          ...diagnostics,
          source: telemetrySource,
          attempts: retryCount + 1,
          timed_out: timedOut,
        })
      })
    }

    return result
  }

  const loadElements = async (urls: string[], signal: AbortSignal) =>
    Promise.all(urls.map((url) => loadElementWithTimeout(url, signal)))

  /**
   * Displays media element(s) on the node.
   */
  function showPreview(options: ShowPreviewOptions = {}) {
    if (node.isLoading) return

    const outputUrls = nodeOutputStore.getNodeImageUrls(node)
    activePreviewLoads.get(node)?.abort()
    if (!outputUrls?.length) return

    const controller = new AbortController()
    const { signal } = controller
    activePreviewLoads.set(node, controller)
    if (options.block) node.isLoading = true
    const graph: LGraph | null = node.graph
    const { images, preview } = node
    const onRemoved = ({ detail }: CustomEvent<{ node: LGraphNode }>) => {
      if (detail.node === node) controller.abort()
    }
    graph?.events.addEventListener('node:before-removed', onRemoved, {
      signal,
    })
    const isCurrent = () =>
      !signal.aborted &&
      node.graph === graph &&
      node.images === images &&
      node.preview === preview

    onLoadStart?.()
    loadElements(outputUrls, signal)
      .then((elements) => {
        const validElements = elements.filter(
          (el): el is NonNullable<Awaited<T>> => el !== null,
        )
        if (!isCurrent()) {
          validElements.forEach(releaseMediaElement)
          return
        }
        if (validElements.length) {
          onLoaded?.(validElements)
        } else {
          onFailedLoading?.()
        }
        graph?.setDirtyCanvas(true)
      })
      .catch(() => {
        if (isCurrent()) onFailedLoading?.()
      })
      .finally(() => {
        graph?.events.removeEventListener('node:before-removed', onRemoved)
        if (activePreviewLoads.get(node) !== controller) return
        activePreviewLoads.delete(node)
        if (options.block) node.isLoading = false
      })
  }

  return {
    showPreview,
  }
}

/**
 * Attaches a preview image to a node.
 */
export const useNodeImage = (node: LGraphNode, callback?: () => void) => {
  node.previewMediaType = 'image'

  const loadElement = (url: string, signal: AbortSignal) => {
    const img = new Image()
    const previewUrl = getHdrPreviewUrl(url)
    if (previewUrl) img.dataset.fileUrl = url
    return loadMediaElement(img, previewUrl ?? url, signal)
  }

  const onLoaded = (elements: HTMLImageElement[]) => {
    removeManagedVideoWidget(node)
    node.previewMediaType = 'image'
    node.imageIndex = null
    node.imgs = elements
    callback?.()
  }

  return useNodePreview(node, {
    loadElement,
    onLoaded,
    telemetrySource: 'canvas_node_image',
    onFailedLoading: () => {
      node.imgs = undefined
      callback?.()
    },
  })
}

/**
 * Attaches a preview video to a node.
 */
export const useNodeVideo = (node: LGraphNode, callback?: () => void) => {
  node.previewMediaType = 'video'
  let minHeight = DEFAULT_VIDEO_SIZE
  let minWidth = 0
  let errorCodes: (number | undefined)[] = []

  const { handleWheel, handlePointerDown, handlePointerMove } =
    useCanvasInteractions()

  const findVideoWidget = () =>
    node.widgets?.find((w) => w.name === VIDEO_PREVIEW_WIDGET)

  const setMinDimensions = (video: HTMLVideoElement) => {
    const shownWidth = findVideoWidget()?.computeLayoutSize?.(node).minWidth
    const { minHeight: calculatedHeight, minWidth: calculatedWidth } =
      fitDimensionsToNodeWidth(
        video.videoWidth,
        video.videoHeight,
        shownWidth || node.size[0] || DEFAULT_VIDEO_SIZE,
      )

    minWidth = calculatedWidth
    minHeight = calculatedHeight
  }

  const loadElement = (url: string, signal: AbortSignal) => {
    const video = document.createElement('video')
    Object.assign(video, VIDEO_DEFAULT_OPTIONS)
    return loadMediaElement(video, url, signal, () => {
      errorCodes.push(video.error?.code)
    })
  }

  const addVideoDomWidget = (container: HTMLElement) => {
    const hasWidget = node.widgets?.some((w) => w.name === VIDEO_PREVIEW_WIDGET)
    if (!hasWidget) {
      const widget = node.addDOMWidget(
        VIDEO_PREVIEW_WIDGET,
        'video',
        container,
        {
          surfaces: { canvas: 'shown', vueNode: 'never', panel: 'never' },
          hideOnZoom: false,
          bindToWidgetList: true,
        },
      )
      managedVideoWidgets.set(node, widget)
      widget.serialize = false
      widget.computeLayoutSize = () => ({ minHeight, minWidth })

      const controller = new AbortController()
      const { signal } = controller
      container.addEventListener('wheel', handleWheel, { signal })
      container.addEventListener('pointermove', handlePointerMove, { signal })
      container.addEventListener('pointerdown', handlePointerDown, { signal })

      widget.onRemove = useChainCallback(widget.onRemove, () => {
        controller.abort()
        releaseManagedVideo(container)
      })
    }
  }

  const showInContainer = (element: HTMLElement) => {
    node.previewMediaType = 'video'
    if (!node.videoContainer) {
      node.videoContainer = createContainer()
      addVideoDomWidget(node.videoContainer)
    }
    releaseManagedVideo(node.videoContainer)
    node.videoContainer.replaceChildren(element)
  }

  const onLoaded = ([video, ...unusedVideos]: HTMLVideoElement[]) => {
    unusedVideos.forEach(releaseMediaElement)
    setMinDimensions(video)
    managedVideos.add(video)
    showInContainer(video)
    const widget = findVideoWidget()
    if (widget) widget.computeLayoutSize = () => ({ minHeight, minWidth })
    errorCodes = []
    callback?.()
  }

  return useNodePreview(node, {
    loadElement,
    onLoadStart: () => {
      errorCodes = []
    },
    onLoaded,
    telemetrySource: 'canvas_node_video',
    onFailedLoading: () => {
      const message = document.createElement('p')
      message.className = 'p-2 text-center text-sm'
      message.textContent = t(videoFailureMessageKey(errorCodes))
      errorCodes = []
      showInContainer(message)
      callback?.()
    },
  })
}
