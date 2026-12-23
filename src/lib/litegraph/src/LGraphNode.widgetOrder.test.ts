import type { ISerialisedNode } from '@comfyorg/graph-model/serialisation'
import type { TWidgetValue } from '@comfyorg/graph-model/widgets'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it } from 'vitest'

import { addDynamicCombo } from '@/core/graph/widgets/__fixtures__/dynamicInputHelpers'
import { LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { sortWidgetValuesByInputOrder } from '@/workbench/utils/nodeDefOrderingUtil'

describe('LGraphNode widget ordering', () => {
  let node: LGraphNode

  beforeEach(() => {
    node = new LGraphNode('TestNode')
  })

  describe('configure with widgets_values', () => {
    beforeEach(() => {
      LiteGraph.namedValuesRestore = false
    })
    it('should apply widget values in correct order when widgets order matches input_order', () => {
      node.addWidget('number', 'steps', 20, null, {})
      node.addWidget('number', 'seed', 0, null, {})
      node.addWidget('text', 'prompt', '', null, {})

      const info: ISerialisedNode = {
        id: 1,
        type: 'TestNode',
        pos: [0, 0],
        size: [200, 100],
        flags: {},
        order: 0,
        mode: 0,
        widgets_values: [30, 12345, 'test prompt'],
      }

      node.configure(info)

      expect(node.widgets![0].value).toBe(30)
      expect(node.widgets![1].value).toBe(12345)
      expect(node.widgets![2].value).toBe('test prompt')
    })

    it('applies widgets_values positionally when widgets were added out of input_order [steps, seed, prompt]', () => {
      node.addWidget('number', 'seed', 0, null, {})
      node.addWidget('text', 'prompt', '', null, {})
      node.addWidget('number', 'steps', 20, null, {})

      const info: ISerialisedNode = {
        id: 1,
        type: 'TestNode',
        pos: [0, 0],
        size: [200, 100],
        flags: {},
        order: 0,
        mode: 0,
        widgets_values: [30, 12345, 'test prompt'],
      }

      node.configure(info)

      expect(node.widgets![0].value, 'seed widget takes the steps value').toBe(
        30,
      )
      expect(node.widgets![1].value, 'prompt widget takes the seed value').toBe(
        12345,
      )
      expect(
        node.widgets![2].value,
        'steps widget takes the prompt value',
      ).toBe('test prompt')
    })

    it('should skip widgets with serialize: false', () => {
      node.addWidget('number', 'steps', 20, null, {})
      node.addWidget('button', 'action', 'Click', null, {})
      node.widgets![1].serialize = false
      node.addWidget('number', 'seed', 0, null, {})

      const info: ISerialisedNode = {
        id: 1,
        type: 'TestNode',
        pos: [0, 0],
        size: [200, 100],
        flags: {},
        order: 0,
        mode: 0,
        widgets_values: [30, 12345],
      }

      node.configure(info)

      expect(node.widgets![0].value).toBe(30)
      expect(node.widgets![1].value).toBe('Click')
      expect(node.widgets![2].value).toBe(12345)
    })

    it('round trips compact positional values around non-serializable widgets', () => {
      node.serialize_widgets = true
      node.addWidget('number', 'steps', 30, null, {})
      node.addWidget('button', 'action', 'Click', null, {}).serialize = false
      node.addWidget('number', 'seed', 12345, null, {})

      const serialized = node.serialize()
      const restored = new LGraphNode('Restored')
      restored.addWidget('number', 'steps', 0, null, {})
      restored.addWidget('button', 'action', 'Click', null, {}).serialize =
        false
      restored.addWidget('number', 'seed', 0, null, {})
      restored.configure(serialized)

      expect(serialized.widgets_values).toEqual([30, 12345])
      expect(restored.widgets!.map((widget) => widget.value)).toEqual([
        30,
        'Click',
        12345,
      ])
    })

    it('does not retain positional restoration after configure', () => {
      node.configure({
        id: 1,
        type: 'TestNode',
        pos: [0, 0],
        size: [200, 100],
        flags: {},
        order: 0,
        mode: 0,
        widgets_values: [30, 12345],
      })

      node.addWidget('number', 'steps', 0, null, {})
      node.addWidget('number', 'seed', 0, null, {})

      expect(node.widgets!.map((widget) => widget.value)).toStrictEqual([0, 0])
    })
  })

  describe('configure with widgets_values_named', () => {
    function mockNode(
      values?: TWidgetValue[],
      named_values?: Record<string, TWidgetValue>,
    ): ISerialisedNode {
      return {
        id: 1,
        type: 'TestNode',
        pos: [0, 0],
        size: [200, 100],
        flags: {},
        order: 0,
        mode: 0,
        widgets_values: values,
        widgets_values_named: named_values,
      }
    }

    beforeEach(() => {
      LiteGraph.namedValuesRestore = true
    })

    it('should apply widget values from widgets_values_named', () => {
      node.addWidget('number', 'steps', 20, null, {})
      node.addWidget('number', 'seed', 0, null, {})
      node.addWidget('text', 'prompt', '', null, {})

      const named_values = { steps: 15, prompt: 'prompt', seed: 54321 }
      node.configure(mockNode([30, 12345, 'test prompt'], named_values))

      expect(node.widgets!.map((w) => w.value)).toStrictEqual([
        15,
        54321,
        'prompt',
      ])
    })

    it('should skip widgets with serialize: false', () => {
      node.addWidget('number', 'steps', 20, null, {})
      node.addWidget('button', 'action', 'Click', null, {})
      node.widgets![1].serialize = false
      node.addWidget('number', 'seed', 0, null, {})
      node.configure(mockNode([30, 12345], { steps: 30, seed: 12345 }))

      const expected = [30, 'Click', 12345]
      expect(node.widgets!.map((w) => w.value)).toStrictEqual(expected)
    })

    it('should restore widgets which are dynamically added', () => {
      addDynamicCombo(node, [['INT'], ['INT', 'STRING']])

      node.configure(
        mockNode(undefined, { '0': 1, '0.0.0.0': 5, '0.0.0.1': 'test' }),
      )

      expect(node.widgets!.map((w) => w.value)).toStrictEqual([1, 5, 'test'])
    })

    it('does not restore delayed widgets by name', () => {
      node.configure(mockNode([30, 12345], { steps: 30, seed: 12345 }))

      node.addWidget('number', 'seed', 0, null, {})
      node.addWidget('number', 'steps', 0, null, {})
      node.serialize_widgets = true

      expect(node.widgets!.map((widget) => widget.value)).toStrictEqual([0, 0])
      expect(node.serialize()).toMatchObject({
        widgets_values: [0, 0],
        widgets_values_named: { seed: 0, steps: 0 },
      })
    })

    it('clears restoration when onConfigure throws', () => {
      node.onConfigure = () => {
        throw new Error('configure failed')
      }

      expect(() =>
        node.configure(mockNode(undefined, { seed: 12345 })),
      ).toThrow('configure failed')
      node.addWidget('number', 'seed', 0, null, {})

      expect(node.widgets![0].value).toBe(0)
    })

    it('clears restoration when widget assignment throws', () => {
      const widget = node.addWidget('number', 'seed', 0, null, {})
      Object.defineProperty(widget, 'value', {
        configurable: true,
        set() {
          throw new Error('restore failed')
        },
      })

      expect(() => node.configure(mockNode([12345]))).toThrow('restore failed')
      node.widgets = []
      node.addWidget('number', 'seed', 0, null, {})

      expect(node.widgets[0].value).toBe(0)
    })

    it('should support restoration even when order has changed', () => {
      node.addWidget('number', 'steps', 20, null, {})
      node.addWidget('number', 'seed', 5, null, {})
      node.serialize_widgets = true

      const node2 = new LGraphNode('TestNode2')
      node2.addWidget('number', 'seed', 0, null, {})
      node2.addWidget('number', 'steps', 0, null, {})

      node2.configure(node.serialize())

      expect(node2.widgets!.map((w) => w.value)).toStrictEqual([5, 20])
    })

    it('restores an object widget value, snapshotted by value rather than by reference', () => {
      const saved = {
        trim: { start_time: 1.5, duration: 4 },
        crop: { x: 10, y: 20, width: 100, height: 50 },
      }
      node.addWidget('videoedit', 'video_edit', saved, null, {})
      node.serialize_widgets = true

      const serialized = node.serialize()
      expect(serialized.widgets_values_named!.video_edit).toStrictEqual(saved)

      const live = node.widgets![0].value as typeof saved
      live.trim.start_time = 99
      live.crop.width = 999

      const restored = new LGraphNode('TestNode2')
      restored.addWidget('videoedit', 'video_edit', {}, null, {})
      restored.configure(serialized)

      expect(restored.widgets![0].value).toStrictEqual({
        trim: { start_time: 1.5, duration: 4 },
        crop: { x: 10, y: 20, width: 100, height: 50 },
      })
    })

    it('should support specifying order for legacy workflows', () => {
      node.addWidget('number', 'steps', 0, null, {})
      node.addWidget('number', 'seed', 0, null, {})
      const nodeData = fromPartial({
        fallbackWidgetsValuesNames: ['seed', 'steps'],
      })
      node.constructor = Object.assign({}, node.constructor, { nodeData })
      node.configure(mockNode([20, 5]))

      expect(node.widgets!.map((w) => w.value)).toStrictEqual([5, 20])
    })

    it('supports fallback names for non-iterable array-like values', () => {
      node.addWidget('number', 'steps', 0, null, {})
      node.addWidget('number', 'seed', 0, null, {})
      const nodeData = fromPartial({
        fallbackWidgetsValuesNames: ['seed', 'steps'],
      })
      node.constructor = Object.assign({}, node.constructor, { nodeData })

      const info = mockNode()
      info.widgets_values = [20, 5]
      Object.defineProperties(info.widgets_values, {
        [Symbol.iterator]: { value: undefined },
        flatMap: { value: undefined },
      })
      node.configure(info)

      expect(node.widgets!.map((widget) => widget.value)).toStrictEqual([5, 20])
    })
  })
})

describe('sortWidgetValuesByInputOrder', () => {
  it('should reorder widget values based on input_order', () => {
    const inputOrder = ['steps', 'seed', 'prompt']
    const currentWidgetOrder = ['seed', 'prompt', 'steps']
    const widgetValues = [12345, 'test prompt', 30]

    const reordered = sortWidgetValuesByInputOrder(
      widgetValues,
      currentWidgetOrder,
      inputOrder,
    )

    expect(reordered).toEqual([30, 12345, 'test prompt'])
  })

  it('should handle widgets not in input_order', () => {
    const inputOrder = ['steps', 'seed']
    const currentWidgetOrder = ['seed', 'prompt', 'steps', 'cfg']
    const widgetValues = [12345, 'test prompt', 30, 7.5]

    const reordered = sortWidgetValuesByInputOrder(
      widgetValues,
      currentWidgetOrder,
      inputOrder,
    )

    expect(reordered).toEqual([30, 12345, 'test prompt', 7.5])
  })

  it('should handle empty input_order', () => {
    const inputOrder: string[] = []
    const currentWidgetOrder = ['seed', 'prompt', 'steps']
    const widgetValues = [12345, 'test prompt', 30]

    const reordered = sortWidgetValuesByInputOrder(
      widgetValues,
      currentWidgetOrder,
      inputOrder,
    )

    expect(reordered).toEqual([12345, 'test prompt', 30])
  })

  it('keeps values beyond the current widget order at the end', () => {
    const inputOrder = ['steps', 'seed', 'prompt']
    const currentWidgetOrder = ['seed', 'prompt']
    const widgetValues = [12345, 'test prompt', 30]

    const reordered = sortWidgetValuesByInputOrder(
      widgetValues,
      currentWidgetOrder,
      inputOrder,
    )

    expect(reordered).toEqual([12345, 'test prompt', 30])
  })
})
