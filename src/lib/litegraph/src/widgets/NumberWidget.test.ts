import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, onTestFinished } from 'vitest'

import { LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { ISerialisedNode } from '@comfyorg/graph-model/serialisation'
import type { TWidgetValue } from '@comfyorg/graph-model/widgets'
import type { WidgetEventOptions } from '@/lib/litegraph/src/widgets/BaseWidget'
import { NumberWidget } from '@/lib/litegraph/src/widgets/NumberWidget'

function createWidget(): { node: LGraphNode; widget: NumberWidget } {
  const node = new LGraphNode('TestNode')
  const widget = new NumberWidget(
    {
      type: 'number',
      name: 'test',
      value: 1,
      options: { precision: 3 },
      y: 0
    },
    node
  )
  node.addCustomWidget(widget)
  return { node, widget }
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
    widgets_values: [value]
  }
}

function eventOptions(
  node: LGraphNode,
  x: number,
  deltaX = 0
): WidgetEventOptions {
  return fromPartial<WidgetEventOptions>({
    node,
    e: fromPartial({ canvasX: node.pos[0] + x, deltaX }),
    canvas: fromPartial({})
  })
}

describe('NumberWidget', () => {
  it('stores and serializes clean decimals after repeated dragging', () => {
    const { node, widget } = createWidget()
    node.size = [200, 100]
    node.serialize_widgets = true
    widget.options.step2 = 0.05
    widget.value = 0.5

    for (let i = 0; i < 30; i++) widget.onDrag(eventOptions(node, 100, 1))

    expect(widget.value).toBe(2)
    const serialized = JSON.parse(JSON.stringify(node.serialize()))
    expect(serialized.widgets_values).toEqual([2])
    expect(serialized.widgets_values_named).toEqual({ test: 2 })

    for (let i = 0; i < 30; i++) widget.onDrag(eventOptions(node, 100, -1))
    expect(widget.value).toBe(0.5)
  })

  it('uses clean decimal arithmetic for both arrow interaction paths', () => {
    const { node, widget } = createWidget()
    node.size = [200, 100]
    widget.options.step2 = 0.1
    widget.value = 0.2
    widget.incrementValue(eventOptions(node, 190))
    expect(widget.value).toBe(0.3)
    widget.decrementValue(eventOptions(node, 10))
    expect(widget.value).toBe(0.2)
    widget.onClick(eventOptions(node, 190))
    expect(widget.value).toBe(0.3)
    widget.onClick(eventOptions(node, 10))
    expect(widget.value).toBe(0.2)
  })

  it('preserves native arithmetic when dragging an unsafe integer seed', () => {
    const { node, widget } = createWidget()
    node.size = [200, 100]
    widget.options.step2 = 1
    widget.value = 2 ** 60

    widget.onDrag(eventOptions(node, 100, 104.5))

    expect(widget.value).toBe(2 ** 60)
  })

  it('preserves finer typed values and clamps stepped values as before', () => {
    const { node, widget } = createWidget()
    widget.options.step2 = 0.1
    widget.options.max = 0.15
    widget.setValue(0.00125)
    widget.incrementValue(eventOptions(node, 100))
    expect(widget.value).toBe(0.10125)
    widget.incrementValue(eventOptions(node, 100))
    expect(widget.value).toBe(0.15)
  })

  describe('_displayValue', () => {
    it.for<[TWidgetValue, string]>([
      ['both', 'NaN'],
      [true, '1.000'],
      ['', '0.000']
    ])(
      'coerces persisted non-number value %j before formatting without mutating it',
      ([value, expected]) => {
        const { node, widget } = createWidget()
        node.configure(persistedNode(value))

        expect(widget._displayValue).toBe(expected)
        expect(widget.value).toBe(value)
      }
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
})
