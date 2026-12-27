import userEvent from '@testing-library/user-event'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import ImageCompareDialog from './ImageCompareDialog.vue'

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
          devicePixelContentBoxSize: size,
        },
      ],
      this,
    )
  }
  unobserve() {}
  disconnect() {}
}

function renderLightbox({ position = 50 } = {}) {
  const onOpen = vi.fn()
  const onPosition = vi.fn()
  const { emitted } = render(ImageCompareDialog, {
    props: {
      open: true,
      afterUrl: '/api/view?filename=up.png&type=output',
      beforeUrl: '/api/view?filename=photo.png&type=input',
      align: 'exact',
      afterAlt: 'up.png',
      title: 'Before and after: up.png',
      description: 'Drag the divider to compare the images.',
      dividerLabel: 'Before and after divider for up.png',
      beforeLabel: 'Before',
      afterLabel: 'After',
      closeLabel: 'Close',
      position,
      'onUpdate:open': onOpen,
      'onUpdate:position': onPosition,
    },
  })
  return { emitted, onOpen, onPosition }
}

async function loadAfter(width = 2000, height = 1000) {
  const image = await screen.findByTestId('compare-image-after')
  Object.defineProperty(image, 'naturalWidth', { value: width })
  Object.defineProperty(image, 'naturalHeight', { value: height })
  await fireEvent.load(image)
}

async function dispatch(
  target: HTMLElement,
  event: Event,
  fields: Record<string, number>,
) {
  for (const [key, value] of Object.entries(fields)) {
    Object.defineProperty(event, key, { value })
  }
  await fireEvent(target, event)
}

function wheel(
  target: HTMLElement,
  { deltaY, ...point }: { deltaY: number; clientX: number; clientY: number },
) {
  const init = { deltaY, bubbles: true, cancelable: true }
  return dispatch(target, new WheelEvent('wheel', init), point)
}

function pointer(
  target: HTMLElement,
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'lostpointercapture',
  {
    pointerId = 1,
    button = 0,
    ...point
  }: {
    clientX: number
    clientY: number
    pointerId?: number
    button?: number
  },
) {
  return dispatch(target, new PointerEvent(type, { bubbles: true }), {
    ...point,
    pointerId,
    button,
  })
}

async function doubleZoomFrom(viewport: HTMLElement, clientX: number) {
  const first = { pointerId: 1, clientX, clientY: 500 }
  const second = { pointerId: 2, clientX: clientX + 100, clientY: 500 }
  const moved = { ...second, clientX: clientX + 200 }
  vi.advanceTimersByTime(1)
  await pointer(viewport, 'pointerdown', first)
  await pointer(viewport, 'pointerdown', second)
  await pointer(viewport, 'pointermove', moved)
  await pointer(viewport, 'pointerup', first)
  await pointer(viewport, 'pointerup', moved)
}

async function zoomedViewport() {
  await loadAfter(1000, 1000)
  await waitFor(() => expectTransform(0, 0, 1))
  const viewport = screen.getByTestId('agent-compare-viewport')
  await doubleZoomFrom(viewport, 500)
  return viewport
}

function renderedTransform(): number[] {
  return (transformElement().style.transform.match(/-?[\d.]+/g) ?? []).map(
    Number,
  )
}

function expectTransform(x: number, y: number, scale: number) {
  const [actualX, actualY, actualScale] = renderedTransform()
  expect(actualX).toBeCloseTo(x)
  expect(actualY).toBeCloseTo(y)
  expect(actualScale).toBeCloseTo(scale)
}

function transformElement(): HTMLElement {
  return screen.getByTestId('agent-compare-transform')
}

function visibleBeforePercent(): number {
  const { clipPath } = screen.getByTestId('compare-image-before').style
  return 100 - Number(clipPath.match(/^inset\(0 ([\d.]+)%/)?.[1])
}

describe('ImageCompareDialog', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', FixedResizeObserver)
    vi.spyOn(Element.prototype, 'setPointerCapture').mockImplementation(
      () => {},
    )
  })

  it('opens as a labelled full-viewport dialog', async () => {
    renderLightbox()
    expect(
      await screen.findByRole('dialog', { name: 'Before and after: up.png' }),
    ).toHaveAccessibleDescription('Drag the divider to compare the images.')
  })

  it('fits both images in one transformed container', async () => {
    renderLightbox()
    await loadAfter()

    const container = transformElement()
    expect(within(container).getByRole('img', { name: 'up.png' })).toBeVisible()
    expect(within(container).getByTestId('compare-image-before')).toBeVisible()
    await waitFor(() =>
      expect(container.style.transform).toBe(
        'translate(0px, 250px) scale(0.5)',
      ),
    )
  })

  it('keeps the initial fit when the user wheels before the image loads', async () => {
    renderLightbox()
    const viewport = await screen.findByTestId('agent-compare-viewport')
    await wheel(viewport, { deltaY: -350, clientX: 500, clientY: 500 })
    await loadAfter()

    await waitFor(() =>
      expect(transformElement().style.transform).toBe(
        'translate(0px, 250px) scale(0.5)',
      ),
    )
  })

  it('zooms both layers together on wheel, up to 8×', async () => {
    renderLightbox()
    await loadAfter()
    const viewport = screen.getByTestId('agent-compare-viewport')

    await wheel(viewport, { deltaY: -10_000, clientX: 500, clientY: 500 })

    await waitFor(() =>
      expect(transformElement().style.transform).toBe(
        'translate(-3500px, -1500px) scale(4)',
      ),
    )
    expect(
      within(transformElement()).getByTestId('compare-image-before'),
    ).toBeVisible()
  })

  it('pans the zoomed images with a pointer drag', async () => {
    renderLightbox()
    await loadAfter()
    const viewport = screen.getByTestId('agent-compare-viewport')
    await wheel(viewport, { deltaY: -10_000, clientX: 0, clientY: 0 })
    vi.advanceTimersByTime(1)
    await pointer(viewport, 'pointerdown', { clientX: 0, clientY: 0 })
    await pointer(viewport, 'pointermove', { clientX: -100, clientY: -50 })
    await pointer(viewport, 'pointerup', { clientX: -100, clientY: -50 })

    expect(transformElement().style.transform).toContain(
      'translate(-100px, -50px)',
    )
  })

  it('zooms about the starting midpoint of an asymmetric pinch', async () => {
    renderLightbox()
    const viewport = await zoomedViewport()
    const first = { pointerId: 1, clientX: 400, clientY: 500 }
    const second = { pointerId: 2, clientX: 600, clientY: 500 }

    await pointer(viewport, 'pointerdown', first)
    await pointer(viewport, 'pointerdown', second)
    await pointer(viewport, 'pointermove', { ...second, clientX: 700 })

    expectTransform(-950, -1000, 3)
  })

  it('shares the visible image split after the first pinch', async () => {
    const { onPosition } = renderLightbox()
    await loadAfter(1000, 1000)
    vi.advanceTimersByTime(1)
    const viewport = screen.getByTestId('agent-compare-viewport')
    const first = { pointerId: 1, clientX: 100, clientY: 500 }
    const second = { pointerId: 2, clientX: 300, clientY: 500 }

    await pointer(viewport, 'pointerdown', first)
    await pointer(viewport, 'pointerdown', second)
    await pointer(viewport, 'pointermove', { ...second, clientX: 500 })

    const [, , scale] = renderedTransform()
    expect(scale).toBeGreaterThan(1)
    expect(screen.getByRole('slider')).toHaveAttribute('aria-valuenow', '50')
    const visiblePercent = visibleBeforePercent()
    expect(visiblePercent).toBeLessThan(45)
    expect(onPosition.mock.lastCall?.[0]).toBeCloseTo(visiblePercent)
  })

  it('does not pan on a right-button drag', async () => {
    renderLightbox()
    const viewport = await zoomedViewport()

    await pointer(viewport, 'pointerdown', {
      button: 2,
      clientX: 500,
      clientY: 500,
    })
    await pointer(viewport, 'pointermove', { clientX: 400, clientY: 450 })

    expectTransform(-500, -500, 2)
  })

  it('stops panning once pointer capture is lost', async () => {
    renderLightbox()
    const viewport = await zoomedViewport()

    await pointer(viewport, 'pointerdown', { clientX: 500, clientY: 500 })
    await pointer(viewport, 'lostpointercapture', {
      clientX: 500,
      clientY: 500,
    })
    await pointer(viewport, 'pointermove', { clientX: 400, clientY: 450 })

    expectTransform(-500, -500, 2)
  })

  it('opens a tile divider at the same place on a letterboxed image', async () => {
    renderLightbox({ position: 20 })
    await loadAfter(1000, 2000)

    await waitFor(() =>
      expect(screen.getByRole('slider')).toHaveAttribute('aria-valuenow', '35'),
    )
    expect(visibleBeforePercent()).toBeCloseTo(20)
  })

  it('reports a moved divider as a share of the image width', async () => {
    const { onPosition } = renderLightbox({ position: 20 })
    await loadAfter(1000, 2000)
    screen.getByRole('slider').focus()

    await userEvent.keyboard('{ArrowRight}')

    expect(onPosition).toHaveBeenLastCalledWith(30)
  })

  it('shares the visible image split after zoom without moving the divider', async () => {
    const { onPosition } = renderLightbox()
    await loadAfter()

    await doubleZoomFrom(screen.getByTestId('agent-compare-viewport'), 0)

    const visiblePercent = visibleBeforePercent()
    expect(screen.getByRole('slider')).toHaveAttribute('aria-valuenow', '50')
    expect(visiblePercent).toBeCloseTo(25)
    expect(onPosition.mock.lastCall?.[0]).toBeCloseTo(visiblePercent)
  })

  it('keeps a moved divider fixed while sharing the new image split after zoom', async () => {
    const { onPosition } = renderLightbox()
    await loadAfter()
    const slider = screen.getByRole('slider')
    slider.focus()
    await userEvent.keyboard('{ArrowRight}')

    await doubleZoomFrom(screen.getByTestId('agent-compare-viewport'), 0)

    expect(slider).toHaveAttribute('aria-valuenow', '55')
    expect(onPosition.mock.lastCall?.[0]).toBeCloseTo(27.5)
  })

  it.for(['compare-image-after', 'compare-image-before'])(
    'reports itself unavailable when %s fails to load',
    async (testId) => {
      const { emitted } = renderLightbox()
      await fireEvent.error(await screen.findByTestId(testId))
      expect(emitted('unavailable')).toHaveLength(1)
    },
  )

  it('clips Before at the screen-space divider', async () => {
    renderLightbox()
    await loadAfter()
    await waitFor(() => expect(visibleBeforePercent()).toBeCloseTo(50))
  })

  it('moves the divider with the keyboard', async () => {
    const { onPosition } = renderLightbox()
    const slider = await screen.findByRole('slider', {
      name: 'Before and after divider for up.png',
    })
    slider.focus()
    await userEvent.keyboard('{ArrowLeft}')
    expect(onPosition).toHaveBeenLastCalledWith(45)
  })

  it('reports the first divider drag once and ignores keyboard moves', async () => {
    const { emitted } = renderLightbox()
    await loadAfter()
    const thumb = screen.getByRole('slider')
    thumb.focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(emitted('dragged')).toBeUndefined()

    for (const clientX of [500, 600]) {
      await pointer(thumb, 'pointerdown', { clientX, clientY: 500 })
      await pointer(thumb, 'pointermove', {
        clientX: clientX + 50,
        clientY: 500,
      })
      await pointer(thumb, 'pointerup', { clientX: clientX + 50, clientY: 500 })
    }

    expect(emitted('dragged')).toEqual([[]])
  })

  it('closes on Escape', async () => {
    const { onOpen, emitted } = renderLightbox()
    await screen.findByRole('dialog')
    await userEvent.keyboard('{Escape}')
    expect(onOpen).toHaveBeenCalledWith(false)
    expect(emitted('inspected')).toEqual([[1]])
  })

  it('reports the maximum zoom on close after zooming back out', async () => {
    const { emitted } = renderLightbox()
    const viewport = await zoomedViewport()
    await wheel(viewport, { deltaY: 350, clientX: 500, clientY: 500 })
    expect(emitted('inspected')).toBeUndefined()

    await userEvent.click(screen.getByRole('button', { name: 'Close' }))

    expect(emitted('inspected')).toEqual([[2]])
  })

  it('closes from the close button', async () => {
    const { onOpen } = renderLightbox()
    await userEvent.click(await screen.findByRole('button', { name: 'Close' }))
    expect(onOpen).toHaveBeenCalledWith(false)
  })
})
