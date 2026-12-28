import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { ResultItem } from '@comfyorg/graph-model/nodeOutput'
import { createMockLGraphNode } from '@comfyorg/litegraph/__fixtures__/litegraphTestUtils'
import type { LGraphCanvas } from '@comfyorg/litegraph/litegraph'
import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import { fireEvent, render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { getActivePinia } from 'pinia'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import { downloadFile } from '@/base/common/downloadUtil'
import { useSettingStore } from '@/platform/settings/settingStore'
import { describeImageLoadFailure } from '@/platform/telemetry/imageFailureDiagnostics'
import { runImageOutput } from '@/platform/telemetry/runImageOutput'
import { useTransformState } from '@/renderer/core/layout/transform/useTransformState'
import ImagePreview from '@/renderer/extensions/vueNodes/components/ImagePreview.vue'
import { useImagePreviewStore } from '@/renderer/extensions/vueNodes/stores/imagePreviewStore'
import { api } from '@/scripts/api'
import { openHdrViewer } from '@/services/hdrViewerService'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { resolveNode } from '@/utils/litegraphUtil'
/* oxlint-disable testing-library/no-container, testing-library/no-node-access */
/* oxlint-disable testing-library/prefer-user-event */

// Mock downloadFile to avoid DOM errors
vi.mock(import('@/base/common/downloadUtil'), () => ({
  downloadFile: vi.fn(),
}))

vi.mock(import('@/services/hdrViewerService'), () => ({
  openHdrViewer: vi.fn(),
}))

vi.mock(import('@comfyorg/telemetry'))

vi.mock(import('@/utils/litegraphUtil'), { spy: true })

vi.mock(import('@/platform/telemetry/imageFailureDiagnostics'), {
  spy: true,
})

function setZoom(scale: number) {
  useTransformState().syncWithCanvas(
    fromPartial<LGraphCanvas>({ ds: { offset: [0, 0], scale } }),
  )
}

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      g: {
        editOrMaskImage: 'Edit or mask image',
        downloadImage: 'Download image',
        downloadImages: 'Download images',
        removeImage: 'Remove image',
        viewImageOfTotal: 'View image {index} of {total}',
        imagePreview:
          'Image preview - Use arrow keys to navigate between images',
        errorLoadingImage: 'Error loading image',
        failedToDownloadImage: 'Failed to download image',
        calculatingDimensions: 'Calculating dimensions',
        imageFailedToLoad: 'Image failed to load',
        imageDoesNotExist: 'Image does not exist',
        unknownFile: 'Unknown file',
        loading: 'Loading',
        viewGrid: 'Grid view',
        galleryThumbnail: 'Gallery thumbnail',
      },
      hdrViewer: {
        hdrImage: 'HDR image',
        openInHdrViewer: 'Open in HDR Viewer',
      },
    },
  },
})

function outputItem(
  filename: string,
  overrides: Partial<AugmentedResultItem> = {},
): AugmentedResultItem {
  return {
    filename,
    subfolder: '',
    type: 'output',
    mediaType: 'images',
    nodeId: '1',
    ...overrides,
  }
}

function viewUrl(filename: string) {
  return `/api/view?filename=${filename}&type=output&subfolder=`
}

function settleBudget(...visibleNodeIds: number[]) {
  useImagePreviewStore().evaluateBudget(
    visibleNodeIds.map((id, index) => ({
      id: toNodeId(id),
      bounds: { left: index * 10, top: 0, right: index * 10 + 10, bottom: 10 },
    })),
    { left: 0, top: 0, right: 100, bottom: 100 },
  )
}

describe('ImagePreview', () => {
  beforeEach(() => {
    vi.mocked(useImagePreviewStore().getDisplayImage).mockImplementation(
      async (source) => ({ source }),
    )
    useSettingStore().settingValues['Comfy.Node.DownscaleImagePreviews'] = true
    setZoom(0.5)
  })

  const defaultProps = {
    items: [outputItem('test1.png'), outputItem('test2.png')],
  }
  const defaultUrls = [viewUrl('test1.png'), viewUrl('test2.png')]

  function renderImagePreview(props = {}) {
    return render(ImagePreview, {
      props: { ...defaultProps, ...props },
      global: {
        plugins: [getActivePinia()!, i18n],
        stubs: {
          'i-lucide:venetian-mask': true,
          'i-lucide:download': true,
          'i-lucide:x': true,
          'i-lucide:image-off': true,
        },
      },
    })
  }

  async function switchToGallery(user: ReturnType<typeof userEvent.setup>) {
    const thumbnails = screen.getAllByRole('button', { name: /^View image/ })
    await user.click(thumbnails[0])
    await nextTick()
  }

  it('counts an acknowledged output after a projection refresh and preview obstructions clear', async () => {
    const emit = vi.fn()
    const attempt = runImageOutput.start('local', emit)
    const source: ResultItem = { filename: 'render.png', type: 'output' }
    const parsed = outputItem('render.png')
    const projected = { ...parsed }
    attempt.beginSubmission(['1'])
    attempt.accept('tracked-run')
    runImageOutput.recordCachedNodes('tracked-run', [])
    runImageOutput.recordOutput('tracked-run', 1, { images: [source] })
    runImageOutput.projectImage([source], parsed, projected)

    const observers: IntersectionObserverCallback[] = []
    const NativeObserver = IntersectionObserver
    vi.stubGlobal(
      'IntersectionObserver',
      class extends NativeObserver {
        constructor(
          callback: IntersectionObserverCallback,
          options?: IntersectionObserverInit,
        ) {
          super(callback, options)
          observers.push(callback)
        }
      },
    )
    onTestFinished(() => {
      runImageOutput.observeFailure('tracked-run', 'cancelled')
      vi.unstubAllGlobals()
    })
    const { rerender } = renderImagePreview({ items: [projected] })
    const image = await screen.findByTestId<HTMLImageElement>('main-image')
    vi.spyOn(image, 'naturalWidth', 'get').mockReturnValue(32)
    vi.spyOn(image, 'naturalHeight', 'get').mockReturnValue(32)
    vi.spyOn(image, 'complete', 'get').mockReturnValue(true)
    vi.spyOn(image, 'currentSrc', 'get').mockReturnValue(image.src)
    vi.spyOn(image, 'decode').mockResolvedValue()
    const coveringNode = document.createElement('div')
    document.body.append(coveringNode)
    onTestFinished(() => coveringNode.remove())
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(coveringNode)

    await fireEvent.load(image)
    expect(emit).toHaveBeenCalledTimes(1)
    const observer = new NativeObserver(() => {})
    const notify = (isIntersecting: boolean) => {
      const entry = Object.assign(new IntersectionObserverEntry(), {
        target: image,
        isIntersecting,
        boundingClientRect: new DOMRect(0, 0, 32, 32),
        intersectionRect: new DOMRect(0, 0, 32, 32),
      })
      const callback = observers.at(-1)
      assert.exists(callback)
      callback([entry], observer)
    }
    notify(false)
    expect(emit).toHaveBeenCalledTimes(1)
    const refreshed = { ...parsed }
    runImageOutput.projectImage([source], parsed, refreshed)
    await rerender({ items: [refreshed] })
    expect(emit).toHaveBeenCalledTimes(1)
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    dialog.setAttribute('data-state', 'open')
    document.body.append(dialog)
    onTestFinished(() => dialog.remove())
    notify(true)
    expect(emit).toHaveBeenCalledTimes(1)

    const observe = vi.spyOn(NativeObserver.prototype, 'observe')
    dialog.remove()
    await vi.waitFor(() => expect(observe).toHaveBeenCalledWith(image))
    notify(true)
    expect(emit).toHaveBeenCalledTimes(1)

    observe.mockClear()
    const cssVisibility = vi
      .spyOn(image, 'checkVisibility')
      .mockReturnValue(false)
    image.style.opacity = '0'
    await vi.waitFor(() => expect(observe).toHaveBeenCalledWith(image))
    notify(true)
    expect(emit).toHaveBeenCalledTimes(1)

    observe.mockClear()
    cssVisibility.mockReturnValue(true)
    image.style.opacity = '1'
    await vi.waitFor(() => expect(observe).toHaveBeenCalledWith(image))
    notify(true)
    expect(emit).toHaveBeenCalledTimes(1)

    observe.mockClear()
    await vi.advanceTimersByTimeAsync(48)
    expect(observe).not.toHaveBeenCalled()

    coveringNode.dispatchEvent(new Event('scroll'))
    await vi.waitFor(() => expect(observe).toHaveBeenCalledWith(image))
    notify(true)
    expect(emit).toHaveBeenCalledTimes(1)

    observe.mockClear()
    const preview = image.parentElement
    assert.exists(preview)
    const opaqueCover = document.createElement('div')
    coveringNode.classList.add('lg-node')
    coveringNode.setAttribute('data-translucent', 'true')
    const hits = vi.fn(() => [coveringNode, opaqueCover, preview])
    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: hits,
    })
    onTestFinished(() => {
      Reflect.deleteProperty(document, 'elementsFromPoint')
    })
    coveringNode.setAttribute('data-ghost', 'true')
    await vi.waitFor(() => expect(observe).toHaveBeenCalledWith(image))
    notify(true)
    expect(emit).toHaveBeenCalledTimes(1)

    observe.mockClear()
    const clickCatcher = document.createElement('div')
    clickCatcher.setAttribute('data-preview-passthrough', '')
    vi.mocked(document.elementFromPoint).mockReturnValue(clickCatcher)
    hits.mockReturnValue([clickCatcher, opaqueCover, preview])
    notify(true)
    expect(emit).toHaveBeenCalledTimes(1)

    hits.mockReturnValue([clickCatcher, coveringNode, preview])
    window.dispatchEvent(new Event('resize'))
    await vi.waitFor(() => expect(observe).toHaveBeenCalledWith(image))
    notify(true)
    notify(true)
    expect(emit).toHaveBeenCalledTimes(2)
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: 'visible' }),
    )
  })

  it('shows a downscaled copy while keeping the full-resolution source', async () => {
    const { getDisplayImage } = useImagePreviewStore()
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:display-copy')
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    vi.mocked(getDisplayImage).mockResolvedValue({
      source: viewUrl('large.png'),
      blob: new Blob(['display pixels']),
      originalSize: { width: 4096, height: 2048 },
    })
    const { unmount } = renderImagePreview({
      items: [outputItem('large.png')],
    })

    const image = await screen.findByTestId<HTMLImageElement>('main-image')
    await vi.waitFor(() =>
      expect(image).toHaveAttribute('src', 'blob:display-copy'),
    )
    expect(image).toHaveAttribute('data-full-src', viewUrl('large.png'))
    vi.spyOn(image, 'naturalWidth', 'get').mockReturnValue(1024)
    vi.spyOn(image, 'naturalHeight', 'get').mockReturnValue(512)
    await fireEvent.load(image)
    expect(screen.getByText('4096 x 2048')).toBeVisible()
    expect(revoke).not.toHaveBeenCalledWith('blob:display-copy')
    unmount()
    expect(revoke).toHaveBeenCalledWith('blob:display-copy')
  })

  it('reports the original pixel count of a downscaled lone image until unmounted', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:display-copy')
    const store = useImagePreviewStore()
    vi.mocked(store.getDisplayImage).mockResolvedValue({
      source: viewUrl('large.png'),
      blob: new Blob(['display pixels']),
      originalSize: { width: 4096, height: 2048 },
    })
    const { unmount } = renderImagePreview({
      items: [outputItem('large.png')],
      nodeId: toNodeId(7),
      soleImage: true,
    })
    const image = await screen.findByTestId('main-image')
    await vi.waitFor(() =>
      expect(image).toHaveAttribute('src', 'blob:display-copy'),
    )
    await fireEvent.load(image)

    expect(store.budgetImages.get(toNodeId(7))?.pixels).toBe(8_388_608)
    unmount()
    expect(store.budgetImages.has(toNodeId(7))).toBe(false)
  })

  it('loads a promoted original directly when its in-budget size is remembered from an earlier load', async () => {
    const store = useImagePreviewStore()
    store.rememberImageSize(`${viewUrl('known.png')}&rand=0.1`, {
      width: 2048,
      height: 1024,
    })
    renderImagePreview({
      items: [outputItem('known.png')],
      nodeId: toNodeId(7),
      soleImage: true,
    })
    await vi.advanceTimersByTimeAsync(300)
    expect(store.budgetImages.get(toNodeId(7))?.pixels).toBe(2_097_152)

    settleBudget(7, 8)

    expect(await screen.findByTestId('main-image')).toHaveAttribute(
      'src',
      viewUrl('known.png'),
    )
    expect(store.getDisplayImage).not.toHaveBeenCalled()
  })

  it('downscales an image of remembered in-budget size only after the budget evaluates that image and leaves it out', async () => {
    const store = useImagePreviewStore()
    store.rememberImageSize(viewUrl('known.png'), { width: 2048, height: 1024 })
    renderImagePreview({
      items: [outputItem('known.png')],
      nodeId: toNodeId(7),
      soleImage: true,
    })
    await vi.advanceTimersByTimeAsync(300)
    expect(store.getDisplayImage).not.toHaveBeenCalled()

    settleBudget()

    await vi.waitFor(() =>
      expect(store.getDisplayImage).toHaveBeenCalledWith(
        viewUrl('known.png'),
        1024,
      ),
    )
  })

  it('keeps the first downscaled copy on screen once its in-budget size becomes known', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:display-copy')
    const store = useImagePreviewStore()
    const copy = Promise.resolve({
      source: viewUrl('fresh.png'),
      blob: new Blob(['display pixels']),
      originalSize: { width: 2048, height: 1024 },
    })
    vi.mocked(store.getDisplayImage).mockReturnValue(copy)
    vi.mocked(store.peekDisplayImage).mockReturnValue(copy)
    renderImagePreview({
      items: [outputItem('fresh.png')],
      nodeId: toNodeId(7),
      soleImage: true,
    })
    const image = await screen.findByTestId('main-image')
    await vi.waitFor(() =>
      expect(image).toHaveAttribute('src', 'blob:display-copy'),
    )
    await fireEvent.load(image)
    await vi.advanceTimersByTimeAsync(300)

    expect(store.budgetImages.get(toNodeId(7))?.pixels).toBe(2_097_152)
    expect(screen.getByTestId('main-image')).toHaveAttribute(
      'src',
      'blob:display-copy',
    )
  })

  it('keeps the downscaled copy when the original fails to decode', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:display-copy')
    const copy = Promise.resolve({
      source: viewUrl('large.png'),
      blob: new Blob(['display pixels']),
    })
    const { getDisplayImage, peekDisplayImage } = useImagePreviewStore()
    vi.mocked(getDisplayImage).mockReturnValue(copy)
    vi.mocked(peekDisplayImage).mockReturnValue(copy)
    vi.spyOn(HTMLImageElement.prototype, 'decode').mockRejectedValue(
      new DOMException('decode failed', 'EncodingError'),
    )
    const items = [outputItem('large.png')]
    const { rerender } = renderImagePreview({ items })
    const image = await screen.findByTestId('main-image')
    await vi.waitFor(() =>
      expect(image).toHaveAttribute('src', 'blob:display-copy'),
    )
    await fireEvent.load(image)

    await rerender({ items, fullResolution: true })
    await vi.advanceTimersByTimeAsync(300)

    expect(screen.getByTestId('main-image')).toHaveAttribute(
      'src',
      'blob:display-copy',
    )
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('retries a failed original once downscaling is turned off', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:display-copy')
    const copy = Promise.resolve({
      source: viewUrl('large.png'),
      blob: new Blob(['display pixels']),
    })
    const { getDisplayImage, peekDisplayImage } = useImagePreviewStore()
    vi.mocked(getDisplayImage).mockReturnValue(copy)
    vi.mocked(peekDisplayImage).mockReturnValue(copy)
    const decode = vi
      .spyOn(HTMLImageElement.prototype, 'decode')
      .mockRejectedValueOnce(new DOMException('decode failed', 'EncodingError'))
      .mockResolvedValue(undefined)
    renderImagePreview({
      items: [outputItem('large.png')],
      fullResolution: true,
    })
    const image = await screen.findByTestId('main-image')
    await vi.waitFor(() =>
      expect(image).toHaveAttribute('src', 'blob:display-copy'),
    )
    await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce())

    useSettingStore().settingValues['Comfy.Node.DownscaleImagePreviews'] = false

    await vi.waitFor(() =>
      expect(screen.getByTestId('main-image')).toHaveAttribute(
        'src',
        viewUrl('large.png'),
      ),
    )
  })

  it('downscales a region of a node with several images without waiting for the budget', async () => {
    const store = useImagePreviewStore()
    store.rememberImageSize(viewUrl('first.png'), { width: 2048, height: 1024 })
    renderImagePreview({
      items: [outputItem('first.png')],
      nodeId: toNodeId(7),
      soleImage: false,
    })

    await vi.waitFor(() =>
      expect(store.getDisplayImage).toHaveBeenCalledWith(
        viewUrl('first.png'),
        1024,
      ),
    )
    expect(store.budgetImages.has(toNodeId(7))).toBe(false)
  })

  it('downscales a new image of a node granted full resolution for its previous image', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:display-copy')
    const store = useImagePreviewStore()
    vi.mocked(store.getDisplayImage).mockImplementation(async (source) => ({
      source,
      blob: new Blob(['display pixels']),
    }))
    store.rememberImageSize(viewUrl('first.png'), { width: 2048, height: 1024 })
    store.rememberImageSize(viewUrl('second.png'), {
      width: 2048,
      height: 1024,
    })
    const props = { nodeId: toNodeId(7), soleImage: true }
    const { rerender } = renderImagePreview({
      ...props,
      items: [outputItem('first.png')],
    })
    await nextTick()
    settleBudget(7, 8)
    expect(await screen.findByTestId('main-image')).toHaveAttribute(
      'src',
      viewUrl('first.png'),
    )

    await rerender({ ...props, items: [outputItem('second.png')] })
    await vi.advanceTimersByTimeAsync(300)
    expect(screen.queryByTestId('main-image')?.getAttribute('src')).not.toBe(
      viewUrl('second.png'),
    )

    settleBudget()
    await vi.waitFor(() =>
      expect(screen.getByTestId('main-image')).toHaveAttribute(
        'src',
        'blob:display-copy',
      ),
    )
  })

  it('shows a loading skeleton instead of an unsourced image while the downscaled copy is pending', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:display-copy')
    const { getDisplayImage } = useImagePreviewStore()
    let resolve = (
      _image: Awaited<ReturnType<typeof getDisplayImage>>,
    ): void => {
      throw new Error('Display image promise was not initialized')
    }
    vi.mocked(getDisplayImage).mockReturnValue(
      new Promise((resolvePending) => {
        resolve = resolvePending
      }),
    )
    renderImagePreview({ items: [outputItem('large.png')] })

    await vi.advanceTimersByTimeAsync(300)
    expect(screen.queryByTestId('main-image')).not.toBeInTheDocument()
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument()

    resolve({ source: viewUrl('large.png'), blob: new Blob(['pixels']) })
    await vi.waitFor(() =>
      expect(screen.getByTestId('main-image')).toHaveAttribute(
        'src',
        'blob:display-copy',
      ),
    )
  })

  it('shows the original of a lone image when full resolution is requested', async () => {
    vi.mocked(useImagePreviewStore().getDisplayImage).mockResolvedValue({
      source: viewUrl('large.png'),
      blob: new Blob(['display pixels']),
    })
    renderImagePreview({
      items: [outputItem('large.png')],
      fullResolution: true,
    })

    const image = await screen.findByTestId('main-image')
    expect(image).toHaveAttribute('src', viewUrl('large.png'))
    expect(image).not.toHaveAttribute('data-full-src')
  })

  it('keeps the downscaled copy on screen until the original has decoded', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:display-copy')
    const copy = Promise.resolve({
      source: viewUrl('large.png'),
      blob: new Blob(['display pixels']),
    })
    const { getDisplayImage, peekDisplayImage } = useImagePreviewStore()
    vi.mocked(getDisplayImage).mockReturnValue(copy)
    vi.mocked(peekDisplayImage).mockReturnValue(copy)
    let finishDecode = () => {}
    vi.spyOn(HTMLImageElement.prototype, 'decode').mockReturnValue(
      new Promise<void>((resolve) => {
        finishDecode = resolve
      }),
    )
    const items = [outputItem('large.png')]
    const { rerender } = renderImagePreview({ items })
    const image = await screen.findByTestId('main-image')
    await vi.waitFor(() =>
      expect(image).toHaveAttribute('src', 'blob:display-copy'),
    )
    await fireEvent.load(image)

    await rerender({ items, fullResolution: true })
    await vi.advanceTimersByTimeAsync(300)
    expect(screen.getByTestId('main-image')).toHaveAttribute(
      'src',
      'blob:display-copy',
    )
    expect(
      screen.queryByRole('status', { name: 'Loading' }),
    ).not.toBeInTheDocument()

    finishDecode()
    await vi.waitFor(() =>
      expect(screen.getByTestId('main-image')).toHaveAttribute(
        'src',
        viewUrl('large.png'),
      ),
    )
  })

  it('recovers with the downscaled copy after the full-resolution image fails', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:display-copy')
    vi.mocked(useImagePreviewStore().getDisplayImage).mockResolvedValue({
      source: viewUrl('large.png'),
      blob: new Blob(['display pixels']),
    })
    const { rerender } = renderImagePreview({
      items: [outputItem('large.png')],
      fullResolution: true,
    })
    await fireEvent.error(await screen.findByTestId('main-image'))
    expect(screen.getByRole('alert')).toBeInTheDocument()

    await rerender({ items: [outputItem('large.png')], fullResolution: false })

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await vi.waitFor(() =>
      expect(screen.getByTestId('main-image')).toHaveAttribute(
        'src',
        'blob:display-copy',
      ),
    )
  })

  it('shows no loader when full resolution keeps the image already shown', async () => {
    const items = [outputItem('small.png')]
    const { rerender } = renderImagePreview({ items })
    const image = await screen.findByTestId('main-image')
    await vi.waitFor(() =>
      expect(image).toHaveAttribute('src', viewUrl('small.png')),
    )
    await fireEvent.load(image)

    await rerender({ items, fullResolution: true })
    await vi.advanceTimersByTimeAsync(300)

    expect(screen.getByTestId('main-image')).toBe(image)
    expect(
      screen.queryByRole('status', { name: 'Loading' }),
    ).not.toBeInTheDocument()
  })

  it('keeps downscaling a gallery of several images when full resolution is requested', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:display-copy')
    vi.mocked(useImagePreviewStore().getDisplayImage).mockResolvedValue({
      source: defaultUrls[0],
      blob: new Blob(['display pixels']),
    })
    renderImagePreview({ fullResolution: true })
    await switchToGallery(userEvent.setup())

    const image = screen.getByTestId('main-image')
    await vi.waitFor(() =>
      expect(image).toHaveAttribute('src', 'blob:display-copy'),
    )
    expect(image).toHaveAttribute('data-full-src', defaultUrls[0])
  })

  it('shows originals of every gallery image when downscaling is turned off', async () => {
    useSettingStore().settingValues['Comfy.Node.DownscaleImagePreviews'] = false
    setZoom(2)
    const { getDisplayImage } = useImagePreviewStore()
    vi.mocked(getDisplayImage).mockResolvedValue({
      source: defaultUrls[0],
      blob: new Blob(['display pixels']),
    })
    renderImagePreview()
    await switchToGallery(userEvent.setup())

    const image = screen.getByTestId('main-image')
    await vi.waitFor(() => expect(image).toHaveAttribute('src', defaultUrls[0]))
    expect(image).not.toHaveAttribute('data-full-src')
    expect(getDisplayImage).not.toHaveBeenCalled()
  })

  it('clears the previous copy while the next gallery image is pending', async () => {
    const { getDisplayImage } = useImagePreviewStore()
    let nextCopy = 0
    vi.spyOn(URL, 'createObjectURL').mockImplementation(
      () => `blob:copy-${nextCopy++}`,
    )
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    let resolveNext = (
      _image: Awaited<ReturnType<typeof getDisplayImage>>,
    ): void => {
      throw new Error('Next image promise was not initialized')
    }
    const next = new Promise<Awaited<ReturnType<typeof getDisplayImage>>>(
      (resolve) => {
        resolveNext = resolve
      },
    )
    vi.mocked(getDisplayImage)
      .mockResolvedValueOnce({
        source: defaultUrls[0],
        blob: new Blob(['first image']),
      })
      .mockReturnValueOnce(next)
    renderImagePreview()
    await nextTick()
    expect(getDisplayImage).not.toHaveBeenCalled()
    const user = userEvent.setup()
    await switchToGallery(user)
    await vi.waitFor(() =>
      expect(screen.getByTestId('main-image')).toHaveAttribute(
        'src',
        'blob:copy-0',
      ),
    )

    await user.click(screen.getByRole('button', { name: 'View image 2 of 2' }))
    expect(screen.queryByTestId('main-image')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(revoke).toHaveBeenCalledWith('blob:copy-0')
    resolveNext({
      source: defaultUrls[1],
      blob: new Blob(['second image']),
    })
    await vi.waitFor(() =>
      expect(screen.getByTestId('main-image')).toHaveAttribute(
        'src',
        'blob:copy-1',
      ),
    )
    expect(screen.getByTestId('main-image')).toHaveAttribute(
      'data-full-src',
      defaultUrls[1],
    )
    await user.keyboard('{Escape}')
    await vi.waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:copy-1'))
    expect(screen.queryByTestId('main-image')).not.toBeInTheDocument()
    expect(getDisplayImage).toHaveBeenCalledTimes(2)
  })

  describe('background preloading', () => {
    const batch = [0, 1, 2, 3].map((i) => viewUrl(`batch${i}.png`))
    const batchItems = [0, 1, 2, 3].map((i) => outputItem(`batch${i}.png`))

    it.for([
      { name: 'zoomed out', zoom: 0.5, preloaded: [] },
      { name: 'zoomed in', zoom: 1, preloaded: batch },
    ])(
      'preloads display copies of a grid only when $name',
      async ({ zoom, preloaded }) => {
        setZoom(zoom)
        renderImagePreview({ items: batchItems })
        await nextTick()

        const requested = vi
          .mocked(useImagePreviewStore().getDisplayImage)
          .mock.calls.map(([source]) => source)
        expect(requested).toEqual(preloaded)
      },
    )

    it('preloads only the gallery neighbors when zoomed in', async () => {
      setZoom(1)
      const { getDisplayImage } = useImagePreviewStore()
      renderImagePreview({ items: batchItems })
      const user = userEvent.setup()
      await switchToGallery(user)
      vi.mocked(getDisplayImage).mockClear()

      await user.keyboard('{ArrowRight}')
      await nextTick()

      const requested = vi
        .mocked(getDisplayImage)
        .mock.calls.map(([source]) => source)
      expect(requested).toEqual(
        expect.arrayContaining([batch[0], batch[1], batch[2]]),
      )
      expect(requested).not.toContain(batch[3])
    })
  })

  it('does not render when no items provided', () => {
    const { container } = renderImagePreview({ items: [] })

    expect(container.querySelector('.image-preview')).not.toBeInTheDocument()
  })

  it.for([
    {
      name: 'a node with several saved outputs',
      props: { nodeId: '1' },
      images: [{ filename: 'test1.png' }, { filename: 'test2.png' }],
      expected: 1,
    },
    {
      name: 'a node with a single saved output',
      props: { nodeId: '1' },
      images: [{ filename: 'test1.png' }],
      expected: 0,
    },
    {
      name: 'previews that are not saved outputs',
      props: { nodeId: '1' },
      images: [],
      expected: 0,
    },
    {
      name: 'images without a node',
      props: {},
      images: [{ filename: 'test1.png' }, { filename: 'test2.png' }],
      expected: 0,
    },
  ] satisfies {
    name: string
    props: { nodeId?: string }
    images: ResultItem[]
    expected: number
  }[])(
    'offers downloading all images in the grid for $name',
    ({ props, images, expected }) => {
      vi.mocked(resolveNode).mockReturnValue(createMockLGraphNode({ id: 1 }))
      vi.spyOn(useNodeOutputStore(), 'getNodeOutputs').mockReturnValue({
        images,
      })

      renderImagePreview(props)

      expect(
        screen.queryAllByRole('button', { name: 'Download images' }),
      ).toHaveLength(expected)
    },
  )

  it('offers only the single image download in gallery view', async () => {
    vi.mocked(resolveNode).mockReturnValue(createMockLGraphNode({ id: 1 }))
    vi.spyOn(useNodeOutputStore(), 'getNodeOutputs').mockReturnValue({
      images: [{ filename: 'test1.png' }, { filename: 'test2.png' }],
    })
    renderImagePreview({ nodeId: '1' })
    const user = userEvent.setup()

    await switchToGallery(user)

    expect(
      screen.getByRole('button', { name: 'Download image' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Download images' }),
    ).not.toBeInTheDocument()
  })

  it('offers the HDR viewer without a persistent loader for exr outputs', async () => {
    renderImagePreview({ items: [outputItem('out.exr')] })
    await vi.advanceTimersByTimeAsync(300)

    expect(screen.getByTestId('hdr-open-button')).toBeInTheDocument()
    expect(screen.queryByTestId('main-image')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('status', { name: 'Loading' }),
    ).not.toBeInTheDocument()
  })

  it('shows the server preview of an exr output and still offers the HDR viewer', async () => {
    renderImagePreview({
      items: [outputItem('out.exr', { preview_id: 'p1' })],
    })
    const user = userEvent.setup()

    expect(screen.getByTestId('main-image')).toHaveAttribute(
      'src',
      '/api/assets/p1/content?disposition=inline',
    )

    await user.click(screen.getByRole('button', { name: 'Open in HDR Viewer' }))

    expect(openHdrViewer).toHaveBeenCalledWith(viewUrl('out.exr'))
  })

  it('displays calculating dimensions text in gallery mode', async () => {
    renderImagePreview({ items: [defaultProps.items[0]] })

    screen.getByText('Calculating dimensions')
  })

  it('shows navigation dots for multiple images in gallery mode', async () => {
    renderImagePreview()
    const user = userEvent.setup()
    await switchToGallery(user)

    const navigationDots = screen.getAllByRole('button', {
      name: /View image/,
    })
    expect(navigationDots).toHaveLength(2)
  })

  it('does not show navigation dots for single image', () => {
    renderImagePreview({ items: [defaultProps.items[0]] })

    const navigationDots = screen.queryAllByRole('button', {
      name: /View image/,
    })
    expect(navigationDots).toHaveLength(0)
  })

  it('does not show mask/edit button for multiple images in gallery mode', async () => {
    renderImagePreview()
    const user = userEvent.setup()
    await switchToGallery(user)

    expect(
      screen.queryByRole('button', { name: 'Edit or mask image' }),
    ).not.toBeInTheDocument()
  })

  it('hides mask and download buttons when image fails to load', async () => {
    renderImagePreview({ items: [defaultProps.items[0]] })

    expect(
      screen.getByRole('button', { name: 'Edit or mask image' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Download image' }),
    ).toBeInTheDocument()

    await vi.waitFor(() =>
      expect(screen.getByTestId('main-image')).toHaveAttribute('src'),
    )
    await fireEvent.error(screen.getByTestId('main-image'))
    await nextTick()

    expect(
      screen.queryByRole('button', { name: 'Edit or mask image' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Download image' }),
    ).not.toBeInTheDocument()
    // The report is emitted behind a diagnostic probe, so the error UI above
    // asserts synchronously while the telemetry needs the probe to settle.
    await vi.waitFor(() =>
      expect(
        useTelemetry()?.trackImageLoadFailed,
      ).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          source: 'node_image_preview',
          probe_outcome: expect.any(String),
          page_age_ms: expect.any(Number),
        }),
      ),
    )
  })

  describe('recovering a failed preview (FRONT-4617)', () => {
    async function failMainImage() {
      await vi.waitFor(() =>
        expect(screen.getByTestId('main-image')).toHaveAttribute('src'),
      )
      await fireEvent.error(screen.getByTestId('main-image'))
      await nextTick()
      expect(screen.getByRole('alert')).toBeInTheDocument()
    }

    it('retries the image when the network comes back online', async () => {
      renderImagePreview({ items: [outputItem('saved.png')] })
      await failMainImage()

      window.dispatchEvent(new Event('online'))

      await vi.waitFor(() =>
        expect(screen.getByTestId('main-image')).toHaveAttribute(
          'src',
          viewUrl('saved.png'),
        ),
      )
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('retries the image after a run finishes, e.g. once a missing input was uploaded', async () => {
      renderImagePreview({
        items: [outputItem('example.png', { type: 'input' })],
      })
      await failMainImage()

      api.dispatchCustomEvent('execution_success', {
        prompt_id: 'run-1',
        timestamp: 0,
      })

      await vi.waitFor(() =>
        expect(screen.getByTestId('main-image')).toBeInTheDocument(),
      )
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('reports the failure once when a retry fails again', async () => {
      renderImagePreview({ items: [outputItem('gone.png')] })
      await failMainImage()
      expect(describeImageLoadFailure).toHaveBeenCalledOnce()

      window.dispatchEvent(new Event('online'))
      await failMainImage()

      expect(describeImageLoadFailure).toHaveBeenCalledOnce()
    })

    it('reports each distinct image once when switching between failed images', async () => {
      renderImagePreview({
        items: [outputItem('first.png'), outputItem('second.png')],
      })
      const user = userEvent.setup()
      await switchToGallery(user)
      const dots = () => screen.getAllByRole('button', { name: /View image/ })

      await failMainImage()
      await user.click(dots()[1])
      await failMainImage()
      await user.click(dots()[0])
      await failMainImage()

      expect(describeImageLoadFailure).toHaveBeenCalledTimes(2)
    })

    it('shows the recovered downscaled copy when the retried original fails first', async () => {
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:recovered-copy')
      renderImagePreview({ items: [outputItem('late.png')] })
      await failMainImage()

      type DisplayCopy = { source: string; blob: Blob }
      let resolve: (copy: DisplayCopy) => void = () => {}
      const promise = new Promise<DisplayCopy>((settle) => {
        resolve = settle
      })
      vi.mocked(useImagePreviewStore().getDisplayImage).mockReturnValue(promise)
      window.dispatchEvent(new Event('online'))
      await failMainImage()

      resolve({ source: viewUrl('late.png'), blob: new Blob(['pixels']) })

      await vi.waitFor(() =>
        expect(screen.getByTestId('main-image')).toHaveAttribute(
          'src',
          'blob:recovered-copy',
        ),
      )
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('leaves a loaded image alone when the network comes back', async () => {
      renderImagePreview({ items: [outputItem('fine.png')] })
      const image = await screen.findByTestId('main-image')

      window.dispatchEvent(new Event('online'))
      await nextTick()

      expect(screen.getByTestId('main-image')).toBe(image)
    })
  })

  it('handles download button click', async () => {
    renderImagePreview({ items: [defaultProps.items[0]] })
    const user = userEvent.setup()

    const downloadButton = screen.getByRole('button', {
      name: 'Download image',
    })
    await user.click(downloadButton)

    expect(downloadFile).toHaveBeenCalledWith(
      defaultUrls[0],
      undefined,
      'node_preview',
    )
  })

  it('switches images when navigation dots are clicked', async () => {
    renderImagePreview()
    const user = userEvent.setup()
    await switchToGallery(user)

    // Initially shows first image
    expect(screen.getByRole('img')).toHaveAttribute('src', defaultUrls[0])

    // Click second navigation dot
    const navigationDots = screen.getAllByRole('button', {
      name: /View image/,
    })
    await user.click(navigationDots[1])
    await nextTick()

    expect(screen.getByRole('img')).toHaveAttribute('src', defaultUrls[1])
  })

  it('marks active navigation dot with aria-current', async () => {
    renderImagePreview()
    const user = userEvent.setup()
    await switchToGallery(user)

    const navigationDots = screen.getAllByRole('button', {
      name: /View image/,
    })

    // First dot should be active
    expect(navigationDots[0]).toHaveAttribute('aria-current', 'true')
    expect(navigationDots[1]).not.toHaveAttribute('aria-current')

    await user.click(navigationDots[1])
    await nextTick()

    // Second dot should now be active
    expect(navigationDots[0]).not.toHaveAttribute('aria-current')
    expect(navigationDots[1]).toHaveAttribute('aria-current', 'true')
  })

  it('has proper accessibility attributes', async () => {
    renderImagePreview({ items: [defaultProps.items[0]] })

    expect(await screen.findByRole('img')).toHaveAttribute(
      'alt',
      'View image 1 of 1',
    )
  })

  it('updates alt text when switching images', async () => {
    renderImagePreview()
    const user = userEvent.setup()
    await switchToGallery(user)

    expect(screen.getByRole('img')).toHaveAttribute('alt', 'View image 1 of 2')

    // Switch to second image
    const navigationDots = screen.getAllByRole('button', {
      name: /View image/,
    })
    await user.click(navigationDots[1])
    await nextTick()

    expect(screen.getByRole('img')).toHaveAttribute('alt', 'View image 2 of 2')
  })

  describe('keyboard navigation', () => {
    it.for([
      { keys: '{ArrowRight}', index: 1 },
      { keys: '{ArrowRight}{ArrowLeft}', index: 0 },
      { keys: '{ArrowRight}{ArrowRight}', index: 0 },
      { keys: '{ArrowLeft}', index: 1 },
      { keys: '{ArrowRight}{Home}', index: 0 },
      { keys: '{End}', index: 1 },
    ])('navigates with $keys to image $index', async ({ keys, index }) => {
      renderImagePreview()
      const user = userEvent.setup()
      await switchToGallery(user)
      await user.click(screen.getByRole('region'))

      await user.keyboard(keys)

      await vi.waitFor(() =>
        expect(screen.getByTestId('main-image')).toHaveAttribute(
          'src',
          defaultUrls[index],
        ),
      )
    })

    it('ignores arrow keys in grid mode', async () => {
      const { container } = renderImagePreview()

      const gridThumbnails = screen.getAllByRole('button', {
        name: /^View image/,
      })
      expect(gridThumbnails).toHaveLength(2)

      const preview = container.querySelector('.image-preview') as HTMLElement
      await fireEvent.keyDown(preview, { key: 'ArrowRight' })
      await nextTick()

      expect(screen.queryByRole('region')).not.toBeInTheDocument()
    })

    it('ignores arrow keys for single image', async () => {
      renderImagePreview({
        items: [defaultProps.items[0]],
      })
      const user = userEvent.setup()
      await user.click(screen.getByRole('region'))

      await user.keyboard('{ArrowRight}')

      await vi.waitFor(() =>
        expect(screen.getByRole('img')).toHaveAttribute('src', defaultUrls[0]),
      )
    })
  })

  describe('grid view', () => {
    it('defaults to gallery mode for single image', () => {
      renderImagePreview({ items: [defaultProps.items[0]] })

      screen.getByRole('region')
      const gridThumbnails = screen.queryAllByRole('button', {
        name: /^View image/,
      })
      expect(gridThumbnails).toHaveLength(0)
    })

    it('switches to gallery mode when grid thumbnail is clicked', async () => {
      renderImagePreview()
      const user = userEvent.setup()

      const thumbnails = screen.getAllByRole('button', {
        name: /^View image/,
      })
      await user.click(thumbnails[1])
      await nextTick()

      const mainImg = screen.getByTestId('main-image')
      expect(mainImg).toHaveAttribute('src', defaultUrls[1])
    })

    it('shows back-to-grid button next to navigation dots', async () => {
      renderImagePreview()
      const user = userEvent.setup()
      await switchToGallery(user)

      const gridButtons = screen.getAllByRole('button', { name: 'Grid view' })
      expect(gridButtons.length).toBeGreaterThanOrEqual(1)
    })

    it('switches back to grid mode via back-to-grid button', async () => {
      renderImagePreview()
      const user = userEvent.setup()
      await switchToGallery(user)

      const gridButtons = screen.getAllByRole('button', { name: 'Grid view' })
      await user.click(gridButtons[0])
      await nextTick()

      const gridThumbnails = screen.getAllByRole('button', {
        name: /^View image/,
      })
      expect(gridThumbnails).toHaveLength(2)
    })

    it('resets to grid mode when URLs change to multiple images', async () => {
      const { rerender } = renderImagePreview()
      const user = userEvent.setup()
      await switchToGallery(user)

      // Verify we're in gallery mode
      screen.getByRole('region')

      // Change URLs
      await rerender({
        items: [
          outputItem('new1.png'),
          outputItem('new2.png'),
          outputItem('new3.png'),
        ],
      })
      await nextTick()

      // Should be back in grid mode
      const gridThumbnails = screen.getAllByRole('button', {
        name: /^View image/,
      })
      expect(gridThumbnails).toHaveLength(3)
    })

    it.for([
      { thumbnail: 'first', index: 0 },
      { thumbnail: 'second', index: 1 },
      { thumbnail: 'third', index: 2 },
    ])(
      'ignores a load failure of the $thumbnail thumbnail from a replaced batch',
      async ({ index }) => {
        const errorHandler = vi.fn()
        const { rerender } = render(ImagePreview, {
          props: {
            items: [
              outputItem('old1.png'),
              outputItem('old2.png'),
              outputItem('old3.png'),
            ],
          },
          global: {
            plugins: [getActivePinia()!, i18n],
            config: { errorHandler },
          },
        })
        const replacedThumbnails = screen.getAllByAltText(/^Gallery thumbnail/)

        await rerender({ items: [outputItem('new.exr', { preview_id: 'p1' })] })
        await fireEvent.error(replacedThumbnails[index])

        expect(errorHandler).not.toHaveBeenCalled()
        expect(screen.getByTestId('main-image')).toBeInTheDocument()
      },
    )
  })

  describe('batch shrinking under the selected image', () => {
    it.for([
      { mode: 'downscaled', downscale: true, fullResolution: undefined },
      {
        mode: 'full-size setting',
        downscale: false,
        fullResolution: undefined,
      },
      { mode: 'full-resolution prop', downscale: true, fullResolution: true },
    ] as const)(
      'keeps rendering when the selected image is dropped from the batch ($mode)',
      async ({ downscale, fullResolution }) => {
        useSettingStore().settingValues['Comfy.Node.DownscaleImagePreviews'] =
          downscale
        const errorHandler = vi.fn()
        const { rerender } = render(ImagePreview, {
          props: { fullResolution, items: [outputItem('first.png')] },
          global: {
            plugins: [getActivePinia()!, i18n],
            config: { errorHandler },
          },
        })
        await rerender({
          fullResolution,
          items: [
            outputItem('old1.png'),
            outputItem('old2.png'),
            outputItem('old3.png'),
          ],
        })
        const user = userEvent.setup()
        const thumbnails = screen.getAllByRole('button', {
          name: /^View image/,
        })
        await user.click(thumbnails[2])
        await nextTick()

        await rerender({ fullResolution, items: [outputItem('new.png')] })
        await nextTick()

        expect(errorHandler).not.toHaveBeenCalled()
        await vi.waitFor(() =>
          expect(screen.getByRole('img')).toHaveAttribute(
            'src',
            viewUrl('new.png'),
          ),
        )
      },
    )
  })

  describe('legacy node image sync', () => {
    it('syncs the loaded image onto its node', async () => {
      const sync = vi.spyOn(useNodeOutputStore(), 'syncLegacyNodeImgs')
      renderImagePreview({
        items: [outputItem('test1.png', { type: 'input' })],
        nodeId: '1',
      })

      const img = await screen.findByRole('img')
      await fireEvent.load(img)

      expect(sync).toHaveBeenCalledWith('1', img, 0)
    })

    it('ignores an image that finishes loading after unmount', async () => {
      const sync = vi.spyOn(useNodeOutputStore(), 'syncLegacyNodeImgs')
      const { unmount } = renderImagePreview({
        items: [outputItem('test1.png', { type: 'input' })],
        nodeId: '1',
      })
      const img = await screen.findByRole('img')

      unmount()
      await fireEvent.load(img)

      expect(sync).not.toHaveBeenCalled()
    })
  })

  describe('batch cycling with identical URLs', () => {
    it('should not enter persistent loading state when cycling through identical images', async () => {
      const user = userEvent.setup({
        advanceTimers: vi.advanceTimersByTime,
      })
      const sameItem = outputItem('test.png')
      const { container } = renderImagePreview({
        items: [sameItem, { ...sameItem }, { ...sameItem }],
      })
      await switchToGallery(user)

      // Simulate initial image load
      await fireEvent.load(await screen.findByRole('img'))
      await nextTick()
      expect(
        container.querySelector('[aria-busy="true"]'),
      ).not.toBeInTheDocument()

      // Click second navigation dot to cycle
      const dots = screen.getAllByRole('button', { name: /View image/ })
      await user.click(dots[1])
      await nextTick()

      // Advance past the delayed loader timeout
      await vi.advanceTimersByTimeAsync(300)
      await nextTick()

      // Should NOT be in loading state since URL didn't change
      expect(
        container.querySelector('[aria-busy="true"]'),
      ).not.toBeInTheDocument()
    })
  })

  describe('URL change detection', () => {
    it('should NOT reset loading state when items prop is reassigned with identical URLs', async () => {
      const user = userEvent.setup({
        advanceTimers: vi.advanceTimersByTime,
      })
      const items = [outputItem('test.png')]
      const { container, rerender } = renderImagePreview({ items })
      void user

      // Simulate image load completing
      await fireEvent.load(await screen.findByRole('img'))
      await nextTick()

      // Verify loader is hidden after load
      expect(
        container.querySelector('[aria-busy="true"]'),
      ).not.toBeInTheDocument()

      // Reassign with new array reference but same content
      await rerender({ items: items.map((item) => ({ ...item })) })
      await nextTick()

      // Advance past the 250ms delayed loader timeout
      await vi.advanceTimersByTimeAsync(300)
      await nextTick()

      // Loading state should NOT have been reset
      expect(
        container.querySelector('[aria-busy="true"]'),
      ).not.toBeInTheDocument()
    })

    it('should reset loading state when items prop changes to different URLs', async () => {
      const user = userEvent.setup({
        advanceTimers: vi.advanceTimersByTime,
      })
      const items = [outputItem('test.png')]
      const { container, rerender } = renderImagePreview({ items })

      // Simulate image load completing
      await fireEvent.load(await screen.findByRole('img'))
      await nextTick()

      // Verify loader is hidden
      expect(
        container.querySelector('[aria-busy="true"]'),
      ).not.toBeInTheDocument()

      void user
      // Change to different URL
      await rerender({ items: [outputItem('different.png')] })
      await nextTick()

      // Advance past the 250ms delayed loader timeout
      await vi.advanceTimersByTimeAsync(300)
      await nextTick()

      expect(container.querySelector('[aria-busy="true"]')).toBeInTheDocument()
    })

    it('should handle empty to non-empty URL transitions correctly', async () => {
      const { container, rerender } = renderImagePreview({ items: [] })

      expect(container.querySelector('.image-preview')).not.toBeInTheDocument()

      await rerender({ items: [outputItem('test.png')] })
      await nextTick()

      expect(container.querySelector('.image-preview')).toBeInTheDocument()
      expect(await screen.findByRole('img')).toBeInTheDocument()
    })
  })
})
