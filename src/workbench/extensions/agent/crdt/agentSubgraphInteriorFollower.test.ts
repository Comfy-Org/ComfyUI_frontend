import { applyOps, mint, project } from '@comfyorg/comfy-multi-player'
import type {
  Op,
  WidgetCatalog,
  WorkflowJSON,
} from '@comfyorg/comfy-multi-player'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import { toLinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { reportError } from '@comfyorg/telemetry/reportError'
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
  SUBGRAPH_INPUT_ID,
  SUBGRAPH_OUTPUT_ID,
} from '@/lib/litegraph/src/constants'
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
import { useWidgetValueStore } from '@/stores/widgetValueStore'

import { AgentCrdtProjection } from './agentCrdtProjection'
import { FollowerDoc } from './followerDoc'
import type { GraphOperation } from './graphOperations'

class InteriorNode extends LGraphNode {
  constructor() {
    super('interior-node')
    const value = this.addInput('value', 'NUMBER')
    value.widget = { name: 'value' }
    const detail = this.addInput('detail', 'NUMBER')
    detail.widget = { name: 'detail' }
    this.addWidget('number', 'value', 1, () => {})
    this.addWidget('number', 'detail', 10, () => {})
    this.serialize_widgets = true
  }
}

class SourceNode extends LGraphNode {
  constructor() {
    super('source')
    this.addOutput('value', 'NUMBER')
  }
}

class FlakyConfigureNode extends LGraphNode {
  static failNextConfigure = false
  initialized = false
  constructor() {
    super('flaky-configure')
    this.addOutput('value', 'NUMBER')
  }
  override onConfigure() {
    if (FlakyConfigureNode.failNextConfigure) {
      FlakyConfigureNode.failNextConfigure = false
      FlakyConfigureSink.failNextConfigure = false
      throw new Error('extension not ready')
    }
    this.initialized = true
  }
}

class FlakyConfigureSink extends LGraphNode {
  static failNextConfigure = false
  constructor() {
    super('flaky-configure-sink')
    this.addInput('value', 'NUMBER')
  }
  override onConfigure() {
    if (!FlakyConfigureSink.failNextConfigure) return
    FlakyConfigureSink.failNextConfigure = false
    throw new Error('extension not ready')
  }
}

class DualOutputNode extends LGraphNode {
  constructor() {
    super('dual-output')
    this.addOutput('image', 'NUMBER')
    this.addOutput('image', 'NUMBER')
  }
}

const HOST_INITIAL_VALUE = 3

const CATALOG: WidgetCatalog = {
  types: {
    'interior-node': { widget_order: ['value', 'detail'] },
    source: { widget_order: [] },
    'dual-output': { widget_order: [] },
    'flaky-configure': { widget_order: [] },
    'flaky-configure-sink': { widget_order: [] },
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

interface WorkflowOptions {
  rootIdCollidesWithInterior?: boolean
  secondHost?: boolean
  /** Seeds interior source node 8 feeding node 7's `detail` input. */
  seedSource?: boolean
  /** Also feeds source node 8 to the subgraph output `result`. */
  seedOutput?: boolean
}

function workflow(options: WorkflowOptions = {}): WorkflowJSON {
  const graph = new LGraph()
  const subgraph = createTestSubgraph({
    rootGraph: graph,
    inputs: [{ name: 'value', type: 'NUMBER' }],
    outputs: options.seedOutput ? [{ name: 'result', type: 'NUMBER' }] : [],
  })
  graph.subgraphs.set(subgraph.id, subgraph)
  const interior = LiteGraph.createNode('interior-node')!
  interior.id = toNodeId(7)
  subgraph.add(interior)
  subgraph.inputNode.slots[0].connect(interior.inputs[0], interior)
  if (options.seedSource || options.seedOutput) {
    const seed = LiteGraph.createNode('source')!
    seed.id = toNodeId(8)
    subgraph.add(seed)
    seed.connect(0, interior, 1)
    if (options.seedOutput)
      subgraph.outputNode.slots[0].connect(seed.outputs[0], seed)
  }

  const host = createTestSubgraphNode(subgraph, { id: 1 })
  graph.add(host)
  host.widgets[0].value = HOST_INITIAL_VALUE
  if (options.secondHost) {
    const second = createTestSubgraphNode(subgraph, { id: 4 })
    graph.add(second)
    second.widgets[0].value = 5
  }

  const source = LiteGraph.createNode('source')!
  source.id = toNodeId(2)
  graph.add(source)
  const serialized = graph.serialize()
  if (options.rootIdCollidesWithInterior) {
    const sourceNode = serialized.nodes.find((n) => n.id === 2)
    if (sourceNode) sourceNode.id = 7
  }
  return serialized as unknown as WorkflowJSON
}

function startFollower(options: WorkflowOptions = {}) {
  const graph = new LGraph()
  const disable = enableSubgraphNodeCreation(graph)
  const hostDoc = mint(workflow(options), CATALOG)
  const follower = new FollowerDoc()
  const adapter = new AgentCrdtProjection(() => graph)
  adapter.bind('workflow', follower)
  const update = Y.encodeStateAsUpdate(hostDoc)
  follower.applyRemoteUpdate(update)
  expect(
    adapter.applyFrame({ workflowId: 'workflow', seq: 1, update }),
  ).toMatchObject({ applied: true })
  const instance = graph.getNodeById(toNodeId(1)) as SubgraphNode
  expect(instance).toBeInstanceOf(SubgraphNode)
  onTestFinished(disable)
  return { graph, hostDoc, follower, adapter, instance }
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

function forwardDefinitionEdit(
  state: ReturnType<typeof startFollower>,
  widget: string,
  value: unknown,
  seq: number,
  interiorType?: string,
) {
  const vector = Y.encodeStateVector(state.hostDoc)
  state.hostDoc.transact(() => {
    const definitions = state.hostDoc.getMap<Y.Map<unknown>>('definitions')
    definitions.forEach((definition) => {
      const nodes = definition.get('nodes')
      if (!(nodes instanceof Y.Map)) return
      const interior = nodes.get('7')
      if (!(interior instanceof Y.Map)) return
      if (interiorType !== undefined) interior.set('type', interiorType)
      const widgets = interior.get('widgets')
      if (widgets instanceof Y.Map) widgets.set(widget, value)
    })
  })
  const update = Y.encodeStateAsUpdate(state.hostDoc, vector)
  state.follower.applyRemoteUpdate(update)
  expect(
    state.adapter.applyFrame({ workflowId: 'workflow', seq: seq + 1, update }),
  ).toMatchObject({ applied: true })
}

function forwardHostEdit(
  state: ReturnType<typeof startFollower>,
  edit: (definition: Y.Map<unknown>) => void,
  seq: number,
) {
  const vector = Y.encodeStateVector(state.hostDoc)
  state.hostDoc.transact(() => {
    state.hostDoc.getMap<Y.Map<unknown>>('definitions').forEach(edit)
  })
  const update = Y.encodeStateAsUpdate(state.hostDoc, vector)
  state.follower.applyRemoteUpdate(update)
  const outcome = state.adapter.applyFrame({
    workflowId: 'workflow',
    seq: seq + 1,
    update,
  })
  expect(outcome).toMatchObject({ applied: true })
  return outcome
}

function setDocLink(
  definition: Y.Map<unknown>,
  fields: Record<string, unknown> & { id: number },
) {
  const links = definition.get('links')
  if (!(links instanceof Y.Map)) return
  const link = new Y.Map<unknown>()
  links.set(String(fields.id), link)
  for (const [key, value] of Object.entries(fields)) link.set(key, value)
}

function interiorDelete(
  state: ReturnType<typeof startFollower>,
): GraphOperation {
  const removedLinks: string[] = []
  state.hostDoc.getMap<Y.Map<unknown>>('definitions').forEach((definition) => {
    const links = definition.get('links')
    if (!(links instanceof Y.Map)) return
    links.forEach((link, id) => {
      const entry = link instanceof Y.Map ? link.toJSON() : link
      if (String(entry?.target_id) === '7' || String(entry?.origin_id) === '7')
        removedLinks.push(id)
    })
  })
  return {
    op: 'delete_node',
    path: ['1'],
    node_id: 7,
    removed_links: removedLinks,
  }
}

/** Document ids of the interior links whose origin is interior `nodeId`. */
function interiorLinksFrom(
  state: ReturnType<typeof startFollower>,
  nodeId: number,
): string[] {
  const ids: string[] = []
  state.hostDoc.getMap<Y.Map<unknown>>('definitions').forEach((definition) => {
    const links = definition.get('links')
    if (!(links instanceof Y.Map)) return
    links.forEach((link, id) => {
      const entry = link instanceof Y.Map ? link.toJSON() : link
      if (String(entry?.origin_id) === String(nodeId)) ids.push(id)
    })
  })
  return ids
}

function peerNode(id: number, pos: [number, number]) {
  return {
    id,
    type: 'source',
    pos,
    inputs: [],
    outputs: [{ name: 'value', type: 'NUMBER', links: [] }],
  }
}

function peerAdd(id: number, pos: [number, number]): GraphOperation {
  return {
    op: 'add_node',
    path: ['1'],
    node_id: id,
    class_type: 'source',
    pos,
    node: peerNode(id, pos),
  }
}

function interiorOf(state: ReturnType<typeof startFollower>) {
  const node = state.instance.subgraph.nodes[0]
  assert.exists(node)
  return node
}

function interiorWidgets(state: ReturnType<typeof startFollower>) {
  return Object.fromEntries(
    (interiorOf(state).widgets ?? []).map((w) => [w.name, w.value]),
  )
}

function surfaceWidgets(state: ReturnType<typeof startFollower>) {
  return Object.fromEntries(
    state.instance.widgets.map((w) => [w.name, w.value]),
  )
}

function storedSurfaceWidgets(state: ReturnType<typeof startFollower>) {
  return Object.fromEntries(
    useWidgetValueStore()
      .getNodeWidgets(graphScopeOf(state.graph).rootGraphId, toNodeId(1))
      .map((w) => [w.name, w.value]),
  )
}

beforeEach(() => {
  LiteGraph.registerNodeType('interior-node', InteriorNode)
  LiteGraph.registerNodeType('source', SourceNode)
  LiteGraph.registerNodeType('dual-output', DualOutputNode)
  LiteGraph.registerNodeType('flaky-configure', FlakyConfigureNode)
  LiteGraph.registerNodeType('flaky-configure-sink', FlakyConfigureSink)
  FlakyConfigureNode.failNextConfigure = false
  FlakyConfigureSink.failNextConfigure = false
})

describe('FE-3468 agent CRDT follower on subgraph definition interiors', () => {
  it('promoted widget edited in the bottom layer updates bottom and surface', () => {
    const state = startFollower()
    deliver(
      state,
      {
        op: 'set_widget',
        node_id: 7,
        widget: 'value',
        value: 42,
        path: ['1', '7'],
        inner_widget: 'value',
      },
      1,
    )

    expect(interiorWidgets(state)).toEqual({ value: 42, detail: 10 })
    expect(surfaceWidgets(state)).toEqual({ value: 42 })
    expect(storedSurfaceWidgets(state)).toEqual({ value: 42 })
  })

  it('non-promoted widget edited in the bottom layer updates bottom and leaves surface unchanged', () => {
    const state = startFollower()
    deliver(
      state,
      {
        op: 'set_widget',
        node_id: 7,
        widget: 'detail',
        value: 99,
        path: ['1', '7'],
        inner_widget: 'detail',
      },
      1,
    )

    expect(interiorWidgets(state)).toEqual({ value: 1, detail: 99 })
    expect(surfaceWidgets(state)).toEqual({ value: HOST_INITIAL_VALUE })
    expect(storedSurfaceWidgets(state)).toEqual({
      value: HOST_INITIAL_VALUE,
    })
  })

  it('promoted widget edited in the surface layer updates only the surface', () => {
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

    expect(surfaceWidgets(state)).toEqual({ value: 42 })
    expect(storedSurfaceWidgets(state)).toEqual({ value: 42 })
    expect(interiorWidgets(state)).toEqual({ value: 1, detail: 10 })
  })

  it('posted canvas carries committed interior values after a bottom-layer edit', () => {
    const state = startFollower()
    deliver(
      state,
      {
        op: 'set_widget',
        node_id: 7,
        widget: 'detail',
        value: 99,
        path: ['1', '7'],
        inner_widget: 'detail',
      },
      1,
    )
    deliver(
      state,
      {
        op: 'set_widget',
        node_id: 7,
        widget: 'value',
        value: 42,
        path: ['1', '7'],
        inner_widget: 'value',
      },
      2,
    )

    const serialized = state.graph.serialize()
    const definition = serialized.definitions?.subgraphs?.[0]
    expect(definition?.nodes?.[0]?.widgets_values).toEqual([42, 99])
    const host = serialized.nodes.find((n) => n.id === 1)
    expect(host?.widgets_values).toEqual([42])
  })

  it('applies an interior edit when the live interior id was remapped', () => {
    const state = startFollower({ rootIdCollidesWithInterior: true })
    expect(interiorOf(state).id).not.toBe(toNodeId(7))
    deliver(
      state,
      {
        op: 'set_widget',
        node_id: 7,
        widget: 'detail',
        value: 77,
        path: ['1', '7'],
        inner_widget: 'detail',
      },
      1,
    )

    expect(interiorWidgets(state)).toEqual({ value: 1, detail: 77 })
  })

  it('pairs a restored stamped seed with its remapped live node on reopen', () => {
    const state = startFollower({ rootIdCollidesWithInterior: true })
    const original = interiorOf(state)
    const follower = new FollowerDoc()
    const fresh = new AgentCrdtProjection(() => state.graph)
    fresh.bind('workflow', follower)
    state.hostDoc
      .getMap('__stamps')
      .set(
        JSON.stringify([
          'interior_node_order',
          state.instance.subgraph.id,
          '7',
        ]),
        [2, 'peer', 'undo'],
      )
    const update = Y.encodeStateAsUpdate(state.hostDoc)
    follower.applyRemoteUpdate(update)
    expect(
      fresh.applyFrame({ workflowId: 'workflow', seq: 1, update }),
    ).toMatchObject({ applied: true })
    expect(state.instance.subgraph.nodes).toHaveLength(1)
    expect(interiorOf(state)).toBe(original)
  })

  it('applies an interior edit when a fresh applier meets a pre-existing definition', () => {
    const state = startFollower({ rootIdCollidesWithInterior: true })
    const fresh = new AgentCrdtProjection(() => state.graph)
    fresh.bind('workflow', state.follower)
    const vector = Y.encodeStateVector(state.hostDoc)
    const result = applyOps(
      state.hostDoc,
      [
        operation('op-fresh', 9, {
          op: 'set_widget',
          node_id: 7,
          widget: 'detail',
          value: 88,
          path: ['1', '7'],
          inner_widget: 'detail',
        }),
      ],
      CATALOG,
    )
    expect(result.outcomes).toEqual([{ op_id: 'op-fresh', outcome: 'applied' }])
    const update = Y.encodeStateAsUpdate(state.hostDoc, vector)
    state.follower.applyRemoteUpdate(update)
    expect(
      fresh.applyFrame({ workflowId: 'workflow', seq: 9, update }),
    ).toMatchObject({ applied: true })

    expect(interiorWidgets(state)).toEqual({ value: 1, detail: 88 })
  })

  function freshDelivery(
    state: ReturnType<typeof startFollower>,
    fresh: AgentCrdtProjection,
    payloads: GraphOperation[],
    seq: number,
  ) {
    const vector = Y.encodeStateVector(state.hostDoc)
    const ops = payloads.map((payload, index) =>
      operation(`op-${seq}-${index}`, seq + index, payload),
    )
    const result = applyOps(state.hostDoc, ops, CATALOG)
    expect(result.outcomes.every((o) => o.outcome === 'applied')).toBe(true)
    const update = Y.encodeStateAsUpdate(state.hostDoc, vector)
    state.follower.applyRemoteUpdate(update)
    expect(
      fresh.applyFrame({ workflowId: 'workflow', seq, update }),
    ).toMatchObject({ applied: true })
  }

  function freshDeliveries(
    state: ReturnType<typeof startFollower>,
    fresh: AgentCrdtProjection,
    frames: GraphOperation[][],
    seq: number,
  ) {
    for (const [index, payloads] of frames.entries())
      freshDelivery(state, fresh, payloads, seq + 2 * index)
  }

  function sinkAdd(id: number): GraphOperation {
    return {
      op: 'add_node',
      path: ['1'],
      node_id: id,
      class_type: 'interior-node',
      pos: [0, 200],
      node: {
        id,
        type: 'interior-node',
        pos: [0, 200],
        inputs: [
          { name: 'value', type: 'NUMBER', link: null },
          { name: 'detail', type: 'NUMBER', link: null },
        ],
        outputs: [],
        widgets_values: [1, 10],
      },
    }
  }

  function setDetail(id: number, value: number): GraphOperation {
    return {
      op: 'set_widget',
      node_id: id,
      widget: 'detail',
      value,
      path: ['1', String(id)],
      inner_widget: 'detail',
    }
  }

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25905#discussion_r5052277999
  it.for([
    {
      delivery: 'in separate frames',
      frames: (state: ReturnType<typeof startFollower>) => [
        [interiorDelete(state)],
        [sinkAdd(51)],
      ],
    },
    {
      delivery: 'in one frame',
      frames: (state: ReturnType<typeof startFollower>) => [
        [interiorDelete(state), sinkAdd(51)],
      ],
    },
  ])(
    'sends a later edit to a same-type peer node, not the renumbered seed the document deleted, $delivery',
    ({ frames }) => {
      const state = startFollower({ rootIdCollidesWithInterior: true })
      const seed = interiorOf(state)
      expect(seed.id).not.toBe(toNodeId(7))
      const fresh = new AgentCrdtProjection(() => state.graph)
      fresh.bind('workflow', state.follower)
      freshDeliveries(state, fresh, frames(state), 20)
      freshDelivery(state, fresh, [setDetail(51, 77)], 30)

      const detail = (node: LGraphNode) =>
        node.widgets?.find((widget) => widget.name === 'detail')?.value
      const added = state.instance.subgraph.getNodeById(toNodeId(51))
      assert.exists(added)
      expect(added).not.toBe(seed)
      expect(added.type).toBe('interior-node')
      expect(detail(added)).toBe(77)
      expect(detail(seed)).toBe(10)
      // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25905#discussion_r5052662431
      expect(state.instance.subgraph.nodes).not.toContain(seed)
      expect(state.instance.subgraph.nodes).toEqual([added])
    },
  )

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26036#discussion_r5053114892
  describe('never removes an unrelated local node of the deleted seed type', () => {
    const detailOf = (node: LGraphNode) =>
      node.widgets?.find((widget) => widget.name === 'detail')?.value

    function localNode(
      state: ReturnType<typeof startFollower>,
      detail: number,
    ) {
      const local = LiteGraph.createNode('interior-node')!
      state.instance.subgraph.add(local)
      const widget = local.widgets?.find((w) => w.name === 'detail')
      assert.exists(widget)
      widget.value = detail
      return local
    }

    type State = ReturnType<typeof startFollower>
    const freshProjection = (state: State) => {
      const fresh = new AgentCrdtProjection(() => state.graph)
      fresh.bind('workflow', state.follower)
      return fresh
    }
    const separateFrames = (state: State) => [
      [interiorDelete(state)],
      [sinkAdd(51)],
    ]

    it.for([
      {
        delivery: 'in separate frames',
        projection: freshProjection,
        frames: separateFrames,
      },
      {
        delivery: 'in one frame',
        projection: freshProjection,
        frames: (state: State) => [[interiorDelete(state), sinkAdd(51)]],
      },
      {
        delivery: 'in separate frames to a bound projection',
        projection: (state: State) => state.adapter,
        frames: separateFrames,
      },
    ])(
      'keeps a local node when the seed is already gone and the document deletes it, $delivery',
      ({ projection, frames }) => {
        const state = startFollower({ rootIdCollidesWithInterior: true })
        const seed = interiorOf(state)
        expect(seed.id).not.toBe(toNodeId(7))
        state.instance.subgraph.remove(seed)
        const local = localNode(state, 4242)
        freshDeliveries(state, projection(state), frames(state), 20)

        assert.exists(state.instance.subgraph.getNodeById(toNodeId(51)))
        expect(state.instance.subgraph.nodes).toContain(local)
        expect(detailOf(local)).toBe(4242)
      },
    )

    it.for([
      { widgets: 'different widget values', detail: () => 4242 },
      { widgets: 'the same widget values', detail: () => 10 },
    ])(
      'removes the linked seed and keeps an unlinked local node with $widgets',
      ({ detail }) => {
        const state = startFollower({ rootIdCollidesWithInterior: true })
        const seed = interiorOf(state)
        expect(detailOf(seed)).toBe(10)
        const local = localNode(state, detail())
        const fresh = new AgentCrdtProjection(() => state.graph)
        fresh.bind('workflow', state.follower)
        freshDeliveries(
          state,
          fresh,
          [[interiorDelete(state)], [sinkAdd(51)]],
          20,
        )

        expect(state.instance.subgraph.nodes).toContain(local)
        expect(detailOf(local)).toBe(detail())
        expect(state.instance.subgraph.nodes).not.toContain(seed)
      },
    )
  })

  it('keeps a renumbered seed when the document deletes a different interior node', () => {
    const state = startFollower({
      rootIdCollidesWithInterior: true,
      seedSource: true,
    })
    const seed = state.instance.subgraph.nodes.find(
      (node) => node.type === 'interior-node',
    )
    assert.exists(seed)
    expect(seed.id).not.toBe(toNodeId(7))
    const fresh = new AgentCrdtProjection(() => state.graph)
    fresh.bind('workflow', state.follower)
    freshDelivery(
      state,
      fresh,
      [
        {
          op: 'delete_node',
          path: ['1'],
          node_id: 8,
          removed_links: interiorLinksFrom(state, 8),
        },
      ],
      20,
    )

    expect(state.instance.subgraph.nodes).toEqual([seed])
  })

  it('removes a live interior node the document deleted', () => {
    const state = startFollower()
    deliver(state, interiorDelete(state), 1)

    expect(state.instance.subgraph.nodes).toEqual([])
    expect(state.graph.getNodeById(toNodeId(1))).toBe(state.instance)
  })

  it('removes an interior node this tab added after subscribe when the document deletes it', () => {
    const state = startFollower()
    const added = LiteGraph.createNode('source')!
    added.id = toNodeId(50)
    state.instance.subgraph.add(added)
    deliver(
      state,
      {
        op: 'add_node',
        path: ['1'],
        node_id: 50,
        class_type: 'source',
        pos: [0, 0],
        node: { id: 50, type: 'source', pos: [0, 0], inputs: [], outputs: [] },
      },
      1,
    )
    deliver(
      state,
      { op: 'delete_node', path: ['1'], node_id: 50, removed_links: [] },
      2,
    )

    expect(state.instance.subgraph.getNodeById(toNodeId(50))).toBeFalsy()
    expect(state.instance.subgraph.nodes).toHaveLength(1)
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25905#discussion_r5026302160
  it('builds a same-type peer node instead of adopting a live node the document lacks', () => {
    const state = startFollower({ rootIdCollidesWithInterior: true })
    const seed = interiorOf(state)
    const local = LiteGraph.createNode('interior-node')!
    local.id = toNodeId(13)
    state.instance.subgraph.add(local)
    const fresh = new AgentCrdtProjection(() => state.graph)
    fresh.bind('workflow', state.follower)
    freshDelivery(state, fresh, [sinkAdd(51)], 20)
    freshDelivery(state, fresh, [setDetail(51, 77)], 22)

    const detail = (node: LGraphNode) =>
      node.widgets?.find((widget) => widget.name === 'detail')?.value
    const added = state.instance.subgraph.getNodeById(toNodeId(51))
    assert.exists(added)
    expect(added).not.toBe(local)
    expect(added).not.toBe(seed)
    expect(detail(added)).toBe(77)
    expect(detail(local)).not.toBe(77)
    expect(detail(seed)).toBe(10)
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25905#discussion_r5055097434
  it('keeps the renumbered seed paired after refusing to adopt a live node the document lacks', () => {
    const state = startFollower({ rootIdCollidesWithInterior: true })
    const seed = interiorOf(state)
    expect(seed.id).not.toBe(toNodeId(7))
    // The local node differs from the seed in position and widgets. A node
    // identical to the seed in both is a tie and stays unpaired.
    const local = LiteGraph.createNode('interior-node')!
    local.id = toNodeId(13)
    local.pos = [400, 300]
    state.instance.subgraph.add(local)
    local.widgets![1].value = 20
    const fresh = new AgentCrdtProjection(() => state.graph)
    fresh.bind('workflow', state.follower)
    freshDelivery(state, fresh, [sinkAdd(51)], 20)
    freshDelivery(state, fresh, [setDetail(7, 88)], 22)

    const detail = (node: LGraphNode) =>
      node.widgets?.find((widget) => widget.name === 'detail')?.value
    const added = state.instance.subgraph.getNodeById(toNodeId(51))
    assert.exists(added)
    expect(added).not.toBe(local)
    expect(detail(seed)).toBe(88)
    expect(detail(local)).not.toBe(88)
  })

  it('preserves the remapped node when a later document node claims its live id', () => {
    const state = startFollower({ rootIdCollidesWithInterior: true })
    const original = interiorOf(state)
    const id = original.id
    expect(id).not.toBe(toNodeId(7))
    deliver(
      state,
      {
        op: 'add_node',
        path: ['1'],
        node_id: id,
        class_type: 'interior-node',
        pos: [0, 0],
        node: {
          id,
          type: 'interior-node',
          pos: [0, 0],
          inputs: [],
          outputs: [],
          widgets_values: [1, 10],
        },
      },
      1,
    )
    deliver(
      state,
      {
        op: 'set_widget',
        node_id: id,
        widget: 'value',
        value: 42,
        path: ['1', String(id)],
        inner_widget: 'value',
      },
      2,
    )
    expect(interiorWidgets(state)).toEqual({ value: 1, detail: 10 })
    deliver(
      state,
      { op: 'delete_node', path: ['1'], node_id: id, removed_links: [] },
      3,
    )
    expect(state.instance.subgraph.getNodeById(id)).toBe(original)
  })

  it('creates the node a peer adds under an id a renumbered interior holds live', () => {
    const state = startFollower({ rootIdCollidesWithInterior: true })
    const original = interiorOf(state)
    const id = original.id
    deliver(
      state,
      {
        op: 'add_node',
        path: ['1'],
        node_id: id,
        class_type: 'interior-node',
        pos: [0, 0],
        node: {
          id,
          type: 'interior-node',
          pos: [0, 0],
          inputs: [],
          outputs: [],
          widgets_values: [55, 66],
        },
      },
      1,
    )

    const nodes = state.instance.subgraph.nodes
    expect(nodes).toHaveLength(2)
    expect(nodes).toContain(original)
    expect(interiorWidgets(state)).toEqual({ value: 1, detail: 10 })
    const created = nodes.find((node) => node !== original)
    expect(created?.widgets?.map((w) => w.value)).toEqual([55, 66])

    deliver(
      state,
      {
        op: 'set_widget',
        node_id: id,
        widget: 'detail',
        value: 99,
        path: ['1', String(id)],
        inner_widget: 'detail',
      },
      2,
    )

    expect(interiorWidgets(state)).toEqual({ value: 1, detail: 10 })
    expect(created?.widgets?.map((w) => w.value)).toEqual([55, 99])
  })

  it('removes the remapped live interior node, not the root node sharing its id', () => {
    const state = startFollower({ rootIdCollidesWithInterior: true })
    const rootNode = state.graph.getNodeById(toNodeId(7))
    assert.exists(rootNode)
    deliver(state, interiorDelete(state), 1)

    expect(state.instance.subgraph.nodes).toEqual([])
    expect(state.graph.getNodeById(toNodeId(7))).toBe(rootNode)
  })

  it('updates every host of a shared definition on an interior edit', () => {
    const state = startFollower({ secondHost: true })
    forwardDefinitionEdit(state, 'value', 42, 1)

    const second = state.graph.getNodeById(toNodeId(4)) as SubgraphNode
    expect(interiorWidgets(state)).toEqual({ value: 42, detail: 10 })
    expect(surfaceWidgets(state)).toEqual({ value: 42 })
    expect(second.widgets.map((w) => [w.name, w.value])).toEqual([
      ['value', 42],
    ])
  })

  it('does not write a document interior onto a live node of another type', () => {
    const state = startFollower()
    forwardDefinitionEdit(state, 'value', 42, 1, 'LoadBackgroundRemovalModel')

    expect(interiorWidgets(state)).toEqual({ value: 1, detail: 10 })
    expect(surfaceWidgets(state)).toEqual({ value: HOST_INITIAL_VALUE })
    expect(reportError).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message:
          'Subgraph interior node 7 is LoadBackgroundRemovalModel in the document but interior-node on the canvas',
      }),
      expect.objectContaining({
        errorType: 'agent_graph_interior_type_mismatch',
      }),
    )
  })

  it('builds the interior node a peer added through the host', () => {
    const state = startFollower()
    deliver(state, peerAdd(50, [120, 40]), 1)

    const built = state.instance.subgraph.getNodeById(toNodeId(50))
    assert.exists(built)
    expect(built.type).toBe('source')
    expect([...built.pos]).toEqual([120, 40])
    expect(state.instance.subgraph.nodes).toHaveLength(2)
    expect(state.graph.getNodeById(toNodeId(50))).toBeFalsy()
  })

  it('builds the interior link a peer connected through the host', () => {
    const state = startFollower()
    deliver(state, peerAdd(50, [0, 0]), 1)
    deliver(
      state,
      {
        op: 'connect',
        path: ['1'],
        link_id: 60,
        from_node: 50,
        from_slot: 0,
        to_node: 7,
        to_slot: 1,
        link_type: 'NUMBER',
      },
      2,
    )

    const interior = interiorOf(state)
    const linkId = interior.inputs[1].link
    assert.exists(linkId)
    const link = state.instance.subgraph.links.get(linkId)
    assert.exists(link)
    expect(link.origin_id).toBe(toNodeId(50))
    expect(link.origin_slot).toBe(0)
    expect(link.target_id).toBe(interior.id)
    expect(interior.inputs[0].link).not.toBeNull()
  })

  it('keeps the node this tab added when the document echoes it', () => {
    const state = startFollower()
    const added = LiteGraph.createNode('source')!
    added.id = toNodeId(50)
    state.instance.subgraph.add(added)
    deliver(state, peerAdd(50, [0, 0]), 1)

    expect(state.instance.subgraph.getNodeById(toNodeId(50))).toBe(added)
    expect(state.instance.subgraph.nodes).toHaveLength(2)
  })

  it('routes an edit after the echo of a local add to that same node, with no duplicate', () => {
    const state = startFollower()
    const original = interiorOf(state)
    const added = LiteGraph.createNode('interior-node')!
    added.id = toNodeId(50)
    state.instance.subgraph.add(added)
    deliver(
      state,
      {
        op: 'add_node',
        path: ['1'],
        node_id: 50,
        class_type: 'interior-node',
        pos: [0, 0],
        node: {
          id: 50,
          type: 'interior-node',
          pos: [0, 0],
          inputs: [],
          outputs: [],
          widgets_values: [55, 66],
        },
      },
      1,
    )
    deliver(
      state,
      {
        op: 'set_widget',
        node_id: 50,
        widget: 'detail',
        value: 99,
        path: ['1', '50'],
        inner_widget: 'detail',
      },
      2,
    )

    expect(state.instance.subgraph.nodes).toHaveLength(2)
    expect(state.instance.subgraph.getNodeById(toNodeId(50))).toBe(added)
    expect(added.widgets?.map((w) => w.value)).toEqual([55, 99])
    expect(
      Object.fromEntries(
        (original.widgets ?? []).map((w) => [w.name, w.value]),
      ),
    ).toEqual({ value: 1, detail: 10 })
  })

  it('does not bring back an interior node this tab removed on an unrelated definition change', () => {
    const state = startFollower()
    deliver(state, peerAdd(50, [0, 0]), 1)
    const built = state.instance.subgraph.getNodeById(toNodeId(50))
    assert.exists(built)
    state.instance.subgraph.remove(built)
    forwardDefinitionEdit(state, 'value', 42, 2)

    expect(state.instance.subgraph.getNodeById(toNodeId(50))).toBeFalsy()
  })

  it('builds a peer node beside the remapped node under a fresh live id', () => {
    const state = startFollower({ rootIdCollidesWithInterior: true })
    const original = interiorOf(state)
    deliver(state, peerAdd(Number(original.id), [0, 0]), 1)

    expect(state.instance.subgraph.nodes).toHaveLength(2)
    const built = state.instance.subgraph.nodes.find((n) => n !== original)
    assert.exists(built)
    expect(built.type).toBe('source')
    expect(built.id).not.toBe(original.id)
  })

  it('builds a peer interior link whose document id a root link already uses', () => {
    const state = startFollower()
    deliver(
      state,
      {
        op: 'connect',
        link_id: 2,
        from_node: 2,
        from_slot: 0,
        to_node: 1,
        to_slot: 0,
        link_type: 'NUMBER',
      },
      1,
    )
    deliver(state, peerAdd(50, [0, 0]), 2)
    deliver(
      state,
      {
        op: 'connect',
        path: ['1'],
        link_id: 2,
        from_node: 50,
        from_slot: 0,
        to_node: 7,
        to_slot: 1,
        link_type: 'NUMBER',
      },
      3,
    )

    const linkId = interiorOf(state).inputs[1].link
    assert.exists(linkId)
    expect(state.instance.subgraph.links.get(linkId)?.origin_id).toBe(
      toNodeId(50),
    )
    expect(state.graph.links.get(toLinkId(2))?.target_id).toBe(toNodeId(1))
  })

  it('wires a peer interior link from the second of two same-named outputs', () => {
    const state = startFollower()
    deliver(
      state,
      {
        op: 'add_node',
        path: ['1'],
        node_id: 50,
        class_type: 'dual-output',
        pos: [0, 0],
        node: {
          id: 50,
          type: 'dual-output',
          pos: [0, 0],
          inputs: [],
          outputs: [
            { name: 'image', type: 'NUMBER', links: [] },
            { name: 'image', type: 'NUMBER', links: [] },
          ],
        },
      },
      1,
    )
    deliver(
      state,
      {
        op: 'connect',
        path: ['1'],
        link_id: 60,
        from_node: 50,
        from_slot: 1,
        to_node: 7,
        to_slot: 1,
        link_type: 'NUMBER',
      },
      2,
    )

    const linkId = interiorOf(state).inputs[1].link
    assert.exists(linkId)
    expect(state.instance.subgraph.links.get(linkId)?.origin_slot).toBe(1)
  })

  it('leaves a peer interior link unwired when its named input no longer exists live', () => {
    const state = startFollower()
    const interior = interiorOf(state)
    interior.inputs[1].name = 'other'
    deliver(state, peerAdd(50, [0, 0]), 1)
    deliver(
      state,
      {
        op: 'connect',
        path: ['1'],
        link_id: 60,
        from_node: 50,
        from_slot: 0,
        to_node: 7,
        to_slot: 1,
        link_type: 'NUMBER',
      },
      2,
    )

    expect(interior.inputs[1].name).toBe('other')
    expect(interior.inputs[1].link).toBeNull()
  })

  it('applies the node fields a peer add carries', () => {
    const state = startFollower()
    deliver(
      state,
      {
        ...peerAdd(50, [0, 0]),
        node: { ...peerNode(50, [0, 0]), mode: 4, title: 'Peer source' },
      } as GraphOperation,
      1,
    )

    const built = state.instance.subgraph.getNodeById(toNodeId(50))
    assert.exists(built)
    expect(built.mode).toBe(4)
    expect(built.title).toBe('Peer source')
    expect(built.outputs.map((o) => o.name)).toEqual(['value'])
  })

  it('keeps a removed remapped node id reserved for its document node', () => {
    const state = startFollower({ rootIdCollidesWithInterior: true })
    const original = interiorOf(state)
    const remappedId = original.id
    state.instance.subgraph.remove(original)
    deliver(state, peerAdd(Number(remappedId), [0, 0]), 1)
    const built = state.instance.subgraph.nodes.find((n) => n.type === 'source')
    assert.exists(built)
    deliver(state, interiorDelete(state), 2)

    expect(state.instance.subgraph.nodes).toEqual([built])
  })

  it('reports a peer node whose record the canvas cannot read, without building it', () => {
    const state = startFollower()
    const vector = Y.encodeStateVector(state.hostDoc)
    const result = applyOps(
      state.hostDoc,
      [operation('op-broken', 1, peerAdd(50, [0, 0]))],
      CATALOG,
    )
    expect(result.outcomes).toEqual([
      { op_id: 'op-broken', outcome: 'applied' },
    ])
    state.hostDoc.transact(() => {
      state.hostDoc
        .getMap<Y.Map<unknown>>('definitions')
        .forEach((definition) => {
          const nodes = definition.get('nodes')
          if (!(nodes instanceof Y.Map)) return
          const peer = nodes.get('50')
          if (peer instanceof Y.Map) peer.set('inputs', 'broken')
        })
    })
    const update = Y.encodeStateAsUpdate(state.hostDoc, vector)
    state.follower.applyRemoteUpdate(update)
    state.adapter.applyFrame({
      workflowId: 'workflow',
      seq: 2,
      update,
      actor: 'agent:test',
      opIds: ['op-broken'],
    })

    expect(state.instance.subgraph.getNodeById(toNodeId(50))).toBeFalsy()
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Cannot read document interior node 50',
      }),
      expect.objectContaining({ errorType: 'agent_graph_apply_failed' }),
    )
  })

  it('keeps the widget values of a peer node whose type is not installed', () => {
    const state = startFollower()
    deliver(
      state,
      {
        op: 'add_node',
        path: ['1'],
        node_id: 50,
        class_type: 'NotInstalledNode',
        pos: [0, 0],
        node: {
          id: 50,
          type: 'NotInstalledNode',
          pos: [0, 0],
          inputs: [],
          outputs: [],
          widgets_values: [5, 'six'],
        },
      },
      1,
    )

    const built = state.instance.subgraph.getNodeById(toNodeId(50))
    assert.exists(built)
    expect(built.has_errors).toBe(true)
    expect(built.serialize().widgets_values).toEqual([5, 'six'])
  })
  it('retries a peer subgraph input link whose sink failed to build in an earlier frame', () => {
    const state = startFollower()
    FlakyConfigureSink.failNextConfigure = true
    deliver(
      state,
      {
        op: 'add_node',
        path: ['1'],
        node_id: 50,
        class_type: 'flaky-configure-sink',
        pos: [0, 0],
        node: {
          id: 50,
          type: 'flaky-configure-sink',
          pos: [0, 0],
          inputs: [{ name: 'value', type: 'NUMBER', link: null }],
          outputs: [],
        },
      },
      1,
    )
    const vector = Y.encodeStateVector(state.hostDoc)
    state.hostDoc.transact(() => {
      state.hostDoc
        .getMap<Y.Map<unknown>>('definitions')
        .forEach((definition) => {
          const links = definition.get('links')
          if (!(links instanceof Y.Map)) return
          const link = new Y.Map<unknown>()
          links.set('60', link)
          for (const [key, value] of Object.entries({
            id: 60,
            origin_id: SUBGRAPH_INPUT_ID,
            origin_slot: 0,
            target_id: 50,
            target_slot: 0,
            type: 'NUMBER',
          }))
            link.set(key, value)
        })
    })
    const update = Y.encodeStateAsUpdate(state.hostDoc, vector)
    state.follower.applyRemoteUpdate(update)
    state.adapter.applyFrame({ workflowId: 'workflow', seq: 3, update })
    expect(state.adapter.hasPendingFailure('workflow')).toBe(true)

    expect(state.adapter.retryFailed('workflow')).toMatchObject({
      failureCount: 0,
    })

    const { subgraph } = state.instance
    const sink = subgraph.nodes.find(
      (node) => node instanceof FlakyConfigureSink,
    )
    const linkId = sink?.inputs[0].link
    assert.exists(linkId)
    expect(subgraph.links.get(linkId)).toMatchObject({
      origin_id: SUBGRAPH_INPUT_ID,
      origin_slot: 0,
    })
    expect(state.adapter.hasPendingFailure('workflow')).toBe(false)
  })

  it('keeps a newer local connection when retrying a peer frame for its unfinished subgraph input link', () => {
    const state = startFollower()
    deliver(state, peerAdd(30, [0, 0]), 1)
    deliver(state, peerAdd(40, [0, 80]), 2)
    FlakyConfigureSink.failNextConfigure = true
    deliver(
      state,
      {
        op: 'add_node',
        path: ['1'],
        node_id: 50,
        class_type: 'flaky-configure-sink',
        pos: [0, 0],
        node: {
          id: 50,
          type: 'flaky-configure-sink',
          pos: [0, 0],
          inputs: [{ name: 'value', type: 'NUMBER', link: null }],
          outputs: [],
        },
      },
      3,
    )
    forwardHostEdit(
      state,
      (definition) => {
        setDocLink(definition, {
          id: 61,
          origin_id: SUBGRAPH_INPUT_ID,
          origin_slot: 0,
          target_id: 50,
          target_slot: 0,
          type: 'NUMBER',
        })
        setDocLink(definition, {
          id: 62,
          origin_id: 30,
          origin_slot: 0,
          target_id: 7,
          target_slot: 1,
          type: 'NUMBER',
        })
      },
      4,
    )
    const { subgraph } = state.instance
    const interior = interiorOf(state)
    const fedBy = () => {
      const linkId = interior.inputs[1].link
      return linkId == null ? null : subgraph.links.get(linkId)?.origin_id
    }
    expect(fedBy()).toBe(toNodeId(30))
    expect(state.adapter.hasPendingFailure('workflow')).toBe(true)

    const local = subgraph.getNodeById(toNodeId(40))
    assert.exists(local)
    local.connect(0, interior, 1)
    expect(fedBy()).toBe(toNodeId(40))

    expect(state.adapter.retryFailed('workflow')).toMatchObject({
      failureCount: 0,
    })

    expect(fedBy()).toBe(toNodeId(40))
    const sink = subgraph.nodes.find(
      (node) => node instanceof FlakyConfigureSink,
    )
    const sinkLink = sink?.inputs[0].link
    assert.exists(sinkLink)
    expect(subgraph.links.get(sinkLink)?.origin_id).toBe(SUBGRAPH_INPUT_ID)
    expect(state.adapter.hasPendingFailure('workflow')).toBe(false)
  })

  it('connects a peer subgraph input link held back by disagreeing definition copies once they agree', () => {
    const state = startFollower()
    const definitionId = state.instance.subgraph.id
    forwardHostEdit(
      state,
      (definition) =>
        definition.set('definitions', {
          subgraphs: [
            {
              id: definitionId,
              inputs: [{ id: 'other', name: 'other', type: 'STRING' }],
            },
          ],
        }),
      1,
    )
    const feed = forwardHostEdit(
      state,
      (definition) =>
        setDocLink(definition, {
          id: 61,
          origin_id: SUBGRAPH_INPUT_ID,
          origin_slot: 0,
          target_id: 7,
          target_slot: 1,
          type: 'NUMBER',
        }),
      2,
    )
    expect(feed).toMatchObject({ failureCount: 0 })
    const interior = interiorOf(state)
    expect(interior.inputs[1].link).toBeNull()

    const corrected = forwardHostEdit(
      state,
      (definition) => definition.delete('definitions'),
      3,
    )

    expect(corrected).toMatchObject({ failureCount: 0 })
    const linkId = interior.inputs[1].link
    assert.exists(linkId)
    expect(state.instance.subgraph.links.get(linkId)).toMatchObject({
      origin_id: SUBGRAPH_INPUT_ID,
      origin_slot: 0,
    })
    expect(state.adapter.hasPendingFailure('workflow')).toBe(false)
  })

  function holdFeedBehindDisagreeingCopies(
    state: ReturnType<typeof startFollower>,
  ) {
    const definitionId = state.instance.subgraph.id
    forwardHostEdit(
      state,
      (definition) =>
        definition.set('definitions', {
          subgraphs: [
            {
              id: definitionId,
              inputs: [{ id: 'other', name: 'other', type: 'STRING' }],
            },
          ],
        }),
      10,
    )
    forwardHostEdit(
      state,
      (definition) =>
        setDocLink(definition, {
          id: 61,
          origin_id: SUBGRAPH_INPUT_ID,
          origin_slot: 0,
          target_id: 7,
          target_slot: 1,
          type: 'NUMBER',
        }),
      11,
    )
    expect(interiorOf(state).inputs[1].link).toBeNull()
  }

  function throwOnNextConnect(node: LGraphNode) {
    const calls = { count: 0 }
    node.onConnectInput = () => {
      calls.count++
      if (calls.count === 1) throw new Error('extension not ready')
      return true
    }
    return calls
  }

  it('connects a reselected peer subgraph input link once on retry after its connection threw', () => {
    const state = startFollower()
    deliver(state, peerAdd(30, [0, 0]), 1)
    deliver(
      state,
      {
        op: 'add_node',
        path: ['1'],
        node_id: 50,
        class_type: 'flaky-configure-sink',
        pos: [0, 80],
        node: {
          id: 50,
          type: 'flaky-configure-sink',
          pos: [0, 80],
          inputs: [{ name: 'value', type: 'NUMBER', link: null }],
          outputs: [],
        },
      },
      2,
    )
    holdFeedBehindDisagreeingCopies(state)
    const { subgraph } = state.instance
    const interior = interiorOf(state)
    const calls = throwOnNextConnect(interior)

    const corrected = forwardHostEdit(
      state,
      (definition) => {
        definition.delete('definitions')
        setDocLink(definition, {
          id: 62,
          origin_id: 30,
          origin_slot: 0,
          target_id: 50,
          target_slot: 0,
          type: 'NUMBER',
        })
      },
      12,
    )
    expect(corrected).toMatchObject({ failureCount: 1 })
    expect(interior.inputs[1].link).toBeNull()
    expect(state.adapter.hasPendingFailure('workflow')).toBe(true)
    const sink = subgraph.nodes.find(
      (node) => node instanceof FlakyConfigureSink,
    )
    assert.exists(sink)
    const settled = sink.inputs[0].link
    assert.exists(settled)
    subgraph.removeLink(settled)
    expect(sink.inputs[0].link).toBeNull()
    const linkCount = subgraph.links.size

    expect(state.adapter.retryFailed('workflow')).toMatchObject({
      failureCount: 0,
    })

    const feed = interior.inputs[1].link
    assert.exists(feed)
    expect(subgraph.links.get(feed)).toMatchObject({
      origin_id: SUBGRAPH_INPUT_ID,
      origin_slot: 0,
    })
    expect(calls.count).toBe(2)
    expect(subgraph.links.size).toBe(linkCount + 1)
    expect(sink.inputs[0].link).toBeNull()
    expect(state.adapter.hasPendingFailure('workflow')).toBe(false)

    expect(state.adapter.retryFailed('workflow')).toBeNull()
    expect(calls.count).toBe(2)
    expect(interior.inputs[1].link).toBe(feed)
    expect(subgraph.links.size).toBe(linkCount + 1)
  })

  it('keeps a newer local connection into a reselected peer feed whose connection threw', () => {
    const state = startFollower()
    deliver(state, peerAdd(40, [0, 80]), 1)
    holdFeedBehindDisagreeingCopies(state)
    const { subgraph } = state.instance
    const interior = interiorOf(state)
    const calls = throwOnNextConnect(interior)

    const corrected = forwardHostEdit(
      state,
      (definition) => definition.delete('definitions'),
      12,
    )
    expect(corrected).toMatchObject({ failureCount: 1 })
    const local = subgraph.getNodeById(toNodeId(40))
    assert.exists(local)
    local.connect(0, interior, 1)
    const fedBy = () => {
      const linkId = interior.inputs[1].link
      return linkId == null ? null : subgraph.links.get(linkId)?.origin_id
    }
    expect(fedBy()).toBe(toNodeId(40))
    const connects = calls.count

    expect(state.adapter.retryFailed('workflow')).toMatchObject({
      failureCount: 0,
    })

    expect(fedBy()).toBe(toNodeId(40))
    expect(calls.count).toBe(connects)
    expect(state.adapter.hasPendingFailure('workflow')).toBe(false)
    expect(state.adapter.retryFailed('workflow')).toBeNull()
  })

  it('settles a held-back peer subgraph input link whose sink this tab removed before the copies agree', () => {
    const state = startFollower()
    const definitionId = state.instance.subgraph.id
    forwardHostEdit(
      state,
      (definition) =>
        definition.set('definitions', {
          subgraphs: [
            {
              id: definitionId,
              inputs: [{ id: 'other', name: 'other', type: 'STRING' }],
            },
          ],
        }),
      1,
    )
    forwardHostEdit(
      state,
      (definition) =>
        setDocLink(definition, {
          id: 61,
          origin_id: SUBGRAPH_INPUT_ID,
          origin_slot: 0,
          target_id: 7,
          target_slot: 1,
          type: 'NUMBER',
        }),
      2,
    )
    state.instance.subgraph.remove(interiorOf(state))

    const corrected = forwardHostEdit(
      state,
      (definition) => definition.delete('definitions'),
      3,
    )

    expect(corrected).toMatchObject({ failureCount: 0 })
    expect(state.adapter.hasPendingFailure('workflow')).toBe(false)
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25693#discussion_r4967268180
  it('configures a peer interior node and its link once on retry after configure threw', () => {
    const state = startFollower()
    FlakyConfigureNode.failNextConfigure = true
    deliver(
      state,
      {
        op: 'add_node',
        path: ['1'],
        node_id: 50,
        class_type: 'flaky-configure',
        pos: [0, 0],
        node: {
          id: 50,
          type: 'flaky-configure',
          pos: [0, 0],
          inputs: [],
          outputs: [{ name: 'value', type: 'NUMBER', links: [] }],
        },
      },
      1,
    )
    deliver(
      state,
      {
        op: 'connect',
        path: ['1'],
        link_id: 60,
        from_node: 50,
        from_slot: 0,
        to_node: 7,
        to_slot: 1,
        link_type: 'NUMBER',
      },
      2,
    )
    expect(state.adapter.hasPendingFailure('workflow')).toBe(true)
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Cannot configure document interior node 50',
      }),
      expect.objectContaining({ errorType: 'agent_graph_apply_failed' }),
    )

    expect(state.adapter.retryFailed('workflow')).toMatchObject({
      failureCount: 0,
    })

    const built = state.instance.subgraph.nodes.filter(
      (node): node is FlakyConfigureNode => node instanceof FlakyConfigureNode,
    )
    expect(built).toHaveLength(1)
    expect(built[0].initialized).toBe(true)
    expect(state.instance.subgraph.nodes).toHaveLength(2)
    const linkId = interiorOf(state).inputs[1].link
    assert.exists(linkId)
    expect(state.instance.subgraph.links.get(linkId)?.origin_id).toBe(
      built[0].id,
    )
    expect(
      [...state.instance.subgraph.links.values()].filter(
        (link) => link.origin_id === built[0].id,
      ),
    ).toHaveLength(1)
    expect(state.adapter.hasPendingFailure('workflow')).toBe(false)
  })

  describe('a refused local add while a peer sink build is pending', () => {
    const sinkAdd: GraphOperation = {
      op: 'add_node',
      path: ['1'],
      node_id: 50,
      class_type: 'flaky-configure-sink',
      pos: [0, 0],
      node: {
        id: 50,
        type: 'flaky-configure-sink',
        pos: [0, 0],
        inputs: [{ name: 'value', type: 'NUMBER', link: null }],
        outputs: [],
      },
    }

    function addBoundaryLink(state: ReturnType<typeof startFollower>) {
      state.hostDoc
        .getMap<Y.Map<unknown>>('definitions')
        .forEach((definition) => {
          const links = definition.get('links')
          if (!(links instanceof Y.Map)) return
          const link = new Y.Map<unknown>()
          links.set('60', link)
          for (const [key, value] of Object.entries({
            id: 60,
            origin_id: SUBGRAPH_INPUT_ID,
            origin_slot: 0,
            target_id: 50,
            target_slot: 0,
            type: 'NUMBER',
          }))
            link.set(key, value)
        })
    }

    function forward(
      state: ReturnType<typeof startFollower>,
      edit: () => void,
      seq: number,
    ) {
      const vector = Y.encodeStateVector(state.hostDoc)
      state.hostDoc.transact(edit)
      const update = Y.encodeStateAsUpdate(state.hostDoc, vector)
      state.follower.applyRemoteUpdate(update)
      state.adapter.applyFrame({ workflowId: 'workflow', seq, update })
    }

    function boundaryFeedsOfSink(state: ReturnType<typeof startFollower>) {
      const { subgraph } = state.instance
      const sinks = subgraph.nodes.filter(
        (node) => node instanceof FlakyConfigureSink,
      )
      const feeds = [...subgraph.links.values()].filter(
        (link) =>
          link.origin_id === SUBGRAPH_INPUT_ID &&
          sinks.some((sink) => sink.id === link.target_id),
      )
      return { sinks, feeds }
    }

    function refuseLocalAdd(state: ReturnType<typeof startFollower>) {
      const added = LiteGraph.createNode('source')!
      added.id = toNodeId(80)
      state.instance.subgraph.add(added)
      state.adapter.revertRejected('workflow', [
        operation('op-local-80', 9, peerAdd(80, [0, 0])),
      ])
      expect(state.instance.subgraph.getNodeById(toNodeId(80))).toBeFalsy()
    }

    it.for([
      {
        label: 'in a later peer frame',
        arrive: (state: ReturnType<typeof startFollower>) => {
          deliver(state, sinkAdd, 1)
          forward(state, () => addBoundaryLink(state), 3)
        },
      },
      {
        label: 'in the same peer frame',
        arrive: (state: ReturnType<typeof startFollower>) =>
          forward(
            state,
            () => {
              applyOps(state.hostDoc, [operation('op-1', 1, sinkAdd)], CATALOG)
              addBoundaryLink(state)
            },
            2,
          ),
      },
    ])(
      'connects the boundary link into the sink exactly once on retry when it arrived $label',
      ({ arrive }) => {
        const state = startFollower()
        FlakyConfigureSink.failNextConfigure = true
        arrive(state)
        expect(boundaryFeedsOfSink(state).sinks).toHaveLength(0)
        expect(state.adapter.hasPendingFailure('workflow')).toBe(true)

        refuseLocalAdd(state)

        expect(boundaryFeedsOfSink(state).sinks).toHaveLength(0)
        expect(state.adapter.hasPendingFailure('workflow')).toBe(true)

        expect(state.adapter.retryFailed('workflow')).toMatchObject({
          failureCount: 0,
        })
        const { sinks, feeds } = boundaryFeedsOfSink(state)
        expect(sinks).toHaveLength(1)
        expect(feeds).toHaveLength(1)
        expect(sinks[0].inputs[0].link).toBe(feeds[0].id)
        expect(state.adapter.hasPendingFailure('workflow')).toBe(false)

        sinks[0].disconnectInput(0)
        expect(state.adapter.retryFailed('workflow')).toBeNull()
        deliver(state, peerAdd(51, [0, 0]), 4)
        expect(state.adapter.retryFailed('workflow')).toBeNull()
        expect(boundaryFeedsOfSink(state).feeds).toHaveLength(0)
      },
    )
  })
})

describe('FE-5428 reopening a canvas over a document with interior additions', () => {
  function connectPeer(from: number): GraphOperation {
    return {
      op: 'connect',
      path: ['1'],
      link_id: 60,
      from_node: from,
      from_slot: 0,
      to_node: 7,
      to_slot: 1,
      link_type: 'NUMBER',
    }
  }

  /** Opens `saved` in a new canvas and catches it up from an empty document. */
  function reopen(
    hostDoc: Y.Doc,
    saved: ReturnType<LGraph['serialize']>,
  ): LGraph {
    return reopenWithAdapter(hostDoc, saved).graph
  }

  function reopenWithAdapter(
    hostDoc: Y.Doc,
    saved: ReturnType<LGraph['serialize']>,
  ): { graph: LGraph; adapter: AgentCrdtProjection } {
    const graph = new LGraph()
    onTestFinished(enableSubgraphNodeCreation(graph))
    graph.configure(saved)
    const follower = new FollowerDoc()
    const adapter = new AgentCrdtProjection(() => graph)
    adapter.bind('workflow', follower)
    const update = Y.encodeStateAsUpdate(hostDoc)
    follower.applyRemoteUpdate(update)
    expect(
      adapter.applyFrame({ workflowId: 'workflow', seq: 1, update }),
    ).toMatchObject({ applied: true })
    return { graph, adapter }
  }

  function interiors(graph: LGraph) {
    const host = graph.getNodeById(toNodeId(1))
    assert.instanceOf(host, SubgraphNode)
    const sink = host.subgraph.getNodeById(toNodeId(7))
    assert.exists(sink)
    return { subgraph: host.subgraph, sink }
  }

  it('recovers the additions on the original canvas', () => {
    const state = startFollower()
    const original = state.graph.serialize()
    deliver(state, peerAdd(50, [0, 0]), 1)
    deliver(state, connectPeer(50), 2)

    const { subgraph, sink } = interiors(reopen(state.hostDoc, original))

    expect(subgraph.nodes).toHaveLength(2)
    const link = subgraph.links.get(sink.inputs[1].link!)
    expect(link?.origin_id).toBe(toNodeId(50))
  })

  it('keeps an interior input the user disconnected after the canvas is reopened', () => {
    const state = startFollower()
    deliver(state, peerAdd(50, [0, 0]), 1)
    deliver(state, connectPeer(50), 2)
    interiorOf(state).disconnectInput(1)
    expect(interiorOf(state).inputs[1].link).toBeNull()

    const { subgraph, sink } = interiors(
      reopen(state.hostDoc, state.graph.serialize()),
    )

    expect(sink.inputs[1].link).toBeNull()
    expect(subgraph.nodes).toHaveLength(2)
    expect(reportError).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ errorType: 'agent_graph_link_unresolved' }),
    )
  })

  it('recovers a later addition the reopened canvas never held beside one it did', () => {
    const state = startFollower()
    deliver(state, peerAdd(50, [0, 0]), 1)
    const saved = state.graph.serialize()
    deliver(state, peerAdd(51, [0, 200]), 2)
    deliver(state, connectPeer(51), 3)

    const { subgraph, sink } = interiors(reopen(state.hostDoc, saved))

    const ids = subgraph.nodes.map((node) => String(node.id))
    expect(ids).toHaveLength(3)
    expect(ids).toEqual(expect.arrayContaining(['7', '50', '51']))
    const link = subgraph.links.get(sink.inputs[1].link!)
    expect(link?.origin_id).toBe(toNodeId(51))
  })

  it('reports no unresolved link when a remapped seed is the endpoint of an added link', () => {
    const state = startFollower({ rootIdCollidesWithInterior: true })
    deliver(state, peerAdd(50, [0, 0]), 1)
    deliver(state, connectPeer(50), 2)
    const sinkId = interiorOf(state).id
    expect(sinkId).not.toBe(toNodeId(7))
    vi.mocked(reportError).mockClear()

    const graph = reopen(state.hostDoc, state.graph.serialize())
    const host = graph.getNodeById(toNodeId(1))
    assert.instanceOf(host, SubgraphNode)
    const sink = host.subgraph.getNodeById(sinkId)
    assert.exists(sink)

    expect(host.subgraph.nodes).toHaveLength(2)
    expect(sink.inputs[1].link).not.toBeNull()
    expect(reportError).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ errorType: 'agent_graph_link_unresolved' }),
    )
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25901#discussion_r5051009344
  it('builds one copy of a saved added node whose id a root node holds when a later addition arrived after the save', () => {
    const state = startFollower()
    deliver(state, peerAdd(2, [0, 0]), 1)
    const saved = state.graph.serialize()
    deliver(state, peerAdd(51, [0, 200]), 2)
    deliver(state, connectPeer(51), 3)

    const { subgraph, sink } = interiors(reopen(state.hostDoc, saved))

    expect(subgraph.nodes).toHaveLength(3)
    expect(
      subgraph.nodes.filter((node) => node.type === 'source'),
    ).toHaveLength(2)
    const link = subgraph.links.get(sink.inputs[1].link!)
    expect(link?.origin_id).toBe(toNodeId(51))
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25901#discussion_r5051009346
  it('rebuilds a recovered node whose configure failed on the fresh subscription when the retry runs', () => {
    const state = startFollower()
    const original = state.graph.serialize()
    deliver(
      state,
      {
        op: 'add_node',
        path: ['1'],
        node_id: 50,
        class_type: 'flaky-configure',
        pos: [0, 0],
        node: {
          id: 50,
          type: 'flaky-configure',
          pos: [0, 0],
          inputs: [],
          outputs: [{ name: 'value', type: 'NUMBER', links: [] }],
        },
      },
      1,
    )
    deliver(state, peerAdd(51, [0, 200]), 2)

    FlakyConfigureNode.failNextConfigure = true
    const { graph, adapter } = reopenWithAdapter(state.hostDoc, original)
    expect(adapter.hasPendingFailure('workflow')).toBe(true)
    expect(interiors(graph).subgraph.nodes).toHaveLength(2)

    expect(adapter.retryFailed('workflow')).toMatchObject({ failureCount: 0 })

    const ids = interiors(graph).subgraph.nodes.map((node) => String(node.id))
    expect(ids).toHaveLength(3)
    expect(ids).toEqual(expect.arrayContaining(['7', '50', '51']))
    expect(adapter.hasPendingFailure('workflow')).toBe(false)
  })

  /**
   * Saves a canvas whose seed source 8 feeds node 7, then has the Agent
   * delete 8 and add a same-type replacement 50 feeding 7.
   */
  function replaceSeedSource() {
    const state = startFollower({ seedSource: true })
    const saved = state.graph.serialize()
    const seedLinks = interiorLinksFrom(state, 8)
    expect(seedLinks).toHaveLength(1)
    deliver(
      state,
      { op: 'delete_node', path: ['1'], node_id: 8, removed_links: seedLinks },
      1,
    )
    deliver(state, peerAdd(50, [0, 0]), 2)
    deliver(state, connectPeer(50), 3)
    return { state, saved }
  }

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25901#discussion_r5051306484
  it('builds a same-type replacement of a deleted seed when the canvas matches the document type for type', () => {
    const { state, saved } = replaceSeedSource()

    const { graph, adapter } = reopenWithAdapter(state.hostDoc, saved)
    const { subgraph, sink } = interiors(graph)

    const ids = subgraph.nodes.map((node) => String(node.id)).sort()
    expect(ids).toEqual(['50', '7', '8'])
    expect(subgraph.links.get(sink.inputs[1].link!)?.origin_id).toBe(
      toNodeId(50),
    )
    expect(adapter.canvasAbsenceFromDocument('workflow')).toBe('removed')
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25901#discussion_r5051306484
  it('never pairs a same-type replacement with the seed the document deleted', () => {
    const { state, saved } = replaceSeedSource()
    deliver(
      state,
      {
        op: 'add_node',
        path: ['1'],
        node_id: 51,
        class_type: 'interior-node',
        pos: [0, 200],
        node: {
          id: 51,
          type: 'interior-node',
          pos: [0, 200],
          inputs: [
            { name: 'value', type: 'NUMBER', link: null },
            { name: 'detail', type: 'NUMBER', link: null },
          ],
          outputs: [],
        },
      },
      4,
    )
    deliver(
      state,
      {
        op: 'connect',
        path: ['1'],
        link_id: 61,
        from_node: 50,
        from_slot: 0,
        to_node: 51,
        to_slot: 0,
        link_type: 'NUMBER',
      },
      5,
    )

    const { graph, adapter } = reopenWithAdapter(state.hostDoc, saved)
    const { subgraph, sink } = interiors(graph)

    const ids = subgraph.nodes.map((node) => String(node.id)).sort()
    expect(ids).toEqual(['50', '51', '7', '8'])
    const origins = [...subgraph.links.values()].map((link) => [
      String(link.origin_id),
      String(link.target_id),
    ])
    expect(origins).toEqual(
      expect.arrayContaining([
        ['50', '7'],
        ['50', '51'],
      ]),
    )
    expect(subgraph.links.get(sink.inputs[1].link!)?.origin_id).toBe(
      toNodeId(50),
    )
    expect(adapter.canvasAbsenceFromDocument('workflow')).toBe('removed')
  })

  function peerAddSink(id: number, pos: [number, number]): GraphOperation {
    return {
      op: 'add_node',
      path: ['1'],
      node_id: id,
      class_type: 'interior-node',
      pos,
      node: {
        id,
        type: 'interior-node',
        pos,
        inputs: [
          { name: 'value', type: 'NUMBER', link: null },
          { name: 'detail', type: 'NUMBER', link: null },
        ],
        outputs: [],
      },
    }
  }

  function connectInto(
    linkId: number,
    from: number,
    to: number,
    toSlot: number,
  ): GraphOperation {
    return {
      op: 'connect',
      path: ['1'],
      link_id: linkId,
      from_node: from,
      from_slot: 0,
      to_node: to,
      to_slot: toSlot,
      link_type: 'NUMBER',
    }
  }

  function inputOrigin(subgraph: LGraph, nodeId: number, slot: number) {
    const node = subgraph.getNodeById(toNodeId(nodeId))
    assert.exists(node)
    const linkId = node.inputs[slot].link
    return linkId == null
      ? null
      : String(subgraph.links.get(linkId)?.origin_id ?? 'dangling')
  }

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25905#discussion_r5051938229
  it('recovers a link from a saved added source to a sink a peer added after the save', () => {
    const state = startFollower()
    deliver(state, peerAdd(50, [0, 0]), 1)
    const saved = state.graph.serialize()
    deliver(state, peerAddSink(51, [0, 200]), 2)
    deliver(state, connectInto(61, 50, 51, 1), 3)

    const { subgraph } = interiors(reopen(state.hostDoc, saved))

    const ids = subgraph.nodes.map((node) => String(node.id)).sort()
    expect(ids).toEqual(['50', '51', '7'])
    expect(inputOrigin(subgraph, 51, 1)).toBe('50')
    expect(reportError).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ errorType: 'agent_graph_link_unresolved' }),
    )
  })

  it('recovers a link from a saved added source to a later sink and keeps the input the user disconnected', () => {
    const state = startFollower()
    deliver(state, peerAdd(50, [0, 0]), 1)
    deliver(state, connectPeer(50), 2)
    interiorOf(state).disconnectInput(1)
    const saved = state.graph.serialize()
    deliver(state, peerAddSink(51, [0, 200]), 3)
    deliver(state, connectInto(61, 50, 51, 1), 4)

    const { subgraph, sink } = interiors(reopen(state.hostDoc, saved))

    expect(subgraph.nodes).toHaveLength(3)
    expect(sink.inputs[1].link).toBeNull()
    expect(inputOrigin(subgraph, 51, 1)).toBe('50')
  })

  it('recovers a later replacement feed and a later sink of a saved added source', () => {
    const state = startFollower()
    deliver(state, peerAdd(50, [0, 0]), 1)
    deliver(state, connectPeer(50), 2)
    const saved = state.graph.serialize()
    deliver(state, peerAdd(52, [0, 400]), 3)
    deliver(state, connectInto(61, 52, 7, 1), 4)
    deliver(state, peerAddSink(51, [0, 200]), 5)
    deliver(state, connectInto(62, 50, 51, 1), 6)

    const { subgraph } = interiors(reopen(state.hostDoc, saved))

    const ids = subgraph.nodes.map((node) => String(node.id)).sort()
    expect(ids).toEqual(['50', '51', '52', '7'])
    expect(inputOrigin(subgraph, 7, 1)).toBe('52')
    expect(inputOrigin(subgraph, 51, 1)).toBe('50')
  })

  it('keeps a link the user disconnected between two saved added nodes', () => {
    const state = startFollower()
    deliver(state, peerAdd(50, [0, 0]), 1)
    deliver(state, peerAddSink(51, [0, 200]), 2)
    deliver(state, connectInto(61, 50, 51, 1), 3)
    const local = state.instance.subgraph.getNodeById(toNodeId(51))
    assert.exists(local)
    local.disconnectInput(1)
    const saved = state.graph.serialize()

    const { subgraph } = interiors(reopen(state.hostDoc, saved))

    expect(subgraph.nodes).toHaveLength(3)
    expect(inputOrigin(subgraph, 51, 1)).toBeNull()
  })

  it('builds no further copy of an added node whose id a root node holds on each reopen', () => {
    const state = startFollower()
    deliver(state, peerAdd(2, [0, 0]), 1)
    deliver(state, connectPeer(2), 2)
    expect(state.instance.subgraph.nodes).toHaveLength(2)

    const first = reopen(state.hostDoc, state.graph.serialize())
    const second = reopen(state.hostDoc, first.serialize())
    const third = reopen(state.hostDoc, second.serialize())

    expect(
      [first, second, third].map((graph) => {
        const { subgraph, sink } = interiors(graph)
        return [subgraph.nodes.length, sink.inputs[1].link !== null]
      }),
    ).toEqual([
      [2, true],
      [2, true],
      [2, true],
    ])
  })

  /** A root delete of node `id`, as a peer or the user sends it. */
  function rootDelete(id: number): GraphOperation {
    return { op: 'delete_node', node_id: id, removed_links: [] }
  }

  function sourceIds(graph: LGraph): string[] {
    return interiors(graph)
      .subgraph.nodes.filter((node) => node.type === 'source')
      .map((node) => String(node.id))
  }

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25901#discussion_r5051634003
  it('builds one copy of a saved added node LiteGraph renumbered after the root node it collided with is deleted', () => {
    const state = startFollower()
    deliver(state, peerAdd(2, [0, 0]), 1)
    const renumbered = sourceIds(state.graph)
    expect(renumbered).toHaveLength(1)
    expect(renumbered[0]).not.toBe('2')
    deliver(state, rootDelete(2), 2)
    const saved = state.graph.serialize()
    deliver(state, peerAdd(51, [0, 200]), 3)
    deliver(state, connectPeer(51), 4)

    const graph = reopen(state.hostDoc, saved)

    const ids = sourceIds(graph)
    expect(ids).toHaveLength(2)
    expect(ids).toEqual(expect.arrayContaining([...renumbered, '51']))
    const { sink, subgraph } = interiors(graph)
    expect(subgraph.links.get(sink.inputs[1].link!)?.origin_id).toBe(
      toNodeId(51),
    )
  })

  describe('a deleted root node that held an added node id', () => {
    const LOCAL_POS: [number, number] = [500, 500]

    function rootAdd(id: number): GraphOperation {
      return {
        op: 'add_node',
        node_id: id,
        class_type: 'source',
        pos: [0, 400],
        node: peerNode(id, [0, 400]),
      }
    }

    function interiorSourceDelete(id: number): GraphOperation {
      return { op: 'delete_node', path: ['1'], node_id: id, removed_links: [] }
    }

    /** Applies `payloads` to the document as one host transaction. */
    function hostApply(
      hostDoc: Y.Doc,
      payloads: GraphOperation[],
      seq: number,
    ): Uint8Array {
      const vector = Y.encodeStateVector(hostDoc)
      const ops = payloads.map((payload, index) =>
        operation(`host-${seq}-${index}`, seq, payload),
      )
      const result = applyOps(hostDoc, ops, CATALOG)
      expect(result.outcomes.map(({ outcome }) => outcome)).toEqual(
        ops.map(() => 'applied'),
      )
      return Y.encodeStateAsUpdate(hostDoc, vector)
    }

    /**
     * Opens `saved` holding an extra interior source the user created and
     * never sent, then catches it up from the document.
     */
    function reopenBesideLocal(
      hostDoc: Y.Doc,
      saved: ReturnType<LGraph['serialize']>,
    ) {
      const graph = new LGraph()
      onTestFinished(enableSubgraphNodeCreation(graph))
      graph.configure(saved)
      const local = LiteGraph.createNode('source')!
      local.pos = [...LOCAL_POS]
      interiors(graph).subgraph.add(local)
      const follower = new FollowerDoc()
      const adapter = new AgentCrdtProjection(() => graph)
      adapter.bind('workflow', follower)
      const update = Y.encodeStateAsUpdate(hostDoc)
      follower.applyRemoteUpdate(update)
      expect(
        adapter.applyFrame({ workflowId: 'workflow', seq: 1, update }),
      ).toMatchObject({ applied: true })
      const deliverHere = (payloads: GraphOperation[], seq: number) => {
        const delta = hostApply(hostDoc, payloads, seq)
        follower.applyRemoteUpdate(delta)
        expect(
          adapter.applyFrame({ workflowId: 'workflow', seq, update: delta }),
        ).toMatchObject({ applied: true })
      }
      return { graph, localId: String(local.id), deliverHere }
    }

    function expectSources(graph: LGraph, ids: string[]): void {
      const sources = sourceIds(graph)
      expect(sources).toHaveLength(ids.length)
      expect(sources).toEqual(expect.arrayContaining(ids))
    }

    function localStillThere(graph: LGraph, localId: string): boolean {
      const node = interiors(graph).subgraph.getNodeById(toNodeId(localId))
      return node?.pos[0] === LOCAL_POS[0] && node.pos[1] === LOCAL_POS[1]
    }

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26026#discussion_r5052198685
    it('builds an added node a canvas saved before the addition never received, beside the local node of its type', () => {
      const state = startFollower()
      const saved = state.graph.serialize()
      hostApply(state.hostDoc, [rootAdd(40)], 1)
      hostApply(state.hostDoc, [peerAdd(40, [0, 0])], 2)
      hostApply(state.hostDoc, [rootDelete(40)], 3)

      const reopened = reopenBesideLocal(state.hostDoc, saved)

      expectSources(reopened.graph, ['40', reopened.localId])
      reopened.deliverHere([interiorSourceDelete(40)], 4)
      expect(sourceIds(reopened.graph)).toEqual([reopened.localId])
      expect(localStillThere(reopened.graph, reopened.localId)).toBe(true)
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26026#discussion_r5052198685
    it('builds an added node the document added in the frame that deleted the root node holding its id, beside the local node of its type', () => {
      const state = startFollower()
      const saved = state.graph.serialize()
      deliver(state, rootAdd(40), 1)
      const vector = Y.encodeStateVector(state.hostDoc)
      const frame = hostApply(
        state.hostDoc,
        [peerAdd(40, [0, 0]), rootDelete(40)],
        2,
      )
      expect(Y.encodeStateAsUpdate(state.hostDoc, vector)).toEqual(frame)
      state.follower.applyRemoteUpdate(frame)
      expect(
        state.adapter.applyFrame({
          workflowId: 'workflow',
          seq: 3,
          update: frame,
        }),
      ).toMatchObject({ applied: true })
      // The root deletion applies before the addition, so nothing collided.
      expect(sourceIds(state.graph)).toEqual(['40'])

      // Saved before the frame, and saved after the canvas took it.
      const reopenedCanvases = [saved, state.graph.serialize()].map(
        (canvas) => {
          const { graph, localId } = reopenBesideLocal(state.hostDoc, canvas)
          const sources = sourceIds(graph)
          return {
            sources: sources.length,
            added: sources.includes('40'),
            local: localStillThere(graph, localId),
          }
        },
      )
      expect(reopenedCanvases).toEqual([
        { sources: 2, added: true, local: true },
        { sources: 2, added: true, local: true },
      ])
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25901#discussion_r5051634003
    it('pairs an added node LiteGraph renumbered on a held root id collision, not the local node of its type', () => {
      const state = startFollower()
      deliver(state, peerAdd(2, [0, 0]), 1)
      const renumbered = sourceIds(state.graph)
      expect(renumbered).toHaveLength(1)
      expect(renumbered[0]).not.toBe('2')
      deliver(state, rootDelete(2), 2)
      const saved = state.graph.serialize()

      const reopened = reopenBesideLocal(state.hostDoc, saved)

      expectSources(reopened.graph, [...renumbered, reopened.localId])
      // Position alone pairs the renumbered copy for edits, not for deletion:
      // it would equally fit a node the user placed there themselves.
      reopened.deliverHere([interiorSourceDelete(2)], 3)
      expectSources(reopened.graph, [...renumbered, reopened.localId])
      expect(localStillThere(reopened.graph, reopened.localId)).toBe(true)
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26026#discussion_r5057141175
    it('builds an added node a canvas saved before the addition never received, beside a local node holding its widget values, and deletes only the added node', () => {
      const VALUES = [3, 4]
      const state = startFollower()
      const saved = state.graph.serialize()
      hostApply(state.hostDoc, [rootAdd(30)], 1)
      hostApply(
        state.hostDoc,
        [
          {
            op: 'add_node',
            path: ['1'],
            node_id: 30,
            class_type: 'interior-node',
            pos: [0, 0],
            node: {
              id: 30,
              type: 'interior-node',
              pos: [0, 0],
              inputs: [
                { name: 'value', type: 'NUMBER', link: null },
                { name: 'detail', type: 'NUMBER', link: null },
              ],
              outputs: [],
              widgets_values: VALUES,
            },
          },
        ],
        2,
      )
      hostApply(state.hostDoc, [rootDelete(30)], 3)

      const graph = new LGraph()
      onTestFinished(enableSubgraphNodeCreation(graph))
      graph.configure(saved)
      const local = LiteGraph.createNode('interior-node')!
      local.pos = [...LOCAL_POS]
      const [valueWidget, detailWidget] = local.widgets ?? []
      assert.exists(valueWidget)
      assert.exists(detailWidget)
      valueWidget.value = VALUES[0]
      detailWidget.value = VALUES[1]
      interiors(graph).subgraph.add(local)
      const localId = String(local.id)
      const follower = new FollowerDoc()
      const adapter = new AgentCrdtProjection(() => graph)
      adapter.bind('workflow', follower)
      const update = Y.encodeStateAsUpdate(state.hostDoc)
      follower.applyRemoteUpdate(update)
      expect(
        adapter.applyFrame({ workflowId: 'workflow', seq: 1, update }),
      ).toMatchObject({ applied: true })
      const added = () =>
        interiors(graph).subgraph.nodes.filter(
          (node) =>
            node.type === 'interior-node' &&
            String(node.id) !== '7' &&
            String(node.id) !== localId,
        )
      expect(added()).toHaveLength(1)

      const delta = hostApply(
        state.hostDoc,
        [{ op: 'delete_node', path: ['1'], node_id: 30, removed_links: [] }],
        4,
      )
      follower.applyRemoteUpdate(delta)
      expect(
        adapter.applyFrame({ workflowId: 'workflow', seq: 2, update: delta }),
      ).toMatchObject({ applied: true })

      expect(added()).toHaveLength(0)
      const kept = interiors(graph).subgraph.getNodeById(toNodeId(localId))
      expect(kept && [...kept.pos]).toEqual(LOCAL_POS)
      expect(kept?.widgets?.map((widget) => widget.value)).toEqual(VALUES)
    })
  })
  it('builds an added node whose id a root node the document deleted earlier held, beside a local node of its type', () => {
    const state = startFollower()
    deliver(state, rootDelete(2), 1)
    const saved = state.graph.serialize()
    deliver(state, peerAdd(2, [0, 0]), 2)

    const graph = new LGraph()
    onTestFinished(enableSubgraphNodeCreation(graph))
    graph.configure(saved)
    const local = LiteGraph.createNode('source')!
    interiors(graph).subgraph.add(local)
    const localId = String(local.id)
    expect(localId).not.toBe('2')
    const follower = new FollowerDoc()
    const adapter = new AgentCrdtProjection(() => graph)
    adapter.bind('workflow', follower)
    const update = Y.encodeStateAsUpdate(state.hostDoc)
    follower.applyRemoteUpdate(update)
    expect(
      adapter.applyFrame({ workflowId: 'workflow', seq: 1, update }),
    ).toMatchObject({ applied: true })

    const ids = sourceIds(graph)
    expect(ids).toHaveLength(2)
    expect(ids).toEqual(expect.arrayContaining(['2', localId]))
  })
})

type ProjectedDefinition = Extract<
  GraphOperation,
  { op: 'define_subgraph' }
>['subgraph_definition']

interface InteriorLinkRecord {
  origin_id: unknown
  target_id: unknown
  target_slot?: unknown
}

function isProjectedDefinition(value: unknown): value is ProjectedDefinition {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof value.id === 'string' &&
    'nodes' in value &&
    Array.isArray(value.nodes) &&
    'links' in value &&
    Array.isArray(value.links)
  )
}

/**
 * A JSON copy of the first subgraph definition `doc` projects, as a peer
 * would send it: keys holding `undefined` are dropped.
 */
function projectedDefinition(doc: Y.Doc): ProjectedDefinition {
  const [definition] = project(doc, CATALOG).definitions?.subgraphs ?? []
  const copy: unknown = JSON.parse(JSON.stringify(definition ?? null))
  if (!isProjectedDefinition(copy))
    throw new Error('Expected a projected subgraph definition')
  return copy
}

function isInteriorLinkRecord(value: unknown): value is InteriorLinkRecord {
  return (
    typeof value === 'object' &&
    value !== null &&
    'origin_id' in value &&
    'target_id' in value
  )
}

/** `definition` with its interior links narrowed to those `keep` accepts. */
function keepingLinks(
  definition: ProjectedDefinition,
  keep: (link: InteriorLinkRecord) => boolean,
): ProjectedDefinition {
  return {
    ...definition,
    links: definition.links.filter(
      (link) => isInteriorLinkRecord(link) && keep(link),
    ),
  }
}

describe('FE-5428 a peer replacing a subgraph definition the tab holds', () => {
  function deliverBatch(
    state: ReturnType<typeof startFollower>,
    payloads: GraphOperation[],
    seq: number,
  ) {
    const vector = Y.encodeStateVector(state.hostDoc)
    const ops = payloads.map((payload, index) =>
      operation(`op-${seq}-${index}`, seq, payload),
    )
    const result = applyOps(state.hostDoc, ops, CATALOG)
    expect(result.outcomes.map(({ outcome }) => outcome)).toEqual(
      ops.map(() => 'applied'),
    )
    const update = Y.encodeStateAsUpdate(state.hostDoc, vector)
    state.follower.applyRemoteUpdate(update)
    expect(
      state.adapter.applyFrame({
        workflowId: 'workflow',
        seq: seq + 1,
        update,
        actor: 'agent:test',
        opIds: ops.map((op) => op.op_id),
      }),
    ).toMatchObject({ applied: true })
  }

  /** A `define_subgraph` the applier accepts as a replacement of the tab's definition. */
  function replaceDefinition(
    state: ReturnType<typeof startFollower>,
    edit: (definition: ProjectedDefinition) => ProjectedDefinition = (d) => d,
  ): GraphOperation {
    const base = edit(projectedDefinition(state.hostDoc))
    // The applier accepts a replacement only when its digest sorts after the
    // stored one, so each attempt succeeds with probability (1 - stored). 64
    // attempts failed about one call in 65, more often for a second replacement.
    for (let attempt = 0; attempt < 4096; attempt++) {
      const define: GraphOperation = {
        op: 'define_subgraph',
        subgraph_id: base.id,
        subgraph_definition: { ...base, name: `replacement ${attempt}` },
      }
      const probe = new Y.Doc()
      Y.applyUpdate(probe, Y.encodeStateAsUpdate(state.hostDoc))
      const { outcomes } = applyOps(
        probe,
        [operation('probe', 99, define)],
        CATALOG,
      )
      probe.destroy()
      if (outcomes[0]?.outcome === 'applied') return define
    }
    throw new Error('No replacement digest ordered after the stored one')
  }

  function definitionName(define: GraphOperation): string {
    const name =
      define.op === 'define_subgraph'
        ? define.subgraph_definition.name
        : undefined
    if (typeof name !== 'string')
      throw new Error('Expected a named define_subgraph')
    return name
  }

  function savedDefinition(state: ReturnType<typeof startFollower>) {
    const saved = state.graph.serialize()
    return {
      name: saved.definitions?.subgraphs?.[0]?.name,
      title: saved.nodes.find((node) => node.id === 1)?.title,
    }
  }

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26026 (FE-5428 definition rename lost on export)
  it('saves the name a peer replacement gave the definition, and an instance showing the old name follows it', () => {
    const state = startFollower()
    // A SubgraphNode built by the app starts titled with its definition name.
    state.instance.title = state.instance.subgraph.name
    const define = replaceDefinition(state)
    const name = definitionName(define)

    deliverBatch(state, [define], 1)

    expect(state.instance.subgraph.name).toBe(name)
    expect(state.instance.title).toBe(name)
    expect(savedDefinition(state).name).toBe(name)
  })

  it('keeps an instance title the user changed when a peer replacement renames the definition', () => {
    const state = startFollower()
    state.instance.title = 'Pier instance'
    const define = replaceDefinition(state)
    const name = definitionName(define)

    deliverBatch(state, [define], 1)

    expect(savedDefinition(state)).toEqual({ name, title: 'Pier instance' })
  })

  it('keeps an unsent local definition rename when a frame leaves the document name alone', () => {
    const state = startFollower()
    state.instance.subgraph.name = 'Local name'

    deliverBatch(state, [peerAdd(50, [0, 0])], 1)

    expect(state.instance.subgraph.name).toBe('Local name')
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25901#discussion_r5025242931
  it('builds a node a peer added inside a definition it replaced in the same frame', () => {
    const state = startFollower()

    deliverBatch(state, [replaceDefinition(state), peerAdd(50, [0, 0])], 1)

    const ids = state.instance.subgraph.nodes.map((node) => String(node.id))
    expect(ids).toHaveLength(2)
    expect(ids).toEqual(expect.arrayContaining(['50', '7']))
  })

  function sinkAdd(id: number): GraphOperation {
    return {
      op: 'add_node',
      path: ['1'],
      node_id: id,
      class_type: 'interior-node',
      pos: [0, 400],
      node: {
        id,
        type: 'interior-node',
        pos: [0, 400],
        inputs: [
          {
            name: 'value',
            type: 'NUMBER',
            link: null,
            widget: { name: 'value' },
          },
          {
            name: 'detail',
            type: 'NUMBER',
            link: null,
            widget: { name: 'detail' },
          },
        ],
        outputs: [],
        widgets_values: [1, 10],
      },
    }
  }

  function connectInterior(
    from: number,
    to: number,
    slot: number,
    linkId: number,
  ): GraphOperation {
    return {
      op: 'connect',
      path: ['1'],
      link_id: linkId,
      from_node: from,
      from_slot: 0,
      to_node: to,
      to_slot: slot,
      link_type: 'NUMBER',
    }
  }

  function originInto(
    state: ReturnType<typeof startFollower>,
    nodeId: number,
    slot: number,
  ) {
    const { subgraph } = state.instance
    const node = subgraph.getNodeById(toNodeId(nodeId))
    assert.exists(node)
    const linkId = node.inputs[slot].link
    return linkId == null ? null : subgraph.links.get(linkId)?.origin_id
  }

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26026#discussion_r5052007628
  it('wires a held added source to a sink a peer added inside a definition it replaced in the same frame', () => {
    const state = startFollower()
    deliver(state, peerAdd(50, [0, 0]), 1)

    deliverBatch(
      state,
      [replaceDefinition(state), sinkAdd(52), connectInterior(50, 52, 0, 61)],
      2,
    )

    expect(originInto(state, 52, 0)).toBe(toNodeId(50))
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26026#discussion_r5052007628
  it('wires a source a peer added inside a definition it replaced in the same frame to a held added sink', () => {
    const state = startFollower()
    deliver(state, sinkAdd(52), 1)

    deliverBatch(
      state,
      [
        replaceDefinition(state),
        peerAdd(53, [0, 200]),
        connectInterior(53, 52, 1, 62),
      ],
      2,
    )

    expect(originInto(state, 52, 1)).toBe(toNodeId(53))
  })

  it('keeps deleted a link the user removed after a replacement frame built it, when the definition is replaced again', () => {
    const state = startFollower()
    deliver(state, peerAdd(50, [0, 0]), 1)
    deliverBatch(
      state,
      [replaceDefinition(state), sinkAdd(52), connectInterior(50, 52, 0, 61)],
      2,
    )
    expect(originInto(state, 52, 0)).toBe(toNodeId(50))
    state.instance.subgraph.getNodeById(toNodeId(52))!.disconnectInput(0)

    deliverBatch(state, [replaceDefinition(state)], 3)

    const ids = state.instance.subgraph.nodes.map((node) => String(node.id))
    expect(ids).toHaveLength(3)
    expect(ids).toEqual(expect.arrayContaining(['7', '50', '52']))
    expect(originInto(state, 52, 0)).toBeNull()
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26026#discussion_r5052007628
  // The frame stamps the link, so this document never held it; the case below
  // is the same two held nodes with a link the user disconnected.
  it('wires two held added nodes a peer linked inside a definition it replaced in the same frame', () => {
    const state = startFollower()
    deliver(state, peerAdd(50, [0, 0]), 1)
    deliver(state, sinkAdd(52), 2)

    deliverBatch(
      state,
      [replaceDefinition(state), connectInterior(50, 52, 0, 61)],
      3,
    )

    expect(originInto(state, 52, 0)).toBe(toNodeId(50))
  })

  it('keeps a link the user disconnected between held nodes when a peer replaces the definition', () => {
    const state = startFollower()
    deliver(state, peerAdd(50, [0, 0]), 1)
    deliver(state, sinkAdd(52), 2)
    deliver(state, connectInterior(50, 52, 0, 61), 3)
    expect(originInto(state, 52, 0)).toBe(toNodeId(50))
    state.instance.subgraph.getNodeById(toNodeId(52))!.disconnectInput(0)

    deliverBatch(state, [replaceDefinition(state), peerAdd(53, [0, 200])], 4)

    expect(state.instance.subgraph.getNodeById(toNodeId(53))).toBeDefined()
    expect(originInto(state, 52, 0)).toBeNull()
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26026#discussion_r5052198701
  it('keeps removed a peer-added node the user deleted when a peer replacement that still holds it renames the definition', () => {
    const state = startFollower()
    deliver(state, peerAdd(50, [0, 0]), 1)
    const subgraph = state.instance.subgraph
    subgraph.remove(subgraph.getNodeById(toNodeId(50))!)

    deliverBatch(state, [replaceDefinition(state)], 2)

    expect(subgraph.getNodeById(toNodeId(50))).toBeNull()
  })

  /** Drops interior `nodeId` and every interior link touching it. */
  function withoutInterior(nodeId: number) {
    return (definition: ProjectedDefinition): ProjectedDefinition => {
      const nodes = definition.nodes as { id: unknown }[]
      return keepingLinks(
        {
          ...definition,
          nodes: nodes.filter((node) => String(node.id) !== String(nodeId)),
        },
        (link) =>
          String(link.origin_id) !== String(nodeId) &&
          String(link.target_id) !== String(nodeId),
      )
    }
  }

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26026#discussion_r5052198689
  it('removes an interior node and its link that a peer replacement of the definition drops, keeping the retained node', () => {
    const state = startFollower({ seedSource: true })
    expect(originInto(state, 7, 1)).toBe(toNodeId(8))

    deliverBatch(state, [replaceDefinition(state, withoutInterior(8))], 1)

    const ids = state.instance.subgraph.nodes.map((node) => String(node.id))
    expect(ids).toEqual(['7'])
    expect(originInto(state, 7, 1)).toBeNull()
    expect(originInto(state, 7, 0)).toBe(SUBGRAPH_INPUT_ID)
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26026#discussion_r5052198689
  it('removes an interior link a peer replacement drops between two nodes it keeps', () => {
    const state = startFollower({ seedSource: true })
    expect(originInto(state, 7, 1)).toBe(toNodeId(8))

    deliverBatch(
      state,
      [
        replaceDefinition(state, (definition) =>
          keepingLinks(definition, (link) => String(link.origin_id) !== '8'),
        ),
      ],
      1,
    )

    const ids = state.instance.subgraph.nodes.map((node) => String(node.id))
    expect(ids).toEqual(expect.arrayContaining(['7', '8']))
    expect(ids).toHaveLength(2)
    expect(originInto(state, 7, 1)).toBeNull()
    expect(originInto(state, 7, 0)).toBe(SUBGRAPH_INPUT_ID)
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26026#discussion_r5052198689
  it('removes a peer-added interior node and link a later replacement drops', () => {
    const state = startFollower()
    deliver(state, peerAdd(50, [0, 0]), 1)
    deliver(state, sinkAdd(52), 2)
    deliver(state, connectInterior(50, 52, 0, 61), 3)
    expect(originInto(state, 52, 0)).toBe(toNodeId(50))

    deliverBatch(state, [replaceDefinition(state, withoutInterior(50))], 4)

    const ids = state.instance.subgraph.nodes.map((node) => String(node.id))
    expect(ids).toHaveLength(2)
    expect(ids).toEqual(expect.arrayContaining(['7', '52']))
    expect(originInto(state, 52, 0)).toBeNull()
  })

  function isInputWire(link: InteriorLinkRecord) {
    return String(link.origin_id) === String(SUBGRAPH_INPUT_ID)
  }

  function servesLinks(state: ReturnType<typeof startFollower>) {
    return (state.instance.subgraph.asSerialisable().links ?? []).map(
      (link) => `${link.origin_id}:${link.origin_slot}->${link.target_id}`,
    )
  }

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26026#discussion_r5053290604
  it('removes a subgraph input wire that is the only link a peer replacement drops', () => {
    const state = startFollower({ seedSource: true })
    expect(originInto(state, 7, 0)).toBe(SUBGRAPH_INPUT_ID)

    deliverBatch(
      state,
      [
        replaceDefinition(state, (definition) =>
          keepingLinks(definition, (link) => !isInputWire(link)),
        ),
      ],
      1,
    )

    expect(originInto(state, 7, 0)).toBeNull()
    expect(originInto(state, 7, 1)).toBe(toNodeId(8))
    expect(state.instance.subgraph.inputs[0].linkIds).toEqual([])
    expect(servesLinks(state)).toEqual(['8:0->7'])
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26026#discussion_r5053290604
  it('removes a subgraph output wire a peer replacement drops, keeping its sibling link from the same output', () => {
    const state = startFollower({ seedOutput: true })
    const { subgraph } = state.instance
    expect(subgraph.outputs[0].linkIds).toHaveLength(1)

    deliverBatch(
      state,
      [
        replaceDefinition(state, (definition) =>
          keepingLinks(
            definition,
            (link) => String(link.target_id) !== String(SUBGRAPH_OUTPUT_ID),
          ),
        ),
      ],
      1,
    )

    expect(subgraph.outputs[0].linkIds).toEqual([])
    expect(
      [...subgraph.links.values()].some(
        (link) => link.target_id === SUBGRAPH_OUTPUT_ID,
      ),
    ).toBe(false)
    expect(originInto(state, 7, 1)).toBe(toNodeId(8))
    expect(originInto(state, 7, 0)).toBe(SUBGRAPH_INPUT_ID)
    expect(servesLinks(state)).toEqual(
      expect.arrayContaining(['-10:0->7', '8:0->7']),
    )
    expect(servesLinks(state)).toHaveLength(2)
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26026#discussion_r5053290604
  it('removes a dropped subgraph input wire whose document id a root link holds, keeping the root link and the sibling wire', () => {
    const state = startFollower()
    deliver(
      state,
      {
        op: 'connect',
        link_id: 2,
        from_node: 2,
        from_slot: 0,
        to_node: 1,
        to_slot: 0,
        link_type: 'NUMBER',
      },
      1,
    )
    forwardHostEdit(
      state,
      (definition) =>
        setDocLink(definition, {
          id: 2,
          origin_id: SUBGRAPH_INPUT_ID,
          origin_slot: 0,
          target_id: 7,
          target_slot: 1,
          type: 'NUMBER',
        }),
      2,
    )
    const isSecondWire = (link: InteriorLinkRecord) =>
      isInputWire(link) && link.target_slot === 1
    expect(originInto(state, 7, 1)).toBe(SUBGRAPH_INPUT_ID)
    expect(state.instance.subgraph.inputs[0].linkIds).toHaveLength(2)
    expect(state.graph.links.get(toLinkId(2))?.target_id).toBe(toNodeId(1))

    deliverBatch(
      state,
      [
        replaceDefinition(state, (definition) =>
          keepingLinks(definition, (link) => !isSecondWire(link)),
        ),
      ],
      3,
    )

    expect(originInto(state, 7, 1)).toBeNull()
    expect(originInto(state, 7, 0)).toBe(SUBGRAPH_INPUT_ID)
    expect(state.instance.subgraph.inputs[0].linkIds).toHaveLength(1)
    expect(state.graph.links.get(toLinkId(2))?.target_id).toBe(toNodeId(1))
  })
})

describe('FE-5428 pending interior widget edit', () => {
  const LOCAL = 42
  const STALE = 30
  const localEdit = (host = '1', value = LOCAL): GraphOperation => ({
    op: 'set_widget',
    node_id: 7,
    widget: 'value',
    value,
    path: [host, '7'],
    inner_widget: 'value',
  })
  const typeLocally = (
    state: ReturnType<typeof startFollower>,
    edit: GraphOperation,
  ) => {
    interiorOf(state).widgets!.find((w) => w.name === 'value')!.value = LOCAL
    state.instance.widgets[0].value = LOCAL
    state.adapter.noteLocalWrites([edit], 'workflow')
  }
  const echo = (
    state: ReturnType<typeof startFollower>,
    edit: GraphOperation,
  ) => {
    const vector = Y.encodeStateVector(state.hostDoc)
    const result = applyOps(state.hostDoc, [operation('own', 9, edit)], CATALOG)
    expect(result.outcomes).toEqual([{ op_id: 'own', outcome: 'applied' }])
    state.follower.applyRemoteUpdate(
      Y.encodeStateAsUpdate(state.hostDoc, vector),
    )
    state.adapter.discardPending('workflow')
  }

  it('keeps the promoted host widget with the held interior, pending and after the own echo', () => {
    const state = startFollower()
    const edit = localEdit()
    typeLocally(state, edit)

    deliver(state, localEdit('1', STALE), 1)
    expect(interiorWidgets(state)).toMatchObject({ value: LOCAL })
    expect(surfaceWidgets(state)).toEqual({ value: LOCAL })

    echo(state, edit)
    expect(interiorWidgets(state)).toMatchObject({ value: LOCAL })
    expect(surfaceWidgets(state)).toEqual({ value: LOCAL })

    deliver(state, localEdit('1', 37), 10)
    expect(interiorWidgets(state)).toMatchObject({ value: 37 })
    expect(surfaceWidgets(state)).toEqual({ value: 37 })
  })

  it('keeps holding after the host the edit was routed through is removed', () => {
    const state = startFollower({ secondHost: true })
    typeLocally(state, localEdit('1'))
    const second = state.graph.getNodeById(toNodeId(4)) as SubgraphNode

    deliver(state, { op: 'delete_node', node_id: 1, removed_links: [] }, 1)
    expect(state.graph.getNodeById(toNodeId(1))).toBeNull()
    forwardDefinitionEdit(state, 'value', STALE, 2)

    const interior = second.subgraph.nodes.find((n) => String(n.id) === '7')
    expect(interior?.widgets?.find((w) => w.name === 'value')?.value).toBe(
      LOCAL,
    )
  })

  it('puts the document value back when the host refuses an edit routed through a removed host', () => {
    const state = startFollower({ secondHost: true })
    const edit = localEdit('1')
    typeLocally(state, edit)
    const second = state.graph.getNodeById(toNodeId(4)) as SubgraphNode
    const value = () =>
      second.subgraph.nodes
        .find((n) => String(n.id) === '7')
        ?.widgets?.find((w) => w.name === 'value')?.value

    deliver(state, { op: 'delete_node', node_id: 1, removed_links: [] }, 1)
    forwardDefinitionEdit(state, 'value', STALE, 2)
    expect(value()).toBe(LOCAL)

    const refused = operation('own', 9, edit)
    state.adapter.settleLocalWrites({
      operations: [refused],
      workflowId: 'workflow',
    })
    state.adapter.revertRejected('workflow', [refused])
    expect(value()).toBe(STALE)
  })

  it('lets the definition value through once the hold settles against the document', () => {
    const state = startFollower({ secondHost: true })
    const edit = localEdit('4')
    typeLocally(state, edit)
    forwardDefinitionEdit(state, 'value', STALE, 1)
    expect(interiorWidgets(state)).toMatchObject({ value: LOCAL })
    forwardDefinitionEdit(state, 'value', LOCAL, 2)
    forwardDefinitionEdit(state, 'value', STALE, 3)
    expect(interiorWidgets(state)).toMatchObject({ value: STALE })
  })
})
