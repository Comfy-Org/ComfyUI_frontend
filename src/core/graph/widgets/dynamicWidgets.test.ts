import { toLinkId } from '@comfyorg/graph-model/linkId'
import { serializeNodeId, toNodeId } from '@comfyorg/graph-model/nodeId'
import type { SerialisableGraph } from '@comfyorg/graph-model/serialisation'
import type {
  ComfyInputsSpec,
  ComfyNodeDef as ComfyNodeDefV1,
  zAutogrowOptions,
  zDynamicComboInputSpec,
} from '@comfyorg/object-info-parser'
import {
  afterEach,
  assert,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from 'vitest'
import type { z } from 'zod'

import { useChainCallback } from '@/composables/functional/useChainCallback'
import {
  addAutogrow,
  addDynamicCombo,
} from '@/core/graph/widgets/__fixtures__/dynamicInputHelpers'
import { liveAutogrowGroupOf } from '@/core/graph/widgets/dynamicWidgets'
import { createTestNode } from '@/lib/litegraph/src/__fixtures__/nodeHelpers'
import { realignGroupWidgetChildLinks } from '@/lib/litegraph/src/linkDeduplication'
import {
  LGraph,
  LGraphCanvas,
  LGraphNode,
  LiteGraph,
} from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { app } from '@/scripts/app'
import { useLitegraphService } from '@/services/litegraphService'
import { useLinkStore } from '@/stores/linkStore'
import { createMockCanvasRenderingContext2D } from '@/utils/__tests__/canvasTestUtils'

const originalNamedValuesRestore = LiteGraph.namedValuesRestore
afterEach(() => {
  LiteGraph.namedValuesRestore = originalNamedValuesRestore
})
type TestAutogrowNode = LGraphNode & {
  comfyDynamic: { autogrow: Record<string, unknown> }
}

let addNodeInput: ReturnType<typeof useLitegraphService>['addNodeInput']
beforeEach(() => {
  ;({ addNodeInput } = useLitegraphService())
})

function nextTick() {
  return new Promise<void>((r) => requestAnimationFrame(() => r()))
}

function connectInput(node: LGraphNode, inputIndex: number, graph: LGraph) {
  const node2 = testNode()
  node2.addOutput('out', '*')
  graph.add(node2)
  const link = node2.connect(0, node, inputIndex)
  if (!link) throw new Error(`failed to connect input ${inputIndex}`)
  return link
}
function testNode() {
  const node = new LGraphNode('test')
  node.widgets = []
  return node as LGraphNode & Required<Pick<LGraphNode, 'widgets'>>
}

describe('Dynamic Combos', () => {
  test('pasting another node preserves a resized node with an empty combo option', () => {
    const graph = new LGraph()
    const node = testNode()
    graph.add(node)
    addDynamicCombo(node, [[], ['INT']])
    node.setSize([420, 360])
    const source = createTestNode(graph)
    const canvasElement = document.createElement('canvas')
    canvasElement.getContext = vi
      .fn()
      .mockReturnValue(createMockCanvasRenderingContext2D())
    const canvas = new LGraphCanvas(canvasElement, graph, {
      skip_render: true,
      skip_events: true,
    })

    canvas._deserializeItems(canvas._serializeItems([source]), {})

    expect(graph.nodes).toHaveLength(3)
    expect([...node.size]).toEqual([420, 360])
  })

  test('Can add widget on selection', () => {
    const node = testNode()
    addDynamicCombo(node, [['INT'], ['INT', 'STRING']])
    expect(node.widgets.length).toBe(2)
    node.widgets[0].value = '1'
    expect(node.widgets.length).toBe(3)
  })
  test('Can add nested widgets', () => {
    const node = testNode()
    addDynamicCombo(node, [['INT'], [[[], ['STRING']]]])
    expect(node.widgets.length).toBe(2)
    node.widgets[0].value = '1'
    expect(node.widgets.length).toBe(2)
    node.widgets[1].value = '1'
    expect(node.widgets.length).toBe(3)
  })
  test('a nested combo removed by switching options is not rebuilt after configure', () => {
    const node = testNode()
    addDynamicCombo(node, [[[[], ['STRING']]], ['INT']])
    node.widgets[0].value = '1'
    const widgetNames = node.widgets.map((w) => w.name)

    expect(() => node.onAfterGraphConfigured?.()).not.toThrow()
    expect(node.widgets.map((w) => w.name)).toEqual(widgetNames)
  })
  test('rejects a link to the combo input from a node output', () => {
    const graph = new LGraph()
    const node = testNode()
    graph.add(node)
    addDynamicCombo(node, [['INT'], ['STRING']])

    const comboSlot = node.inputs.findIndex((i) => i.name === '0')

    expect(() => connectInput(node, comboSlot, graph)).toThrow()
    expect(node.isInputConnected(comboSlot)).toBe(false)
  })
  test('Can add input', () => {
    const node = testNode()
    addDynamicCombo(node, [['INT'], ['IMAGE']])
    expect(node.widgets.length).toBe(2)
    node.widgets[0].value = '1'
    expect(node.widgets.length).toBe(1)
    expect(node.inputs.length).toBe(2)
    expect(node.inputs[1].type).toBe('IMAGE')
  })
  test('Dynamically added inputs are well ordered', () => {
    const node = testNode()
    addDynamicCombo(node, [['INT'], ['IMAGE']])
    addDynamicCombo(node, [['INT'], ['IMAGE']])
    node.widgets[2].value = '1'
    node.widgets[0].value = '1'
    expect(node.widgets.length).toBe(2)
    expect(node.inputs.length).toBe(4)
    expect(node.inputs[1].name).toBe('0.0.0.0')
    expect(node.inputs[3].name).toBe('2.2.0.0')
  })
  test('liveAutogrowGroupOf reports a DynamicCombo key with an all-numeric final segment as belonging to no autogrow group', () => {
    // `0.0.0.0` is indistinguishable from a genuine autogrow ordinal by
    // name shape alone (see `nameShapeAutogrowGroupOf`'s documented false
    // positive) -- `liveAutogrowGroupOf` must not be fooled by it, since
    // this node has no `comfyDynamic.autogrow` group at all.
    const node = testNode()
    addDynamicCombo(node, [['INT'], ['IMAGE']])
    addDynamicCombo(node, [['INT'], ['IMAGE']])
    node.widgets[2].value = '1'
    node.widgets[0].value = '1'
    expect(node.inputs[1].name).toBe('0.0.0.0')
    expect(liveAutogrowGroupOf(node, '0.0.0.0')).toBeUndefined()
  })
  test('Shrinking dynamic inputs preserves remaining connections and disconnects removed links', () => {
    const graph = new LGraph()
    const node = testNode()
    addDynamicCombo(node, [[], ['IMAGE', 'IMAGE', 'IMAGE'], ['IMAGE']])
    graph.add(node)
    addNodeInput(node, { name: 'other', isOptional: false, type: 'IMAGE' })
    node.widgets[0].value = '1'
    const retained = connectInput(node, 1, graph)
    const removed = [connectInput(node, 2, graph), connectInput(node, 3, graph)]
    const removedSources = removed.map((link) =>
      graph.getNodeById(link.origin_id),
    )
    const unrelated = connectInput(node, 4, graph)
    const onConnectionsChange =
      vi.fn<NonNullable<LGraphNode['onConnectionsChange']>>()
    node.onConnectionsChange = onConnectionsChange

    node.widgets[0].value = '2'

    expect(node.getInputLink(1)).toBe(retained)
    expect(node.getInputLink(2)).toBe(unrelated)
    for (const link of removed) {
      expect(graph.getLink(link.id)).toBeUndefined()
    }
    for (const source of removedSources) {
      assert.exists(source, 'Removed link source node not found')
      expect(source.isOutputConnected(0)).toBe(false)
    }
    const disconnectedLinks = onConnectionsChange.mock.calls
      .filter(([, , connected]) => !connected)
      .map(([, , , link]) => link)
    expect(disconnectedLinks).toHaveLength(2)
    expect(new Set(disconnectedLinks)).toEqual(new Set(removed))
  })
  test('Growing rebuild preserves retained connections', () => {
    const graph = new LGraph()
    const node = testNode()
    addDynamicCombo(node, [[], ['IMAGE'], ['IMAGE', 'IMAGE']])
    graph.add(node)
    addNodeInput(node, { name: 'other', isOptional: false, type: 'IMAGE' })
    node.widgets[0].value = '1'
    const retained = connectInput(node, 1, graph)
    const unrelated = connectInput(node, 2, graph)

    node.widgets[0].value = '2'

    expect(node.getInputLink(1)).toBe(retained)
    expect(node.getInputLink(3)).toBe(unrelated)
  })
  test('Replacing a linked input emits one connected callback', () => {
    const graph = new LGraph()
    const node = testNode()
    addDynamicCombo(node, [[], ['IMAGE'], ['IMAGE']])
    graph.add(node)
    node.widgets[0].value = '1'
    const link = connectInput(node, 1, graph)
    const onConnectionsChange = vi.fn()
    node.onConnectionsChange = onConnectionsChange

    node.widgets[0].value = '2'

    expect(onConnectionsChange).toHaveBeenCalledOnce()
    expect(onConnectionsChange).toHaveBeenCalledWith(
      LiteGraph.INPUT,
      1,
      true,
      link,
      node.inputs[1],
    )
  })
  test.for([
    { selected: 'an option with children', value: '1', widgetCount: 3 },
    { selected: 'an option without children', value: '0', widgetCount: 1 },
  ])(
    'Restoring serialised state preserves the saved node height with $selected',
    ({ value, widgetCount }) => {
      const graph = new LGraph()
      const node = testNode()
      node.serialize_widgets = true
      addDynamicCombo(node, [[], ['INT', 'STRING']])
      node.widgets[0].value = value
      node.setSize([node.size[0], 500])
      const data = node.serialize()

      const restored = testNode()
      graph.add(restored)
      addDynamicCombo(restored, [[], ['INT', 'STRING']])
      restored.configure(data)
      restored.onAfterGraphConfigured?.()

      expect(restored.widgets[0].value).toBe(value)
      expect(restored.widgets).toHaveLength(widgetCount)
      expect(restored.size[1]).toBe(500)
    },
  )
  test('Interactive combo selection still refits the node height', () => {
    const node = testNode()
    addDynamicCombo(node, [['INT'], ['INT', 'STRING']])
    node.setSize([node.size[0], 500])
    node.widgets[0].value = '1'
    node.widgets[0].callback?.('1')
    expect(node.size[1]).toBeLessThan(500)
  })
  test('Dynamically added widgets have tooltips', () => {
    const node = testNode()
    addDynamicCombo(node, [['INT'], ['STRING']])
    expect.soft(node.widgets[1].tooltip).toBe('0')
    node.widgets[0].value = '1'
    expect.soft(node.widgets[1].tooltip).toBe('1')
  })
  test('An edited nested value survives toggling the combo away and back after load (#16006)', () => {
    LiteGraph.namedValuesRestore = true
    const node = testNode()
    node.serialize_widgets = true
    addDynamicCombo(node, [['INT'], ['INT']])

    node.widgets[0].value = '1'
    node.widgets[1].value = 0.8
    const serialized = node.serialize()

    const reloaded = testNode()
    addDynamicCombo(reloaded, [['INT'], ['INT']])
    reloaded.configure(serialized)
    expect(reloaded.widgets[1].value).toBe(0.8)

    reloaded.widgets[1].value = 0.3

    reloaded.widgets[0].value = '0'
    reloaded.widgets[0].value = '1'

    expect(reloaded.widgets[1].value).toBe(0.3)
  })
  test('Same-name children keep separate values across options', () => {
    const node = testNode()
    addDynamicCombo(node, [['INT'], ['INT']])

    node.widgets[1].value = 3
    node.widgets[0].value = '1'
    expect(node.widgets[1].value).not.toBe(3)
    node.widgets[1].value = 7

    node.widgets[0].value = '0'
    expect(node.widgets[1].value).toBe(3)
    node.widgets[0].value = '1'
    expect(node.widgets[1].value).toBe(7)
    node.widgets[0].value = '0'
    expect(node.widgets[1].value).toBe(3)
  })
  test('Nested child keeps its value when its parent option is recreated', () => {
    const node = testNode()
    addDynamicCombo(node, [[[[], ['INT']]], ['INT']])
    node.widgets[1].value = '1'
    node.widgets[2].value = 7

    node.widgets[0].value = '1'
    node.widgets[0].value = '0'

    expect(node.widgets[1].value).toBe('1')
    expect(node.widgets[2].value).toBe(7)
  })
})
describe('Autogrow', () => {
  test('keeps every link when unpacking a subgraph', () => {
    class AutogrowTestNode extends LGraphNode {
      constructor() {
        super('autogrow')
        this.widgets = []
        addAutogrow(this, { input: { required: { image: ['IMAGE', {}] } } })
      }
    }
    LiteGraph.registerNodeType('test/autogrow-unpack', AutogrowTestNode)
    const subgraph = createTestSubgraph()
    const host = createTestSubgraphNode(subgraph)
    const graph = host.graph!
    graph.add(host)
    const inner = LiteGraph.createNode('test/autogrow-unpack')!
    subgraph.add(inner)
    connectInput(inner, 1, subgraph)
    connectInput(inner, 2, subgraph)
    const third = connectInput(inner, 3, subgraph)
    subgraph.getNodeById(third.origin_id)!.title = 'source 3'
    const second = connectInput(inner, 2, subgraph)
    subgraph.getNodeById(second.origin_id)!.title = 'source 2'
    const first = connectInput(inner, 1, subgraph)
    subgraph.getNodeById(first.origin_id)!.title = 'source 1'

    graph.unpackSubgraph(host, { skipMissingNodes: true })

    const unpacked = graph.nodes.find((n) => n.type === inner.type)!
    expect(
      unpacked.inputs.map((_, slot) => unpacked.isInputConnected(slot)),
    ).toStrictEqual([false, true, true, true, false])
    expect(
      unpacked.inputs.map((_, slot) => {
        const link = unpacked.getInputLink(slot)
        return link ? graph.getNodeById(link.origin_id)?.title : undefined
      }),
    ).toStrictEqual([undefined, 'source 1', 'source 2', 'source 3', undefined])
  })
  const inputsSpec = { required: { image: ['IMAGE', {}] } }
  test('Can name by prefix', () => {
    const graph = new LGraph()
    const node = testNode()
    graph.add(node)
    addAutogrow(node, { input: inputsSpec, prefix: 'test' })
    connectInput(node, 1, graph)
    connectInput(node, 2, graph)
    connectInput(node, 3, graph)
    expect(node.inputs.length).toBe(5)
    expect(node.inputs[1].name).toBe('0.test0')
    expect(node.inputs[3].name).toBe('0.test2')
  })
  test('Can name by list of names', () => {
    const graph = new LGraph()
    const node = testNode()
    graph.add(node)
    addAutogrow(node, { input: inputsSpec, names: ['a', 'b', 'c'] })
    connectInput(node, 1, graph)
    connectInput(node, 2, graph)
    connectInput(node, 3, graph)
    expect(node.inputs.length).toBe(4)
    expect(node.inputs[1].name).toBe('0.a')
    expect(node.inputs[3].name).toBe('0.c')
  })
  test('liveAutogrowGroupOf recognizes an explicit-names member even though it does not end in a digit', () => {
    // `0.b` does not end in an ordinal digit, so
    // `nameShapeAutogrowGroupOf` cannot recognize it (see its documented
    // false negative) -- `liveAutogrowGroupOf` must, since this node's
    // `comfyDynamic.autogrow['0']` really does own it.
    const graph = new LGraph()
    const node = testNode()
    graph.add(node)
    addAutogrow(node, { input: inputsSpec, names: ['a', 'b', 'c'] })
    connectInput(node, 1, graph)
    connectInput(node, 2, graph)
    expect(node.inputs[2].name).toBe('0.b')
    expect(liveAutogrowGroupOf(node, '0.b')).toBe('0')
    expect(liveAutogrowGroupOf(node, 'unrelated.b')).toBeUndefined()
  })
  test('Can add autogrow with min input count', () => {
    const node = testNode()
    addAutogrow(node, { min: 4, input: inputsSpec })
    expect(node.inputs.length).toBe(6)
  })
  test('Adding connections will cause growth up to max', () => {
    const graph = new LGraph()
    const node = testNode()
    graph.add(node)
    addAutogrow(node, { min: 1, input: inputsSpec, prefix: 'test', max: 3 })
    expect(node.inputs.length).toBe(3)

    connectInput(node, 1, graph)
    expect(node.inputs.length).toBe(3)
    connectInput(node, 2, graph)
    expect(node.inputs.length).toBe(4)
    connectInput(node, 3, graph)
    expect(node.inputs.length).toBe(4)
  })
  test('Removing connections decreases to min + 1', async () => {
    const graph = new LGraph()
    const node = testNode()
    graph.add(node)
    addAutogrow(node, { min: 4, input: inputsSpec, prefix: 'test' })
    connectInput(node, 4, graph)
    connectInput(node, 5, graph)
    connectInput(node, 6, graph)
    expect(node.inputs.length).toBe(8)

    node.disconnectInput(5)
    await nextTick()
    expect(node.inputs.length).toBe(7)
    node.disconnectInput(4)
    await nextTick()
    expect(node.inputs.length).toBe(6)

    connectInput(node, 1, graph)
    expect(node.inputs.length).toBe(6)
    node.disconnectInput(1)
    await nextTick()
    expect(node.inputs.length).toBe(6)
  })
  const seedTemplate = {
    input: { required: { seed: ['INT', { control_after_generate: true }] } },
    prefix: 'seed',
  }
  function seedControls(node: LGraphNode) {
    return node.widgets?.filter((w) =>
      w.name.startsWith('control_after_generate'),
    )
  }

  test('shrinking a grown seed group removes the discarded row’s control', async () => {
    const graph = new LGraph()
    const node = testNode()
    graph.add(node)
    addAutogrow(node, seedTemplate)
    connectInput(node, 1, graph)
    connectInput(node, 2, graph)
    expect(seedControls(node)).toHaveLength(3)

    node.disconnectInput(2)
    await nextTick()

    expect(seedControls(node)).toHaveLength(2)
  })

  test('connecting the group input removes seed controls until the group returns', () => {
    const subgraph = createTestSubgraph({
      inputs: [{ name: 'seeds', type: 'COMFY_AUTOGROW_V3' }],
    })
    const node = testNode()
    subgraph.add(node)
    addAutogrow(node, { ...seedTemplate, min: 0 })
    expect(seedControls(node)).toHaveLength(1)

    assert.exists(subgraph.inputs[0].connect(node.inputs[0], node))
    expect(seedControls(node)).toHaveLength(0)

    subgraph.inputs[0].disconnect()
    expect(seedControls(node)).toHaveLength(1)
  })

  test('rejects a link to the group input from a node output', () => {
    const graph = new LGraph()
    const node = testNode()
    graph.add(node)
    addAutogrow(node, { input: inputsSpec, prefix: 'test' })

    expect(() => connectInput(node, 0, graph)).toThrow()
    expect(node.isInputConnected(0)).toBe(false)
  })
  test('a subgraph input link to the group input replaces the group members until it is removed', () => {
    const subgraph = createTestSubgraph({
      inputs: [{ name: 'images', type: 'COMFY_AUTOGROW_V3' }],
    })
    const node = testNode()
    subgraph.add(node)
    addAutogrow(node, { min: 2, input: inputsSpec, prefix: 'test' })
    const members = ['0', '0.test0', '0.test1', '0.test2']
    expect(node.inputs.map((input) => input.name)).toEqual(members)

    assert.exists(subgraph.inputs[0].connect(node.inputs[0], node))
    expect(node.inputs.map((input) => input.name)).toEqual(['0'])

    subgraph.inputs[0].disconnect()
    expect(node.inputs.map((input) => input.name)).toEqual(members)
  })
  test('the group input takes a row and accepts hits only during a compatible subgraph input drag', () => {
    const subgraph = createTestSubgraph({
      inputs: [{ name: 'images', type: 'COMFY_AUTOGROW_V3' }],
    })
    const node = testNode()
    subgraph.add(node)
    addAutogrow(node, { min: 1, input: inputsSpec, prefix: 'test' })
    const canvasElement = document.createElement('canvas')
    canvasElement.getContext = vi
      .fn()
      .mockReturnValue(createMockCanvasRenderingContext2D())
    const canvas = new LGraphCanvas(canvasElement, subgraph, {
      skip_render: true,
      skip_events: true,
    })
    const hitAtSlot = (slot: number) =>
      node.getInputOnPos(node.getInputPos(slot))?.name
    const firstRow = node.getInputPos(1)

    expect(hitAtSlot(0)).toBeUndefined()
    expect(hitAtSlot(1)).toBe('0.test0')

    canvas.linkConnector.dragNewFromSubgraphInput(
      subgraph,
      subgraph.inputNode,
      subgraph.inputs[0],
    )
    canvas.processMouseMove(new PointerEvent('pointermove'))

    expect(node.getInputPos(0)).toEqual(firstRow)
    expect(hitAtSlot(0)).toBe('0')
    expect(hitAtSlot(1)).toBe('0.test0')

    canvas.linkConnector.reset(true)

    expect(node.getInputPos(1)).toEqual(firstRow)
    expect(hitAtSlot(0)).toBeUndefined()
  })
  test(
    'Disconnecting a just-connected slot still compacts to one spare slot ' +
      '(PM-1496)',
    async () => {
      const graph = new LGraph()
      const node = testNode()
      graph.add(node)
      addAutogrow(node, {
        min: 0,
        input: inputsSpec,
        names: ['image_1', 'image_2', 'image_3', 'image_4'],
      })

      connectInput(node, 1, graph)
      await nextTick()
      connectInput(node, 2, graph)

      node.disconnectInput(2)
      await nextTick()
      await nextTick()

      expect(node.inputs.map((i) => i.name)).toEqual([
        '0',
        '0.image_1',
        '0.image_2',
      ])
      expect(node.isInputConnected(1)).toBe(true)
      expect(node.isInputConnected(2)).toBe(false)
      expect(node.getInputLink(1)?.target_slot).toBe(1)
    },
  )
  test(
    'A same-slot swap in progress does not drop a genuine connect on a ' +
      'different slot of the same node (PM-1496)',
    async () => {
      const graph = new LGraph()
      const node = testNode()
      graph.add(node)
      addAutogrow(node, {
        min: 0,
        input: inputsSpec,
        names: ['image_1', 'image_2', 'image_3', 'image_4'],
      })

      connectInput(node, 1, graph)
      await nextTick()

      const oldLink = node.getInputLink(1)
      const swapSource = testNode()
      swapSource.addOutput('out', '*')
      graph.add(swapSource)
      node.onConnectInput?.(
        1,
        swapSource.outputs[0].type,
        swapSource.outputs[0],
        swapSource,
        0,
      )
      node.onConnectionsChange?.(
        LiteGraph.INPUT,
        1,
        false,
        oldLink,
        node.inputs[1],
      )

      connectInput(node, 2, graph)
      await nextTick()

      expect(node.inputs.map((i) => i.name)).toEqual([
        '0',
        '0.image_1',
        '0.image_2',
        '0.image_3',
      ])
    },
  )
  test(
    'A genuine occupied-slot replacement via connectSlots does not drop a ' +
      'concurrent connect on a different slot (PM-1496)',
    async () => {
      const graph = new LGraph()
      const node = testNode()
      graph.add(node)
      addAutogrow(node, {
        min: 0,
        input: inputsSpec,
        names: ['image_1', 'image_2', 'image_3', 'image_4'],
      })

      connectInput(node, 1, graph)
      await nextTick()
      expect(node.inputs.map((i) => i.name)).toEqual([
        '0',
        '0.image_1',
        '0.image_2',
      ])

      const oldLink = node.getInputLink(1)
      assert.exists(oldLink)
      const oldSource = graph.getNodeById(oldLink.origin_id)

      let sawSwapTail = false
      node.onConnectionsChange = useChainCallback(
        node.onConnectionsChange,
        (contype, slot, iscon) => {
          if (contype !== LiteGraph.INPUT || slot !== 1 || iscon) return
          sawSwapTail = true
          connectInput(node, 2, graph)
        },
      )

      const replacement = testNode()
      replacement.addOutput('out', '*')
      graph.add(replacement)
      const newLink = replacement.connect(0, node, 1)
      assert.exists(newLink)

      expect(
        sawSwapTail,
        'a connect on slot 2 lands between the disconnect and connect that connectSlots fires while replacing slot 1',
      ).toBe(true)
      expect(node.getInputLink(1)).toBe(newLink)
      expect(oldSource?.isOutputConnected(0)).toBe(false)

      await nextTick()
      await nextTick()

      expect(node.inputs.map((i) => i.name)).toEqual([
        '0',
        '0.image_1',
        '0.image_2',
        '0.image_3',
      ])
    },
  )
  test(
    'A slot reconnected before its deferred disconnect compaction runs ' +
      'keeps the new link',
    async () => {
      const graph = new LGraph()
      const node = testNode()
      graph.add(node)
      addAutogrow(node, {
        min: 0,
        input: inputsSpec,
        names: ['image_1', 'image_2', 'image_3', 'image_4'],
      })

      connectInput(node, 1, graph)
      await nextTick()

      connectInput(node, 2, graph)
      node.disconnectInput(2)
      const reconnectLink = connectInput(node, 2, graph)

      await nextTick()
      await nextTick()

      expect(node.getInputLink(2)).toBe(reconnectLink)
      expect(node.isInputConnected(2)).toBe(true)
      expect(graph.getLink(reconnectLink.id)).toBe(reconnectLink)
      const sourceNode = graph.getNodeById(reconnectLink.origin_id)
      expect(sourceNode?.isOutputConnected(0)).toBe(true)
    },
  )
  test('Autogrow compaction never emits a negative input slot', async () => {
    const graph = new LGraph()
    const node = testNode()
    const onConnectionsChange = vi.fn()
    node.onConnectionsChange = onConnectionsChange
    graph.add(node)
    addAutogrow(node, { min: 4, input: inputsSpec, prefix: 'test' })
    connectInput(node, 3, graph)
    connectInput(node, 4, graph)
    connectInput(node, 5, graph)
    onConnectionsChange.mockClear()

    node.disconnectInput(4)
    await nextTick()

    const inputCalls = onConnectionsChange.mock.calls.filter(
      ([type]) => type === LiteGraph.INPUT,
    )
    expect(inputCalls.every(([, slot]) => slot >= 0)).toBe(true)
    expect(inputCalls.filter(([, , connected]) => !connected)).toHaveLength(1)
  })
  test('Rejected autogrow compaction preserves its input layout', async () => {
    const graph = new LGraph()
    const node = testNode()
    const onConnectionsChange = vi.fn()
    node.onConnectionsChange = onConnectionsChange
    graph.add(node)
    addAutogrow(node, { min: 1, input: inputsSpec, prefix: 'test' })
    connectInput(node, 1, graph)
    connectInput(node, 2, graph)
    connectInput(node, 3, graph)
    const updateEndpoints = vi
      .spyOn(useLinkStore(), 'updateEndpoints')
      .mockReturnValue({
        ok: false,
        error: { code: 'occupied-target', message: 'Target is occupied' },
      })

    node.disconnectInput(2)
    const inputNames = node.inputs.map(({ name }) => name)
    const widgetNames = node.widgets.map(({ name }) => name)
    onConnectionsChange.mockClear()
    await nextTick()

    expect(updateEndpoints).toHaveBeenCalled()
    expect(node.inputs.map(({ name }) => name)).toEqual(inputNames)
    expect(node.widgets.map(({ name }) => name)).toEqual(widgetNames)
    expect(onConnectionsChange).not.toHaveBeenCalled()
  })
  test('Removing a connection ignores stale autogrow callbacks after group removal', () => {
    const graph = new LGraph()
    const node = testNode() as TestAutogrowNode
    const onConnectionsChange = vi.fn()
    node.onConnectionsChange = onConnectionsChange
    graph.add(node)
    addAutogrow(node, { min: 1, input: inputsSpec, prefix: 'test' })

    const rafCallbacks: FrameRequestCallback[] = []
    const requestAnimationFrameSpy = vi
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((callback) => {
        rafCallbacks.push(callback)
        return rafCallbacks.length
      })

    try {
      connectInput(node, 1, graph)
      expect(node.inputs.length).toBe(3)

      rafCallbacks.shift()?.(0)

      node.disconnectInput(1)

      const staleDisconnectCallback = rafCallbacks.shift()
      expect(staleDisconnectCallback).toBeDefined()

      delete node.comfyDynamic.autogrow['0']

      const callbackCountBeforeFlush = onConnectionsChange.mock.calls.length
      staleDisconnectCallback?.(0)

      expect(onConnectionsChange).toHaveBeenCalledTimes(
        callbackCountBeforeFlush,
      )
    } finally {
      requestAnimationFrameSpy.mockRestore()
    }
  })
  test('Multi-group autogrow shifts second group indices on first group growth', () => {
    const graph = new LGraph()
    const node = testNode()
    graph.add(node)

    const imageSpec = { required: { image: ['IMAGE', {}] } }
    const videoSpec = { required: { video: ['VIDEO', {}] } }
    addAutogrow(node, { min: 1, input: imageSpec, prefix: 'img' })
    addAutogrow(node, { min: 1, input: videoSpec, prefix: 'vid' })

    expect(node.inputs.map((i) => i.name)).toStrictEqual([
      '0',
      '0.img0',
      '0.img1',
      '3',
      '3.vid0',
      '3.vid1',
    ])

    connectInput(node, 2, graph)
    expect(node.inputs.map((i) => i.name)).toStrictEqual([
      '0',
      '0.img0',
      '0.img1',
      '0.img2',
      '3',
      '3.vid0',
      '3.vid1',
    ])

    const vid0Index = node.inputs.findIndex((i) => i.name === '3.vid0')
    expect(vid0Index).toBe(5)

    connectInput(node, vid0Index, graph)
    const vid0Link = node.inputs[vid0Index].link
    expect(vid0Link).not.toBeNull()
    expect(graph.links[vid0Link!].target_slot).toBe(vid0Index)
  })
  test('Can deserialize a complex node', async () => {
    const graph = new LGraph()
    const node = testNode()
    graph.add(node)
    addAutogrow(node, { min: 1, input: inputsSpec, prefix: 'a' })
    addAutogrow(node, { min: 1, input: inputsSpec, prefix: 'b' })
    addNodeInput(node, { name: 'aa', isOptional: false, type: 'IMAGE' })

    connectInput(node, 1, graph)
    connectInput(node, 2, graph)
    connectInput(node, 5, graph)
    connectInput(node, 6, graph)

    const serialized = graph.serialize()
    graph.clear()
    graph.configure(serialized)
    const newNode = graph.nodes[0]

    expect(newNode.inputs.map((i) => i.name)).toStrictEqual([
      '0',
      '0.a0',
      '0.a1',
      '0.a2',
      '3',
      '3.b0',
      '3.b1',
      '3.b2',
      'aa',
    ])
    const slots = newNode.inputs.map((_, slot) => slot)
    expect(slots.filter((slot) => newNode.isInputConnected(slot))).toEqual([
      1, 2, 5, 6,
    ])
    expect(
      slots.map((slot) => newNode.getInputLink(slot)?.target_slot),
    ).toEqual([
      undefined,
      1,
      2,
      undefined,
      undefined,
      5,
      6,
      undefined,
      undefined,
    ])
  })
})

const RESIZE_NODE_TYPE = 'test/ResizeImageMask'
const SOURCE_NODE_TYPE = 'test/MultiplierSource'

class SourceNode extends LGraphNode {
  constructor(title?: string) {
    super(title ?? 'Source')
    this.addOutput('out', 'FLOAT')
  }
}

type ChildInputs = NonNullable<ComfyInputsSpec['required']>

type DynamicComboInputSpec = z.infer<typeof zDynamicComboInputSpec>

type AutogrowInputSpec = [
  type: 'COMFY_AUTOGROW_V3',
  options: z.infer<typeof zAutogrowOptions>,
]

type ComboOption = [key: string, childInputs: ChildInputs]

function dynamicCombo({
  defaultOption,
  remainingOptions = [],
}: {
  defaultOption: ComboOption
  remainingOptions?: ComboOption[]
}): DynamicComboInputSpec {
  const options = [defaultOption, ...remainingOptions]
  const declaredKeys = options.map(([key]) => key)
  const realizedKeys = Object.keys(
    Object.fromEntries(declaredKeys.map((key) => [key, null])),
  )
  if (realizedKeys.length !== declaredKeys.length)
    throw new Error(
      `Duplicate option keys: ${declaredKeys.filter((key, index) => declaredKeys.indexOf(key) !== index).join(', ')}`,
    )
  if (realizedKeys.some((key, index) => key !== declaredKeys[index]))
    throw new Error(
      `Applying the combo would order options as [${realizedKeys.join(', ')}] instead of [${declaredKeys.join(', ')}].`,
    )

  return [
    'COMFY_DYNAMICCOMBO_V3',
    {
      options: options.map(([key, inputs]) => ({
        key,
        inputs: { required: inputs },
      })),
    },
  ]
}

describe('dynamicCombo fixture builder', () => {
  function option(key: string): ComboOption {
    return [key, {}]
  }

  const rejectedCases: {
    name: string
    defaultOption: ComboOption
    remainingOptions: ComboOption[]
    message: RegExp
  }[] = [
    {
      name: 'a numeric key after a named one',
      defaultOption: option('Seedance'),
      remainingOptions: [option('0')],
      message: /\[0, Seedance\] instead of \[Seedance, 0\]/,
    },
    {
      name: 'numeric keys out of ascending order',
      defaultOption: option('0'),
      remainingOptions: [option('2'), option('1')],
      message: /\[0, 1, 2\] instead of \[0, 2, 1\]/,
    },
    {
      name: 'a key declared twice',
      defaultOption: option('a'),
      remainingOptions: [option('b'), option('a')],
      message: /Duplicate option keys: a/,
    },
  ]

  test.for(rejectedCases)(
    'rejects $name',
    ({ defaultOption, remainingOptions, message }) => {
      expect(() => dynamicCombo({ defaultOption, remainingOptions })).toThrow(
        message,
      )
    },
  )

  test('accepts a numeric key too large to be an array index', () => {
    expect(() =>
      dynamicCombo({
        defaultOption: option('0'),
        remainingOptions: [option('Seedance'), option('4294967295')],
      }),
    ).not.toThrow()
  })
})

function autogrow(template: {
  names: string[]
  min: number
  input: ChildInputs
}): AutogrowInputSpec {
  const { names, min, input } = template
  return [
    'COMFY_AUTOGROW_V3',
    { template: { input: { required: input }, names, min } },
  ]
}

function testNodeDef({
  name,
  displayName,
  required,
  output,
  outputName = [...output],
}: {
  name: string
  displayName: string
  required: ChildInputs
  output: string[]
  outputName?: string[]
}): ComfyNodeDefV1 {
  return {
    name,
    display_name: displayName,
    category: 'testing',
    python_module: 'nodes',
    description: '',
    input: { required },
    output,
    output_name: outputName,
    output_node: false,
  }
}

/**
 * A reduced `ResizeImageMaskNode` (FE-258): a dynamic combo whose default
 * option lays out a `width` child, and whose other option lays out a
 * `multiplier` child instead.
 */
const resizeNodeDef = testNodeDef({
  name: RESIZE_NODE_TYPE,
  displayName: 'Resize Image Mask',
  required: {
    image: ['IMAGE', {}],
    resize_type: dynamicCombo({
      defaultOption: ['scale dimensions', { width: ['INT', {}] }],
      remainingOptions: [
        ['scale by multiplier', { multiplier: ['FLOAT', {}] }],
      ],
    }),
  },
  output: ['IMAGE'],
  outputName: ['resized'],
})

/**
 * The node saved on `scale by multiplier`, so its serialized inputs carry
 * `resize_type.multiplier` — a child the node definition does not lay out —
 * on the slot the definition gives to `resize_type.width`.
 */
function savedDynamicComboChildWorkflow(): SerialisableGraph {
  return {
    id: 'ab000000-0000-4000-8000-00000000f258',
    version: 1,
    revision: 0,
    state: { lastNodeId: 2, lastLinkId: 1, lastGroupId: 0, lastRerouteId: 0 },
    nodes: [
      {
        id: 1,
        type: SOURCE_NODE_TYPE,
        pos: [0, 0],
        size: [140, 60],
        flags: {},
        order: 0,
        mode: 0,
        inputs: [],
        outputs: [{ name: 'out', type: 'FLOAT', links: [1] }],
        properties: {},
      },
      {
        id: 2,
        type: RESIZE_NODE_TYPE,
        pos: [300, 0],
        size: [200, 120],
        flags: {},
        order: 1,
        mode: 0,
        inputs: [
          { name: 'image', type: 'IMAGE', link: null },
          { name: 'resize_type.multiplier', type: 'FLOAT', link: 1 },
        ],
        outputs: [{ name: 'resized', type: 'IMAGE', links: [] }],
        properties: {},
        widgets_values: ['scale by multiplier', 4],
      },
    ],
    links: [
      {
        id: toLinkId(1),
        origin_id: 1,
        origin_slot: 0,
        target_id: 2,
        target_slot: 1,
        type: 'FLOAT',
      },
    ],
  }
}

describe('Dynamic combo child links on workflow load (FE-258)', () => {
  beforeEach(async () => {
    LiteGraph.registerNodeType(SOURCE_NODE_TYPE, SourceNode)
    await useLitegraphService().registerNodeDef(RESIZE_NODE_TYPE, resizeNodeDef)
  })

  test('lays out the default option, which the saved workflow does not select', () => {
    const graph = new LGraph()
    const node = LiteGraph.createNode(RESIZE_NODE_TYPE)
    assert.ok(node, 'resize node')
    graph.add(node)

    const children = node.inputs
      .map((input) => input.name)
      .filter((name) => name.startsWith('resize_type.'))
    expect(children).toEqual(['resize_type.width'])
  })

  test('keeps the link on the child the selected option lays out', () => {
    const graph = new LGraph()
    graph.configure(savedDynamicComboChildWorkflow())

    const target = graph.getNodeById(toNodeId(2))
    assert.ok(target, 'configured target node')
    const multiplierSlot = target.inputs.findIndex(
      (input) => input.name === 'resize_type.multiplier',
    )
    expect({
      inputNames: target.inputs.map((input) => input.name),
      multiplierLinkId: target.getInputLink(multiplierSlot)?.id,
    }).toEqual({
      inputNames: ['image', 'resize_type', 'resize_type.multiplier'],
      multiplierLinkId: toLinkId(1),
    })
  })
})

const REFERENCE_NODE_TYPE = 'test/AutogrowInsideCombo'

/**
 * Shaped after `ByteDance2ReferenceNode`: a dynamic combo whose option holds
 * both an ordinary child widget and an autogrow group, so the group's children
 * are named `model.reference_images.<ordinal>` and its registry key is
 * `model.reference_images`.
 */
const referenceImages = autogrow({
  names: ['image_1', 'image_2', 'image_3', 'image_4', 'image_5'],
  min: 0,
  input: { reference_image: ['IMAGE', {}] },
})

const referenceNodeDef = testNodeDef({
  name: REFERENCE_NODE_TYPE,
  displayName: 'Autogrow Inside Combo',
  required: {
    model: dynamicCombo({
      defaultOption: [
        'Seedance',
        {
          generate_audio: ['BOOLEAN', { default: true }],
          reference_images: referenceImages,
        },
      ],
      remainingOptions: [
        ['Seedance Flash', { reference_images: referenceImages }],
      ],
    }),
  },
  output: ['VIDEO'],
})

describe('Autogrow nested inside a group widget (FE-258)', () => {
  beforeEach(async () => {
    await useLitegraphService().registerNodeDef(
      REFERENCE_NODE_TYPE,
      referenceNodeDef,
    )
  })

  test.for(['Seedance', 'Seedance Flash'])(
    'preserves all four reference image links when setting the model to %s',
    (option) => {
      const graph = new LGraph()
      const node = LiteGraph.createNode(REFERENCE_NODE_TYPE)
      assert.exists(node)
      graph.add(node)
      const model = node.widgets?.find((widget) => widget.name === 'model')
      assert.exists(model)

      const names = ['image_1', 'image_2', 'image_3', 'image_4'].map(
        (name) => `model.reference_images.${name}`,
      )
      const slotOf = (name: string) =>
        node.inputs.findIndex((input) => input.name === name)
      const links = names.map((name) => connectInput(node, slotOf(name), graph))

      model.value = option

      expect(names.map((name) => node.getInputLink(slotOf(name))?.id)).toEqual(
        links.map((link) => link.id),
      )
      expect(
        node.inputs[slotOf('model.reference_images.image_5')]?.link,
      ).toBeNull()
    },
  )

  test('leaves an autogrow child link where the group put it', () => {
    const graph = new LGraph()
    const node = LiteGraph.createNode(REFERENCE_NODE_TYPE)
    assert.ok(node, 'reference node')
    graph.add(node)
    const slotOf = (name: string) =>
      node.inputs.findIndex((input) => input.name === name)
    const connectedSlot = slotOf('model.reference_images.image_1')
    const nested = connectInput(node, connectedSlot, graph)

    realignGroupWidgetChildLinks(node, {
      id: node.id,
      inputs: node.inputs.map((input) => ({
        name: input.name,
        type: String(input.type),
        link:
          input.name === 'model.reference_images.image_3' ? nested.id : null,
      })),
    })

    expect(nested.target_slot).toBe(connectedSlot)
  })
})

const GROWN_NODE_TYPE = 'test/AutogrowBeforeOrdinaryChild'

/**
 * Shaped after `OpenAIGPTImageNodeV2`: a dynamic combo option whose autogrow
 * group is followed by an ordinary child input. Reloading such a node replays
 * both links, and the group grows a slot while doing so.
 */
const grownNodeDef = testNodeDef({
  name: GROWN_NODE_TYPE,
  displayName: 'Autogrow Before Ordinary Child',
  required: {
    model: dynamicCombo({
      defaultOption: [
        'gpt-image-1',
        {
          seed: ['INT', { default: 0 }],
          images: autogrow({
            names: ['image_1', 'image_2', 'image_3', 'image_4'],
            min: 0,
            input: { image: ['IMAGE', {}] },
          }),
          mask: ['MASK', { forceInput: true }],
        },
      ],
    }),
  },
  output: ['IMAGE'],
})

class ImageMaskSourceNode extends LGraphNode {
  constructor(title?: string) {
    super(title ?? 'ImageMaskSource')
    this.addOutput('image', 'IMAGE')
    this.addOutput('mask', 'MASK')
  }
}

describe('Autogrow followed by an ordinary combo child (FE-258)', () => {
  beforeEach(async () => {
    LiteGraph.registerNodeType('test/ImageMaskSource', ImageMaskSourceNode)
    await useLitegraphService().registerNodeDef(GROWN_NODE_TYPE, grownNodeDef)
  })

  test('keeps the autogrow slot count across a load', () => {
    const graph = new LGraph()
    const source = new ImageMaskSourceNode()
    graph.add(source)
    const node = LiteGraph.createNode(GROWN_NODE_TYPE)
    assert.ok(node, 'gpt image like node')
    graph.add(node)
    const slotOf = (name: string) =>
      node.inputs.findIndex((input) => input.name === name)
    source.connect(0, node, slotOf('model.images.image_1'))
    source.connect(1, node, slotOf('model.mask'))
    const inputNames = (target: LGraphNode) =>
      target.inputs.map(
        (input, slot) => `${input.name}${target.getInputLink(slot) ? '*' : ''}`,
      )
    const before = inputNames(node).filter((name) =>
      name.startsWith('model.images.'),
    )

    const reloaded = new LGraph()
    reloaded.configure(structuredClone(graph.serialize()))

    const reloadedNode = reloaded.getNodeById(node.id)
    assert.ok(reloadedNode, 'reloaded node')
    expect({
      images: inputNames(reloadedNode).filter((name) =>
        name.startsWith('model.images.'),
      ),
      maskConnected: inputNames(reloadedNode).includes('model.mask*'),
    }).toEqual({ images: before, maskConnected: true })
  })
})

const MULTI_AUTOGROW_NODE_TYPE = 'test/MiniMaxH3ReferenceShape'

const multiAutogrowNodeDef: ComfyNodeDefV1 = {
  name: MULTI_AUTOGROW_NODE_TYPE,
  display_name: 'Multiple Autogrow Groups',
  category: 'testing',
  python_module: 'nodes',
  description: '',
  input: {
    required: {
      clip: ['CLIP', {}],
      prompt: ['STRING', {}],
      width: ['INT', { default: 1344 }],
    },
    optional: {
      ref_images: [
        'COMFY_AUTOGROW_V3',
        {
          template: {
            input: { required: { ref_image: ['IMAGE', {}] } },
            prefix: 'ref_image_',
            min: 0,
            max: 9,
          },
        },
      ],
      ref_audios: [
        'COMFY_AUTOGROW_V3',
        {
          template: {
            input: { required: { ref_audio: ['AUDIO', {}] } },
            prefix: 'ref_audio_',
            min: 0,
            max: 3,
          },
        },
      ],
    },
  },
  input_order: {
    required: ['clip', 'prompt', 'width'],
    optional: ['ref_images', 'ref_audios'],
  },
  output: ['CONDITIONING'],
  output_name: ['positive'],
  output_node: false,
}

class ImageSourceNode extends LGraphNode {
  constructor(title?: string) {
    super(title ?? 'ImageSource')
    this.addOutput('image', 'IMAGE')
  }
}

describe('Sibling autogrow groups across a save and restore', () => {
  beforeEach(async () => {
    LiteGraph.registerNodeType('test/ImageSource', ImageSourceNode)
    await useLitegraphService().registerNodeDef(
      MULTI_AUTOGROW_NODE_TYPE,
      multiAutogrowNodeDef,
    )
  })

  function inputNames(target: LGraphNode) {
    return target.inputs.map(
      (input, slot) => `${input.name}${target.getInputLink(slot) ? '*' : ''}`,
    )
  }

  function nodeWithImagesConnected(imageCount: number) {
    const graph = new LGraph()
    const node = LiteGraph.createNode(MULTI_AUTOGROW_NODE_TYPE)
    assert.ok(node, 'multi autogrow node')
    graph.add(node)
    const sources: LGraphNode[] = []
    for (let ordinal = 0; ordinal < imageCount; ordinal++) {
      const source = LiteGraph.createNode('test/ImageSource')
      assert.ok(source, 'image source')
      graph.add(source)
      sources.push(source)
      source.connect(
        0,
        node,
        node.inputs.findIndex(
          (input) => input.name === `ref_images.ref_image_${ordinal}`,
        ),
      )
    }
    return { graph, node, sources }
  }

  function saveAndRestoreWithImagesConnected(imageCount: number) {
    const { graph, node } = nodeWithImagesConnected(imageCount)
    const before = inputNames(node)

    const reloaded = new LGraph()
    const configuring = vi
      .spyOn(app, 'configuringGraph', 'get')
      .mockReturnValue(true)
    reloaded.configure(structuredClone(graph.serialize()))
    configuring.mockRestore()
    const reloadedNode = reloaded.getNodeById(node.id)
    assert.ok(reloadedNode, 'reloaded node')
    return { before, after: inputNames(reloadedNode) }
  }

  test('restores each group contiguous with its links on the same slots', () => {
    const { before, after } = saveAndRestoreWithImagesConnected(5)

    expect(after).toEqual(before)
  })

  test('adds no slots to a group that has no connections', () => {
    const { after } = saveAndRestoreWithImagesConnected(5)

    expect(after.filter((name) => name.startsWith('ref_audios.'))).toEqual([
      'ref_audios.ref_audio_0',
    ])
  })

  test('leaves a clone with no empty slots beyond the group minimum', () => {
    const { node } = nodeWithImagesConnected(5)

    const clone = node.clone()

    assert.ok(clone, 'cloned node')
    expect(
      clone.inputs
        .map(({ name }) => name)
        .filter((name) => name.startsWith('ref_images.')),
    ).toEqual(['ref_images.ref_image_0'])
  })

  test('keeps a link when only its source is copied with the node', () => {
    const { graph, node, sources } = nodeWithImagesConnected(3)
    const canvasElement = document.createElement('canvas')
    canvasElement.getContext = vi
      .fn()
      .mockReturnValue(createMockCanvasRenderingContext2D())
    const canvas = new LGraphCanvas(canvasElement, graph, {
      skip_render: true,
      skip_events: true,
    })

    const pasted = canvas._deserializeItems(
      canvas._serializeItems([node, sources[2]]),
      { position: [300, 300] },
    )

    const pastedNode = pasted?.nodes.get(serializeNodeId(node.id))
    assert.ok(pastedNode, 'pasted node')
    expect(
      inputNames(pastedNode).filter((name) => name.startsWith('ref_images.')),
    ).toEqual([
      'ref_images.ref_image_0',
      'ref_images.ref_image_1',
      'ref_images.ref_image_2*',
      'ref_images.ref_image_3',
    ])
  })

  test('reconnects a link saved before autogrow groups had their own slot', () => {
    const { graph, node, sources } = nodeWithImagesConnected(3)
    const canvasElement = document.createElement('canvas')
    canvasElement.getContext = vi
      .fn()
      .mockReturnValue(createMockCanvasRenderingContext2D())
    const canvas = new LGraphCanvas(canvasElement, graph, {
      skip_render: true,
      skip_events: true,
    })
    const copied = canvas._serializeItems([node, sources[2]])
    const copiedNode = copied.nodes?.find(
      (info) => info.type === MULTI_AUTOGROW_NODE_TYPE,
    )
    const copiedLink = copied.links?.find(
      (link) => link.origin_id === serializeNodeId(sources[2].id),
    )
    assert.ok(copiedNode?.inputs && copiedLink, 'copied node and link')
    copiedNode.inputs = copiedNode.inputs.filter(
      (input) => !['ref_images', 'ref_audios'].includes(input.name),
    )
    copiedLink.target_slot = copiedNode.inputs.findIndex(
      (input) => input.name === 'ref_images.ref_image_2',
    )

    const pasted = canvas._deserializeItems(copied, { position: [300, 300] })

    const pastedNode = pasted?.nodes.get(serializeNodeId(node.id))
    assert.ok(pastedNode, 'pasted node')
    expect(
      inputNames(pastedNode).filter((name) => name.startsWith('ref_images.')),
    ).toEqual([
      'ref_images.ref_image_0',
      'ref_images.ref_image_1',
      'ref_images.ref_image_2*',
      'ref_images.ref_image_3',
    ])
  })
})

const HAPPYWAN_NODE_TYPE = 'test/HappyWanReferenceShape'

/**
 * Shaped after `HappyWanReferenceToVideoApi`: three autogrow groups with min 0
 * inside a dynamic combo option, followed by an ordinary `prompt` widget.
 */
const happyWanNodeDef = testNodeDef({
  name: HAPPYWAN_NODE_TYPE,
  displayName: 'HappyWan Reference Shape',
  required: {
    model: dynamicCombo({
      defaultOption: [
        'happywan-prime',
        {
          reference_images: autogrow({
            names: Array.from({ length: 50 }, (_, i) => `image${i + 1}`),
            min: 0,
            input: { reference_image: ['IMAGE', {}] },
          }),
          reference_videos: autogrow({
            names: Array.from({ length: 10 }, (_, i) => `video${i + 1}`),
            min: 0,
            input: { reference_video: ['VIDEO', {}] },
          }),
          reference_audios: autogrow({
            names: Array.from({ length: 10 }, (_, i) => `audio${i + 1}`),
            min: 0,
            input: { reference_audio: ['AUDIO', {}] },
          }),
          prompt: ['STRING', { multiline: true, default: '' }],
          seed: ['INT', { default: 42 }],
        },
      ],
    }),
  },
  output: ['VIDEO', 'IMAGE'],
})

class StringSourceNode extends LGraphNode {
  constructor(title?: string) {
    super(title ?? 'StringSource')
    this.addOutput('STRING', 'STRING')
  }
}

describe('Autogrow groups before a linked combo child widget across a reload (FRONT-5526)', () => {
  beforeEach(async () => {
    LiteGraph.registerNodeType('test/ImageSource', ImageSourceNode)
    LiteGraph.registerNodeType('test/StringSource', StringSourceNode)
    await useLitegraphService().registerNodeDef(
      HAPPYWAN_NODE_TYPE,
      happyWanNodeDef,
    )
  })

  function linkedInputs(target: LGraphNode) {
    return target.inputs.flatMap((input, slot) => {
      const link = target.getInputLink(slot)
      return link ? [`${input.name} <- ${link.origin_id}`] : []
    })
  }

  function nodeWithImagesAndPrompt(imageCount: number) {
    const graph = new LGraph()
    const node = LiteGraph.createNode(HAPPYWAN_NODE_TYPE)
    assert.ok(node, 'happywan-like node')
    graph.add(node)
    const slotOf = (name: string) =>
      node.inputs.findIndex((input) => input.name === name)
    Array.from({ length: imageCount }, (_, index) => {
      const source = LiteGraph.createNode('test/ImageSource')
      assert.ok(source, 'image source')
      graph.add(source)
      return source.connect(
        0,
        node,
        slotOf(`model.reference_images.image${index + 1}`),
      )
    })
    const text = LiteGraph.createNode('test/StringSource')
    assert.ok(text, 'string source')
    graph.add(text)
    text.connect(0, node, slotOf('model.prompt'))
    return { graph, node, text }
  }

  test.for([1, 4, 8, 12])(
    'keeps the prompt and every image link with %i images connected',
    (imageCount) => {
      const { graph, node, text } = nodeWithImagesAndPrompt(imageCount)
      const before = linkedInputs(node)

      const reloaded = new LGraph()
      const configuring = vi
        .spyOn(app, 'configuringGraph', 'get')
        .mockReturnValue(true)
      reloaded.configure(structuredClone(graph.serialize()))
      configuring.mockRestore()

      const reloadedNode = reloaded.getNodeById(node.id)
      assert.ok(reloadedNode, 'reloaded node')
      expect(before).toContain(`model.prompt <- ${text.id}`)
      expect(linkedInputs(reloadedNode)).toEqual(before)
    },
  )
})
