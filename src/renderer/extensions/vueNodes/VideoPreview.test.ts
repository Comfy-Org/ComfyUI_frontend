import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { createNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import { fireEvent, render, screen } from '@testing-library/vue'
import { getActivePinia } from 'pinia'
import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import type { ComponentProps } from 'vue-component-type-helpers'
import { createI18n } from 'vue-i18n'

import { resetImageFailureProbesForTest } from '@/platform/telemetry/imageFailureDiagnostics'
import VideoPreview from '@/renderer/extensions/vueNodes/VideoPreview.vue'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'

vi.mock(import('@/base/common/downloadUtil'), () => ({
  downloadFile: vi.fn(),
}))

vi.mock(import('@comfyorg/telemetry'))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      g: {
        downloadVideo: 'Download video',
        removeVideo: 'Remove video',
        viewVideoOfTotal: 'View video {index} of {total}',
        videoPreview:
          'Video preview - Use arrow keys to navigate between videos',
        errorLoadingVideo: 'Error loading video',
        failedToDownloadVideo: 'Failed to download video',
        calculatingDimensions: 'Calculating dimensions',
        videoFailedToLoad: 'Video failed to load',
        loading: 'Loading',
      },
    },
  },
})

describe('VideoPreview', () => {
  const defaultProps: ComponentProps<typeof VideoPreview> = {
    imageUrls: [
      '/api/view?filename=test1.mp4&type=output',
      '/api/view?filename=test2.mp4&type=output',
    ],
  }

  function renderVideoPreview(
    props: Partial<ComponentProps<typeof VideoPreview>> = {},
  ) {
    return render(VideoPreview, {
      props: { ...defaultProps, ...props } as ComponentProps<
        typeof VideoPreview
      >,
      global: {
        plugins: [getActivePinia()!, i18n],
      },
    })
  }

  it('retains whole-result removal for callers without output items', async () => {
    const remove = vi
      .spyOn(useNodeOutputStore(), 'removeNodeOutputs')
      .mockReturnValue(true)
    renderVideoPreview({ nodeId: toNodeId(7) })

    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.hover(screen.getByRole('region', { name: /Video preview/ }))
    await user.click(screen.getByRole('button', { name: 'Remove video' }))

    expect(remove).toHaveBeenCalledExactlyOnceWith(toNodeId(7))
  })

  it('removes a promoted video from the interior execution that supplied it', async () => {
    const remove = vi
      .spyOn(useNodeOutputStore(), 'removeExecutionOutputItems')
      .mockReturnValue()
    const source = createNodeExecutionId([5, 12])
    const outputItems = [
      {
        filename: 'clip.mp4',
        mediaType: 'video',
        nodeId: '12',
        subfolder: '',
        type: 'output',
      },
    ] as const
    renderVideoPreview({
      nodeId: toNodeId(5),
      sourceExecutionId: source,
      outputItems,
    })

    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.hover(screen.getByRole('region', { name: /Video preview/ }))
    await user.click(screen.getByRole('button', { name: 'Remove video' }))

    expect(remove).toHaveBeenCalledExactlyOnceWith(source, outputItems)
  })

  describe('load failure telemetry', () => {
    it('reports the media error code from the video element', async () => {
      resetImageFailureProbesForTest()
      vi.mocked(fetch).mockImplementation(
        async () => new Response(null, { status: 200 }),
      )
      renderVideoPreview({
        imageUrls: ['/api/view?filename=prores.mov&type=output'],
      })
      const video = screen.getByTestId('main-video')
      Object.defineProperty(video, 'error', {
        configurable: true,
        get: () => ({ code: 4 }),
      })

      await fireEvent.error(video)

      await vi.waitFor(() =>
        expect(
          useTelemetry()?.trackImageLoadFailed,
        ).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            source: 'node_video_preview',
            media_error_code: 4,
          }),
        ),
      )
    })

    it('reports a failed video load once, attributed to the Vue node preview', async () => {
      resetImageFailureProbesForTest()
      vi.mocked(fetch).mockImplementation(
        async () => new Response(null, { status: 404 }),
      )
      renderVideoPreview({
        imageUrls: ['/api/view?filename=broken.mp4&type=output'],
      })

      await fireEvent.error(screen.getByTestId('main-video'))
      await nextTick()

      expect(screen.getByTestId('error-loading-video')).toBeInTheDocument()
      await vi.waitFor(() =>
        expect(
          useTelemetry()?.trackImageLoadFailed,
        ).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            source: 'node_video_preview',
            resource_kind: 'output',
            probe_outcome: 'probed',
            status: 404,
            page_age_ms: expect.any(Number),
          }),
        ),
      )
    })
  })

  describe('stalled load', () => {
    const videoRegion = () =>
      screen.getByRole('region', { name: /Video preview/ })

    it('brings the loader down and reports a stall when neither loadeddata nor error arrives', async () => {
      resetImageFailureProbesForTest()
      vi.mocked(fetch).mockImplementation(
        async () => new Response(null, { status: 200 }),
      )
      renderVideoPreview({
        imageUrls: ['/api/view?filename=stalled.mp4&type=output'],
      })

      expect(videoRegion()).toHaveAttribute('aria-busy', 'true')

      await vi.advanceTimersByTimeAsync(8192)
      await nextTick()

      expect(videoRegion()).toHaveAttribute('aria-busy', 'false')
      expect(screen.getByTestId('main-video')).toBeInTheDocument()
      expect(
        screen.queryByTestId('error-loading-video'),
      ).not.toBeInTheDocument()

      await vi.waitFor(() =>
        expect(
          useTelemetry()?.trackImageLoadFailed,
        ).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            source: 'node_video_preview',
            timed_out: true,
            attempts: 1,
            resource_kind: 'output',
            status: 200,
          }),
        ),
      )
    })

    it('does not report a load that completes before the timeout', async () => {
      resetImageFailureProbesForTest()
      renderVideoPreview({
        imageUrls: ['/api/view?filename=fine.mp4&type=output'],
      })

      await fireEvent.loadedData(screen.getByTestId('main-video'))
      await nextTick()
      await vi.advanceTimersByTimeAsync(8192 * 2)

      expect(videoRegion()).toHaveAttribute('aria-busy', 'false')
      expect(useTelemetry()?.trackImageLoadFailed).not.toHaveBeenCalled()
    })

    it('reveals without reporting when the browser stopped after metadata', async () => {
      resetImageFailureProbesForTest()
      renderVideoPreview({
        imageUrls: ['/api/view?filename=suspended.mp4&type=output'],
      })
      const video = screen.getByTestId('main-video')
      Object.defineProperty(video, 'readyState', {
        configurable: true,
        get: () => 1,
      })

      await vi.advanceTimersByTimeAsync(8192)
      await nextTick()

      expect(videoRegion()).toHaveAttribute('aria-busy', 'false')
      expect(useTelemetry()?.trackImageLoadFailed).not.toHaveBeenCalled()
    })

    it('gives a newly selected video its own full timeout', async () => {
      resetImageFailureProbesForTest()
      vi.mocked(fetch).mockImplementation(
        async () => new Response(null, { status: 200 }),
      )
      renderVideoPreview()
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

      await vi.advanceTimersByTimeAsync(8000)
      await user.click(
        screen.getByRole('button', { name: 'View video 2 of 2' }),
      )
      await vi.advanceTimersByTimeAsync(8000)
      await nextTick()

      expect(videoRegion()).toHaveAttribute('aria-busy', 'true')
      expect(useTelemetry()?.trackImageLoadFailed).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(192)
      await nextTick()

      expect(videoRegion()).toHaveAttribute('aria-busy', 'false')
      await vi.waitFor(() =>
        expect(
          useTelemetry()?.trackImageLoadFailed,
        ).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            timed_out: true,
            resource_kind: 'output',
          }),
        ),
      )
    })

    it('does not report the same load again when it errors after a stall', async () => {
      resetImageFailureProbesForTest()
      vi.mocked(fetch).mockImplementation(
        async () => new Response(null, { status: 200 }),
      )
      renderVideoPreview({
        imageUrls: ['/api/view?filename=late-error.mp4&type=output'],
      })

      await vi.advanceTimersByTimeAsync(8192)
      await nextTick()
      await vi.waitFor(() =>
        expect(useTelemetry()?.trackImageLoadFailed).toHaveBeenCalledOnce(),
      )

      await fireEvent.error(screen.getByTestId('main-video'))
      await nextTick()
      await vi.advanceTimersByTimeAsync(0)

      expect(screen.getByTestId('error-loading-video')).toBeInTheDocument()
      expect(useTelemetry()?.trackImageLoadFailed).toHaveBeenCalledOnce()
    })
    it('reports an error from a recreated element for the same URL after a stall', async () => {
      resetImageFailureProbesForTest()
      vi.mocked(fetch).mockImplementation(
        async () => new Response(null, { status: 200 }),
      )
      const sameUrl = '/api/view?filename=twice.mp4&type=output'
      renderVideoPreview({ imageUrls: [sameUrl, sameUrl] })
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

      await vi.advanceTimersByTimeAsync(8192)
      await nextTick()
      await fireEvent.error(screen.getByTestId('main-video'))
      await vi.waitFor(() =>
        expect(useTelemetry()?.trackImageLoadFailed).toHaveBeenCalledOnce(),
      )

      await user.click(
        screen.getByRole('button', { name: 'View video 2 of 2' }),
      )
      await fireEvent.error(screen.getByTestId('main-video'))

      await vi.waitFor(() =>
        expect(useTelemetry()?.trackImageLoadFailed).toHaveBeenCalledTimes(2),
      )
    })
  })

  describe('batch cycling with identical URLs', () => {
    it('should not enter persistent loading state when cycling through identical videos', async () => {
      const sameUrl = '/api/view?filename=test.mp4&type=output'
      const { container } = renderVideoPreview({
        imageUrls: [sameUrl, sameUrl, sameUrl],
      })
      const user = userEvent.setup()

      // Simulate initial video load
      // oxlint-disable-next-line testing-library/no-container, testing-library/no-node-access
      const videoEl = container.querySelector('video')
      expect(videoEl).not.toBeNull()
      await fireEvent.loadedData(videoEl!)
      await nextTick()
      expect(
        // oxlint-disable-next-line testing-library/no-container, testing-library/no-node-access
        container.querySelector('[aria-busy="true"]'),
      ).not.toBeInTheDocument()

      // Click second navigation dot to cycle to identical URL
      const dots = screen.getAllByRole('button', { name: /^View video/ })
      await user.click(dots[1])
      await nextTick()

      // Should NOT be in loading state since URL didn't change
      expect(
        // oxlint-disable-next-line testing-library/no-container, testing-library/no-node-access
        container.querySelector('[aria-busy="true"]'),
      ).not.toBeInTheDocument()
    })

    it('should show loader when cycling to a different URL', async () => {
      const { container } = renderVideoPreview({
        imageUrls: [
          '/api/view?filename=a.mp4&type=output',
          '/api/view?filename=b.mp4&type=output',
        ],
      })
      const user = userEvent.setup()

      // Simulate initial video load
      // oxlint-disable-next-line testing-library/no-container, testing-library/no-node-access
      const videoEl = container.querySelector('video')
      expect(videoEl).not.toBeNull()
      await fireEvent.loadedData(videoEl!)
      await nextTick()
      expect(
        // oxlint-disable-next-line testing-library/no-container, testing-library/no-node-access
        container.querySelector('[aria-busy="true"]'),
      ).not.toBeInTheDocument()

      // Click second dot — different URL
      const dots = screen.getAllByRole('button', { name: /^View video/ })
      await user.click(dots[1])
      await nextTick()

      // Should be in loading state since URL changed
      // oxlint-disable-next-line testing-library/no-container, testing-library/no-node-access
      expect(container.querySelector('[aria-busy="true"]')).toBeInTheDocument()
    })
  })
})
