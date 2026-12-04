import {
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import AgentCompareLightbox from './AgentCompareLightbox.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  escapeParameter: true,
  messages: { en: enMessages }
})

const VIEWPORT = 1000

class FixedResizeObserver {
  constructor(private readonly callback: ResizeObserverCallback) {}
  observe(target: Element) {
    const size = [{ inlineSize: VIEWPORT, blockSize: VIEWPORT }]
    this.callback(
      [
        {
          target,
          contentRect: DOMRect.fromRect({ width: VIEWPORT, height: VIEWPORT }),
          contentBoxSize: size,
          borderBoxSize: size,
          devicePixelContentBoxSize: size
        }
      ],
      this
    )
  }
  unobserve() {}
  disconnect() {}
}

function renderLightbox(align: 'exact' | 'cover' = 'exact') {
  const onOpen = vi.fn()
  const onPosition = vi.fn()
  render(AgentCompareLightbox, {
    props: {
      open: true,
      afterUrl: '/api/view?filename=up.png&type=output',
      beforeUrl: '/api/view?filename=photo.png&type=input',
      align,
      name: 'up.png',
      'onUpdate:open': onOpen,
      'onUpdate:position': onPosition
    },
    global: { plugins: [i18n] }
  })
  return { onOpen, onPosition }
}

async function loadAfter(width = 2000, height = 1000) {
  const image = await screen.findByTestId('agent-compare-after')
  Object.defineProperty(image, 'naturalWidth', { value: width })
  Object.defineProperty(image, 'naturalHeight', { value: height })
  await fireEvent.load(image)
}

/* The test DOM drops clientX/Y and pointerId; set them like a browser would. */
async function dispatch(
  target: HTMLElement,
  event: Event,
  fields: Record<string, number>
) {
  for (const [key, value] of Object.entries(fields)) {
    Object.defineProperty(event, key, { value })
  }
  await fireEvent(target, event)
}

function wheel(
  target: HTMLElement,
  { deltaY, ...point }: { deltaY: number; clientX: number; clientY: number }
) {
  const init = { deltaY, bubbles: true, cancelable: true }
  return dispatch(target, new WheelEvent('wheel', init), point)
}

function pointer(
  target: HTMLElement,
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  point: { clientX: number; clientY: number }
) {
  return dispatch(
    target,
    new PointerEvent(type, { bubbles: true, pointerId: 1 }),
    point
  )
}

function transformElement(): HTMLElement {
  return screen.getByTestId('agent-compare-transform')
}

describe('AgentCompareLightbox', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', FixedResizeObserver)
    vi.spyOn(Element.prototype, 'setPointerCapture').mockImplementation(
      () => {}
    )
  })

  it('opens as a labelled full-viewport dialog', async () => {
    renderLightbox()
    expect(
      await screen.findByRole('dialog', { name: 'Before and after: up.png' })
    ).toBeInTheDocument()
  })

  it('fits both images in one transformed container', async () => {
    renderLightbox()
    await loadAfter()

    const container = transformElement()
    expect(within(container).getByTestId('agent-compare-after')).toBeVisible()
    expect(within(container).getByTestId('agent-compare-before')).toBeVisible()
    await waitFor(() =>
      expect(container.style.transform).toBe('translate(0px, 250px) scale(0.5)')
    )
  })

  it('zooms both layers together on wheel, up to 8×', async () => {
    renderLightbox()
    await loadAfter()
    const viewport = screen.getByTestId('agent-compare-viewport')

    await wheel(viewport, { deltaY: -10_000, clientX: 500, clientY: 500 })

    await waitFor(() =>
      expect(transformElement().style.transform).toBe(
        'translate(-3500px, -1500px) scale(4)'
      )
    )
    expect(
      within(transformElement()).getByTestId('agent-compare-before')
    ).toBeVisible()
  })

  it('pans the zoomed images with a pointer drag', async () => {
    renderLightbox()
    await loadAfter()
    const viewport = screen.getByTestId('agent-compare-viewport')
    await wheel(viewport, { deltaY: -10_000, clientX: 0, clientY: 0 })
    const zoomed = transformElement().style.transform

    // Vue drops an event stamped in the same millisecond its listener was
    // attached when an ancestor Vue listener saw it first; let the clock move.
    await new Promise((resolve) => setTimeout(resolve, 20))
    await pointer(viewport, 'pointerdown', { clientX: 0, clientY: 0 })
    await pointer(viewport, 'pointermove', { clientX: -100, clientY: -50 })
    await pointer(viewport, 'pointerup', { clientX: -100, clientY: -50 })

    expect(transformElement().style.transform).not.toBe(zoomed)
    expect(transformElement().style.transform).toContain(
      'translate(-100px, -50px)'
    )
  })

  it('clips Before at the screen-space divider', async () => {
    renderLightbox()
    await loadAfter()
    await waitFor(() =>
      expect(screen.getByTestId('agent-compare-before').style.clipPath).toBe(
        'inset(0 1000px 0 0)'
      )
    )
  })

  it('moves the divider with the keyboard', async () => {
    const { onPosition } = renderLightbox()
    const slider = await screen.findByRole('slider', {
      name: 'Before and after divider for up.png'
    })
    slider.focus()
    await userEvent.keyboard('{ArrowLeft}')
    expect(onPosition).toHaveBeenLastCalledWith(45)
  })

  it('draws a cover Before centred over the After', async () => {
    renderLightbox('cover')
    expect(await screen.findByTestId('agent-compare-before')).toHaveClass(
      'object-cover',
      'object-center'
    )
  })

  it('closes on Escape', async () => {
    const { onOpen } = renderLightbox()
    await screen.findByRole('dialog')
    await userEvent.keyboard('{Escape}')
    expect(onOpen).toHaveBeenCalledWith(false)
  })

  it('closes from the close button', async () => {
    const { onOpen } = renderLightbox()
    await userEvent.click(await screen.findByRole('button', { name: 'Close' }))
    expect(onOpen).toHaveBeenCalledWith(false)
  })
})
