import {
  OPAQUE_WIDGETS_KEY,
  applyOps,
  linksMap,
  mint,
  nodesMap,
} from '@comfyorg/comfy-multi-player'
import type {
  Op,
  WidgetCatalog,
  WorkflowJSON,
} from '@comfyorg/comfy-multi-player'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import * as Y from 'yjs'

import {
  LGraph,
  LGraphNode,
  LiteGraph,
  SubgraphNode,
} from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
  enableSubgraphNodeCreation,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import { toLinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { WidgetValue } from '@comfyorg/graph-model/widgetValue'

import { AgentCrdtProjection } from './agentCrdtProjection'
import { readSubgraphDefinitions } from './agentSubgraphDefinitions'
import { FollowerDoc } from './followerDoc'
import type { GraphOperation } from './graphOperations'

class PromotedWidgetNode extends LGraphNode {
  constructor() {
    super('promoted-widget')
    const input = this.addInput('value', 'NUMBER')
    input.widget = { name: 'value' }
    this.addWidget('number', 'value', 1, () => {})
  }
}

class SourceNode extends LGraphNode {
  constructor() {
    super('source')
    this.addOutput('value', 'NUMBER')
  }
}

const INTERIOR_DEFAULT_VALUE = 1
const HOST_INITIAL_VALUE = 3

const CATALOG: WidgetCatalog = {
  types: {
    'promoted-widget': { widget_order: ['value'] },
    source: { widget_order: [] },
  },
}

function operation(id: string, version: number, payload: GraphOperation): Op {
  return {
    op_id: id,
    actor: 'agent:test',
    base_version: version,
    stamp: [version, 'agent:test'],
    ...payload,
  }
}

interface FixtureOptions {
  extraInput?: boolean
  stripHostInputs?: boolean
  emptyHostWidgets?: boolean
  rootWidgetNode?: boolean
  secondDefinition?: boolean
  rootIdCollidesWithInterior?: boolean
  unpromotedDefinition?: boolean
  hostWidgetValues?: WidgetValue[]
  reverseHostInputs?: boolean
  promoteExtra?: boolean
  replaceOnFirstFrame?: boolean
}

function promotedWorkflow(options: FixtureOptions = {}): WorkflowJSON {
  const graph = new LGraph()
  const subgraph = createTestSubgraph({
    rootGraph: graph,
    inputs: options.extraInput
      ? [
          { name: 'extra', type: 'NUMBER' },
          { name: 'value', type: 'NUMBER' },
        ]
      : [{ name: 'value', type: 'NUMBER' }],
  })
  graph.subgraphs.set(subgraph.id, subgraph)
  const valueSlot = subgraph.inputNode.slots[options.extraInput ? 1 : 0]
  if (options.promoteExtra) {
    const extraInterior = LiteGraph.createNode('promoted-widget')
    assert.exists(extraInterior)
    extraInterior.id = toNodeId(9)
    subgraph.add(extraInterior)
    subgraph.inputNode.slots[0].connect(extraInterior.inputs[0], extraInterior)
  }
  const interior = LiteGraph.createNode('promoted-widget')!
  interior.id = toNodeId(7)
  subgraph.add(interior)
  valueSlot.connect(interior.inputs[0], interior)

  if (options.secondDefinition) {
    const second = createTestSubgraph({
      rootGraph: graph,
      inputs: [{ name: 'value', type: 'NUMBER' }],
    })
    graph.subgraphs.set(second.id, second)
    const secondInterior = LiteGraph.createNode('promoted-widget')!
    secondInterior.id = toNodeId(8)
    second.add(secondInterior)
    second.inputNode.slots[0].connect(secondInterior.inputs[0], secondInterior)
    const secondDefinitionHostSoMintKeepsTheDefinition = createTestSubgraphNode(
      second,
      { id: 4 },
    )
    graph.add(secondDefinitionHostSoMintKeepsTheDefinition)
  }

  const host = createTestSubgraphNode(subgraph, { id: 1 })
  graph.add(host)
  const valueWidget = host.widgets.find((widget) => widget.name === 'value')
  assert.exists(valueWidget)
  valueWidget.value = HOST_INITIAL_VALUE

  const source = LiteGraph.createNode('source')!
  source.id = toNodeId(2)
  graph.add(source)
  if (options.rootWidgetNode) {
    const rootWidget = LiteGraph.createNode('promoted-widget')!
    rootWidget.id = toNodeId(3)
    graph.add(rootWidget)
  }
  return reshapeSerialized(graph.serialize(), options)
}

type SerializedGraph = ReturnType<LGraph['serialize']>

function reshapeHost(
  hostNode: SerializedGraph['nodes'][number],
  options: FixtureOptions,
): void {
  if (options.stripHostInputs) hostNode.inputs = []
  if (options.emptyHostWidgets) hostNode.widgets_values = []
  if (options.hostWidgetValues) {
    hostNode.widgets_values = options.hostWidgetValues
  }
  if (options.reverseHostInputs) hostNode.inputs?.reverse()
}

function stripDefinitionInteriors(serialized: SerializedGraph): void {
  for (const definition of serialized.definitions?.subgraphs ?? []) {
    definition.nodes = []
    definition.links = []
  }
}

function reshapeSerialized(
  serialized: SerializedGraph,
  options: FixtureOptions,
): WorkflowJSON {
  const hostNode = serialized.nodes.find((n) => n.id === 1)
  if (hostNode) reshapeHost(hostNode, options)
  if (options.unpromotedDefinition) stripDefinitionInteriors(serialized)
  const sourceNode = serialized.nodes.find((n) => n.id === 2)
  if (options.rootIdCollidesWithInterior && sourceNode) sourceNode.id = 7
  return serialized as unknown as WorkflowJSON
}

function startFollower(options: FixtureOptions = {}) {
  const graph = new LGraph()
  const disableSubgraphNodeCreation = enableSubgraphNodeCreation(graph)
  const hostDoc = mint(promotedWorkflow(options), CATALOG)
  const follower = new FollowerDoc()
  const adapter = new AgentCrdtProjection(() => graph)
  adapter.bind('workflow', follower)
  if (options.replaceOnFirstFrame) adapter.replaceOnNextFrame('workflow')
  const update = Y.encodeStateAsUpdate(hostDoc)
  follower.applyRemoteUpdate(update)
  expect(
    adapter.applyFrame({ workflowId: 'workflow', seq: 1, update }),
  ).toMatchObject({ applied: true })
  const instance = graph.getNodeById(toNodeId(1)) as SubgraphNode
  expect(instance).toBeInstanceOf(SubgraphNode)
  expect(instance.inputs.map((i) => i.name)).toEqual(
    options.reverseHostInputs
      ? ['value', 'extra']
      : options.extraInput
        ? ['extra', 'value']
        : ['value'],
  )
  onTestFinished(disableSubgraphNodeCreation)
  return {
    graph,
    hostDoc,
    follower,
    adapter,
    instance,
    disableSubgraphNodeCreation,
  }
}

function deliver(
  state: ReturnType<typeof startFollower>,
  payload: GraphOperation,
  seq: number,
) {
  const vector = Y.encodeStateVector(state.hostDoc)
  const id = `op-${seq}`
  const result = applyOps(state.hostDoc, [operation(id, seq, payload)], CATALOG)
  expect(result.outcomes).toEqual([{ op_id: id, outcome: 'applied' }])
  const update = Y.encodeStateAsUpdate(state.hostDoc, vector)
  state.follower.applyRemoteUpdate(update)
  expect(
    state.adapter.applyFrame({
      workflowId: 'workflow',
      seq: seq + 1,
      update,
      actor: 'agent:test',
      opIds: [id],
    }),
  ).toMatchObject({ applied: true })
}

function forwardRaw(
  state: ReturnType<typeof startFollower>,
  mutate: (nodes: ReturnType<typeof nodesMap>) => void,
  seq: number,
) {
  const vector = Y.encodeStateVector(state.hostDoc)
  state.hostDoc.transact(() => mutate(nodesMap(state.hostDoc)))
  const update = Y.encodeStateAsUpdate(state.hostDoc, vector)
  state.follower.applyRemoteUpdate(update)
  expect(
    state.adapter.applyFrame({ workflowId: 'workflow', seq: seq + 1, update }),
  ).toMatchObject({ applied: true })
}

beforeEach(() => {
  LiteGraph.registerNodeType('promoted-widget', PromotedWidgetNode)
  LiteGraph.registerNodeType('source', SourceNode)
})

describe('agent CRDT follower on a SubgraphNode with promoted widgets', () => {
  it('keeps a definition interior off the ids the document owns at root', () => {
    const { graph, instance } = startFollower({
      rootIdCollidesWithInterior: true,
    })

    expect(graph.getNodeById(toNodeId(7))?.type).toBe('source')
    const interiorIds = instance.subgraph.nodes.map((node) => node.id)
    expect(interiorIds).toHaveLength(1)
    expect(interiorIds).not.toContain(toNodeId(7))
    expect(instance.widgets[0]?.value).toBe(HOST_INITIAL_VALUE)
  })

  it('S1 reflects a promoted host widgets_values write on the surface widget', () => {
    const state = startFollower()
    deliver(
      state,
      {
        op: 'set_widget',
        node_id: 1,
        widget: 'value',
        value: 42,
        promoted: {
          instance_path: [1],
          value_index: 0,
          host_widgets_values: [HOST_INITIAL_VALUE],
        },
      },
      1,
    )

    const widgetId = state.instance.inputs[0]?.widgetId
    expect(widgetId).toBeDefined()
    expect(state.instance.widgets[0]?.value).toBe(42)
    expect(
      useWidgetValueStore().getWidget(widgetId!)?.value,
      'the host owns the promoted value: execution reads the widget value store, not the interior widget',
    ).toBe(42)
  })

  it('S1z runs the host widget hooks on an accepted promoted write', () => {
    const state = startFollower()
    const widget = state.instance.widgets[0]
    const callback = vi.fn()
    const changed = vi.fn()
    widget.callback = callback
    state.instance.onWidgetChanged = changed

    deliver(state, hostSetWidget(42), 1)

    expect(callback).toHaveBeenCalledWith(42, undefined, state.instance)
    expect(changed).toHaveBeenCalledWith(
      'value',
      42,
      HOST_INITIAL_VALUE,
      widget,
    )
    expect(reportError).not.toHaveBeenCalled()
  })

  it('S1r rolls a host widget back when its change hook throws', () => {
    const state = startFollower()
    state.instance.onWidgetChanged = () => {
      throw new Error('extension hook exploded')
    }

    deliver(state, hostSetWidget(42), 1)

    expect(state.instance.widgets[0]?.value).toBe(HOST_INITIAL_VALUE)
    expect(storedHostWidgets(state)).toEqual([['value', HOST_INITIAL_VALUE]])
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'extension hook exploded' }),
      expect.objectContaining({
        surface: 'agent',
        errorType: 'agent_graph_apply_failed',
      }),
    )
  })

  it('S1b keeps the promoted widget when cmp retires the empty named map in the same transaction', () => {
    const state = startFollower({ emptyHostWidgets: true })
    deliver(
      state,
      {
        op: 'set_widget',
        node_id: 1,
        widget: 'value',
        value: 42,
        promoted: {
          instance_path: [1],
          value_index: 0,
          host_widgets_values: [INTERIOR_DEFAULT_VALUE],
        },
      },
      1,
    )

    const widgetId = state.instance.inputs[0]?.widgetId
    expect(widgetId).toBeDefined()
    expect(state.instance.widgets.map((w) => w.name)).toEqual(['value'])
    expect(state.instance.widgets[0]?.value).toBe(42)
    expect(useWidgetValueStore().getWidget(widgetId!)?.value).toBe(42)
  })

  it('S2 materializes and connects a declared promoted host input', () => {
    const state = startFollower()
    deliver(
      state,
      {
        op: 'connect',
        link_id: 9,
        from_node: 2,
        from_slot: 0,
        to_node: 1,
        link_type: 'NUMBER',
        grow: {
          side: 'input',
          slot: 'value',
          name: 'value',
          type: 'NUMBER',
          promoted: true,
        },
      },
      1,
    )

    expect(state.graph.links.has(toLinkId(9))).toBe(true)
    expect(state.instance.inputs[0]?.link).toBe(9)
    expect(state.graph.getNodeById(toNodeId(2))?.outputs[0]?.links).toContain(9)
  })

  it('S2b wires the promoted input by declared name when the doc host carries no slots', () => {
    const state = startFollower({ extraInput: true, stripHostInputs: true })
    deliver(
      state,
      {
        op: 'connect',
        link_id: 9,
        from_node: 2,
        from_slot: 0,
        to_node: 1,
        link_type: 'NUMBER',
        grow: {
          side: 'input',
          slot: 'value',
          name: 'value',
          type: 'NUMBER',
          promoted: true,
        },
      },
      1,
    )

    const valueInput = state.instance.inputs.find((i) => i.name === 'value')
    const extraInput = state.instance.inputs.find((i) => i.name === 'extra')
    expect(state.graph.links.has(toLinkId(9))).toBe(true)
    expect({
      target_slot: state.graph.links.get(toLinkId(9))?.target_slot,
      valueLink: valueInput?.link ?? null,
      extraLink: extraInput?.link ?? null,
    }).toEqual({
      target_slot: state.instance.inputs.indexOf(valueInput!),
      valueLink: 9,
      extraLink: null,
    })
  })

  it('ignores malformed host input entries without aborting reconciliation', () => {
    const state = startFollower()

    forwardRaw(
      state,
      (nodes) => {
        const host = nodes.get('1')!.toJSON() as Record<string, unknown>
        const replacement = new Y.Map<unknown>()
        for (const [key, value] of Object.entries(host)) {
          replacement.set(key, value)
        }
        const inputs = new Y.Array<unknown>()
        replacement.set('inputs', inputs)
        nodes.set('1', replacement)
        inputs.push([
          null,
          { name: 42 },
          { name: 'value', type: 'NUMBER', link: null },
        ])
      },
      1,
    )

    expect(state.instance.inputs.map((input) => input.name)).toEqual(['value'])
  })

  it('S2e keeps a live host link when the doc host slot list omits that declared slot', () => {
    const state = startFollower({ extraInput: true })
    deliver(
      state,
      {
        op: 'connect',
        link_id: 8,
        from_node: 2,
        from_slot: 0,
        to_node: 1,
        to_slot: 0,
        link_type: 'NUMBER',
      },
      1,
    )
    const extraInput = () =>
      state.instance.inputs.find((i) => i.name === 'extra')
    expect(extraInput()?.link).toBe(8)

    forwardRaw(
      state,
      (nodes) => {
        const host = nodes.get('1')!.toJSON() as Record<string, unknown>
        const inputs = host.inputs as { name: string }[]
        expect(inputs.map((i) => i.name)).toContain('extra')
        const replacement = new Y.Map<unknown>()
        for (const [key, value] of Object.entries(host)) {
          replacement.set(key, value)
        }
        replacement.set(
          'inputs',
          inputs.filter((i) => i.name !== 'extra'),
        )
        nodes.set('1', replacement)
      },
      2,
    )

    expect(state.graph.links.has(toLinkId(8))).toBe(true)
    expect(state.instance.inputs.map((i) => [i.name, i.link ?? null])).toEqual([
      ['extra', 8],
      ['value', null],
    ])
  })

  it('S2c skips a promoted connect whose slot name the definition does not declare', () => {
    const state = startFollower({ extraInput: true, stripHostInputs: true })
    deliver(
      state,
      {
        op: 'connect',
        link_id: 9,
        from_node: 2,
        from_slot: 0,
        to_node: 1,
        link_type: 'NUMBER',
        grow: {
          side: 'input',
          slot: 'bogus',
          name: 'bogus',
          type: 'NUMBER',
          promoted: true,
        },
      },
      1,
    )

    expect(state.graph.links.has(toLinkId(9))).toBe(false)
    expect(state.instance.inputs.map((i) => [i.name, i.link ?? null])).toEqual([
      ['extra', null],
      ['value', null],
    ])
    expect(
      state.graph.getNodeById(toNodeId(2))?.outputs[0]?.links ?? [],
    ).toEqual([])
    expect(
      reportError,
      'the doc keeps link 9 while the live graph dropped it, so the drift is surfaced',
    ).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('Link 9'),
      }),
      expect.objectContaining({
        surface: 'agent',
        errorType: 'agent_graph_link_unresolved',
        context: expect.objectContaining({ target: '1', targetSlot: 0 }),
      }),
    )
  })

  it('S2f reports an undeclared promoted slot once per session across frames', () => {
    const state = startFollower({ extraInput: true, stripHostInputs: true })
    deliver(
      state,
      {
        op: 'connect',
        link_id: 9,
        from_node: 2,
        from_slot: 0,
        to_node: 1,
        link_type: 'NUMBER',
        grow: {
          side: 'input',
          slot: 'bogus',
          name: 'bogus',
          type: 'NUMBER',
          promoted: true,
        },
      },
      1,
    )
    forwardRaw(
      state,
      () => {
        const links = linksMap(state.hostDoc)
        links.set('9', structuredClone(links.get('9')))
      },
      2,
    )

    expect(state.graph.links.has(toLinkId(9))).toBe(false)
    expect(reportError).toHaveBeenCalledTimes(1)
  })

  it('S2d removes a live promoted link when the same link id is retargeted onto an undeclared slot', () => {
    const state = startFollower()
    const connect = {
      op: 'connect' as const,
      link_id: 9,
      from_node: 2,
      from_slot: 0,
      to_node: 1,
      link_type: 'NUMBER',
    }
    deliver(
      state,
      {
        ...connect,
        grow: {
          side: 'input',
          slot: 'value',
          name: 'value',
          type: 'NUMBER',
          promoted: true,
        },
      },
      1,
    )
    expect(state.instance.inputs[0]?.link).toBe(9)

    deliver(
      state,
      {
        ...connect,
        grow: {
          side: 'input',
          slot: 'bogus',
          name: 'bogus',
          type: 'NUMBER',
          promoted: true,
        },
      },
      2,
    )

    expect(state.graph.links.has(toLinkId(9))).toBe(false)
    expect(state.instance.inputs.map((i) => [i.name, i.link ?? null])).toEqual([
      ['value', null],
    ])
    expect(
      state.graph.getNodeById(toNodeId(2))?.outputs[0]?.links ?? [],
    ).toEqual([])
  })

  it('S1c keeps promoted values and reports drift when the opaque array is longer', () => {
    const state = startFollower()
    deliver(state, hostSetWidget(44), 1)
    forwardRaw(
      state,
      (nodes) => nodes.get('1')!.set(OPAQUE_WIDGETS_KEY, [42, 'extra']),
      2,
    )

    const widgetId = state.instance.inputs[0]?.widgetId
    expect(widgetId).toBeDefined()
    expect(storedHostWidgets(state)).toEqual([['value', 44]])
    expect(state.instance.widgets.map((w) => w.name)).toEqual(['value'])
    expect(state.instance.widgets[0]?.value).toBe(44)
    expect(useWidgetValueStore().getWidget(widgetId!)?.value).toBe(44)
    expect(reportError).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('carries 2 opaque widget values'),
      }),
      expect.objectContaining({
        surface: 'agent',
        errorType: 'agent_graph_host_widgets_mismatch',
        context: expect.objectContaining({ expected: 1, actual: 2 }),
      }),
    )
  })

  it('S1d falls back to reconcileNode for an opaque write on a non-host node', () => {
    const state = startFollower({ rootWidgetNode: true })
    const rootWidget = state.graph.getNodeById(toNodeId(3))!
    expect(rootWidget).not.toBeInstanceOf(SubgraphNode)
    expect(rootWidget.widgets?.[0]?.value).toBe(INTERIOR_DEFAULT_VALUE)

    forwardRaw(
      state,
      (nodes) => {
        const node = nodes.get('3')!
        node.delete('widgets')
        node.set(OPAQUE_WIDGETS_KEY, [9])
      },
      1,
    )

    const after = state.graph.getNodeById(toNodeId(3))!
    expect(after).toBe(rootWidget)
    const stored = useWidgetValueStore()
      .getNodeWidgets(graphScopeOf(state.graph).rootGraphId, toNodeId(3))
      .map((w) => [w.name, w.value])
    expect(
      stored,
      "a positional payload binds to the live node's serialized widgets in order",
    ).toEqual([['value', 9]])
    expect(rootWidget.widgets?.[0]?.value).toBe(9)
    expect(
      state.instance.widgets[0]?.value,
      'the fallback must not bleed into promoted host state',
    ).toBe(HOST_INITIAL_VALUE)
  })

  it('S1e keeps promoted host widgets when the opaque payload is malformed', () => {
    const state = startFollower()
    const widgetId = state.instance.inputs[0]?.widgetId
    expect(widgetId).toBeDefined()

    forwardRaw(
      state,
      (nodes) => nodes.get('1')!.set(OPAQUE_WIDGETS_KEY, 'bogus'),
      1,
    )

    expect(state.instance.widgets.map((w) => w.name)).toEqual(['value'])
    expect(state.instance.widgets[0]?.value).toBe(HOST_INITIAL_VALUE)
    expect(useWidgetValueStore().getWidget(widgetId!)?.value).toBe(
      HOST_INITIAL_VALUE,
    )
  })

  function storedHostWidgets(state: ReturnType<typeof startFollower>) {
    return useWidgetValueStore()
      .getNodeWidgets(graphScopeOf(state.graph).rootGraphId, toNodeId(1))
      .map((w) => [w.name, w.value])
  }

  it('S1f registers the host under promoted names on initial load', () => {
    const state = startFollower()
    expect(storedHostWidgets(state)).toEqual([['value', HOST_INITIAL_VALUE]])
  })

  it('S1g keeps promoted names across a rebind', () => {
    const state = startFollower()
    deliver(state, hostSetWidget(42), 1)
    state.adapter.bind('workflow', state.follower)
    deliver(state, hostSetWidget(43), 2)

    expect(
      storedHostWidgets(state),
      'rebinding replaces the collector, and the next frame still lands as a widget update',
    ).toEqual([['value', 43]])
    expect(state.instance.widgets.map((w) => w.name)).toEqual(['value'])
    expect(state.instance.widgets[0]?.value).toBe(43)
  })

  it('S1h keeps promoted names when the host node map is replaced', () => {
    const state = startFollower()
    forwardRaw(
      state,
      (nodes) => {
        const previous = nodes.get('1')!.toJSON() as Record<string, unknown>
        const replacement = new Y.Map<unknown>()
        for (const [key, value] of Object.entries(previous)) {
          if (key === OPAQUE_WIDGETS_KEY) continue
          replacement.set(key, value)
        }
        replacement.set(OPAQUE_WIDGETS_KEY, [44])
        replacement.set('title', 'Replaced host')
        nodes.set('1', replacement)
      },
      1,
    )

    expect(storedHostWidgets(state)).toEqual([['value', 44]])
    expect(state.instance.widgets.map((w) => w.name)).toEqual(['value'])
    expect(state.instance.widgets[0]?.value).toBe(44)
    expect(
      state.instance.title,
      'the replacement is not widget-only: non-widget fields land too',
    ).toBe('Replaced host')
  })

  it('S1k resyncs live host fields without rebuilding promoted widgets', () => {
    const state = startFollower()
    deliver(state, hostSetWidget(47), 1)
    const inputBefore = state.instance.inputs[0]
    forwardRaw(
      state,
      (nodes) => {
        const node = nodes.get('1')!
        node.set('title', 'Renamed host')
        node.set('mode', 2)
        node.set('flags', { collapsed: true })
        node.set('properties', { note: 'kept' })
      },
      2,
    )

    expect(state.instance.title).toBe('Renamed host')
    expect(state.instance.mode).toBe(2)
    expect(state.instance.flags.collapsed).toBe(true)
    expect(state.instance.properties.note).toBe('kept')
    expect(state.instance.widgets.map((w) => w.name)).toEqual(['value'])
    expect(state.instance.widgets[0]?.value).toBe(47)
    expect(storedHostWidgets(state)).toEqual([['value', 47]])
    expect(
      state.instance.inputs[0],
      'the input slot carrying the _subgraphSlot and widgetId bindings is not replaced',
    ).toBe(inputBefore)
  })

  it('S1l resyncs the live host showAdvanced flag', () => {
    const state = startFollower()
    deliver(state, hostSetWidget(48), 1)
    expect(state.instance.showAdvanced).not.toBe(true)
    forwardRaw(state, (nodes) => nodes.get('1')!.set('showAdvanced', true), 2)

    expect(state.instance.showAdvanced).toBe(true)
    expect(state.instance.widgets[0]?.value).toBe(48)
  })

  it('S1m applies in-place Y.Array edits to opaque host widgets', () => {
    const state = startFollower()
    forwardRaw(
      state,
      (nodes) => {
        const arr = new Y.Array<unknown>()
        nodes.get('1')!.set(OPAQUE_WIDGETS_KEY, arr)
        arr.push([45])
      },
      1,
    )
    expect(state.instance.widgets[0]?.value).toBe(45)

    forwardRaw(
      state,
      (nodes) => {
        const arr = nodes.get('1')!.get(OPAQUE_WIDGETS_KEY) as Y.Array<unknown>
        arr.delete(0, 1)
        arr.insert(0, [46])
      },
      2,
    )

    expect(state.instance.widgets[0]?.value).toBe(46)
    expect(storedHostWidgets(state)).toEqual([['value', 46]])
  })

  it('S1i keeps promoted names when the host flips back to named storage', () => {
    const state = startFollower()
    forwardRaw(
      state,
      (nodes) => {
        const node = nodes.get('1')!
        node.delete(OPAQUE_WIDGETS_KEY)
        node.set('widgets', new Y.Map<unknown>([['value', 45]]))
      },
      1,
    )

    expect(storedHostWidgets(state)).toEqual([['value', 45]])
    expect(state.instance.widgets.map((w) => w.name)).toEqual(['value'])
    expect(state.instance.widgets[0]?.value).toBe(45)
  })

  it('S1j leaves promoted values unchanged when the opaque array shrinks', () => {
    const state = startFollower()
    deliver(state, hostSetWidget(46), 1)
    forwardRaw(state, (nodes) => nodes.get('1')!.set(OPAQUE_WIDGETS_KEY, []), 2)

    expect(storedHostWidgets(state)).toEqual([['value', 46]])
    expect(state.instance.widgets.map((w) => w.name)).toEqual(['value'])
    expect(state.instance.widgets[0]?.value).toBe(46)
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        surface: 'agent',
        errorType: 'agent_graph_host_widgets_mismatch',
        context: expect.objectContaining({
          expected: 1,
          actual: 0,
          mode: 'merge',
        }),
      }),
    )
  })

  it('S1n reports a persisting opaque length mismatch once per session', () => {
    const state = startFollower()
    deliver(state, hostSetWidget(46), 1)
    forwardRaw(state, (nodes) => nodes.get('1')!.set(OPAQUE_WIDGETS_KEY, []), 2)
    forwardRaw(state, (nodes) => nodes.get('1')!.set(OPAQUE_WIDGETS_KEY, []), 3)

    expect(storedHostWidgets(state)).toEqual([['value', 46]])
    expect(reportError).toHaveBeenCalledTimes(1)
  })

  it('S1p rebuilds a plain node whose doc entry becomes a subgraph host', () => {
    const state = startFollower({ rootWidgetNode: true })
    expect(state.graph.getNodeById(toNodeId(3))).not.toBeInstanceOf(
      SubgraphNode,
    )
    forwardRaw(state, retypeNode3AsHost, 1)

    expectNode3RebuiltAsHost(state)
  })

  it('S1u reports drift on a catch-up frame when the definition promotes nothing', () => {
    const state = startFollower({ unpromotedDefinition: true })

    expect(state.instance.inputs.map((i) => i.widgetId)).toEqual([undefined])
    expect(state.instance.widgets).toEqual([])
    expect(storedHostWidgets(state)).toEqual([])
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('carries 1 opaque widget values'),
      }),
      expect.objectContaining({
        surface: 'agent',
        errorType: 'agent_graph_host_widgets_mismatch',
        context: expect.objectContaining({
          expected: 0,
          actual: 1,
          mode: 'merge',
        }),
      }),
    )
  })

  it('S1v keeps host defaults on a catch-up frame when the opaque array is longer', () => {
    const state = startFollower({ hostWidgetValues: [99, 77] })

    expect(state.instance.widgets.map((w) => w.name)).toEqual(['value'])
    expect(state.instance.widgets[0]?.value).toBe(INTERIOR_DEFAULT_VALUE)
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('carries 2 opaque widget values'),
      }),
      expect.objectContaining({
        surface: 'agent',
        errorType: 'agent_graph_host_widgets_mismatch',
        context: expect.objectContaining({
          expected: 1,
          actual: 2,
          mode: 'merge',
        }),
      }),
    )
  })

  it('S1x keeps host defaults when configure restores a different promoted order', () => {
    const state = startFollower({
      extraInput: true,
      promoteExtra: true,
      hostWidgetValues: [99, 77],
      reverseHostInputs: true,
    })

    expect(state.instance.inputs.map((input) => input.name)).toEqual([
      'value',
      'extra',
    ])
    expect(state.instance.widgets.map((widget) => widget.value)).toEqual([
      INTERIOR_DEFAULT_VALUE,
      INTERIOR_DEFAULT_VALUE,
    ])
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        errorType: 'agent_graph_host_widgets_mismatch',
        context: expect.objectContaining({
          expected: 2,
          actual: 2,
          mode: 'merge',
        }),
      }),
    )
  })

  it('S1y keeps host defaults on load when the opaque array is shorter', () => {
    const state = startFollower({
      extraInput: true,
      promoteExtra: true,
      hostWidgetValues: [99],
      replaceOnFirstFrame: true,
    })

    expect(state.instance.widgets.map((widget) => widget.name)).toEqual([
      'extra',
      'value',
    ])
    expect(state.instance.widgets.map((widget) => widget.value)).toEqual([
      INTERIOR_DEFAULT_VALUE,
      INTERIOR_DEFAULT_VALUE,
    ])
    expect(storedHostWidgets(state)).toEqual([
      ['extra', INTERIOR_DEFAULT_VALUE],
      ['value', INTERIOR_DEFAULT_VALUE],
    ])
    const promotedIds = state.instance.inputs.map((input) => input.widgetId)
    expect(reportError).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining(
          'carries 1 opaque widget values for 2 promoted widgets',
        ),
      }),
      expect.objectContaining({
        surface: 'agent',
        errorType: 'agent_graph_host_widgets_mismatch',
        context: expect.objectContaining({
          expected: 2,
          actual: 1,
          mode: 'replace',
          beforeConfigurePromotedIds: promotedIds,
          afterConfigurePromotedIds: promotedIds,
        }),
      }),
    )
  })

  it('S1w reports replace and merge drift once each', () => {
    const state = startFollower({
      hostWidgetValues: [99, 77],
      replaceOnFirstFrame: true,
    })

    forwardRaw(
      state,
      (nodes) => nodes.get('1')!.set(OPAQUE_WIDGETS_KEY, [99, 77]),
      1,
    )
    forwardRaw(
      state,
      (nodes) => nodes.get('1')!.set(OPAQUE_WIDGETS_KEY, [99, 77]),
      2,
    )

    expect(reportError).toHaveBeenCalledTimes(2)
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        context: expect.objectContaining({ mode: 'replace' }),
      }),
    )
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        context: expect.objectContaining({ mode: 'merge' }),
      }),
    )
  })

  it('S1s rebuilds a retyped node through the reconcile path after a rebind', () => {
    const state = startFollower({ rootWidgetNode: true })
    expect(state.graph.getNodeById(toNodeId(3))).not.toBeInstanceOf(
      SubgraphNode,
    )

    state.adapter.bind('workflow', state.follower)
    forwardRaw(state, retypeNode3AsHost, 1)

    expectNode3RebuiltAsHost(state)
    const rebuilt = state.graph.getNodeById(toNodeId(3))

    state.adapter.bind('workflow', state.follower)
    forwardRaw(state, (nodes) => nodes.get('3')!.set('title', 'Host 3'), 3)
    expect(
      state.graph.getNodeById(toNodeId(3)),
      'a second rebind keeps a host whose type already matches instead of rebuilding it',
    ).toBe(rebuilt)
    expect(rebuilt?.title).toBe('Host 3')
    expectNode3RebuiltAsHost(state)
  })

  it('S1q rebuilds a host whose doc entry becomes a plain node', () => {
    const state = startFollower()
    forwardRaw(
      state,
      (nodes) => {
        const replacement = new Y.Map<unknown>()
        replacement.set('id', 1)
        replacement.set('type', 'source')
        replacement.set('pos', [0, 0])
        replacement.set('size', [100, 60])
        replacement.set('mode', 0)
        replacement.set('order', 0)
        replacement.set('flags', {})
        replacement.set('properties', {})
        replacement.set('inputs', [])
        replacement.set('outputs', [])
        nodes.set('1', replacement)
      },
      1,
    )

    const rebuilt = state.graph.getNodeById(toNodeId(1))
    expect(rebuilt).toBeDefined()
    expect(rebuilt).not.toBeInstanceOf(SubgraphNode)
    expect(rebuilt?.type).toBe('source')
  })

  it('S1t rebuilds a host retyped to a different registered definition', () => {
    const state = startFollower({ secondDefinition: true })
    const secondId = readSubgraphDefinitions(state.follower.doc)
      .definitions.map((d) => d.id)
      .find((id) => id !== state.instance.type)
    expect(secondId).toBeDefined()

    forwardRaw(
      state,
      (nodes) => {
        const host = nodes.get('1')!.toJSON() as Record<string, unknown>
        const replacement = new Y.Map<unknown>()
        for (const [key, value] of Object.entries(host)) {
          replacement.set(key, value)
        }
        replacement.set('type', secondId)
        nodes.set('1', replacement)
      },
      1,
    )

    const rebuilt = state.graph.getNodeById(toNodeId(1))
    expect(rebuilt).toBeInstanceOf(SubgraphNode)
    expect(rebuilt).not.toBe(state.instance)
    expect(rebuilt?.type).toBe(secondId)
    expect(rebuilt?.widgets?.[0]?.value).toBe(HOST_INITIAL_VALUE)
  })
})

function retypeNode3AsHost(nodes: ReturnType<typeof nodesMap>) {
  const host = nodes.get('1')!.toJSON() as Record<string, unknown>
  const replacement = new Y.Map<unknown>()
  for (const [key, value] of Object.entries(host)) {
    if (key === OPAQUE_WIDGETS_KEY) continue
    replacement.set(key, value)
  }
  replacement.set('id', 3)
  replacement.set(OPAQUE_WIDGETS_KEY, [44])
  nodes.set('3', replacement)
}

function expectNode3RebuiltAsHost(state: ReturnType<typeof startFollower>) {
  const rebuilt = state.graph.getNodeById(toNodeId(3))
  expect(rebuilt).toBeInstanceOf(SubgraphNode)
  expect(rebuilt?.widgets?.map((w) => w.name)).toEqual(['value'])
  expect(rebuilt?.widgets?.[0]?.value).toBe(44)
}

function hostSetWidget(value: number): GraphOperation {
  return {
    op: 'set_widget',
    node_id: 1,
    widget: 'value',
    value,
    promoted: {
      instance_path: [1],
      value_index: 0,
      host_widgets_values: [HOST_INITIAL_VALUE],
    },
  }
}
