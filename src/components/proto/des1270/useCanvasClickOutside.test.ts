import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { render } from '@testing-library/vue'

import { useCanvasClickOutside } from './useCanvasClickOutside'

function setup() {
  const handler = vi.fn()
  const Probe = defineComponent({
    setup() {
      const card = ref<HTMLElement | null>(null)
      useCanvasClickOutside(card, handler, '[data-pin]')
      return () =>
        h('div', [
          h('div', { ref: card, 'data-testid': 'card' }),
          h('canvas', { 'data-testid': 'canvas' }),
          h('button', { 'data-pin': '', 'data-testid': 'pin' }),
          h('div', { role: 'menu' }, [
            h('div', { role: 'menuitem', 'data-testid': 'menu-item' })
          ])
        ])
    }
  })
  const view = render(Probe)
  return { handler, ...view }
}

function press(el: Element, from: [number, number], to = from) {
  el.dispatchEvent(
    new PointerEvent('pointerdown', {
      bubbles: true,
      clientX: from[0],
      clientY: from[1]
    })
  )
  el.dispatchEvent(
    new PointerEvent('pointerup', {
      bubbles: true,
      clientX: to[0],
      clientY: to[1]
    })
  )
}

describe('useCanvasClickOutside', () => {
  it('closes on one click outside, even when the canvas stops pointerdown', () => {
    const { handler, getByTestId } = setup()
    const canvas = getByTestId('canvas')
    canvas.addEventListener('pointerdown', (event) => event.stopPropagation())

    press(canvas, [10, 10])

    expect(handler).toHaveBeenCalledOnce()
  })

  it('ignores clicks inside, in an open menu, on an ignored element, and drags', () => {
    const { handler, getByTestId } = setup()

    press(getByTestId('card'), [10, 10])
    press(getByTestId('menu-item'), [10, 10])
    press(getByTestId('pin'), [10, 10])
    press(getByTestId('canvas'), [10, 10], [60, 40])

    expect(handler).not.toHaveBeenCalled()
  })
})
