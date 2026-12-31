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
function workflow(
  colliding: readonly number[],
  { linked = false, chain = false }: { linked?: boolean; chain?: boolean } = {},
) {
  const graph = new LGraph()
  const subgraph = createTestSubgraph({ rootGraph: graph })
  graph.subgraphs.set(subgraph.id, subgraph)
  const prompts = (chain ? [0, 1, 2] : [0, 1]).map((index) => {
    const node = LiteGraph.createNode('prompt')!
    node.id = toNodeId(7 + index)
    node.pos = [100, 100 + index * 200]
    node.widgets![0].value = index + 1
    subgraph.add(node)
    return node
  })
  // Prompt 7 feeds prompt 8, so the link names both document nodes.
  if (chain) prompts[1].connect(0, prompts[2], 0)
  if (linked || chain) prompts[0].connect(0, prompts[1], 0)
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

function start(
  colliding: readonly number[] = [7, 8],
  options: { linked?: boolean; chain?: boolean } = {},
) {
  const graph = new LGraph()
  onTestFinished(enableSubgraphNodeCreation(graph))
  const seed = workflow(colliding, options)
  const hostDoc = mint(structuredClone(seed), CATALOG)
  const state = { graph, hostDoc, seed, ...connect(graph, hostDoc) }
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
  const op = peerOp(payload, version)
  expect(applyOps(state.hostDoc, [op], CATALOG).outcomes).toEqual([
    { op_id: op.op_id, outcome: 'applied' },
  ])
}

function setDocValue(
  state: Pick<State, 'hostDoc' | 'subgraph'>,
  nodeId: string,
  value: number,
) {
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
 * same position and with the same value. Returns prompt 42.
 */
function contentTwin(state: State): LGraphNode {
  const seed = byValue(state, 1)
  expect(String(seed.id)).toBe('7')
  state.subgraph.remove(seed)
  const own = LiteGraph.createNode('prompt')!
  own.id = toNodeId(42)
  own.pos = [...seed.pos]
  own.widgets![0].value = 1
  state.subgraph.add(own)
  return own
}

function peerOp(payload: GraphOperation, version: number): Op {
  return {
    op_id: `op-${version}`,
    actor: 'agent:peer',
    base_version: version,
    stamp: [version, 'agent:peer'],
    ...payload,
  }
}

/**
 * Offline, the user replaces unlinked seed 7 with their own prompt 42 at the
 * same position and with the same value; a fresh subscription then pairs
 * them on content alone. Returns the document id an op from 42 addresses.
 */
function outboundOfContentTwin(state: State) {
  const own = contentTwin(state)
  const fresh = connect(state.graph, state.hostDoc)
  expect(fresh.send()).toMatchObject({ applied: true })
  return outbound({ ...fresh, subgraph: state.subgraph }, own)
}

/**
 * Resets the lineage to `replacement` and delivers it as the replacement
 * frame. Returns the follower now bound to the workflow.
 */
function resetTo(state: State, replacement: Y.Doc): FollowerDoc {
  state.projection.replaceOnNextFrame('workflow')
  state.projection.unbind('workflow')
  const follower = new FollowerDoc()
  state.projection.bind('workflow', follower)
  const update = Y.encodeStateAsUpdate(replacement)
  follower.applyRemoteUpdate(update)
  expect(
    state.projection.applyFrame({ workflowId: 'workflow', seq: 1, update }),
  ).toMatchObject({ applied: true })
  return follower
}

/** Deletes the root sink whose id made LiteGraph renumber interior `id`. */
function removeCollidingRoot(state: State, id: number): void {
  const root = state.graph.getNodeById(toNodeId(id))
  expect(root?.type).toBe('sink')
  state.graph.remove(root!)
}

describe('outbound document id of a live interior', () => {
  it('refuses an offline replacement even when the original id still collides', () => {
    const state = start([8])
    state.subgraph.remove(byValue(state, 2))
    const own = LiteGraph.createNode('prompt')!
    own.id = toNodeId(42)
    own.pos = [900, 900]
    own.widgets![0].value = 99
    state.subgraph.add(own)
    state.graph.configure(structuredClone(state.graph.serialize()))
    const subgraph = state.graph.subgraphs.get(state.subgraph.id)!
    const fresh = connect(state.graph, state.hostDoc)
    expect(
      outbound({ ...fresh, subgraph }, subgraph.getNodeById(toNodeId(42))!),
    ).not.toBe('8')
  })

  it('addresses a restored interior under its new id after a deletion echo', () => {
    const state = start([8])
    const node = byValue(state, 2)
    const id = Number(node.id)
    expect(outbound(state, node)).toBe('8')
    state.subgraph.remove(node)
    apply(
      state,
      { op: 'delete_node', path: ['1'], node_id: 8, removed_links: [] },
      1,
    )
    function echo() {
      state.follower.applyRemoteUpdate(
        Y.encodeStateAsUpdate(state.hostDoc, state.follower.stateVector()),
      )
      state.projection.discardPending('workflow')
    }
    echo()
    state.subgraph.add(node)
    apply(state, peerPrompt(id, 2), 2)
    echo()
    expect(outbound(state, node)).toBe(String(id))
    setDocValue(state, String(id), 777)
    state.send()
    expect(node.widgets![0].value).toBe(777)
    const restoredId = outbound(state, node)
    state.subgraph.remove(node)
    apply(
      state,
      {
        op: 'delete_node',
        path: ['1'],
        node_id: Number(restoredId),
        removed_links: [],
      },
      3,
    )
    echo()
    expect(
      readSubgraphInteriorTypes(state.follower.doc)
        .get(state.subgraph.id)
        ?.has(String(id)),
    ).toBe(false)
  })

  it('forgets old pairings when the same root id loads a saved copy', () => {
    const state = start([8])
    const node = byValue(state, 2)
    expect(outbound(state, node)).toBe('8')
    const saved = state.graph.serialize()
    state.projection.unbind('workflow')
    state.graph.configure(structuredClone(saved))
    const subgraph = state.graph.subgraphs.get(state.subgraph.id)!
    const follower = new FollowerDoc()
    state.projection.bind('second', follower)
    const update = Y.encodeStateAsUpdate(
      mint(saved as unknown as WorkflowJSON, CATALOG),
    )
    follower.applyRemoteUpdate(update)
    state.projection.applyFrame({ workflowId: 'second', seq: 1, update })
    const restored = subgraph.getNodeById(node.id)!
    expect(
      outbound({ projection: state.projection, follower, subgraph }, restored),
    ).toBe(String(node.id))
  })

  it('keeps exact pairings for identical prompts built by a reset', () => {
    const state = start([])
    const replacement = mint(structuredClone(state.seed), CATALOG)
    applyOps(
      replacement,
      [peerOp(peerPrompt(50, 5), 1), peerOp(peerPrompt(51, 5), 2)],
      CATALOG,
    )
    const follower = resetTo(state, replacement)
    const first = state.subgraph.getNodeById(toNodeId(50))!
    expect(first.widgets![0].value).toBe(5)
    setDocValue({ ...state, hostDoc: replacement }, '50', 777)
    const update = Y.encodeStateAsUpdate(replacement, follower.stateVector())
    follower.applyRemoteUpdate(update)
    state.projection.applyFrame({ workflowId: 'workflow', seq: 2, update })
    expect(first.widgets![0].value).toBe(777)
    expect(state.subgraph.getNodeById(toNodeId(51))!.widgets![0].value).toBe(5)
  })

  function rejectBypass(extra?: number) {
    const state = start([8, 9], { chain: true })
    const source = byValue(state, 1)
    const middle = byValue(state, 2)
    const sink = byValue(state, 3)
    expect(Number(middle.id)).not.toBe(8)
    expect(Number(sink.id)).not.toBe(9)
    const bypass = source.connect(0, sink, 0)!
    state.subgraph.remove(middle)
    expect(sink.getInputNode(0)).toBe(source)
    if (extra) state.subgraph.remove(extra === 7 ? source : sink)
    const type = state.subgraph.id
    apply(
      state,
      {
        op: 'add_node',
        node_id: 50,
        class_type: type,
        pos: [600, 600],
        node: { id: 50, type, pos: [600, 600], inputs: [], outputs: [] },
      },
      1,
    )
    expect(state.send()).toMatchObject({ applied: true })
    const outcome = state.projection.revertRejected('workflow', [
      peerOp(
        {
          op: 'connect',
          path: ['1'],
          link_id: Number(bypass.id),
          from_node: 7,
          from_slot: 0,
          to_node: 9,
          to_slot: 0,
          link_type: 'NUMBER',
        },
        2,
      ),
      peerOp(
        { op: 'delete_node', path: ['1'], node_id: 8, removed_links: [] },
        3,
      ),
      ...(extra
        ? [
            peerOp(
              {
                op: 'delete_node',
                path: ['1'],
                node_id: extra,
                removed_links: [],
              },
              4,
            ),
          ]
        : []),
    ])
    expect(outcome).toMatchObject({ applied: true, failureCount: 0 })
    return { state, source, sink }
  }

  it.for([
    { extra: 7, live: 'sink', doc: '9' },
    { extra: 9, live: 'source', doc: '7' },
  ] as const)(
    'accepts a later edit to $live after a rejected adjacent deletion',
    ({ extra, live, doc }) => {
      const result = rejectBypass(extra)
      setDocValue(result.state, doc, 777)
      expect(result.state.send()).toMatchObject({
        applied: true,
        failureCount: 0,
      })
      expect(result[live].widgets![0].value).toBe(777)
    },
  )

  it('restores both wires after a peer instance invalidates a bypass and delete', () => {
    const { state, source, sink } = rejectBypass()
    const restored = byValue(state, 2)
    expect(sink.getInputNode(0)).toBe(restored)
    expect(restored.getInputNode(0)).toBe(source)
    setDocValue(state, '8', 777)
    expect(state.send()).toMatchObject({ applied: true })
    expect(restored.widgets![0].value).toBe(777)
  })

  it('restores the original feed after rejecting a connection to a renumbered input', () => {
    const state = start([8], { linked: true })
    const original = byValue(state, 1)
    const target = byValue(state, 2)
    apply(state, peerPrompt(50, 5), 1)
    state.send()
    const replacement = byValue(state, 5)
    const link = replacement.connect(0, target, 0)!
    expect(target.getInputNode(0)).toBe(replacement)
    state.projection.revertRejected('workflow', [
      peerOp(
        {
          op: 'connect',
          path: ['1'],
          link_id: Number(link.id),
          from_node: 50,
          from_slot: 0,
          to_node: 8,
          to_slot: 0,
          link_type: 'NUMBER',
        },
        2,
      ),
    ])
    expect(target.getInputNode(0)).toBe(original)
  })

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

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26050#discussion_r5054614678
  it('pairs again when the canvas root graph is configured with another workflow sharing the definition', () => {
    const state = start([])
    expect(String(byValue(state, 1).id)).toBe('7')
    // Switching workflows configures the same LGraph object. The second
    // workflow shares the definition and its node numbers, and a root sink
    // holds 7, so LiteGraph renumbers seed 7 there.
    const second = structuredClone(state.seed) as unknown as {
      id: string
      nodes: Record<string, unknown>[]
    }
    second.id = crypto.randomUUID()
    second.nodes.push({
      ...second.nodes[0],
      id: 7,
      type: 'sink',
      inputs: [],
      outputs: [],
    })
    const secondSeed = second as unknown as WorkflowJSON
    state.projection.unbind('workflow')
    state.graph.configure(structuredClone(secondSeed) as never)
    const subgraph = state.graph.subgraphs.get(state.subgraph.id)!
    const seed = subgraph.nodes.find((n) => n.widgets?.[0]?.value === 1)!
    expect(String(seed.id)).not.toBe('7')
    const follower = new FollowerDoc()
    state.projection.bind('second', follower)
    const update = Y.encodeStateAsUpdate(mint(secondSeed, CATALOG))
    follower.applyRemoteUpdate(update)
    expect(
      state.projection.applyFrame({ workflowId: 'second', seq: 1, update }),
    ).toMatchObject({ applied: true })
    expect(
      outbound({ projection: state.projection, follower, subgraph }, seed),
    ).toBe('7')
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

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26050#discussion_r5058253413
  describe('after a lineage reset to a document that keeps renumbered ids', () => {
    it.for([
      { value: 1, label: '' },
      { value: 70, label: ', with the seed edited' },
    ])(
      'keeps a link-proven pairing once the colliding root is deleted$label',
      ({ value }) => {
        const state = start([7], { linked: true })
        const seed = byValue(state, 1)
        expect(String(seed.id)).not.toBe('7')
        // The host re-mints the same workflow, so the replacement keeps the
        // document ids the canvas renumbered.
        const replacement = mint(structuredClone(state.seed), CATALOG)
        setDocValue({ ...state, hostDoc: replacement }, '7', value)
        const follower = resetTo(state, replacement)
        removeCollidingRoot(state, 7)
        expect(
          outbound(
            {
              projection: state.projection,
              follower,
              subgraph: state.subgraph,
            },
            seed,
          ),
        ).toBe('7')
      },
    )

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26050#discussion_r5058627620
    it('refuses a content-only pairing proven only by a link the reset frame built', () => {
      const state = start([])
      const own = contentTwin(state)
      const fresh = connect(state.graph, state.hostDoc)
      expect(fresh.send()).toMatchObject({ applied: true })
      // The replacement lineage adds prompt 50 and link 900 from document
      // node 7 to it. The canvas never held that link: the reset frame builds
      // it from 42, through the content-only pairing it must not then prove.
      const replacement = new Y.Doc()
      Y.applyUpdate(replacement, Y.encodeStateAsUpdate(state.hostDoc))
      const ops = [
        peerOp(peerPrompt(50, 5), 1),
        peerOp(
          {
            op: 'connect',
            path: ['1'],
            link_id: 900,
            from_node: 7,
            from_slot: 0,
            to_node: 50,
            to_slot: 0,
            link_type: 'NUMBER',
          },
          2,
        ),
      ]
      expect(
        applyOps(replacement, ops, CATALOG).outcomes.map((o) => o.outcome),
      ).toEqual(['applied', 'applied'])
      const follower = resetTo({ ...state, ...fresh }, replacement)
      expect(own.outputs[0].links ?? []).toHaveLength(1)
      expect(
        outbound(
          { projection: fresh.projection, follower, subgraph: state.subgraph },
          own,
        ),
      ).toBeUndefined()
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26050#discussion_r5058881455
    it('refuses a content-only pairing proven only by a link an earlier reset frame built', () => {
      const state = start([])
      const own = contentTwin(state)
      const fresh = connect(state.graph, state.hostDoc)
      expect(fresh.send()).toMatchObject({ applied: true })
      const replacement = new Y.Doc()
      Y.applyUpdate(replacement, Y.encodeStateAsUpdate(state.hostDoc))
      const ops = [
        peerOp(peerPrompt(50, 5), 1),
        peerOp(
          {
            op: 'connect',
            path: ['1'],
            link_id: 900,
            from_node: 7,
            from_slot: 0,
            to_node: 50,
            to_slot: 0,
            link_type: 'NUMBER',
          },
          2,
        ),
      ]
      expect(
        applyOps(replacement, ops, CATALOG).outcomes.map((o) => o.outcome),
      ).toEqual(['applied', 'applied'])
      // The first reset frame builds link 900 from 42 through the content-only
      // pairing. A second reset to the same lineage finds the canvas holding
      // it before that frame, but the link is still the pairing's own work.
      resetTo({ ...state, ...fresh }, replacement)
      expect(own.outputs[0].links ?? []).toHaveLength(1)
      const again = new Y.Doc()
      Y.applyUpdate(again, Y.encodeStateAsUpdate(replacement))
      const follower = resetTo({ ...state, ...fresh }, again)
      expect(
        outbound(
          { projection: fresh.projection, follower, subgraph: state.subgraph },
          own,
        ),
      ).toBeUndefined()
    })

    it('keeps a link-proven pairing across two resets once the colliding root is deleted', () => {
      const state = start([7], { linked: true })
      const seed = byValue(state, 1)
      expect(String(seed.id)).not.toBe('7')
      resetTo(state, mint(structuredClone(state.seed), CATALOG))
      const follower = resetTo(
        state,
        mint(structuredClone(state.seed), CATALOG),
      )
      removeCollidingRoot(state, 7)
      expect(
        outbound(
          { projection: state.projection, follower, subgraph: state.subgraph },
          seed,
        ),
      ).toBe('7')
    })

    it('still refuses a pairing no link proves once the colliding root is deleted', () => {
      const state = start([7])
      const seed = byValue(state, 1)
      const follower = resetTo(
        state,
        mint(structuredClone(state.seed), CATALOG),
      )
      removeCollidingRoot(state, 7)
      expect(
        outbound(
          { projection: state.projection, follower, subgraph: state.subgraph },
          seed,
        ),
      ).toBeUndefined()
    })
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26050#discussion_r5058253417
  describe('a content-only pairing on a fresh subscription', () => {
    /**
     * A fresh subscription pairs renumbered seed 7 with its live node on
     * matching position and widgets alone, then the colliding root is gone.
     */
    function contentPaired() {
      const state = start([7])
      const seed = byValue(state, 1)
      expect(String(seed.id)).not.toBe('7')
      const fresh = {
        ...connect(state.graph, state.hostDoc),
        subgraph: state.subgraph,
      }
      return { state, seed, fresh }
    }

    it('translates once a later document link the canvas already held proves it', () => {
      const { state, seed, fresh } = contentPaired()
      // The canvas joins the seed to prompt 8, and that link then reaches the
      // document under its live id.
      const kept = byValue(state, 2)
      const link = seed.connect(0, kept, 0)
      expect(link).toBeTruthy()
      apply(
        state,
        {
          op: 'connect',
          path: ['1'],
          link_id: Number(link!.id),
          from_node: 7,
          from_slot: 0,
          to_node: 8,
          to_slot: 0,
          link_type: 'NUMBER',
        },
        1,
      )
      expect(fresh.send()).toMatchObject({ applied: true })
      removeCollidingRoot(state, 7)
      expect(outbound(fresh, seed)).toBe('7')
    })

    it('stays refused when the only link is one this frame builds through the pairing', () => {
      const { state, seed, fresh } = contentPaired()
      apply(
        state,
        {
          op: 'connect',
          path: ['1'],
          link_id: 900,
          from_node: 7,
          from_slot: 0,
          to_node: 8,
          to_slot: 0,
          link_type: 'NUMBER',
        },
        1,
      )
      expect(fresh.send()).toMatchObject({ applied: true })
      expect(seed.outputs[0].links ?? []).toHaveLength(1)
      removeCollidingRoot(state, 7)
      expect(outbound(fresh, seed)).toBeUndefined()
    })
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
