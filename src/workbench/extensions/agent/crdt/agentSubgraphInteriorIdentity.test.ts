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

class PositionalSinkNode extends LGraphNode {
  constructor() {
    super('positional_sink')
    this.addInput('in', 'NUMBER')
    this.addWidget('number', 'value', 0, () => {})
    this.serialize_widgets = true
  }
}

class SaverNode extends LGraphNode {
  constructor() {
    super('saver')
    this.addInput('in', 'NUMBER')
    const prefix = this.addWidget('text', 'filename_prefix', '', () => {})
    prefix.serialize = false
    this.serialize_widgets = true
    this.onSerialize = (data) => {
      data.widgets_values_named = { filename_prefix: prefix.value }
    }
  }
}

beforeEach(() => {
  LiteGraph.registerNodeType('saver', SaverNode)
  LiteGraph.registerNodeType('preview', PreviewNode)
  LiteGraph.registerNodeType('prompt', PromptNode)
  LiteGraph.registerNodeType('sink', SinkNode)
  LiteGraph.registerNodeType('positional_sink', PositionalSinkNode)
})

const CATALOG: WidgetCatalog = {
  types: {
    prompt: { widget_order: ['value'] },
    sink: { widget_order: [] },
    preview: { widget_order: [] },
    saver: { widget_order: ['filename_prefix'] },
  },
}

const EMPTY_CATALOG: WidgetCatalog = { types: {} }

interface StartOptions {
  positional?: boolean
  otherDefinition?: boolean
}

/** A subgraph whose interior ids 7 and 8 collide with root nodes. */
function workflow(
  types: [string, string] = ['prompt', 'prompt'],
  { positional = false, otherDefinition = false }: StartOptions = {},
) {
  const graph = new LGraph()
  const subgraph = createTestSubgraph({ rootGraph: graph })
  graph.subgraphs.set(subgraph.id, subgraph)
  for (const [index, type] of types.entries()) {
    const node = LiteGraph.createNode(type)!
    node.id = toNodeId(7 + index)
    node.pos = [100, 100 + index * 200]
    if (node.widgets?.[0]) node.widgets[0].value = index + 1
    subgraph.add(node)
  }
  graph.add(createTestSubgraphNode(subgraph, { id: 1 }))
  if (otherDefinition) {
    const other = createTestSubgraph({ rootGraph: graph })
    graph.subgraphs.set(other.id, other)
    const node = LiteGraph.createNode('sink')!
    node.pos = [100, 500]
    other.add(node)
    graph.add(createTestSubgraphNode(other, { id: 2, pos: [100, 400] }))
  }
  const serialized = graph.serialize()
  if (otherDefinition) {
    const other = serialized.definitions?.subgraphs?.[1]
    if (!other?.nodes?.[0]) throw new Error('Missing other definition')
    other.nodes[0].id = 8
  }
  if (positional)
    for (const definition of serialized.definitions?.subgraphs ?? [])
      for (const node of definition.nodes ?? [])
        delete node.widgets_values_named
  for (const id of [7, 8])
    serialized.nodes.push({
      ...serialized.nodes[0],
      id,
      type: 'sink',
      inputs: [],
      outputs: [],
    })
  return serialized as unknown as WorkflowJSON
}

function start(types?: [string, string], options: StartOptions = {}) {
  const graph = new LGraph()
  onTestFinished(enableSubgraphNodeCreation(graph))
  const catalog = options.positional ? EMPTY_CATALOG : CATALOG
  const hostDoc = mint(workflow(types, options), catalog)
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
  expect(subgraph.nodes.map((n) => String(n.id))).not.toContain('7')
  return { graph, hostDoc, subgraph, catalog }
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
  expect(applyOps(state.hostDoc, [op], state.catalog).outcomes).toEqual([
    { op_id: op.op_id, outcome: 'applied' },
  ])
}

interface Removal {
  at: number
  op: GraphOperation
  live: () => void
}

/** Applies each removal to the document and the canvas, lowest stamp first. */
function removeInStampOrder(state: State, removals: Removal[]) {
  for (const removal of [...removals].sort((a, b) => a.at - b.at)) {
    apply(state, removal.op, removal.at)
    removal.live()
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

function mountPreview(node: LGraphNode, at = node.widgets?.length ?? 0) {
  const widget = node.addWidget('text', '$$canvas-image-preview', '', () => {})
  widget.serialize = false
  node.widgets!.splice(node.widgets!.indexOf(widget), 1)
  node.widgets!.splice(at, 0, widget)
}

function addSaver(state: State, id: number, prefix: string, version: number) {
  apply(
    state,
    {
      op: 'add_node',
      path: ['1'],
      node_id: id,
      class_type: 'saver',
      pos: [400, 400],
      node: {
        id,
        type: 'saver',
        pos: [400, 400],
        inputs: [{ name: 'in', type: 'NUMBER', link: null }],
        outputs: [],
        widgets_values: [],
        widgets_values_named: { filename_prefix: prefix },
      },
    },
    version,
  )
}

function rootNode(id: number): GraphOperation {
  return {
    op: 'add_node',
    node_id: id,
    class_type: 'sink',
    pos: [900, 900],
    node: { id, type: 'sink', pos: [900, 900], inputs: [], outputs: [] },
  }
}

function interiorSink(id: number, pos: number[], host = '1'): GraphOperation {
  return {
    op: 'add_node',
    path: [host],
    node_id: id,
    class_type: 'sink',
    pos,
    node: {
      id,
      type: 'sink',
      pos,
      inputs: [{ name: 'in', type: 'NUMBER', link: null }],
      outputs: [],
    },
  }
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

  it.for([
    { label: 'the other definition', root: 20, other: 40 },
    { label: 'the root', root: 40, other: 20 },
  ])(
    'keeps a renumbered stamped sink when $label removes its id latest, after the sink was stamped',
    ({ root, other }) => {
      const state = start(['prompt', 'sink'], { otherDefinition: true })
      const prompt = state.subgraph.nodes.find((n) => n.type === 'prompt')!
      const sink = state.subgraph.nodes.find((n) => n.type === 'sink')!
      const otherInstance = state.graph.getNodeById(toNodeId(2)) as SubgraphNode
      const otherSink = otherInstance.subgraph.nodes[0]
      apply(
        state,
        { op: 'delete_node', path: ['1'], node_id: 7, removed_links: [] },
        1,
      )
      state.subgraph.remove(prompt)
      removeInStampOrder(state, [
        {
          at: root,
          op: { op: 'delete_node', node_id: 8, removed_links: [] },
          live: () => state.graph.remove(state.graph.getNodeById(toNodeId(8))!),
        },
        {
          at: other,
          op: {
            op: 'delete_node',
            path: ['2'],
            node_id: 8,
            removed_links: [],
          },
          live: () => otherInstance.subgraph.remove(otherSink),
        },
      ])
      state.hostDoc
        .getMap('__stamps')
        .set(JSON.stringify(['interior_node_order', state.subgraph.id, '8']), [
          30,
          'peer',
          'undo-8',
        ])
      reopen(state)
      const sinks = state.subgraph.nodes.filter((n) => n.type === 'sink')
      expect(sinks).toEqual([sink])
    },
  )

  it('keeps a renumbered stamped widgetless node after an unrelated interior and its colliding root node are deleted', () => {
    const state = start(['prompt', 'sink'])
    const prompt = state.subgraph.nodes.find((n) => n.type === 'prompt')!
    const sink = state.subgraph.nodes.find((n) => n.type === 'sink')!
    stamp(state, '8')
    apply(
      state,
      { op: 'delete_node', path: ['1'], node_id: 7, removed_links: [] },
      1,
    )
    state.subgraph.remove(prompt)
    apply(state, { op: 'delete_node', node_id: 8, removed_links: [] }, 2)
    state.graph.remove(state.graph.getNodeById(toNodeId(8))!)
    reopen(state)
    const sinks = state.subgraph.nodes.filter((n) => n.type === 'sink')
    expect(sinks).toEqual([sink])
  })

  it('builds a stamped replacement at a deleted seed position after the colliding root node is deleted', () => {
    const state = start(['prompt', 'sink'])
    const stale = state.subgraph.nodes.find((n) => n.type === 'sink')!
    apply(
      state,
      { op: 'delete_node', path: ['1'], node_id: 8, removed_links: [] },
      1,
    )
    apply(state, { op: 'delete_node', node_id: 8, removed_links: [] }, 2)
    state.graph.remove(state.graph.getNodeById(toNodeId(8))!)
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
      3,
    )
    stamp(state, '50')
    reopen(state)
    const sinks = state.subgraph.nodes.filter((n) => n.type === 'sink')
    expect(
      sinks.some((n) => n !== stale),
      'replacement sink',
    ).toBe(true)
  })

  it.for([
    { label: 'a seed', stamped: [] },
    { label: 'a stamped peer sink', stamped: ['8'] },
  ])(
    'builds a sink added under a deleted root id at the position of $label deleted after it',
    ({ stamped }) => {
      const state = start(['prompt', 'sink'])
      const stale = state.subgraph.nodes.find((n) => n.type === 'sink')!
      stamp(state, ...stamped)
      apply(state, rootNode(50), 1)
      apply(state, { op: 'delete_node', node_id: 50, removed_links: [] }, 2)
      apply(
        state,
        { op: 'delete_node', path: ['1'], node_id: 8, removed_links: [] },
        3,
      )
      apply(state, interiorSink(50, [...stale.pos]), 4)
      reopen(state)
      const sinks = state.subgraph.nodes.filter((n) => n.type === 'sink')
      expect(sinks).toHaveLength(2)
      expect(sinks).toContain(stale)
    },
  )

  it('keeps a renumbered stamped sink an undo restores after its colliding root node and an unrelated prompt are deleted', () => {
    const state = start(['prompt', 'sink'])
    const prompt = state.subgraph.nodes.find((n) => n.type === 'prompt')!
    const sink = state.subgraph.nodes.find((n) => n.type === 'sink')!
    apply(state, interiorSink(8, [...sink.pos]), 1)
    apply(state, { op: 'delete_node', node_id: 8, removed_links: [] }, 2)
    state.graph.remove(state.graph.getNodeById(toNodeId(8))!)
    apply(
      state,
      { op: 'delete_node', path: ['1'], node_id: 7, removed_links: [] },
      3,
    )
    state.subgraph.remove(prompt)
    apply(
      state,
      { op: 'delete_node', path: ['1'], node_id: 8, removed_links: [] },
      4,
    )
    apply(state, interiorSink(8, [...sink.pos]), 5)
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
  it('keeps one stamped node whose only widget is a button on reopen', () => {
    const state = start(['prompt', 'sink'])
    const sink = state.subgraph.nodes.find((n) => n.type === 'sink')!
    sink.addWidget('button', 'run', undefined, () => {})
    stamp(state, '8')
    reopen(state)
    expect(state.subgraph.nodes).toHaveLength(2)
  })

  it('keeps two reordered stamped sinks that each carry a button on reopen', () => {
    const state = start(['sink', 'sink'])
    const [first, second] = state.subgraph.nodes
    first.addWidget('button', 'run', undefined, () => {})
    second.addWidget('button', 'run', undefined, () => {})
    undoReorder(state)
    stamp(state, '7', '8')
    reopen(state)
    expect(state.subgraph.nodes).toHaveLength(2)
  })

  it('keeps one stamped widgetless node with a mounted preview on reopen', () => {
    const state = start(['prompt', 'sink'])
    const prompt = state.subgraph.nodes.find((n) => n.type === 'prompt')!
    const sink = state.subgraph.nodes.find((n) => n.type === 'sink')!
    mountPreview(sink)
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

  it('keeps each of two stamped previewing peers on its own position', () => {
    const state = start(['sink', 'sink'])
    const [upper, lower] = [...state.subgraph.nodes].sort(
      (a, b) => a.pos[1] - b.pos[1],
    )
    mountPreview(upper)
    mountPreview(lower)
    undoReorder(state)
    stamp(state, '7', '8')
    reopen(state)
    expect(state.subgraph.nodes).toHaveLength(2)
    expect(state.subgraph.nodes).toContain(upper)
    expect(state.subgraph.nodes).toContain(lower)
  })

  it('builds a previewing peer replacement elsewhere instead of adopting the stale node', () => {
    const state = start(['prompt', 'sink'])
    const stale = state.subgraph.nodes.find((n) => n.type === 'sink')!
    mountPreview(stale)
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

  it('does not adopt a stale node with a saved widget and a preview on position alone', () => {
    const state = start(['prompt', 'sink'])
    const stale = byValue(state, 1)
    mountPreview(stale)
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
  it('pairs a stamped node whose preview sits ahead of its saved widget', () => {
    const state = start(['prompt', 'sink'])
    const prompt = byValue(state, 1)
    mountPreview(prompt, 0)
    stamp(state, '7')
    const send = reopen(state)
    expect(state.subgraph.nodes).toHaveLength(2)
    setDocValue(state, '7', 11)
    send()
    expect(state.subgraph.nodes).toHaveLength(2)
    expect(prompt.widgets?.find((w) => w.name === 'value')?.value).toBe(11)
  })

  it('keeps same-position named savers apart when a preview sits ahead of the prefix', () => {
    const state = start(['prompt', 'sink'])
    const prefixes = ['upper', 'lower']
    addSaver(state, 60, 'upper', 1)
    addSaver(state, 61, 'lower', 2)
    reopen(state)
    const prefixOf = (n: LGraphNode) =>
      n.widgets?.find((w) => w.name === 'filename_prefix')?.value
    const savers = () => state.subgraph.nodes.filter((n) => n.type === 'saver')
    const expectSavers = () => {
      const shown = savers().map(prefixOf)
      expect(shown).toHaveLength(2)
      expect(shown).toEqual(expect.arrayContaining(prefixes))
    }
    expectSavers()
    const upper = savers().find((n) => prefixOf(n) === 'upper')!
    mountPreview(upper, 0)
    const send = reopen(state)
    expectSavers()
    apply(
      state,
      {
        op: 'connect',
        path: ['1'],
        link_id: 41,
        from_node: 7,
        from_slot: 0,
        to_node: 60,
        to_slot: 0,
        link_type: 'NUMBER',
      },
      3,
    )
    send()
    const fed = savers().filter((n) => n.inputs[0].link != null)
    expect(fed.map(prefixOf)).toEqual(['upper'])
  })

  describe('with positional widget values only', () => {
    const positional = { positional: true }

    function setOpaqueValue(state: State, nodeId: string, value: number) {
      const node = interiorNodes(state).get(nodeId)!
      expect(node.get('__widgets_opaque')).toBeInstanceOf(Array)
      node.set('__widgets_opaque', [value])
    }

    function savedValue(node: LGraphNode): unknown {
      return node.widgets?.find((w) => w.name === 'value')?.value
    }

    it('pairs a stamped node whose preview sits ahead of its saved widget', () => {
      const state = start(['prompt', 'sink'], positional)
      const prompt = state.subgraph.nodes.find((n) => n.type === 'prompt')!
      mountPreview(prompt, 0)
      stamp(state, '7')
      const send = reopen(state)
      expect(state.subgraph.nodes).toHaveLength(2)
      setOpaqueValue(state, '7', 11)
      send()
      expect(state.subgraph.nodes).toHaveLength(2)
      expect(savedValue(prompt)).toBe(11)
    })

    it('keeps two stamped previewing peers of one type on their own values', () => {
      const state = start(['prompt', 'prompt'], positional)
      const [first, second] = [1, 2].map((value) =>
        state.subgraph.nodes.find((n) => savedValue(n) === value),
      )
      mountPreview(first!, 0)
      mountPreview(second!, 0)
      undoReorder(state)
      stamp(state, '7', '8')
      const send = reopen(state)
      expect(state.subgraph.nodes).toHaveLength(2)
      setOpaqueValue(state, '7', 70)
      send()
      setOpaqueValue(state, '8', 80)
      send()
      expect(state.subgraph.nodes).toHaveLength(2)
      expect(savedValue(first!)).toBe(70)
      expect(savedValue(second!)).toBe(80)
    })

    it.for([
      { label: 'reusing the deleted id', id: 8 },
      { label: 'under a new id', id: 50 },
    ])(
      'builds a previewless same-type replacement $label beside the stale previewing sink after its colliding root node and an unrelated prompt are deleted',
      ({ id }) => {
        const state = start(['prompt', 'positional_sink'], positional)
        const prompt = state.subgraph.nodes.find((n) => n.type === 'prompt')!
        const stale = state.subgraph.nodes.find(
          (n) => n.type === 'positional_sink',
        )!
        mountPreview(stale, 0)
        stamp(state, '8')
        apply(
          state,
          { op: 'delete_node', path: ['1'], node_id: 8, removed_links: [] },
          1,
        )
        apply(
          state,
          { op: 'delete_node', path: ['1'], node_id: 7, removed_links: [] },
          2,
        )
        state.subgraph.remove(prompt)
        apply(state, { op: 'delete_node', node_id: 8, removed_links: [] }, 3)
        state.graph.remove(state.graph.getNodeById(toNodeId(8))!)
        apply(
          state,
          {
            op: 'add_node',
            path: ['1'],
            node_id: id,
            class_type: 'positional_sink',
            pos: [...stale.pos],
            node: {
              id,
              type: 'positional_sink',
              pos: [...stale.pos],
              inputs: [{ name: 'in', type: 'NUMBER', link: null }],
              outputs: [],
              widgets_values: [5],
            },
          },
          4,
        )
        expect(
          state.hostDoc
            .getMap('__stamps')
            .get(
              JSON.stringify([
                'interior_node_order',
                state.subgraph.id,
                String(id),
              ]),
            ),
          'the document stamps the replacement as an addition',
        ).toEqual([4, 'agent:peer', 'op-4'])
        const sinks = () =>
          state.graph.subgraphs
            .get(state.subgraph.id)!
            .nodes.filter((n) => n.type === 'positional_sink')
            .map((n) => ({
              value: savedValue(n),
              preview: n.widgets?.[0]?.name === '$$canvas-image-preview',
            }))
            .sort((x, y) => Number(x.value) - Number(y.value))
        const saved = () =>
          state.graph
            .serialize()
            .definitions!.subgraphs!.find((d) => d.id === state.subgraph.id)!
            .nodes!.filter((n) => n.type === 'positional_sink')
            .map((n) => n.widgets_values)
            .sort((x, y) => Number(x?.[0]) - Number(y?.[0]))
        let send = reopen(state)
        expect(sinks()).toEqual([
          { value: 2, preview: true },
          { value: 5, preview: false },
        ])
        setOpaqueValue(state, String(id), 55)
        send()
        expect(savedValue(stale)).toBe(2)
        expect(saved()).toEqual([[2], [55]])
        const autosaved = state.graph.serialize()
        state.graph.clear()
        state.graph.configure(autosaved)
        send = reopen(state)
        expect(saved()).toEqual([[2], [55]])
        setOpaqueValue(state, String(id), 66)
        send()
        expect(saved()).toEqual([[2], [66]])
      },
    )

    it.for([
      { label: 'an undo restoring', value: 2, sinks: [1, 2], previewOn: 2 },
      {
        label: 'an independent replacement of',
        value: 5,
        sinks: [1, 2, 5],
        previewOn: 2,
      },
    ])(
      'keeps the preview on its own sink after $label a deleted seed at its position',
      ({ value, sinks, previewOn }) => {
        const state = start(['positional_sink', 'positional_sink'], positional)
        const lower = state.subgraph.nodes.find((n) => savedValue(n) === 2)!
        mountPreview(lower, 0)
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
            node_id: 8,
            class_type: 'positional_sink',
            pos: [...lower.pos],
            node: {
              id: 8,
              type: 'positional_sink',
              pos: [...lower.pos],
              inputs: [{ name: 'in', type: 'NUMBER', link: null }],
              outputs: [],
              widgets_values: [value],
            },
          },
          2,
        )
        reopen(state)
        const live = state.subgraph.nodes.filter(
          (n) => n.type === 'positional_sink',
        )
        expect(live.map((n) => Number(savedValue(n)))).toEqual(
          expect.arrayContaining(sinks),
        )
        expect(live).toHaveLength(sinks.length)
        expect(
          live
            .filter((n) => n.widgets?.[0]?.name === '$$canvas-image-preview')
            .map((n) => savedValue(n)),
          'the preview stays on the sink whose output it shows',
        ).toEqual([previewOn])
      },
    )

    it.for([
      { label: 'saved list is longer than its widgets', saved: [5, 'old'] },
      { label: 'saved number is stored as a string', saved: ['5'] },
    ])('keeps one added node whose $label across reopens', ({ saved }) => {
      const state = start(['prompt', 'sink'], positional)
      apply(
        state,
        {
          op: 'add_node',
          path: ['1'],
          node_id: 50,
          class_type: 'positional_sink',
          pos: [600, 600],
          node: {
            id: 50,
            type: 'positional_sink',
            pos: [600, 600],
            inputs: [{ name: 'in', type: 'NUMBER', link: null }],
            outputs: [],
            widgets_values: saved,
          },
        },
        1,
      )
      const added = () =>
        state.graph.subgraphs
          .get(state.subgraph.id)!
          .nodes.filter((n) => n.type === 'positional_sink')
      const reload = () => {
        const autosaved = state.graph.serialize()
        state.graph.clear()
        state.graph.configure(autosaved)
        reopen(state)
      }
      reopen(state)
      expect(added()).toHaveLength(1)
      reload()
      expect(added(), 'first reopen').toHaveLength(1)
      reload()
      expect(added(), 'second reopen').toHaveLength(1)
    })

    it('keeps one added node whose value the user edited before the host answered', () => {
      const state = start(['prompt', 'sink'], positional)
      apply(
        state,
        {
          op: 'add_node',
          path: ['1'],
          node_id: 50,
          class_type: 'positional_sink',
          pos: [600, 600],
          node: {
            id: 50,
            type: 'positional_sink',
            pos: [600, 600],
            inputs: [{ name: 'in', type: 'NUMBER', link: null }],
            outputs: [],
            widgets_values: [5],
          },
        },
        1,
      )
      reopen(state)
      const node = state.subgraph.nodes.find(
        (n) => n.type === 'positional_sink',
      )!
      node.widgets!.find((w) => w.name === 'value')!.value = 9
      reopen(state)
      expect(
        state.subgraph.nodes.filter((n) => n.type === 'positional_sink'),
      ).toHaveLength(1)
    })

    it('does not adopt a previewing stale node whose saved value differs', () => {
      const state = start(['prompt', 'sink'], positional)
      const stale = state.subgraph.nodes.find((n) => n.type === 'prompt')!
      mountPreview(stale, 0)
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
      reopen(state)
      const replacement = state.subgraph.nodes.find(
        (n) => n.type === 'prompt' && n !== stale,
      )
      expect(replacement, 'replacement prompt').toBeDefined()
      expect(savedValue(replacement!)).toBe(5)
      expect(savedValue(stale)).toBe(1)
    })
  })
})

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/25930
function replacementScenario() {
  const s = start(['prompt', 'sink'])
  const stale = s.subgraph.nodes.find((n) => n.type === 'sink')!
  mountPreview(stale)
  apply(s, rootNode(50), 1)
  apply(s, { op: 'delete_node', path: ['1'], node_id: 8, removed_links: [] }, 2)
  const del = { op: 'delete_node' as const, node_id: 50, removed_links: [] }
  const add = interiorSink(50, [...stale.pos])
  return { s, stale, del, add }
}

function expectSeparateSink({
  s,
  stale,
}: ReturnType<typeof replacementScenario>) {
  const send = reopen(s)
  apply(
    s,
    {
      op: 'connect',
      path: ['1'],
      link_id: 40,
      from_node: 7,
      from_slot: 0,
      to_node: 50,
      to_slot: 0,
      link_type: 'NUMBER',
    },
    7,
  )
  send()
  expect(stale.inputs[0].link).toBeNull()
  expect(
    s.subgraph.nodes.some(
      (n) => n !== stale && Number(n.inputs[0].link) === 40,
    ),
  ).toBe(true)
  expect(s.subgraph.nodes.filter((n) => n.type === 'sink')).toHaveLength(2)
}
it('keeps a replacement separate when a root id is freed in the same batch', () => {
  const scenario = replacementScenario()
  const { s, del, add } = scenario
  const ops: Op[] = [del, add].map((op, i): Op => ({
    ...op,
    actor: 'agent:peer',
    base_version: 3,
    stamp: [3, 'agent:peer'],
    op_id: 'batch-' + i,
  }))
  expect(
    applyOps(s.hostDoc, ops, s.catalog).outcomes.map((o) => o.outcome),
  ).toEqual(['applied', 'applied'])
  expectSeparateSink(scenario)
})
it('keeps a replacement separate after redo under a freed root id', () => {
  const scenario = replacementScenario()
  const { s, del, add } = scenario

  apply(s, del, 3)
  apply(s, add, 4)
  apply(s, { ...del, path: ['1'] }, 5)
  apply(s, add, 6)
  expectSeparateSink(scenario)
})

it.for([60, 7])('keeps an edited readded sink wired to source %i', (source) => {
  const s = start(['prompt', 'sink'], { positional: true })
  const add: GraphOperation = {
    op: 'add_node',
    path: ['1'],
    node_id: 50,
    class_type: 'positional_sink',
    pos: [500, 500],
    node: {
      id: 50,
      type: 'positional_sink',
      pos: [500, 500],
      outputs: [],
      inputs: [{ name: 'in', type: 'NUMBER', link: null }],
      widgets_values: [5],
    },
  }
  apply(
    s,
    {
      op: 'add_node',
      path: ['1'],
      node_id: 60,
      class_type: 'prompt',
      pos: [0, 0],
      node: {
        id: 60,
        type: 'prompt',
        pos: [0, 0],
        inputs: [],
        outputs: [{ name: 'out', type: 'NUMBER', links: [] }],
        widgets_values: [1],
      },
    },
    1,
  )
  apply(s, add, 2)
  apply(
    s,
    { op: 'delete_node', path: ['1'], node_id: 50, removed_links: [] },
    3,
  )
  apply(s, add, 4)
  apply(
    s,
    {
      op: 'connect',
      path: ['1'],
      link_id: 41,
      from_node: source,
      from_slot: 0,
      to_node: 50,
      to_slot: 0,
      link_type: 'NUMBER',
    },
    5,
  )
  reopen(s)
  const sink = s.subgraph.nodes.find((n) => n.type === 'positional_sink')!
  expect(Number(sink.inputs[0].link)).toBe(41)
  sink.widgets![0].value = 9
  mountPreview(sink, 0)
  reopen(s)
  expect(
    s.subgraph.nodes.filter((n) => n.type === 'positional_sink'),
  ).toHaveLength(1)
  expect(Number(sink.inputs[0].link)).toBe(41)
  expect(sink.widgets![0].name).toBe('$$canvas-image-preview')
})

it('does not resurrect a locally deleted readded positional seed past a later held peer node', () => {
  const state = start(['prompt', 'positional_sink'], {
    positional: true,
  })
  const stale = state.subgraph.nodes.find((n) => n.type === 'positional_sink')!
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
      node_id: 8,
      class_type: 'positional_sink',
      pos: [...stale.pos],
      node: {
        id: 8,
        type: 'positional_sink',
        pos: [...stale.pos],
        inputs: [{ name: 'in', type: 'NUMBER', link: null }],
        outputs: [],
        widgets_values: [2],
      },
    },
    2,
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
    5,
  )
  reopen(state)
  const held = state.subgraph.nodes.filter((n) => n.type === 'positional_sink')
  expect(held).toHaveLength(1)
  state.subgraph.remove(held[0])
  reopen(state)
  expect(
    state.subgraph.nodes.filter((n) => n.type === 'positional_sink'),
  ).toHaveLength(0)
})

describe.for([false, true])('reopen with reversed traversal %s', (reverse) => {
  function traverse(items: unknown[] | undefined) {
    if (reverse) items?.reverse()
  }
  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25930
  it('keeps an edited readded positional seed wired to a renumbered source', () => {
    const s = start(['prompt', 'positional_sink'], { positional: true })
    const sink = s.subgraph.nodes.find((n) => n.type === 'positional_sink')!
    const add: GraphOperation = {
      op: 'add_node',
      path: ['1'],
      node_id: 8,
      class_type: 'positional_sink',
      pos: [...sink.pos],
      node: {
        id: 8,
        type: 'positional_sink',
        pos: [...sink.pos],
        outputs: [],
        inputs: [{ name: 'in', type: 'NUMBER', link: null }],
        widgets_values: [2],
      },
    }
    apply(
      s,
      { op: 'delete_node', path: ['1'], node_id: 8, removed_links: [] },
      1,
    )
    apply(s, add, 2)
    const send = reopen(s)
    apply(
      s,
      {
        op: 'connect',
        path: ['1'],
        link_id: 41,
        from_node: 7,
        from_slot: 0,
        to_node: 8,
        to_slot: 0,
        link_type: 'NUMBER',
      },
      3,
    )
    send()
    expect(Number(sink.inputs[0].link)).toBe(41)
    sink.widgets![0].value = 9
    mountPreview(sink, 0)
    traverse(s.subgraph.nodes)
    reopen(s)
    expect(
      s.subgraph.nodes.filter((n) => n.type === 'positional_sink'),
    ).toHaveLength(1)
    expect(Number(sink.inputs[0].link)).toBe(41)
  })

  function promptAfterCollision(undo: boolean) {
    const s = start(['prompt', 'sink'], { otherDefinition: true })
    if (undo) {
      apply(s, rootNode(50), 0)
      apply(s, { op: 'delete_node', node_id: 50, removed_links: [] }, 1)
    }
    const otherInstance = s.graph.getNodeById(toNodeId(2)) as SubgraphNode
    const otherId = otherInstance.subgraph.id
    apply(
      s,
      {
        op: 'add_node',
        path: ['1'],
        node_id: 50,
        class_type: 'sink',
        pos: [100, 600],
        node: {
          id: 50,
          type: 'sink',
          pos: [100, 600],
          inputs: [],
          outputs: [],
        },
      },
      3,
    )
    const prompt: GraphOperation = {
      op: 'add_node',
      path: ['2'],
      node_id: 50,
      class_type: 'prompt',
      pos: [100, 500],
      node: {
        id: 50,
        type: 'prompt',
        pos: [100, 500],
        inputs: [{ name: 'clip', type: 'NUMBER', link: null }],
        outputs: [{ name: 'out', type: 'NUMBER', links: [] }],
        widgets_values: [5],
      },
    }
    apply(s, prompt, 4)
    reopen(s)
    const autosaved = s.graph.serialize()
    traverse(autosaved.definitions?.subgraphs)
    s.graph.clear()
    s.graph.configure(autosaved)
    const subgraph = s.graph.subgraphs.get(s.subgraph.id)!
    const otherSubgraph = s.graph.subgraphs.get(otherId)!
    const prompt50 = otherSubgraph.nodes.find(
      (n) => n.type === 'prompt' && n.widgets?.[0]?.value === 5,
    )!
    expect(String(prompt50.id)).not.toBe('50')
    apply(
      s,
      { op: 'delete_node', path: ['1'], node_id: 50, removed_links: [] },
      5,
    )
    subgraph.remove(subgraph.nodes.find((n) => n.pos[1] === 600)!)
    if (undo) {
      apply(
        s,
        { op: 'delete_node', path: ['2'], node_id: 50, removed_links: [] },
        6,
      )
      apply(s, prompt, 7)
      apply(s, interiorSink(60, [900, 900], '2'), 8)
      apply(
        s,
        { op: 'delete_node', path: ['2'], node_id: 60, removed_links: [] },
        9,
      )
    } else {
      apply(s, { op: 'delete_node', node_id: 1, removed_links: [] }, 6)
      s.graph.remove(s.graph.getNodeById(toNodeId(1))!)
      apply(
        s,
        { op: 'delete_node', path: ['2'], node_id: 8, removed_links: [] },
        7,
      )
      otherSubgraph.remove(otherSubgraph.nodes.find((n) => n.type === 'sink')!)
    }
    return { s, otherSubgraph }
  }
  it.for([false, true])(
    'keeps a renumbered prompt after another definition frees its id (undo %s)',
    (undo) => {
      const { s, otherSubgraph } = promptAfterCollision(undo)
      reopen(s)
      expect(
        otherSubgraph.nodes.filter((n) => n.type === 'prompt'),
      ).toHaveLength(1)
    },
  )

  function redoneSink(history: string) {
    const s = start(['prompt', 'sink'], {
      otherDefinition: history === 'other',
    })
    const seed = s.subgraph.nodes.find((n) => n.type === 'sink')!
    seed.pos = [100, 500]
    const del = { op: 'delete_node' as const, node_id: 50, removed_links: [] }
    const add = interiorSink(50, [100, 500])

    apply(s, interiorSink(60, [900, 900]), 0)
    apply(s, { ...del, path: ['1'], node_id: 60 }, 1)
    if (history === 'prior') {
      apply(s, interiorSink(50, [900, 900]), 2)
      apply(s, { ...del, path: ['1'] }, 3)
    }
    if (history === 'other') {
      apply(s, interiorSink(50, [900, 900], '2'), 3)
      apply(s, { ...del, path: ['2'] }, 4)
    } else {
      apply(s, rootNode(50), 4)
      apply(s, del, 5)
    }
    if (history === 'writer') {
      const doc = new Y.Doc()
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(s.hostDoc))
      s.hostDoc = doc
    }
    apply(s, add, 6)
    apply(s, { ...del, path: ['1'] }, 7)
    apply(s, add, 8)
    traverse(s.subgraph.nodes)

    return { s, seed }
  }
  it.for(['root', 'prior', 'writer', 'other'])(
    'keeps a moved seed separate from a redone peer sink (%s)',
    (history) => {
      const { s, seed } = redoneSink(history)
      const send = reopen(s)
      apply(
        s,
        {
          op: 'connect',
          path: ['1'],
          link_id: 40,
          from_node: 7,
          from_slot: 0,
          to_node: 50,
          to_slot: 0,
          link_type: 'NUMBER',
        },
        9,
      )
      send()

      expect(seed.inputs[0].link).toBeNull()
      expect(s.subgraph.nodes.filter((n) => n.type === 'sink')).toHaveLength(2)
      expect(
        s.subgraph.nodes.some(
          (n) => n !== seed && Number(n.inputs[0].link) === 40,
        ),
      ).toBe(true)
    },
  )
})

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/25930#discussion_r5098159382
it('retains the local sink when a peer reuses its link id then deletes its sink', () => {
  const s = start(['prompt', 'sink'])
  const [prompt, sink] = s.subgraph.nodes
  const link = prompt.connect(0, sink, 0)!
  const id = Number(link.id)
  apply(s, interiorSink(50, [600, 600]), 1)
  apply(
    s,
    {
      op: 'connect',
      path: ['1'],
      link_id: id,
      from_node: 7,
      from_slot: 0,
      to_node: 50,
      to_slot: 0,
      link_type: 'NUMBER',
    },
    2,
  )
  const send = reopen(s)
  expect(s.subgraph.nodes.filter((n) => n.type === 'sink')).toHaveLength(2)
  apply(
    s,
    { op: 'delete_node', path: ['1'], node_id: 50, removed_links: [id] },
    3,
  )
  send()
  expect(s.subgraph.nodes.filter((n) => n.type === 'sink')).toEqual([sink])
})
