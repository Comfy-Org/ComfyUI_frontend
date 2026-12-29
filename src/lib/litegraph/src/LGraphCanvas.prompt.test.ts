import { describe, expect, it, onTestFinished, vi } from 'vitest'

import { LGraph, LGraphCanvas, LiteGraph } from '@/lib/litegraph/src/litegraph'
import {
  createMockCanvasPointerEvent,
  createMockCanvasRenderingContext2D,
} from '@/utils/__tests__/canvasTestUtils'

function createCanvas(
  rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'> = {
    left: 0,
    top: 0,
    width: 800,
    height: 600,
  },
) {
  const parent = document.createElement('div')
  const element = document.createElement('canvas')
  element.width = rect.width
  element.height = rect.height
  element.getContext = vi
    .fn()
    .mockReturnValue(createMockCanvasRenderingContext2D())
  element.getBoundingClientRect = vi.fn().mockReturnValue(rect)
  parent.append(element)

  const canvas = new LGraphCanvas(element, new LGraph(), {
    skip_render: true,
  })
  return { canvas, element, parent }
}

describe('LGraphCanvas.prompt', () => {
  it('uses the invoked canvas when another canvas is active', () => {
    const owner = createCanvas({
      left: 100,
      top: 200,
      width: 800,
      height: 600,
    })
    const active = createCanvas()
    owner.canvas.ds.scale = 2

    const dialog = owner.canvas.prompt(
      'Rename Slot',
      'slot',
      vi.fn(),
      createMockCanvasPointerEvent(0, 0, { clientX: 150, clientY: 260 }),
    )

    expect(dialog.parentElement).toBe(owner.parent)
    expect(dialog.parentElement).not.toBe(active.parent)
    expect(dialog.style.transform).toBe('scale(2)')
    expect(dialog.style.left).toBe('30px')
    expect(dialog.style.top).toBe('40px')
  })

  it('closes only when the invoked canvas is clicked', () => {
    vi.useFakeTimers()
    const owner = createCanvas()
    const active = createCanvas()

    const dialog = owner.canvas.prompt(
      'Rename Slot',
      'slot',
      vi.fn(),
      createMockCanvasPointerEvent(0, 0),
    )
    vi.advanceTimersByTime(267)

    active.element.click()
    expect(dialog.parentElement).toBe(owner.parent)

    owner.element.click()
    expect(dialog.parentElement).toBeNull()
    vi.useRealTimers()
  })
})

describe('LGraphCanvas.showSearchBox', () => {
  it.for([
    { direction: 'input', selector: '.slot_in_type_filter' },
    { direction: 'output', selector: '.slot_out_type_filter' },
  ])(
    'shows markup in an $direction slot type as plain text',
    ({ selector }) => {
      const slotType = '<b>x</b>'
      const { search_filter_enabled, slot_types_in, slot_types_out } = LiteGraph
      onTestFinished(() => {
        Object.assign(LiteGraph, {
          search_filter_enabled,
          slot_types_in,
          slot_types_out,
        })
      })
      LiteGraph.search_filter_enabled = true
      LiteGraph.slot_types_in = [slotType]
      LiteGraph.slot_types_out = [slotType]

      const { canvas } = createCanvas()
      const dialog = canvas.showSearchBox(null)
      onTestFinished(() => canvas.search_box?.close())

      const filter = dialog.querySelector<HTMLSelectElement>(selector)
      const option = filter?.options[1]
      expect(option?.textContent).toBe(slotType)
      expect(option?.childElementCount).toBe(0)
    },
  )
})
