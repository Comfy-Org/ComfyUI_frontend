// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26050
// The document id an outbound interior op addresses a live interior under.
// A renumbered interior translates to its document id only on evidence that
// LiteGraph renumbered it; a pairing that cannot name the node refuses.
import { applyOps, mint } from '@comfyorg/comfy-multi-player'
import type {
  Op,
  WidgetCatalog,
  WorkflowJSON,
} from '@comfyorg/comfy-multi-player'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { beforeEach, describe, expect, it, onTestFinished } from 'vitest'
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

import { AgentCrdtProjection } from './agentCrdtProjection'
import { readSubgraphInteriorTypes } from './agentSubgraphDefinitions'
import { FollowerDoc } from './followerDoc'
import type { GraphOperation } from './graphOperations'

class PromptNode extends LGraphNode {
  constructor() {
    super('prompt')
    this.addInput('clip', 'NUMBER')
    this.addOutput('out', 'NUMBER')
    this.addWidget('number', 'value', 0, () => {})
    this.serialize_widgets = true
  }
}

class SinkNode extends LGraphNode {
  constructor() {
    super('sink')
    this.addInput('in', 'NUMBER')
  }
}

beforeEach(() => {
  LiteGraph.registerNodeType('prompt', PromptNode)
  LiteGraph.registerNodeType('sink', SinkNode)
})

const CATALOG: WidgetCatalog = {
  types: {
    prompt: { widget_order: ['value'] },
    sink: { widget_order: [] },
  },
}

/**
 * A subgraph with interior prompts 7 and 8 under host 1. Root sinks hold
 * each id in `colliding`, so LiteGraph renumbers those interiors on load.
 */
function workflow(colliding: readonly number[]) {
  const graph = new LGraph()
  const subgraph = createTestSubgraph({ rootGraph: graph })
  graph.subgraphs.set(subgraph.id, subgraph)
  for (const index of [0, 1]) {
    const node = LiteGraph.createNode('prompt')!
    node.id = toNodeId(7 + index)
    node.pos = [100, 100 + index * 200]
    node.widgets![0].value = index + 1
    subgraph.add(node)
  }
  graph.add(createTestSubgraphNode(subgraph, { id: 1 }))
  const serialized = graph.serialize()
  for (const id of colliding)
    serialized.nodes.push({
      ...serialized.nodes[0],
      id,
      type: 'sink',
      inputs: [],
      outputs: [],
    })
  return serialized as unknown as WorkflowJSON
}

function start(colliding: readonly number[] = [7, 8]) {
  const graph = new LGraph()
  onTestFinished(enableSubgraphNodeCreation(graph))
  const hostDoc = mint(workflow(colliding), CATALOG)
  const state = { graph, hostDoc, ...connect(graph, hostDoc) }
  const instance = graph.getNodeById(toNodeId(1)) as SubgraphNode
  expect(instance).toBeInstanceOf(SubgraphNode)
  return { ...state, subgraph: instance.subgraph }
}

/** A projection and follower that meet `graph` and catch up on `hostDoc`. */
function connect(graph: LGraph, hostDoc: Y.Doc) {
  const follower = new FollowerDoc()
  const projection = new AgentCrdtProjection(() => graph)
  projection.bind('workflow', follower)
  let seq = 0
  const send = () => {
    const update = Y.encodeStateAsUpdate(hostDoc, follower.stateVector())
    follower.applyRemoteUpdate(update)
    seq += 1
    return projection.applyFrame({ workflowId: 'workflow', seq, update })
  }
  expect(send()).toMatchObject({ applied: true })
  return { follower, projection, send }
}

type State = ReturnType<typeof start>

function apply(state: State, payload: GraphOperation, version: number) {
  const op: Op = {
    op_id: `op-${version}`,
    actor: 'agent:peer',
    base_version: version,
    stamp: [version, 'agent:peer'],
    ...payload,
  }
  expect(applyOps(state.hostDoc, [op], CATALOG).outcomes).toEqual([
    { op_id: op.op_id, outcome: 'applied' },
  ])
}

function setDocValue(state: State, nodeId: string, value: number) {
  const definition = state.hostDoc
    .getMap('definitions')
    .get(state.subgraph.id) as Y.Map<unknown>
  const nodes = definition.get('nodes') as Y.Map<Y.Map<unknown>>
  ;(nodes.get(nodeId)!.get('widgets') as Y.Map<unknown>).set('value', value)
}

function byValue(state: State, value: number): LGraphNode {
  const node = state.subgraph.nodes.find((n) => n.widgets?.[0]?.value === value)
  expect(node, `node with value ${value}`).toBeDefined()
  return node!
}

function outbound(
  state: Pick<State, 'projection' | 'follower' | 'subgraph'>,
  node: LGraphNode,
) {
  return state.projection.outboundInteriorId(
    state.subgraph.id,
    String(node.id),
    node.type,
    readSubgraphInteriorTypes(state.follower.doc).get(state.subgraph.id),
  )
}

function peerPrompt(id: number, value: number): GraphOperation {
  return {
    op: 'add_node',
    path: ['1'],
    node_id: id,
    class_type: 'prompt',
    pos: [600, 600],
    node: {
      id,
      type: 'prompt',
      pos: [600, 600],
      inputs: [{ name: 'clip', type: 'NUMBER', link: null }],
      outputs: [{ name: 'out', type: 'NUMBER', links: [] }],
      widgets_values: [value],
    },
  }
}

/**
 * Offline, the user replaces unlinked seed 7 with their own prompt 42 at the
 * same position and with the same value; a fresh subscription then pairs
 * them on content alone. Returns the document id an op from 42 addresses.
 */
function outboundOfContentTwin(state: State) {
  const seed = byValue(state, 1)
  expect(String(seed.id)).toBe('7')
  state.subgraph.remove(seed)
  const own = LiteGraph.createNode('prompt')!
  own.id = toNodeId(42)
  own.pos = [...seed.pos]
  own.widgets![0].value = 1
  state.subgraph.add(own)
  const fresh = connect(state.graph, state.hostDoc)
  expect(fresh.send()).toMatchObject({ applied: true })
  return outbound({ ...fresh, subgraph: state.subgraph }, own)
}

describe('outbound document id of a live interior', () => {
  it('addresses an interior LiteGraph renumbered under its document id', () => {
    const state = start([7])
    const seed = byValue(state, 1)
    expect(String(seed.id)).not.toBe('7')
    expect(outbound(state, seed)).toBe('7')
  })

  it('addresses an unrenumbered interior under its live id', () => {
    const state = start([7])
    const kept = byValue(state, 2)
    expect(String(kept.id)).toBe('8')
    expect(outbound(state, kept)).toBe('8')
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26050#discussion_r5057294258
  it('refuses a pairing no collision or link evidence explains', () => {
    const state = start([])
    const seed = byValue(state, 1)
    expect(String(seed.id)).toBe('7')
    // Offline, the user replaces seed 7 with their own prompt 42.
    state.subgraph.remove(seed)
    const own = LiteGraph.createNode('prompt')!
    own.id = toNodeId(42)
    own.pos = [900, 900]
    own.widgets![0].value = 99
    state.subgraph.add(own)
    const fresh = connect(state.graph, state.hostDoc)
    setDocValue(state, '8', 80)
    expect(fresh.send()).toMatchObject({ applied: true })
    expect(outbound({ ...fresh, subgraph: state.subgraph }, own)).not.toBe('7')
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26050#discussion_r5057854996
  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26050#discussion_r5057879856
  it('refuses a replacement whose content matches the seed', () => {
    const state = start([])
    expect(String(byValue(state, 2).id)).toBe('8')
    expect(outboundOfContentTwin(state)).not.toBe('7')
  })

  it('refuses a content-matching replacement with no same-type rival left', () => {
    const state = start([])
    // A peer deletes prompt 8, so no same-type interior is left to make the
    // pairing ambiguous.
    apply(
      state,
      { op: 'delete_node', path: ['1'], node_id: 8, removed_links: [] },
      1,
    )
    expect(state.send()).toMatchObject({ applied: true })
    expect(state.subgraph.getNodeById(toNodeId(8))).toBeNull()
    expect(outboundOfContentTwin(state)).not.toBe('7')
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26050#discussion_r5057294260
  it('refuses when a same-type document interior has no live counterpart', () => {
    const state = start([7])
    const seed = byValue(state, 1)
    // A peer adds prompt 50. The follower holds it, but the canvas has not
    // built it, so no recorded pairing or live node says where it is.
    apply(state, peerPrompt(50, 5), 1)
    state.follower.applyRemoteUpdate(
      Y.encodeStateAsUpdate(state.hostDoc, state.follower.stateVector()),
    )
    expect(state.subgraph.getNodeById(toNodeId(50))).toBeNull()
    expect(outbound(state, seed)).toBeUndefined()
  })

  it('still addresses a renumbered interior beside an echoed same-type add', () => {
    const state = start([7])
    const seed = byValue(state, 1)
    apply(state, peerPrompt(50, 5), 1)
    expect(state.send()).toMatchObject({ applied: true })
    expect(String(byValue(state, 5).id)).toBe('50')
    expect(outbound(state, seed)).toBe('7')
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26050#discussion_r5057294252
  it('rebuilds the pairing against the replacement lineage after a reset', () => {
    const state = start([7])
    const seed = byValue(state, 1)
    const liveId = Number(seed.id)
    // The reset lineage is minted from the canvas the user sees, so the
    // renumbered seed is document node `liveId` in it.
    const canvas = state.graph.serialize() as unknown as WorkflowJSON
    const replacement = mint(canvas, CATALOG)
    state.projection.replaceOnNextFrame('workflow')
    state.projection.unbind('workflow')
    const follower = new FollowerDoc()
    state.projection.bind('workflow', follower)
    const update = Y.encodeStateAsUpdate(replacement)
    follower.applyRemoteUpdate(update)
    expect(
      state.projection.applyFrame({ workflowId: 'workflow', seq: 1, update }),
    ).toMatchObject({ applied: true })
    expect(
      outbound(
        { projection: state.projection, follower, subgraph: state.subgraph },
        seed,
      ),
    ).toBe(String(liveId))
  })
})

describe('local hold of a renumbered interior widget write', () => {
  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26050#discussion_r5057294253
  it('keeps the local value through a conflicting frame until its echo', () => {
    const state = start()
    const seed = byValue(state, 1)
    seed.widgets![0].value = 42
    state.projection.noteLocalWrites(
      [
        {
          op: 'set_widget',
          node_id: '7',
          path: ['1', '7'],
          widget: 'value',
          inner_widget: 'value',
          value: 42,
        },
      ],
      'workflow',
    )
    setDocValue(state, '7', 30)
    expect(state.send()).toMatchObject({ applied: true })
    expect(seed.widgets![0].value).toBe(42)
    setDocValue(state, '7', 42)
    expect(state.send()).toMatchObject({ applied: true })
    setDocValue(state, '7', 50)
    expect(state.send()).toMatchObject({ applied: true })
    expect(seed.widgets![0].value).toBe(50)
  })
})
