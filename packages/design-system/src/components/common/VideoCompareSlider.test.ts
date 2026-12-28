import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'

import VideoCompareSlider from './VideoCompareSlider.vue'

const baseSrc = 'base.mp4'
const overlaySrc = 'overlay.mp4'

function renderSlider(startPosition?: number) {
  return render(VideoCompareSlider, {
    props: { baseSrc, overlaySrc, label: 'Compare', startPosition },
    slots: { default: '<button type="button">Close</button>' },
  })
}

describe('VideoCompareSlider', () => {
  it('exposes the handle position via an accessible slider', async () => {
    renderSlider(30)
    const slider = await screen.findByRole('slider', { name: 'Compare' })
    expect(slider).toHaveAttribute('aria-valuenow', '30')
    expect(slider).toHaveAttribute('aria-valuemin', '0')
    expect(slider).toHaveAttribute('aria-valuemax', '100')
  })

  it('moves the handle with the keyboard', async () => {
    renderSlider(50)
    const slider = await screen.findByRole('slider')
    slider.focus()

    await userEvent.keyboard('{ArrowRight}')
    expect(slider).toHaveAttribute('aria-valuenow', '55')

    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}')
    expect(slider).toHaveAttribute('aria-valuenow', '45')
  })

  it('clamps keyboard movement to the [0, 100] range', async () => {
    renderSlider(50)
    const slider = await screen.findByRole('slider')
    slider.focus()

    await userEvent.keyboard('{Home}')
    expect(slider).toHaveAttribute('aria-valuenow', '0')
    await userEvent.keyboard('{ArrowLeft}')
    expect(slider).toHaveAttribute('aria-valuenow', '0')

    await userEvent.keyboard('{End}')
    expect(slider).toHaveAttribute('aria-valuenow', '100')
    await userEvent.keyboard('{ArrowRight}')
    expect(slider).toHaveAttribute('aria-valuenow', '100')
  })

  it('tracks the pointer as a percentage of the track width while dragging', async () => {
    renderSlider(50)
    const slider = await screen.findByRole('slider')
    const track = screen.getByTestId('video-compare-divider')
    vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(
      DOMRect.fromRect({ x: 20, width: 200, height: 100 }),
    )

    await userEvent.pointer([
      { keys: '[MouseLeft>]', target: slider, coords: { clientX: 120 } },
      { target: slider, coords: { clientX: 70 } },
      { keys: '[/MouseLeft]', target: slider, coords: { clientX: 70 } },
    ])

    expect(slider).toHaveAttribute('aria-valuenow', '25')
    expect(screen.getAllByTestId('compare-clip')[1]).toHaveStyle({
      clipPath: 'inset(0 75% 0 0)',
    })
  })

  it('does not move the divider when the background is clicked', async () => {
    renderSlider(50)
    const slider = await screen.findByRole('slider')
    await userEvent.click(screen.getByRole('group', { name: 'Compare' }))

    expect(slider).toHaveAttribute('aria-valuenow', '50')
  })

  describe('reduced motion', () => {
    it('does not autoplay the clips when reduced motion is preferred', () => {
      vi.stubGlobal(
        'matchMedia',
        vi.fn((query: string) => ({
          matches: query.includes('prefers-reduced-motion: reduce'),
          media: query,
          onchange: null,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        })),
      )
      renderSlider(50)

      for (const video of screen.getAllByTestId('compare-clip')) {
        expect(video).not.toHaveAttribute('autoplay')
      }
    })
  })
})
