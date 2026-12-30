import type { ISerialisedNode } from '@comfyorg/graph-model/serialisation'
import type { IBaseWidget, TWidgetValue } from '@comfyorg/graph-model/widgets'
import { afterEach, describe, expect, it } from 'vitest'

import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'

function serializedNode(
  widgets: readonly { name: string; value: TWidgetValue }[],
): ISerialisedNode {
  const graph = new LGraph()
  const node = new LGraphNode('test')
  node.serialize_widgets = true
  graph.add(node)
  for (const { name, value } of widgets) {
    node.addWidget('custom', name, value, () => undefined, {})
  }
  return node.serialize()
}

function nodeInGraph(): LGraphNode {
  const graph = new LGraph()
  const node = new LGraphNode('test')
  node.serialize_widgets = true
  graph.add(node)
  return node
}

function addIntWidget(node: LGraphNode): IBaseWidget {
  return node.addCustomWidget({
    name: 'target_resolution',
    type: 'number',
    value: 1024,
    y: 0,
    options: { min: 1024, max: 2048, step2: 128, precision: 0 },
  })
}

describe('serialised widget registers', () => {
  afterEach(() => {
    LiteGraph.namedValuesRestore = false
  })

  it('keeps migrated values through a positional-only reload after widget reordering', () => {
    LiteGraph.namedValuesRestore = false
    class ReorderedNode extends LGraphNode {
      constructor() {
        super('test')
        this.serialize_widgets = true
        this.addWidget('custom', 'second', 'default B', () => undefined, {})
        const skipped = this.addWidget(
          'custom',
          'skipped',
          'not saved',
          () => undefined,
          {},
        )
        skipped.serialize = false
        this.addWidget('custom', 'first', 'default A', () => undefined, {})
      }
    }
    const graph = new LGraph()
    const node = new ReorderedNode()
    graph.add(node)
    node.configure({
      ...node.serialize(),
      properties: { legacyGroupWidgetNames: ['first', 'second'] },
      widgets_values: undefined,
      widgets_values_named: { first: 'saved A', second: 'saved B' },
    })

    const serialized = node.serialize()
    delete serialized.widgets_values_named
    const reloaded = new ReorderedNode()
    graph.add(reloaded)
    reloaded.configure(serialized)

    expect(serialized.widgets_values).toEqual(['saved B', 'saved A'])
    expect(serialized.properties?.legacyGroupWidgetNames).toEqual([
      'second',
      'first',
    ])
    expect(reloaded.widgets?.map(({ name, value }) => [name, value])).toEqual([
      ['second', 'saved B'],
      ['skipped', 'not saved'],
      ['first', 'saved A'],
    ])
  })

  describe('a numeric string saved for an INT widget', () => {
    it.for([
      { positional: undefined, expected: 1024 },
      { positional: [], expected: 1024 },
      { positional: [2048], expected: 2048 },
    ])(
      'restores $expected with positional values $positional and named restoration disabled',
      ({ positional, expected }) => {
        LiteGraph.namedValuesRestore = false
        const node = nodeInGraph()
        const widget = addIntWidget(node)

        node.configure({
          ...node.serialize(),
          widgets_values: positional,
          widgets_values_named: { target_resolution: '1536' },
        })

        expect(widget.value).toBe(expected)
      },
    )

    it.for([
      { legacyGroupWidgetNames: ['target_resolution'], expected: 1536 },
      { legacyGroupWidgetNames: [], expected: 1536 },
      { legacyGroupWidgetNames: ['target_resolution', 1], expected: 1024 },
      { legacyGroupWidgetNames: 'target_resolution', expected: 1024 },
    ])(
      'restores $expected with persisted fallback names $legacyGroupWidgetNames and named restoration disabled',
      ({ legacyGroupWidgetNames, expected }) => {
        LiteGraph.namedValuesRestore = false
        const node = nodeInGraph()
        const widget = addIntWidget(node)

        node.configure({
          ...node.serialize(),
          properties: { legacyGroupWidgetNames },
          widgets_values: undefined,
          widgets_values_named: { target_resolution: '1536' },
        })

        expect(widget.value).toBe(expected)
      },
    )

    it('restores from the positional register as a number', () => {
      const node = nodeInGraph()
      const widget = addIntWidget(node)

      node.configure({ ...node.serialize(), widgets_values: ['1536'] })

      expect(widget.value).toBe(1536)
      expect(node.serialize().widgets_values).toEqual([1536])
    })

    it('restores from the named register as a number', () => {
      LiteGraph.namedValuesRestore = true
      const node = nodeInGraph()
      const widget = addIntWidget(node)

      node.configure({
        ...node.serialize(),
        widgets_values: [2048],
        widgets_values_named: { target_resolution: '1536' },
      })

      expect(widget.value).toBe(1536)
    })
  })

  describe('a widget named __proto__', () => {
    it('lands as an own key rather than through the inherited setter', () => {
      const named = serializedNode([
        { name: '__proto__', value: 'kept' },
      ]).widgets_values_named!

      expect(Object.hasOwn(named, '__proto__')).toBe(true)
      expect(named['__proto__']).toBe('kept')
    })

    it('does not replace the register object’s prototype', () => {
      const named = serializedNode([
        { name: '__proto__', value: { replaced: true } },
      ]).widgets_values_named!

      expect(Object.getPrototypeOf(named)).toBe(Object.prototype)
      expect(Object.hasOwn(named, '__proto__')).toBe(true)
    })

    it('survives the JSON round trip a saved workflow makes', () => {
      const saved = JSON.parse(
        JSON.stringify(serializedNode([{ name: '__proto__', value: 'kept' }])),
      ) as ISerialisedNode

      expect(Object.hasOwn(saved.widgets_values_named!, '__proto__')).toBe(true)
    })

    it('restores its saved value instead of falling back to the default', () => {
      LiteGraph.namedValuesRestore = true
      const saved = JSON.parse(
        JSON.stringify(serializedNode([{ name: '__proto__', value: 'kept' }])),
      ) as ISerialisedNode

      const graph = new LGraph()
      const node = new LGraphNode('test')
      graph.add(node)
      node.addWidget('custom', '__proto__', 'default', () => undefined, {})
      node.configure(saved)

      expect(node.widgets![0].value).toBe('kept')
    })
  })

  describe('register independence', () => {
    it('gives each register its own clone of an object value', () => {
      const serialized = serializedNode([
        { name: 'config', value: { nested: { depth: 1 } } },
      ])
      const positional = serialized.widgets_values as Record<
        string,
        Record<string, number>
      >[]
      const named = serialized.widgets_values_named as Record<
        string,
        Record<string, Record<string, number>>
      >

      expect(positional[0]).toEqual(named['config'])
      expect(positional[0]).not.toBe(named['config'])

      positional[0].nested.depth = 2

      expect(named['config'].nested.depth).toBe(1)
    })

    it('reads the widget value once, so a stateful getter cannot split the registers', () => {
      const graph = new LGraph()
      const node = new LGraphNode('test')
      node.serialize_widgets = true
      graph.add(node)
      let reads = 0
      node.addWidget('custom', 'counter', { nth: 0 }, () => undefined, {})
      Object.defineProperty(node.widgets![0], 'value', {
        get: () => ({ nth: ++reads }),
        configurable: true,
      })

      const serialized = node.serialize()

      // Two reads would give the registers different values, and they have
      // always been equal by construction.
      expect(serialized.widgets_values_named!['counter']).toEqual(
        serialized.widgets_values![0],
      )
      expect(reads).toBe(1)
    })

    it('leaves the live widget value untouched by either register', () => {
      const graph = new LGraph()
      const node = new LGraphNode('test')
      node.serialize_widgets = true
      graph.add(node)
      const live = { nested: { depth: 1 } }
      node.addWidget('custom', 'config', live, () => undefined, {})

      const serialized = node.serialize()
      const named = serialized.widgets_values_named as Record<
        string,
        Record<string, Record<string, number>>
      >
      named['config'].nested.depth = 99

      expect(live.nested.depth).toBe(1)
    })

    it('still writes no value for a widget that does not serialize', () => {
      const graph = new LGraph()
      const node = new LGraphNode('test')
      node.serialize_widgets = true
      graph.add(node)
      node.addWidget('custom', 'kept', 'a', () => undefined, {})
      const skipped = node.addWidget(
        'custom',
        'skipped',
        'b',
        () => undefined,
        {},
      )
      skipped.serialize = false

      const serialized = node.serialize()

      expect(serialized.widgets_values).toEqual(['a'])
      expect(Object.hasOwn(serialized.widgets_values_named!, 'skipped')).toBe(
        false,
      )
    })
  })
})
