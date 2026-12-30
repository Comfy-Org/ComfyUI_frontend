// https://github.com/Comfy-Org/ComfyUI_frontend/pull/25905#discussion_r5026302160
// https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924#discussion_r5027057994
// Pairing a document interior node with a live one needs evidence beyond a
// matching count and array position.
import { applyOps, mint } from '@comfyorg/comfy-multi-player'
import type {
  Op,
  WidgetCatalog,
  WorkflowJSON,
} from '@comfyorg/comfy-multi-player'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
} from 'vitest'
import * as Y from 'yjs'

import {
  LGraph,
  LGraphNode,
  LiteGraph,
  SubgraphNode,
} from '@/lib/litegraph/src/litegraph'
import type { Subgraph } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
  enableSubgraphNodeCreation,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { reorderSubgraphOutputs } from '@/lib/litegraph/src/subgraph/subgraphUtils'

import { AgentCrdtProjection } from './agentCrdtProjection'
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

class PreviewNode extends LGraphNode {
  constructor() {
    super('preview')
    this.addInput('in', 'NUMBER')
    const widget = this.addWidget(
      'number',
      '$$canvas-image-preview',
      0,
      () => {},
    )
    widget.serialize = false
  }
}

beforeEach(() => {
  LiteGraph.registerNodeType('preview', PreviewNode)
  LiteGraph.registerNodeType('prompt', PromptNode)
  LiteGraph.registerNodeType('sink', SinkNode)
})

const CATALOG: WidgetCatalog = {
  types: {
    prompt: { widget_order: ['value'] },
    sink: { widget_order: [] },
    preview: { widget_order: [] },
  },
}

/** A subgraph whose interior ids 7 and 8 collide with root nodes. */
function workflow(
  types: [string, string] = ['prompt', 'prompt'],
  seedOutputs: readonly string[] = [],
  clash = true,
) {
  const graph = new LGraph()
  const subgraph = createTestSubgraph({
    rootGraph: graph,
    ...(seedOutputs.length
      ? { outputs: seedOutputs.map((name) => ({ name, type: 'NUMBER' })) }
      : {}),
  })
  graph.subgraphs.set(subgraph.id, subgraph)
  for (const [index, type] of types.entries()) {
    const node = LiteGraph.createNode(type)!
    node.id = toNodeId(7 + index)
    node.pos = [100, 100 + index * 200]
    if (node.widgets?.[0]) node.widgets[0].value = index + 1
    subgraph.add(node)
  }
  if (seedOutputs.length) {
    const seed = subgraph.getNodeById(toNodeId(7))!
    subgraph.outputs[0].connect(seed.outputs[0], seed)
  }
  graph.add(createTestSubgraphNode(subgraph, { id: 1 }))
  const serialized = graph.serialize()
  for (const id of clash ? [7, 8] : [])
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
  types?: [string, string],
  seedOutputs?: readonly string[],
  clash = true,
) {
  const graph = new LGraph()
  onTestFinished(enableSubgraphNodeCreation(graph))
  const hostDoc = mint(workflow(types, seedOutputs, clash), CATALOG)
  const follower = new FollowerDoc()
  const projection = new AgentCrdtProjection(() => graph)
  projection.bind('workflow', follower)
  const update = Y.encodeStateAsUpdate(hostDoc)
  follower.applyRemoteUpdate(update)
  expect(
    projection.applyFrame({ workflowId: 'workflow', seq: 1, update }),
  ).toMatchObject({ applied: true })
  const instance = graph.getNodeById(toNodeId(1)) as SubgraphNode
  expect(instance).toBeInstanceOf(SubgraphNode)
  const subgraph = instance.subgraph
  // Both interiors were remapped away from the colliding root ids.
  const ids = subgraph.nodes.map((n) => String(n.id))
  expect(clash ? ids : []).not.toContain('7')
  return { graph, hostDoc, subgraph, projection, follower }
}

type State = ReturnType<typeof start>

/** A fresh tab: a new projection and follower meet the existing canvas. */
function reopen(state: State) {
  const follower = new FollowerDoc()
  const projection = new AgentCrdtProjection(() => state.graph)
  projection.bind('workflow', follower)
  let seq = 0
  const send = () => {
    const update = Y.encodeStateAsUpdate(state.hostDoc, follower.stateVector())
    follower.applyRemoteUpdate(update)
    seq += 1
    expect(
      projection.applyFrame({ workflowId: 'workflow', seq, update }),
    ).toMatchObject({ applied: true })
  }
  send()
  return send
}

function definition(state: State): Y.Map<unknown> {
  const value = state.hostDoc
    .getMap('definitions')
    .get(state.subgraph.id) as Y.Map<unknown>
  expect(value).toBeInstanceOf(Y.Map)
  return value
}

function interiorNodes(state: State): Y.Map<Y.Map<unknown>> {
  return definition(state).get('nodes') as Y.Map<Y.Map<unknown>>
}

function setDocValue(state: State, nodeId: string, value: number) {
  const widgets = interiorNodes(state)
    .get(nodeId)!
    .get('widgets') as Y.Map<unknown>
  widgets.set('value', value)
}

function stamp(state: State, ...nodeIds: string[]) {
  const stamps = state.hostDoc.getMap('__stamps')
  for (const nodeId of nodeIds)
    stamps.set(
      JSON.stringify(['interior_node_order', state.subgraph.id, nodeId]),
      [2, 'peer', `undo-${nodeId}`],
    )
}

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

/** A peer prompt addition; peer additions keep their ids on load. */
function promptAdd(
  id: number,
  value: number,
  pos: [number, number],
): GraphOperation {
  return {
    op: 'add_node',
    path: ['1'],
    node_id: id,
    class_type: 'prompt',
    pos,
    node: {
      id,
      type: 'prompt',
      pos,
      inputs: [{ name: 'clip', type: 'NUMBER', link: null }],
      outputs: [{ name: 'out', type: 'NUMBER', links: [] }],
      widgets_values: [value],
    },
  }
}

function values(state: State): number[] {
  return state.subgraph.nodes
    .filter((n) => n.type === 'prompt')
    .map((n) => Number(n.widgets?.[0]?.value))
    .sort((a, b) => a - b)
}

function byValue(state: State, value: number): LGraphNode {
  const node = state.subgraph.nodes.find((n) => n.widgets?.[0]?.value === value)
  expect(node, `node with value ${value}`).toBeDefined()
  return node!
}

/** Undo re-appends a node at the end of the live node list. */
function undoReorder(state: State) {
  const first = state.subgraph.nodes[0]
  const id = first.id
  state.subgraph.remove(first)
  first.id = id
  state.subgraph.add(first)
  expect(state.subgraph.nodes.at(-1)).toBe(first)
}

describe('subgraph interior identity on reopen', () => {
  it('leaves tied prompts alone while applying an independent peer edit', () => {
    const state = start()
    const first = byValue(state, 1)
    const second = byValue(state, 2)
    second.pos = [...first.pos]
    second.widgets![0].value = 1
    setDocValue(state, '8', 1)
    apply(
      state,
      {
        op: 'add_node',
        path: ['1'],
        node_id: 50,
        class_type: 'prompt',
        pos: [600, 600],
        node: {
          id: 50,
          type: 'prompt',
          pos: [600, 600],
          inputs: [],
          outputs: [],
          widgets_values: [5],
        },
      },
      1,
    )
    const send = reopen(state)
    setDocValue(state, '7', 70)
    setDocValue(state, '8', 80)
    setDocValue(state, '50', 55)
    send()
    expect(values(state)).toEqual([1, 1, 55])
  })

  it.for([
    { label: '', restored: [] },
    { label: ' with restore stamps', restored: ['7', '8'] },
  ])(
    'keeps edits on the intended same-type node after an undo reorders them$label',
    ({ restored }) => {
      const state = start()
      const first = byValue(state, 1)
      const second = byValue(state, 2)
      undoReorder(state)
      stamp(state, ...restored)
      const send = reopen(state)
      setDocValue(state, '7', 70)
      send()
      setDocValue(state, '8', 80)
      send()
      expect(first.widgets?.[0]?.value).toBe(70)
      expect(second.widgets?.[0]?.value).toBe(80)
      expect(state.subgraph.nodes).toHaveLength(2)
    },
  )

  it('builds a peer replacement of the same type instead of adopting the stale node', () => {
    const state = start()
    const stale = byValue(state, 1)
    apply(
      state,
      { op: 'delete_node', path: ['1'], node_id: 7, removed_links: [] },
      1,
    )
    apply(
      state,
      {
        op: 'add_node',
        path: ['1'],
        node_id: 50,
        class_type: 'prompt',
        pos: [600, 600],
        node: {
          id: 50,
          type: 'prompt',
          pos: [600, 600],
          inputs: [{ name: 'clip', type: 'NUMBER', link: null }],
          outputs: [{ name: 'out', type: 'NUMBER', links: [] }],
          widgets_values: [5],
        },
      },
      2,
    )
    const send = reopen(state)
    // The replacement is a new node with its own value and position.
    const replacement = byValue(state, 5)
    expect(replacement).not.toBe(stale)
    expect([...replacement.pos]).toEqual([600, 600])
    // A later edit to the replacement does not reach the stale node.
    setDocValue(state, '50', 55)
    send()
    expect(replacement.widgets?.[0]?.value).toBe(55)
    expect(stale.widgets?.[0]?.value).toBe(1)
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079#discussion_r5059230612
  // Naming a held deletion before the frame must not pair the definition for
  // it: the reopen's own pairing knows a renumbered node is still held.
  it('keeps a renumbered prompt single on reopen while a restored deletion is held', () => {
    const state = start()
    apply(
      state,
      {
        op: 'add_node',
        path: ['1'],
        node_id: 60,
        class_type: 'prompt',
        pos: [600, 600],
        node: {
          id: 60,
          type: 'prompt',
          pos: [600, 600],
          inputs: [{ name: 'clip', type: 'NUMBER', link: null }],
          outputs: [{ name: 'out', type: 'NUMBER', links: [] }],
          widgets_values: [6],
        },
      },
      1,
    )
    reopen(state)
    expect(values(state)).toEqual([1, 2, 6])
    // This tab deletes the added prompt; the host never receives it.
    state.subgraph.remove(byValue(state, 6))
    // An undo stamped the renumbered first prompt, and a peer then moved and
    // edited it: no content still matches, only its renumbered id does.
    stamp(state, '7')
    setDocValue(state, '7', 70)
    interiorNodes(state).get('7')!.set('pos', [900, 900])

    const follower = new FollowerDoc()
    let activeGraph = state.graph
    const projection = new AgentCrdtProjection(() => activeGraph)
    projection.bind('workflow', follower)
    const deletes: Op[] = [
      {
        op: 'delete_node',
        path: ['1'],
        node_id: 60,
        removed_links: [],
        op_id: 'restored-delete',
        actor: 'human:anonymous:tab',
        base_version: 2,
        stamp: [2, 'human:anonymous:tab'],
      },
    ]
    projection.holdRestoredDeletes(deletes, 'workflow')
    const update = Y.encodeStateAsUpdate(state.hostDoc)
    follower.applyRemoteUpdate(update)
    expect(
      projection.applyFrame({ workflowId: 'workflow', seq: 1, update }),
    ).toMatchObject({ applied: true })

    // The renumbered prompt takes the edit instead of being built again, and
    // the held deletion stays off the canvas.
    expect(values(state)).toEqual([2, 70])

    // A refusal belongs to this workflow's sequence. Neither a newer
    // foreground document nor stale catch-up can restore the prompt early.
    projection.liftRestoredDeletes('workflow', deletes, 3)
    const copy = start()
    activeGraph = copy.graph
    const other = new FollowerDoc()
    projection.bind('other', other)
    const baseline = Y.encodeStateAsUpdate(copy.hostDoc)
    other.applyRemoteUpdate(baseline)
    expect(
      projection.applyFrame({ workflowId: 'other', seq: 40, update: baseline }),
    ).toMatchObject({ applied: true })
    projection.rebuildLiftedDeletes('other', 40)
    expect(values(copy)).toEqual([1, 2])
    activeGraph = state.graph
    projection.rebuildLiftedDeletes('workflow', 2)
    expect(values(state)).toEqual([2, 70])
    projection.rebuildLiftedDeletes('workflow', 3)
    expect(values(state)).toEqual([2, 6, 70])
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079#discussion_r5062437829
  it('rebuilds a refused deletion without replacing a newer local connection into its target', () => {
    const state = start()
    const prompt = (id: number, value: number, y: number): GraphOperation => ({
      op: 'add_node',
      path: ['1'],
      node_id: id,
      class_type: 'prompt',
      pos: [600, y],
      node: {
        id,
        type: 'prompt',
        pos: [600, y],
        inputs: [{ name: 'clip', type: 'NUMBER', link: null }],
        outputs: [{ name: 'out', type: 'NUMBER', links: [] }],
        widgets_values: [value],
      },
    })
    // Peer additions keep their ids on load, so this tab can address them.
    apply(state, prompt(60, 6, 600), 1)
    apply(state, prompt(62, 9, 800), 2)
    apply(
      state,
      {
        op: 'add_node',
        path: ['1'],
        node_id: 61,
        class_type: 'sink',
        pos: [900, 600],
        node: {
          id: 61,
          type: 'sink',
          pos: [900, 600],
          inputs: [{ name: 'in', type: 'NUMBER', link: null }],
          outputs: [],
        },
      },
      3,
    )
    apply(
      state,
      {
        op: 'connect',
        path: ['1'],
        link_id: 50,
        from_node: 60,
        from_slot: 0,
        to_node: 61,
        to_slot: 0,
        link_type: 'NUMBER',
      },
      4,
    )
    reopen(state)
    const sink = state.subgraph.getNodeById(toNodeId(61))!
    const feeder = () => {
      const link = sink.inputs[0].link
      return link == null
        ? undefined
        : state.subgraph.links.get(link)?.origin_id
    }
    expect(feeder()).toBe(toNodeId(60))
    // This tab deletes prompt 6, then feeds the sink from prompt 9. The host
    // has received neither.
    state.subgraph.remove(byValue(state, 6))
    const local = byValue(state, 9).connect(0, sink, 0)!
    expect(feeder()).toBe(toNodeId(62))

    const follower = new FollowerDoc()
    const projection = new AgentCrdtProjection(() => state.graph)
    projection.bind('workflow', follower)
    const actor = 'human:anonymous:tab'
    const deletes: Op[] = [
      {
        op: 'delete_node',
        path: ['1'],
        node_id: 60,
        removed_links: [50],
        op_id: 'restored-delete',
        actor,
        base_version: 5,
        stamp: [5, actor],
      },
    ]
    const connect: Op = {
      op: 'connect',
      path: ['1'],
      link_id: Number(local.id),
      from_node: 62,
      from_slot: 0,
      to_node: 61,
      to_slot: 0,
      link_type: 'NUMBER',
      op_id: 'newer-connect',
      actor,
      base_version: 6,
      stamp: [6, actor],
    }
    projection.holdRestoredDeletes(deletes, 'workflow')
    const update = Y.encodeStateAsUpdate(state.hostDoc)
    follower.applyRemoteUpdate(update)
    expect(
      projection.applyFrame({ workflowId: 'workflow', seq: 4, update }),
    ).toMatchObject({ applied: true })
    expect(values(state)).toEqual([1, 2, 9])

    // The host refuses the deletion while the newer connection is still out.
    projection.liftRestoredDeletes('workflow', deletes, 4)
    projection.rebuildLiftedDeletes('workflow', 4, [connect])
    expect(values(state)).toEqual([1, 2, 6, 9])
    expect(feeder()).toBe(toNodeId(62))
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079#discussion_r5083871391
  describe('a refused deletion of a seed wired to a subgraph output', () => {
    const setup = (
      outputs: readonly string[] = ['out'],
      afterDelete?: (subgraph: Subgraph) => void,
    ) => {
      const state = start(undefined, outputs)
      const outputLinks = () => state.subgraph.outputs[0].linkIds
      const seed = byValue(state, 1)
      expect(outputLinks()).toHaveLength(1)
      reopen(state)
      state.subgraph.remove(seed)
      expect(outputLinks()).toHaveLength(0)
      afterDelete?.(state.subgraph)
      const follower = new FollowerDoc()
      const projection = new AgentCrdtProjection(() => state.graph)
      projection.bind('workflow', follower)
      const actor = 'human:anonymous:tab'
      const deletes: Op[] = [
        {
          op: 'delete_node',
          path: ['1'],
          node_id: 7,
          removed_links: [],
          op_id: 'restored-delete',
          actor,
          base_version: 5,
          stamp: [5, actor],
        },
      ]
      projection.holdRestoredDeletes(deletes, 'workflow')
      const update = Y.encodeStateAsUpdate(state.hostDoc)
      follower.applyRemoteUpdate(update)
      projection.applyFrame({ workflowId: 'workflow', seq: 2, update })
      projection.liftRestoredDeletes('workflow', deletes, 2)
      return { state, projection, outputLinks }
    }

    it('rebuilds the seed with its output link', () => {
      const { state, projection, outputLinks } = setup()
      projection.rebuildLiftedDeletes('workflow', 2)
      expect(values(state)).toEqual([1, 2])
      const link = state.subgraph.links.get(outputLinks()[0])
      expect(link?.origin_id).toBe(byValue(state, 1).id)
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079#pullrequestreview-6543670378
    const feeders = (subgraph: Subgraph) =>
      subgraph.outputs.map((output) => ({
        name: output.name,
        origins: output.linkIds.map((id) => subgraph.links.get(id)?.origin_id),
      }))

    it('reconnects the chosen output after the outputs are reordered', () => {
      const { state, projection } = setup(['chosen', 'spare'], (subgraph) =>
        expect(reorderSubgraphOutputs(subgraph, [1, 0])).toBe(true),
      )
      projection.rebuildLiftedDeletes('workflow', 2)
      expect(values(state)).toEqual([1, 2])
      expect(feeders(state.subgraph)).toEqual([
        { name: 'spare', origins: [] },
        { name: 'chosen', origins: [byValue(state, 1).id] },
      ])
    })

    it('leaves the outputs disconnected after the chosen output is removed', () => {
      const { state, projection } = setup(['chosen', 'spare'], (subgraph) =>
        subgraph.removeOutput(subgraph.outputs[0]),
      )
      projection.rebuildLiftedDeletes('workflow', 2)
      expect(values(state)).toEqual([1, 2])
      expect(feeders(state.subgraph)).toEqual([{ name: 'spare', origins: [] }])
    })

    it('leaves a newer connection on the output alone', () => {
      const { state, projection, outputLinks } = setup()
      const newer = byValue(state, 2)
      state.subgraph.outputs[0].connect(newer.outputs[0], newer)
      projection.rebuildLiftedDeletes('workflow', 2)
      expect(values(state)).toEqual([1, 2])
      expect(state.subgraph.links.get(outputLinks()[0])?.origin_id).toBe(
        newer.id,
      )
    })
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079#pullrequestreview-6512879066
  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079#discussion_r5059230612
  // The mayHideRemoval half: naming a held deletion before the frame must not
  // pair the definition on plain evidence, or a same-content peer replacement
  // of a deleted renumbered seed is absorbed into that stale seed.
  it.for([
    { variant: 'unstamped', stamped: [] },
    { variant: 'with a stamped seed', stamped: ['8'] },
  ])(
    'builds a peer replacement of a deleted renumbered seed while a restored deletion is held, then rebuilds the refused deletion ($variant)',
    ({ stamped }) => {
      const state = start()
      apply(state, promptAdd(60, 6, [600, 600]), 1)
      reopen(state)
      expect(values(state)).toEqual([1, 2, 6])
      const seed = byValue(state, 1)
      const sibling = byValue(state, 2)
      // This tab deletes prompt 6; the host never receives it.
      state.subgraph.remove(byValue(state, 6))
      stamp(state, ...stamped)

      // A fresh tab restores the follower document and the unjudged deletion.
      const follower = new FollowerDoc()
      follower.applyRemoteUpdate(Y.encodeStateAsUpdate(state.hostDoc))
      const projection = new AgentCrdtProjection(() => state.graph)
      projection.bind('workflow', follower)
      const actor = 'human:anonymous:tab'
      const deletes: Op[] = [
        {
          op: 'delete_node',
          path: ['1'],
          node_id: 60,
          removed_links: [],
          op_id: 'restored-delete',
          actor,
          base_version: 2,
          stamp: [2, actor],
        },
      ]
      projection.holdRestoredDeletes(deletes, 'workflow')
      let seq = 1
      const send = () => {
        const update = Y.encodeStateAsUpdate(
          state.hostDoc,
          follower.stateVector(),
        )
        follower.applyRemoteUpdate(update)
        seq += 1
        expect(
          projection.applyFrame({ workflowId: 'workflow', seq, update }),
        ).toMatchObject({ applied: true })
      }

      // A peer deletes the renumbered seed and adds a same-content prompt in
      // its place, delivered as one frame while the deletion is held.
      apply(
        state,
        { op: 'delete_node', path: ['1'], node_id: 7, removed_links: [] },
        2,
      )
      apply(state, promptAdd(51, 1, [100, 100]), 3)
      send()
      const replacement = state.subgraph.getNodeById(toNodeId(51))
      assert.exists(replacement, 'peer replacement built')
      expect(replacement).not.toBe(seed)
      // The held deletion stays off the canvas.
      expect(state.subgraph.getNodeById(toNodeId(60))).toBeNull()

      // A later peer edit reaches the replacement, not the stale seed.
      setDocValue(state, '51', 55)
      send()
      expect(replacement.widgets?.[0]?.value).toBe(55)
      expect(seed.widgets?.[0]?.value).toBe(1)
      expect(sibling.widgets?.[0]?.value).toBe(2)

      // The host refuses the resent batch: the hold lifts at its result and
      // the deleted prompt is built again once the document reaches it.
      projection.liftRestoredDeletes('workflow', deletes, seq + 1)
      projection.rebuildLiftedDeletes('workflow', seq)
      expect(state.subgraph.getNodeById(toNodeId(60))).toBeNull()
      projection.rebuildLiftedDeletes('workflow', seq + 1)
      const rebuilt = state.subgraph.getNodeById(toNodeId(60))
      expect(rebuilt?.widgets?.[0]?.value).toBe(6)
      // Rebuilding does not duplicate the replacement or revive the seed's
      // edits onto it.
      expect(
        state.subgraph.nodes.filter((n) => n.widgets?.[0]?.value === 55),
      ).toEqual([replacement])
      expect(replacement.widgets?.[0]?.value).toBe(55)
    },
  )

  it('pairs a restored seed and builds a new stamped node delivered together', () => {
    const state = start()
    const first = byValue(state, 1)
    stamp(state, '7')
    apply(
      state,
      {
        op: 'add_node',
        path: ['1'],
        node_id: 50,
        class_type: 'prompt',
        pos: [600, 600],
        node: {
          id: 50,
          type: 'prompt',
          pos: [600, 600],
          inputs: [{ name: 'clip', type: 'NUMBER', link: null }],
          outputs: [{ name: 'out', type: 'NUMBER', links: [] }],
          widgets_values: [5],
        },
      },
      1,
    )
    const send = reopen(state)
    expect(values(state)).toEqual([1, 2, 5])
    setDocValue(state, '7', 70)
    send()
    expect(first.widgets?.[0]?.value).toBe(70)
  })

  it('pairs a stamped widgetless node on position and type', () => {
    const state = start(['prompt', 'sink'])
    stamp(state, '8')
    reopen(state)
    const types = state.subgraph.nodes.map((n) => n.type)
    expect(types).toHaveLength(2)
    expect(types).toEqual(expect.arrayContaining(['prompt', 'sink']))
  })

  it('wires a link-only frame to nodes of the matching type', () => {
    const state = start(['prompt', 'sink'])
    undoReorder(state)
    const prompt = state.subgraph.nodes.find((n) => n.type === 'prompt')!
    const sink = state.subgraph.nodes.find((n) => n.type === 'sink')!
    // Delivered after the reopen: a link recovered in the reopen frame onto a
    // canvas that pairs one to one is kept as the user left it.
    const send = reopen(state)
    apply(
      state,
      {
        op: 'connect',
        path: ['1'],
        link_id: 40,
        from_node: 7,
        from_slot: 0,
        to_node: 8,
        to_slot: 0,
        link_type: 'NUMBER',
      },
      1,
    )
    send()
    const links = [...state.subgraph.links.values()].filter(
      (l) => Number(l.origin_id) >= 0,
    )
    expect(links.map((l) => [l.origin_id, l.target_id])).toEqual([
      [prompt.id, sink.id],
    ])
  })
  it('keeps one remapped stamped widgetless node on reopen and wires edits to it', () => {
    const state = start(['prompt', 'sink'])
    const prompt = state.subgraph.nodes.find((n) => n.type === 'prompt')!
    const sink = state.subgraph.nodes.find((n) => n.type === 'sink')!
    stamp(state, '8')
    const send = reopen(state)
    expect(state.subgraph.nodes).toHaveLength(2)
    apply(
      state,
      {
        op: 'connect',
        path: ['1'],
        link_id: 40,
        from_node: 7,
        from_slot: 0,
        to_node: 8,
        to_slot: 0,
        link_type: 'NUMBER',
      },
      1,
    )
    send()
    expect(state.subgraph.nodes).toHaveLength(2)
    const links = [...state.subgraph.links.values()].filter(
      (l) => Number(l.origin_id) >= 0,
    )
    expect(links.map((l) => [l.origin_id, l.target_id])).toEqual([
      [prompt.id, sink.id],
    ])
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924#discussion_r5057288716
  it('keeps a renumbered stamped widgetless node after the colliding root node is deleted', () => {
    const state = start(['prompt', 'sink'])
    const sink = state.subgraph.nodes.find((n) => n.type === 'sink')!
    stamp(state, '8')
    apply(state, { op: 'delete_node', node_id: 8, removed_links: [] }, 1)
    state.graph.remove(state.graph.getNodeById(toNodeId(8))!)
    reopen(state)
    const sinks = state.subgraph.nodes.filter((n) => n.type === 'sink')
    expect(sinks).toEqual([sink])
  })

  it('keeps one stamped node whose only widget is not serialized on reopen', () => {
    const state = start(['prompt', 'preview'])
    stamp(state, '8')
    reopen(state)
    expect(state.subgraph.nodes).toHaveLength(2)
  })

  it('keeps each of two stamped widgetless peers on its own position', () => {
    const state = start(['sink', 'sink'])
    const [upper, lower] = [...state.subgraph.nodes].sort(
      (a, b) => a.pos[1] - b.pos[1],
    )
    undoReorder(state)
    stamp(state, '7', '8')
    reopen(state)
    expect(state.subgraph.nodes).toHaveLength(2)
    expect(state.subgraph.nodes).toContain(upper)
    expect(state.subgraph.nodes).toContain(lower)
  })

  it('keeps a renumbered seed when a peer adds a sink at its position', () => {
    const state = start(['prompt', 'sink'])
    const seed = state.subgraph.nodes.find((n) => n.type === 'sink')!
    apply(
      state,
      {
        op: 'add_node',
        path: ['1'],
        node_id: 50,
        class_type: 'sink',
        pos: [100, 300],
        node: {
          id: 50,
          type: 'sink',
          pos: [100, 300],
          inputs: [{ name: 'in', type: 'NUMBER', link: null }],
          outputs: [],
        },
      },
      1,
    )
    reopen(state)
    const sinks = state.subgraph.nodes.filter((n) => n.type === 'sink')
    expect(sinks).toHaveLength(2)
    expect(sinks).toContain(seed)
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924#discussion_r5057807002
  it('keeps a renumbered seed and a stamped peer sink at its position apart after the colliding root node is deleted', () => {
    const state = start(['prompt', 'sink'])
    const prompt = state.subgraph.nodes.find((n) => n.type === 'prompt')!
    const seed = state.subgraph.nodes.find((n) => n.type === 'sink')!
    apply(state, { op: 'delete_node', node_id: 8, removed_links: [] }, 1)
    state.graph.remove(state.graph.getNodeById(toNodeId(8))!)
    apply(
      state,
      {
        op: 'add_node',
        path: ['1'],
        node_id: 50,
        class_type: 'sink',
        pos: [...seed.pos],
        node: {
          id: 50,
          type: 'sink',
          pos: [...seed.pos],
          inputs: [{ name: 'in', type: 'NUMBER', link: null }],
          outputs: [],
        },
      },
      2,
    )
    const send = reopen(state)
    const sinks = state.subgraph.nodes.filter((n) => n.type === 'sink')
    expect(sinks).toHaveLength(2)
    expect(sinks).toContain(seed)
    apply(
      state,
      {
        op: 'connect',
        path: ['1'],
        link_id: 40,
        from_node: 7,
        from_slot: 0,
        to_node: 8,
        to_slot: 0,
        link_type: 'NUMBER',
      },
      3,
    )
    send()
    const links = [...state.subgraph.links.values()].filter(
      (l) => Number(l.origin_id) >= 0,
    )
    expect(links.map((l) => [l.origin_id, l.target_id])).toEqual([
      [prompt.id, seed.id],
    ])
  })

  it('builds a widgetless peer replacement elsewhere instead of adopting the stale node', () => {
    const state = start(['prompt', 'sink'])
    const stale = state.subgraph.nodes.find((n) => n.type === 'sink')!
    apply(
      state,
      { op: 'delete_node', path: ['1'], node_id: 8, removed_links: [] },
      1,
    )
    apply(
      state,
      {
        op: 'add_node',
        path: ['1'],
        node_id: 50,
        class_type: 'sink',
        pos: [600, 600],
        node: {
          id: 50,
          type: 'sink',
          pos: [600, 600],
          inputs: [{ name: 'in', type: 'NUMBER', link: null }],
          outputs: [],
        },
      },
      2,
    )
    reopen(state)
    const sinks = state.subgraph.nodes.filter((n) => n.type === 'sink')
    const replacement = sinks.find((n) => n !== stale)
    expect(replacement, 'replacement sink').toBeDefined()
    expect([...replacement!.pos]).toEqual([600, 600])
  })

  it('builds a widgetless peer replacement at the stale node position instead of adopting it', () => {
    const state = start(['prompt', 'sink'])
    const stale = state.subgraph.nodes.find((n) => n.type === 'sink')!
    apply(
      state,
      { op: 'delete_node', path: ['1'], node_id: 8, removed_links: [] },
      1,
    )
    apply(
      state,
      {
        op: 'add_node',
        path: ['1'],
        node_id: 50,
        class_type: 'sink',
        pos: [...stale.pos],
        node: {
          id: 50,
          type: 'sink',
          pos: [...stale.pos],
          inputs: [{ name: 'in', type: 'NUMBER', link: null }],
          outputs: [],
        },
      },
      2,
    )
    reopen(state)
    const sinks = state.subgraph.nodes.filter((n) => n.type === 'sink')
    expect(
      sinks.some((n) => n !== stale),
      'replacement sink',
    ).toBe(true)
  })

  it('does not adopt a stale node with widgets on position alone', () => {
    const state = start(['prompt', 'sink'])
    const stale = byValue(state, 1)
    apply(
      state,
      { op: 'delete_node', path: ['1'], node_id: 7, removed_links: [] },
      1,
    )
    apply(
      state,
      {
        op: 'add_node',
        path: ['1'],
        node_id: 50,
        class_type: 'prompt',
        pos: [100, 100],
        node: {
          id: 50,
          type: 'prompt',
          pos: [100, 100],
          inputs: [{ name: 'clip', type: 'NUMBER', link: null }],
          outputs: [{ name: 'out', type: 'NUMBER', links: [] }],
          widgets_values: [5],
        },
      },
      2,
    )
    const send = reopen(state)
    const replacement = byValue(state, 5)
    expect(replacement).not.toBe(stale)
    setDocValue(state, '50', 55)
    send()
    expect(replacement.widgets?.[0]?.value).toBe(55)
    expect(stale.widgets?.[0]?.value).toBe(1)
  })
})

describe('document id named for a deleted subgraph interior', () => {
  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079
  it('keeps its own id for a node that was moved and matches no content', () => {
    const state = start(['prompt', 'prompt'], undefined, false)
    stamp(state, '7', '8')
    const moved = byValue(state, 1)
    moved.pos = [900, 900]
    moved.widgets![0].value = 42
    const fresh = new AgentCrdtProjection(() => state.graph)
    fresh.bind('workflow', new FollowerDoc())
    expect(
      fresh.docInteriorIdOfLive(
        state.hostDoc,
        state.subgraph.id,
        String(moved.id),
        moved,
      ),
    ).toBe(String(moved.id))
  })

  it('keeps its own id for one of two identical nodes at one position', () => {
    const state = start(['prompt', 'prompt'], undefined, false)
    stamp(state, '7', '8')
    const [a, b] = state.subgraph.nodes
    b.pos = [...a.pos]
    b.widgets![0].value = a.widgets![0].value
    const fresh = new AgentCrdtProjection(() => state.graph)
    fresh.bind('workflow', new FollowerDoc())
    expect(
      fresh.docInteriorIdOfLive(
        state.hostDoc,
        state.subgraph.id,
        String(b.id),
        b,
      ),
    ).toBe(String(b.id))
  })

  it('forgets the pairing of a deleted renumbered interior once its echo is discarded', () => {
    const state = start()
    const first = byValue(state, 1)
    const liveId = String(first.id)
    state.subgraph.remove(first)
    apply(
      state,
      { op: 'delete_node', path: ['1'], node_id: 7, removed_links: [] },
      1,
    )
    state.follower.applyRemoteUpdate(
      Y.encodeStateAsUpdate(state.hostDoc, state.follower.stateVector()),
    )
    state.projection.discardPending('workflow')

    const readded = LiteGraph.createNode('prompt')!
    readded.id = first.id
    state.subgraph.add(readded)
    expect(
      state.projection.docInteriorIdOfLive(
        state.hostDoc,
        state.subgraph.id,
        liveId,
        readded,
      ),
    ).toBe(liveId)
  })

  it('refuses a pairing made on content alone, so a delete cannot name the other node', () => {
    const state = start(['sink', 'sink'])
    const [left, right] = [...state.subgraph.nodes].sort(
      (a, b) => a.pos[1] - b.pos[1],
    )
    const rightPos: [number, number] = [...right.pos]
    right.pos = [900, 900]
    left.pos = rightPos
    const send = reopen(state)
    send()
    const fresh = new AgentCrdtProjection(() => state.graph)
    const follower = new FollowerDoc()
    fresh.bind('workflow', follower)
    const update = Y.encodeStateAsUpdate(state.hostDoc)
    follower.applyRemoteUpdate(update)
    fresh.applyFrame({ workflowId: 'workflow', seq: 1, update })
    const named = fresh.docInteriorIdOfLive(
      state.hostDoc,
      state.subgraph.id,
      String(left.id),
      left,
    )
    // Left is document 7; a content pairing at Right's old position must not
    // name document 8.
    expect(named).not.toBe('8')
  })
})

describe('delete lookup for interiors with identical widget values', () => {
  function sharedValue(state: State) {
    const [left, right] = [...state.subgraph.nodes].sort(
      (a, b) => a.pos[1] - b.pos[1],
    )
    apply(
      state,
      {
        op: 'set_widget',
        node_id: 8,
        widget: 'value',
        value: 1,
        path: ['1', '8'],
        inner_widget: 'value',
      },
      1,
    )
    right.widgets![0].value = 1
    const rightPos: [number, number] = [...right.pos]
    right.pos = [900, 900]
    left.pos = rightPos
    return { left, right }
  }

  it('keeps its own id for a same-session node moved onto its twin', () => {
    const state = start(['prompt', 'prompt'], undefined, false)
    stamp(state, '7', '8')
    const { left } = sharedValue(state)
    const fresh = new AgentCrdtProjection(() => state.graph)
    fresh.bind('workflow', new FollowerDoc())
    expect(
      fresh.docInteriorIdOfLive(
        state.hostDoc,
        state.subgraph.id,
        String(left.id),
        left,
      ),
    ).toBe('7')
  })

  it('names no document id for a renumbered node moved onto its twin', () => {
    const state = start()
    const { left } = sharedValue(state)
    reopen(state)
    const fresh = new AgentCrdtProjection(() => state.graph)
    const follower = new FollowerDoc()
    fresh.bind('workflow', follower)
    const update = Y.encodeStateAsUpdate(state.hostDoc)
    follower.applyRemoteUpdate(update)
    fresh.applyFrame({ workflowId: 'workflow', seq: 1, update })
    expect(
      fresh.docInteriorIdOfLive(
        state.hostDoc,
        state.subgraph.id,
        String(left.id),
        left,
      ),
    ).toBeUndefined()
  })
  it('names no reused own id that a peer node holds', () => {
    const state = start()
    const { left } = sharedValue(state)
    apply(state, promptAdd(Number(left.id), 1, [600, 600]), 2)
    reopen(state)
    const fresh = new AgentCrdtProjection(() => state.graph)
    const follower = new FollowerDoc()
    fresh.bind('workflow', follower)
    const update = Y.encodeStateAsUpdate(state.hostDoc)
    follower.applyRemoteUpdate(update)
    fresh.applyFrame({ workflowId: 'workflow', seq: 1, update })
    expect(
      fresh.docInteriorIdOfLive(
        state.hostDoc,
        state.subgraph.id,
        String(left.id),
        left,
      ),
    ).toBeUndefined()
  })

  it('keeps a moved twin when a peer deletes the document node at its position', () => {
    const state = start()
    const { left } = sharedValue(state)
    const send = reopen(state)
    apply(
      state,
      { op: 'delete_node', path: ['1'], node_id: 8, removed_links: [] },
      2,
    )
    send()
    expect(state.subgraph.nodes).toContain(left)
  })
})

describe('interior pairings across workflows sharing a definition', () => {
  it('re-pairs after another workflow deleted the interior', () => {
    const state = start()
    const otherDoc = new Y.Doc()
    Y.applyUpdate(otherDoc, Y.encodeStateAsUpdate(state.hostDoc))
    const other = { ...state, hostDoc: otherDoc }
    const otherFollower = new FollowerDoc()
    state.projection.unbind('workflow')
    state.projection.bind('other', otherFollower)
    otherFollower.applyRemoteUpdate(Y.encodeStateAsUpdate(otherDoc))
    state.projection.discardPending('other')
    apply(
      other,
      { op: 'delete_node', path: ['1'], node_id: 7, removed_links: [] },
      1,
    )
    otherFollower.applyRemoteUpdate(
      Y.encodeStateAsUpdate(otherDoc, otherFollower.stateVector()),
    )
    state.projection.discardPending('other')
    state.projection.unbind('other')

    state.projection.bind('workflow', state.follower)
    setDocValue(state, '7', 5)
    const update = Y.encodeStateAsUpdate(
      state.hostDoc,
      state.follower.stateVector(),
    )
    state.follower.applyRemoteUpdate(update)
    state.projection.applyFrame({ workflowId: 'workflow', seq: 2, update })
    expect(values(state)).toEqual([2, 5])
  })

  it('keeps the pairing of a workflow still bound when another unbinds', () => {
    const state = start()
    state.projection.bind('other', new FollowerDoc())
    state.projection.unbind('other')
    apply(
      state,
      { op: 'delete_node', path: ['1'], node_id: 7, removed_links: [] },
      1,
    )
    const update = Y.encodeStateAsUpdate(
      state.hostDoc,
      state.follower.stateVector(),
    )
    state.follower.applyRemoteUpdate(update)
    state.projection.applyFrame({ workflowId: 'workflow', seq: 2, update })
    expect(values(state)).toEqual([2])
  })

  it('keeps its own pairing across a switch to another workflow and back', () => {
    const state = start()
    state.projection.unbind('workflow')
    state.projection.bind('other', new FollowerDoc())
    state.projection.unbind('other')
    state.projection.bind('workflow', state.follower)
    apply(
      state,
      { op: 'delete_node', path: ['1'], node_id: 7, removed_links: [] },
      1,
    )
    const update = Y.encodeStateAsUpdate(
      state.hostDoc,
      state.follower.stateVector(),
    )
    state.follower.applyRemoteUpdate(update)
    state.projection.applyFrame({ workflowId: 'workflow', seq: 2, update })
    expect(values(state)).toEqual([2])
  })
})
