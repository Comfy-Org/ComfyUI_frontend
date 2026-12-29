import userEvent from '@testing-library/user-event'
import { fireEvent, render, screen } from '@testing-library/vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import ImageCompare from './ImageCompare.vue'

const afterUrl = '/api/view?filename=up_00001_.png&subfolder=&type=output'
const beforeUrl = '/api/view?filename=photo.png&subfolder=&type=input'

function renderCompare(align: 'exact' | 'cover' = 'exact') {
  const onUpdate = vi.fn()
  const result = render(ImageCompare, {
    props: {
      afterUrl,
      beforeUrl,
      align,
      afterAlt: 'up_00001_.png',
      dividerLabel: 'Before and after divider for up_00001_.png',
      beforeLabel: 'Before',
      afterLabel: 'After',
      'onUpdate:position': onUpdate,
    },
  })
  return { ...result, onUpdate }
}

function slider(): Promise<HTMLElement> {
  return screen.findByRole('slider', {
    name: 'Before and after divider for up_00001_.png',
  })
}

async function sliderRoot(): Promise<HTMLElement> {
  await slider()
  return screen.getByTestId('compare-image-slider')
}

describe('ImageCompare', () => {
  const captured = new Set<number>()

  beforeEach(() => {
    vi.spyOn(Element.prototype, 'setPointerCapture').mockImplementation(
      (id) => void captured.add(id),
    )
    vi.spyOn(Element.prototype, 'hasPointerCapture').mockImplementation((id) =>
      captured.has(id),
    )
    vi.spyOn(Element.prototype, 'releasePointerCapture').mockImplementation(
      (id) => void captured.delete(id),
    )
  })

  afterEach(() => {
    captured.clear()
  })

  it('shows Before over After with the divider at 50% and corner labels', async () => {
    renderCompare()
    expect(await slider()).toHaveAttribute('aria-valuenow', '50')
    expect(screen.getByRole('img', { name: 'up_00001_.png' })).toHaveAttribute(
      'src',
      afterUrl,
    )
    expect(screen.getByTestId('compare-image-before')).toHaveAttribute(
      'src',
      beforeUrl,
    )
    expect(screen.getByTestId('compare-image-before').style.clipPath).toBe(
      'inset(0 50% 0 0)',
    )
    expect(screen.getByText('Before')).toBeInTheDocument()
    expect(screen.getByText('After')).toBeInTheDocument()
  })

  it('moves the divider by 5% per arrow key and jumps with Home/End', async () => {
    const { onUpdate, emitted } = renderCompare()
    ;(await slider()).focus()

    await userEvent.keyboard('{ArrowRight}')
    expect(onUpdate).toHaveBeenLastCalledWith(55)
    expect(await slider()).toHaveAttribute('aria-valuenow', '55')

    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}')
    expect(onUpdate).toHaveBeenLastCalledWith(45)

    await userEvent.keyboard('{Home}')
    expect(onUpdate).toHaveBeenLastCalledWith(0)

    await userEvent.keyboard('{End}')
    expect(onUpdate).toHaveBeenLastCalledWith(100)
    expect(screen.getByTestId('compare-image-before').style.clipPath).toBe(
      'inset(0 0% 0 0)',
    )
    expect(emitted('dragged')).toBeUndefined()
  })

  it('moves the divider on drag', async () => {
    const { onUpdate, emitted } = renderCompare()
    const root = await sliderRoot()
    vi.spyOn(root, 'getBoundingClientRect').mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 200, height: 100 }),
    )

    await userEvent.pointer([
      { keys: '[MouseLeft>]', target: root, coords: { clientX: 40 } },
      { keys: '[/MouseLeft]', target: root, coords: { clientX: 40 } },
    ])
    expect(emitted('dragged')).toBeUndefined()

    await userEvent.pointer([
      { keys: '[MouseLeft>]', target: root, coords: { clientX: 40 } },
      { target: root, coords: { clientX: 100 } },
      { target: root, coords: { clientX: 150 } },
      { keys: '[/MouseLeft]', target: root, coords: { clientX: 150 } },
    ])

    expect(onUpdate).toHaveBeenLastCalledWith(75)
    expect(emitted('dragged')).toEqual([[]])
  })

  it('does not move the divider on hover', async () => {
    const { onUpdate } = renderCompare()
    const root = await sliderRoot()
    vi.spyOn(root, 'getBoundingClientRect').mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 200, height: 100 }),
    )

    await userEvent.pointer({ target: root, coords: { clientX: 150 } })

    expect(onUpdate).not.toHaveBeenCalled()
  })

  it('moves the divider when a touch drags its thumb', async () => {
    const { onUpdate } = renderCompare()
    const root = await sliderRoot()
    vi.spyOn(root, 'getBoundingClientRect').mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 200, height: 100 }),
    )
    const thumb = await slider()

    await userEvent.pointer([
      { keys: '[TouchA>]', target: thumb, coords: { clientX: 100 } },
      { pointerName: 'TouchA', target: thumb, coords: { clientX: 150 } },
      { keys: '[/TouchA]', target: thumb },
    ])

    expect(onUpdate).toHaveBeenLastCalledWith(75)
  })

  it('sizes the frame to the After so a cover Before lines up', async () => {
    renderCompare('cover')
    const image = screen.getByTestId('compare-image-after')
    Object.defineProperty(image, 'naturalWidth', { value: 1600 })
    Object.defineProperty(image, 'naturalHeight', { value: 900 })

    await fireEvent.load(image)

    expect(screen.getByTestId('compare-image-frame').style.aspectRatio).toBe(
      '1600 / 900',
    )
  })

  it.for([
    ['compare-image-after', 'compare-image-before'],
    ['compare-image-before', 'compare-image-after'],
  ])(
    'reports shown once both images load in order %j',
    async ([first, last]) => {
      const { emitted } = renderCompare()
      const firstImage = screen.getByTestId(first)
      const lastImage = screen.getByTestId(last)
      Object.defineProperty(firstImage, 'naturalWidth', { value: 1600 })
      Object.defineProperty(firstImage, 'naturalHeight', { value: 900 })
      await fireEvent.load(firstImage)
      expect(emitted('shown')).toBeUndefined()

      Object.defineProperty(lastImage, 'naturalWidth', { value: 1600 })
      Object.defineProperty(lastImage, 'naturalHeight', { value: 900 })
      await fireEvent.load(lastImage)
      await fireEvent.load(firstImage)

      expect(emitted('shown')).toEqual([[]])
    },
  )

  it.for(['compare-image-after', 'compare-image-before'])(
    'reports itself unavailable when %s fails to load',
    async (testId) => {
      const { emitted } = renderCompare()
      await fireEvent.error(screen.getByTestId(testId))
      expect(emitted('unavailable')).toHaveLength(1)
    },
  )
})
