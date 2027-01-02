import { fireEvent, render, screen } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'

import AssetsListItemPreview from './AssetsListItemPreview.vue'

const thumbnail = '/api/view?filename=one.png&res=128'

function mountPreview(previewUrl = thumbnail) {
  return render(AssetsListItemPreview, {
    props: {
      previewUrl,
      previewAlt: 'preview',
      isVideoPreview: false,
      videoFailed: false,
    },
  })
}

describe('queue image requests', () => {
  it('tries the same thumbnail again after a transient failure', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    mountPreview()
    const failedImage = screen.getByAltText('preview')
    await fireEvent.error(failedImage)
    await vi.advanceTimersByTimeAsync(499)
    expect(screen.getByAltText('preview')).toBe(failedImage)
    await vi.advanceTimersByTimeAsync(1)

    const retriedImage = screen.getByAltText('preview')
    expect(retriedImage).not.toBe(failedImage)
    expect(retriedImage).toHaveAttribute('src', thumbnail)
  })
})

describe('local thumbnail retry lifetime', () => {
  it('stops after the bounded retry sequence and keeps the original query', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    mountPreview()
    async function expectRetryAfter(delay: number) {
      const failedImage = screen.getByAltText('preview')
      await fireEvent.error(failedImage)
      await vi.advanceTimersByTimeAsync(delay - 1)
      expect(screen.getByAltText('preview')).toBe(failedImage)
      await vi.advanceTimersByTimeAsync(1)
      const retriedImage = screen.getByAltText('preview')
      expect(retriedImage).not.toBe(failedImage)
      expect(retriedImage).toHaveAttribute('src', thumbnail)
    }

    await expectRetryAfter(500)
    await expectRetryAfter(1000)
    await expectRetryAfter(2000)
    await expectRetryAfter(4000)
    await expectRetryAfter(8000)
    await fireEvent.error(screen.getByAltText('preview'))
    await vi.runAllTimersAsync()
    expect(screen.queryByAltText('preview')).not.toBeInTheDocument()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cancels the old retry when the URL changes and cancels pending work on unmount', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    const { rerender, unmount } = mountPreview()
    await fireEvent.error(screen.getByAltText('preview'))
    const next = '/api/view?filename=two.jpg&res=128'
    await rerender({
      previewUrl: next,
      previewAlt: 'preview',
      isVideoPreview: false,
      videoFailed: false,
    })
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(500)
    expect(screen.getByAltText('preview')).toHaveAttribute('src', next)

    await fireEvent.error(screen.getByAltText('preview'))
    expect(vi.getTimerCount()).toBe(1)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps the existing failure behavior for a full-size image', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    mountPreview('/api/view?filename=one.png')
    await fireEvent.error(screen.getByAltText('preview'))
    await vi.runAllTimersAsync()
    expect(screen.queryByAltText('preview')).not.toBeInTheDocument()
  })
})
