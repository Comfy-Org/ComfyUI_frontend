import { fireEvent, render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import type { ReplyVisualAsset } from '@/workbench/extensions/agent/utils/replyAssets'
import ReplyCompareAsset from './ReplyCompareAsset.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  escapeParameter: true,
  messages: { en: enMessages }
})

const after: ReplyVisualAsset = {
  url: '/api/view?filename=up_00001_.png&subfolder=&type=output',
  filename: 'up_00001_.png',
  kind: 'image',
  subfolder: '',
  type: 'output'
}
const beforeUrl = '/api/view?filename=photo.png&subfolder=&type=input'

function renderCompare(
  props: Partial<{ align: 'exact' | 'cover'; multi: boolean }> = {}
) {
  const onUpdate = vi.fn()
  const result = render(ReplyCompareAsset, {
    props: {
      asset: after,
      beforeUrl,
      align: 'exact',
      multi: false,
      'onUpdate:position': onUpdate,
      ...props
    },
    global: { plugins: [i18n] }
  })
  return { ...result, onUpdate }
}

function slider(): Promise<HTMLElement> {
  return screen.findByRole('slider', {
    name: 'Before and after divider for up_00001_.png'
  })
}

async function sliderRoot(): Promise<HTMLElement> {
  await slider()
  return screen.getByTestId('reply-compare-slider')
}

describe('ReplyCompareAsset', () => {
  const captured = new Set<number>()

  beforeEach(() => {
    vi.spyOn(Element.prototype, 'setPointerCapture').mockImplementation(
      (id) => void captured.add(id)
    )
    vi.spyOn(Element.prototype, 'hasPointerCapture').mockImplementation((id) =>
      captured.has(id)
    )
    vi.spyOn(Element.prototype, 'releasePointerCapture').mockImplementation(
      (id) => void captured.delete(id)
    )
  })

  afterEach(() => {
    captured.clear()
  })

  it('shows Before over After with the divider at 50% and corner labels', async () => {
    renderCompare()
    expect(await slider()).toHaveAttribute('aria-valuenow', '50')
    expect(screen.getByTestId('reply-compare-after')).toHaveAttribute(
      'src',
      after.url
    )
    expect(screen.getByTestId('reply-compare-before')).toHaveAttribute(
      'src',
      beforeUrl
    )
    expect(screen.getByTestId('reply-compare-before').style.clipPath).toBe(
      'inset(0 50% 0 0)'
    )
    expect(screen.getByText('Before')).toBeInTheDocument()
    expect(screen.getByText('After')).toBeInTheDocument()
  })

  it('moves the divider by 5% per arrow key and jumps with Home/End', async () => {
    const { onUpdate } = renderCompare()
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
    expect(screen.getByTestId('reply-compare-before').style.clipPath).toBe(
      'inset(0 0% 0 0)'
    )
  })

  it('moves the divider on drag', async () => {
    const { onUpdate } = renderCompare()
    const root = await sliderRoot()
    vi.spyOn(root, 'getBoundingClientRect').mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 200, height: 100 })
    )

    await userEvent.pointer([
      { keys: '[MouseLeft>]', target: root, coords: { clientX: 40 } },
      { target: root, coords: { clientX: 150 } },
      { keys: '[/MouseLeft]', target: root, coords: { clientX: 150 } }
    ])

    expect(onUpdate).toHaveBeenLastCalledWith(75)
  })

  it('does not move the divider on hover', async () => {
    const { onUpdate } = renderCompare()
    const root = await sliderRoot()
    vi.spyOn(root, 'getBoundingClientRect').mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 200, height: 100 })
    )

    await userEvent.pointer({ target: root, coords: { clientX: 150 } })

    expect(onUpdate).not.toHaveBeenCalled()
  })

  it('keeps the divider still when a vertical touch starts on the tile', async () => {
    const { onUpdate } = renderCompare()
    const root = await sliderRoot()
    vi.spyOn(root, 'getBoundingClientRect').mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 200, height: 100 })
    )
    const tile = screen.getByRole('button', {
      name: 'Inspect before and after'
    })

    await userEvent.pointer([
      {
        keys: '[TouchA>]',
        target: tile,
        coords: { clientX: 150, clientY: 10 }
      },
      {
        pointerName: 'TouchA',
        target: tile,
        coords: { clientX: 150, clientY: 60 }
      },
      {
        keys: '[/TouchA]',
        target: tile,
        coords: { clientX: 150, clientY: 60 }
      }
    ])

    expect(onUpdate).not.toHaveBeenCalled()
    expect(await slider()).toHaveAttribute('aria-valuenow', '50')
  })

  it('moves the divider when a touch drags its thumb', async () => {
    const { onUpdate } = renderCompare()
    const root = await sliderRoot()
    vi.spyOn(root, 'getBoundingClientRect').mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 200, height: 100 })
    )
    const thumb = await slider()

    await userEvent.pointer([
      { keys: '[TouchA>]', target: thumb, coords: { clientX: 100 } },
      { pointerName: 'TouchA', target: thumb, coords: { clientX: 150 } },
      { keys: '[/TouchA]', target: thumb }
    ])

    expect(onUpdate).toHaveBeenLastCalledWith(75)
  })

  it('opens the inspector from its own button, not from the tile', async () => {
    const { emitted } = renderCompare()

    await userEvent.click(screen.getByTestId('reply-compare-after'))
    expect(emitted('inspect')).toBeUndefined()

    await userEvent.click(
      screen.getByRole('button', { name: 'Inspect before and after' })
    )
    expect(emitted('inspect')).toHaveLength(1)
  })

  it('sizes the frame to the After so a cover Before lines up', async () => {
    renderCompare()
    const image = screen.getByTestId('reply-compare-after')
    Object.defineProperty(image, 'naturalWidth', { value: 1600 })
    Object.defineProperty(image, 'naturalHeight', { value: 900 })

    await fireEvent.load(image)

    expect(screen.getByTestId('reply-compare-frame').style.aspectRatio).toBe(
      '1600 / 900'
    )
  })

  it.for(['reply-compare-after', 'reply-compare-before'])(
    'reports itself unavailable when %s fails to load',
    async (testId) => {
      const { emitted } = renderCompare()
      await fireEvent.error(screen.getByTestId(testId))
      expect(emitted('unavailable')).toHaveLength(1)
    }
  )
})
