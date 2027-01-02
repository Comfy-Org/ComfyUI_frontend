import { fireEvent, render, screen } from '@testing-library/vue'
import { useElementSize } from '@vueuse/core'
import { expect, it, vi } from 'vitest'
import { ref } from 'vue'

import ZoomPane from './ZoomPane.vue'

vi.mock(import('@vueuse/core'), { spy: true })

function translation(transform: string): [number, number] {
  const match = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(transform)
  return [Number(match?.[1]), Number(match?.[2])]
}

function scale(transform: string): number {
  return Number(/scale\((-?[\d.]+)\)/.exec(transform)?.[1])
}

it('zooms around the pointer and pans until the drag is canceled', async () => {
  // jsdom has no layout: report the pane at the size the test passes in.
  vi.mocked(useElementSize).mockReturnValue({
    width: ref(200),
    height: ref(100),
    stop: () => {},
  })
  const view = ref({ zoom: 1, x: 0, y: 0 })
  const viewport = ref({ width: 200, height: 100 })
  render({
    components: { ZoomPane },
    setup: () => ({ view, viewport, natural: { width: 400, height: 200 } }),
    template: `
      <ZoomPane
        v-slot="{ style }"
        v-model:view="view"
        v-model:viewport="viewport"
        :natural="natural"
        data-testid="pane"
      >
        <div :style="style" data-testid="content">Preview</div>
      </ZoomPane>
    `,
  })
  const pane = screen.getByTestId('pane')
  const content = screen.getByTestId('content')
  vi.spyOn(pane, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 200, 100),
  )
  vi.spyOn(pane, 'setPointerCapture').mockImplementation(() => {})
  const initialScale = scale(content.style.transform)

  await fireEvent(
    pane,
    Object.assign(new WheelEvent('wheel', { deltaY: -30 }), {
      clientX: 150,
      clientY: 50,
    }),
  )
  expect(scale(content.style.transform)).toBeGreaterThan(initialScale)
  expect(translation(content.style.transform)[0]).toBeLessThan(0)
  await fireEvent(
    pane,
    Object.assign(new WheelEvent('wheel', { deltaY: 30 }), {
      clientX: 150,
      clientY: 50,
    }),
  )
  expect(scale(content.style.transform)).toBeCloseTo(initialScale)

  await fireEvent(
    pane,
    Object.assign(new WheelEvent('wheel', { deltaY: -300 }), {
      clientX: 100,
      clientY: 50,
    }),
  )
  const [startX, startY] = translation(content.style.transform)
  await fireEvent(
    pane,
    new PointerEvent('pointerdown', {
      pointerId: 1,
      button: 0,
      clientX: 100,
      clientY: 50,
    }),
  )
  await fireEvent(
    pane,
    new PointerEvent('pointermove', { pointerId: 1, clientX: 90, clientY: 45 }),
  )
  const [movedX, movedY] = translation(content.style.transform)
  expect(movedX).toBeCloseTo(startX - 10)
  expect(movedY).toBeCloseTo(startY - 5)

  await fireEvent.pointerCancel(pane, { pointerId: 1 })
  const stopped = content.style.transform
  await fireEvent(
    pane,
    new PointerEvent('pointermove', { pointerId: 1, clientX: 80, clientY: 40 }),
  )
  expect(content.style.transform).toBe(stopped)
})
