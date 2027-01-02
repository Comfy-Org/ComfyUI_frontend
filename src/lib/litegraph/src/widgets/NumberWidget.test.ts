import type { ISerialisedNode } from '@comfyorg/graph-model/serialisation'
import type {
  INumericWidget,
  TWidgetValue,
} from '@comfyorg/graph-model/widgets'
import { describe, expect, it, onTestFinished } from 'vitest'

import { LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { NumberWidget } from '@/lib/litegraph/src/widgets/NumberWidget'
import {
  createMockCanvas,
  createMockCanvasPointerEvent,
} from '@/utils/__tests__/canvasTestUtils'

function createWidget(): { node: LGraphNode; widget: NumberWidget } {
  const node = new LGraphNode('TestNode')
  const widget = new NumberWidget(
    {
      type: 'number',
      name: 'test',
      value: 1,
      options: { precision: 3 },
      y: 0,
    },
    node,
  )
  node.addCustomWidget(widget)
  return { node, widget }
}

function createSteppedWidget(
  value: number,
  options: INumericWidget['options'],
) {
  const node = new LGraphNode('TestNode')
  node.size = [200, 100]
  const widget = new NumberWidget(
    { type: 'number', name: 'test', value, options, y: 0 },
    node,
  )
  node.addCustomWidget(widget)
  const prompts: ((typed: string) => void)[] = []
  const canvas = createMockCanvas({
    prompt: (_title: string, _value: number, callback: (v: string) => void) => {
      prompts.push(callback)
      return document.createElement('div')
    },
  })
  const click = (canvasX: number) =>
    widget.onClick({
      e: createMockCanvasPointerEvent(canvasX, 0),
      node,
      canvas,
    })
  const pointerDown = () => widget.onPointerDown()
  const drag = (deltaX: number) =>
    widget.onDrag({
      e: createMockCanvasPointerEvent(100, 0, { deltaX }),
      node,
      canvas,
    })
  return { node, widget, click, drag, pointerDown, prompts, canvas }
}

function persistedNode(value: TWidgetValue): ISerialisedNode {
  return {
    id: 1,
    type: 'TestNode',
    pos: [0, 0],
    size: [200, 100],
    flags: {},
    order: 0,
    mode: 0,
    widgets_values: [value],
  }
}

describe('NumberWidget', () => {
  it('stores and serializes clean decimals after repeated dragging', () => {
    const { node, widget, drag } = createSteppedWidget(0.5, { step2: 0.05 })
    node.serialize_widgets = true

    function dragRepeatedly(delta: number) {
      for (let i = 0; i < 30; i++) drag(delta)
    }
    dragRepeatedly(1)

    expect(widget.value).toBe(2)
    const serialized = JSON.parse(JSON.stringify(node.serialize()))
    expect(serialized.widgets_values).toEqual([2])
    expect(serialized.widgets_values_named).toEqual({ test: 2 })

    dragRepeatedly(-1)
    expect(widget.value).toBe(0.5)
  })

  it('uses clean decimal arithmetic for both arrow interaction paths', () => {
    const { node, widget, click, canvas } = createSteppedWidget(0.2, {
      step2: 0.1,
    })
    const event = { node, canvas, e: createMockCanvasPointerEvent(100, 0) }
    widget.incrementValue(event)
    expect(widget.value).toBe(0.3)
    widget.decrementValue(event)
    expect(widget.value).toBe(0.2)
    click(190)
    expect(widget.value).toBe(0.3)
    click(10)
    expect(widget.value).toBe(0.2)
  })

  it('preserves native arithmetic when dragging an unsafe integer seed', () => {
    const { widget, drag } = createSteppedWidget(2 ** 60, { step2: 1 })
    drag(104.5)
    expect(widget.value).toBe(2 ** 60)
  })

  it('preserves typed digits until stepping, then snaps and clamps', () => {
    const { widget, click } = createSteppedWidget(0, {
      step2: 0.1,
      precision: 3,
      max: 0.15,
    })
    widget.setValue(0.00125)
    expect(widget.value).toBe(0.00125)
    click(190)
    expect(widget.value).toBe(0.101)
    click(190)
    expect(widget.value).toBe(0.15)
  })

  it('rounds an exact decimal midpoint up on the declared grid', () => {
    const { widget, click } = createSteppedWidget(0.05, {
      step2: 0.1,
      round: 0.1,
    })
    click(190)
    expect(widget.value).toBe(0.2)
  })

  describe('_displayValue', () => {
    it.for<[TWidgetValue, string]>([
      ['both', 'NaN'],
      [true, '1.000'],
      ['', '0.000'],
    ])(
      'coerces persisted non-number value %j before formatting without mutating it',
      ([value, expected]) => {
        const { node, widget } = createWidget()
        node.configure(persistedNode(value))

        expect(widget._displayValue).toBe(expected)
        expect(widget.value).toBe(value)
      },
    )

    it('preserves numeric formatting', () => {
      const { widget } = createWidget()

      expect(widget._displayValue).toBe('1.000')
      expect(widget.value).toBe(1)
    })

    it('hides trailing zeros when the trim setting is on', () => {
      LiteGraph.trimNumericTrailingZeros = true
      onTestFinished(() => {
        LiteGraph.trimNumericTrailingZeros = false
      })
      const { widget } = createWidget()
      widget.value = 1.5

      expect(widget._displayValue).toBe('1.5')
    })
  })

  describe('stepping and typing', () => {
    const options = { min: 0, max: 10, step2: 0.1, round: 0.05, precision: 2 }

    it.for([
      { name: 'right arrow', canvasX: 190, expected: 5.2 },
      { name: 'left arrow', canvasX: 10, expected: 5 },
    ])(
      'snaps the $name step to the declared round',
      ({ canvasX, expected }) => {
        const { widget, click } = createSteppedWidget(5.123456, options)

        click(canvasX)

        expect(widget.value).toBe(expected)
      },
    )

    it('keeps every digit of a typed value', () => {
      const { widget, click, prompts } = createSteppedWidget(5.123456, options)

      click(100)
      prompts[0]('0.987654321')

      expect(widget.value).toBe(0.987654321)
      expect(widget._displayValue).toBe('0.987654321')
    })

    it('steps once sub-pixel drags add up to a whole step', () => {
      const { widget, drag } = createSteppedWidget(0.5, {
        step2: 0.1,
        precision: 1,
      })

      drag(0.4)
      drag(0.4)
      drag(0.4)

      expect(widget.value).toBe(0.6)
    })

    it('starts each drag gesture without leftover sub-step movement', () => {
      const { widget, drag, pointerDown } = createSteppedWidget(5, {
        step2: 0.1,
        precision: 1,
      })

      pointerDown()
      drag(0.8)
      pointerDown()
      drag(-1)

      expect(widget.value).toBe(4.9)
    })
  })
})
