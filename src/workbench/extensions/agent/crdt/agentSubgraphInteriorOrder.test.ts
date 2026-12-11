import { applyOps, mint } from '@comfyorg/comfy-multi-player'
import type {
  Op,
  WidgetCatalog,
  WorkflowJSON
} from '@comfyorg/comfy-multi-player'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished
} from 'vitest'
import * as Y from 'yjs'

import {
  LGraph,
  LGraphNode,
  LiteGraph,
  SubgraphNode
} from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
  enableSubgraphNodeCreation
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { reportError } from '@comfyorg/telemetry/reportError'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'

import { AgentCrdtProjection } from './agentCrdtProjection'
import { FollowerDoc } from './followerDoc'
import type { GraphOperation } from './graphOperations'

const SAMPLER = 'InteriorOrderSampler'
const SUBGRAPH_ID = '5b0c7c47-2d0f-4c4e-9a1e-8f6c2b8f2a10'
const HOST_ID = 1

const INTERIOR_TYPES = [
  { type: 'CLIPLoader', widget: 'clip_name', value: 'clip.safetensors' },
  { type: 'MiniMaxH3SigmaShift', widget: 'shift', value: 1 },
  { type: 'VAELoader', widget: 'vae_name', value: 'vae.safetensors' },
  { type: SAMPLER, widget: 'steps', value: 20 }
] as const

type InteriorType = (typeof INTERIOR_TYPES)[number]['type']

interface InteriorSpec {
  id: number
  type: InteriorType
}

const noop = () => {}

function registerInteriorTypes() {
  for (const { type, widget, value } of INTERIOR_TYPES) {
    class Interior extends LGraphNode {
      constructor() {
        super(type)
        this.addWidget(
          typeof value === 'number' ? 'number' : 'text',
          widget,
          value,
          noop
        )
        this.serialize_widgets = true
      }
    }
    LiteGraph.registerNodeType(type, Interior)
  }
}

const CATALOG: WidgetCatalog = {
  types: Object.fromEntries(
    INTERIOR_TYPES.map(({ type, widget }) => [type, { widget_order: [widget] }])
  )
}

function interiorGraph(interiors: readonly InteriorSpec[]): LGraph {
  const graph = new LGraph()
  const subgraph = createTestSubgraph({ rootGraph: graph, id: SUBGRAPH_ID })
  graph.subgraphs.set(subgraph.id, subgraph)
  for (const { id, type } of interiors) {
    const node = LiteGraph.createNode(type)
    assert.exists(node)
    node.id = toNodeId(id)
    subgraph.add(node)
  }
  graph.add(createTestSubgraphNode(subgraph, { id: HOST_ID }))
  return graph
}

function toWorkflow(graph: LGraph): WorkflowJSON {
  const serialized = graph.serialize()
  return {
    ...serialized,
    nodes: serialized.nodes.map((node) => ({
      ...node,
      flags: { ...node.flags }
    }))
  }
}

function widgetEntry(widget: IBaseWidget) {
  return [widget.name, widget.value] as const
}

function widgetsOf(node: LGraphNode | null | undefined) {
  assert.exists(node)
  return Object.fromEntries((node.widgets ?? []).map(widgetEntry))
}

function liveInterior(subgraph: LGraph, id: number) {
  return widgetsOf(subgraph.getNodeById(toNodeId(id)))
}

function interiorTypes(subgraph: LGraph) {
  return subgraph.nodes.map((node) => node.type)
}

function addLiveInterior(subgraph: LGraph, { id, type }: InteriorSpec) {
  const node = LiteGraph.createNode(type)
  assert.exists(node)
  node.id = toNodeId(id)
  subgraph.add(node)
}

function removeLiveInterior(subgraph: LGraph, id: number) {
  const node = subgraph.getNodeById(toNodeId(id))
  assert.exists(node)
  subgraph.remove(node)
}

function setSteps(nodeId: number, value: number): GraphOperation {
  return {
    op: 'set_widget',
    node_id: nodeId,
    widget: 'steps',
    value,
    path: [String(HOST_ID), String(nodeId)],
    inner_widget: 'steps'
  }
}

function deleteInterior(nodeId: number): GraphOperation {
  return {
    op: 'delete_node',
    node_id: nodeId,
    path: [HOST_ID],
    removed_links: []
  }
}

function followerSession(
  documentInteriors: readonly InteriorSpec[],
  liveInteriors: readonly InteriorSpec[]
) {
  const hostDoc = mint(toWorkflow(interiorGraph(documentInteriors)), CATALOG)
  const graph = interiorGraph(liveInteriors)
  const subgraph = graph.subgraphs.get(SUBGRAPH_ID)
  assert.exists(subgraph)
  const follower = new FollowerDoc()
  follower.applyRemoteUpdate(Y.encodeStateAsUpdate(hostDoc))
  const projection = new AgentCrdtProjection(() => graph)
  projection.bind('workflow', follower)
  let seq = 1
  function apply(operation: GraphOperation) {
    seq += 1
    const vector = Y.encodeStateVector(hostDoc)
    const op: Op = {
      op_id: `op-${seq}`,
      actor: 'agent:test',
      base_version: seq,
      stamp: [seq, 'agent:test'],
      ...operation
    }
    expect(applyOps(hostDoc, [op], CATALOG).outcomes).toEqual([
      { op_id: op.op_id, outcome: 'applied' }
    ])
    const update = Y.encodeStateAsUpdate(hostDoc, vector)
    follower.applyRemoteUpdate(update)
    expect(
      projection.applyFrame({ workflowId: 'workflow', seq, update })
    ).toMatchObject({ applied: true })
  }
  return { subgraph, apply }
}

function steps(subgraph: LGraph, id: number) {
  return liveInterior(subgraph, id).steps
}

beforeEach(registerInteriorTypes)

describe('PM-2809 subgraph interior identity', () => {
  it('lands an interior edit on the same-id node when live order differs from document order', () => {
    const graph = new LGraph()
    onTestFinished(enableSubgraphNodeCreation(graph))
    const hostDoc = mint(
      toWorkflow(
        interiorGraph([
          { id: 128, type: 'CLIPLoader' },
          { id: 141, type: 'MiniMaxH3SigmaShift' },
          { id: 119, type: 'VAELoader' }
        ])
      ),
      CATALOG
    )
    const follower = new FollowerDoc()
    const first = new AgentCrdtProjection(() => graph)
    first.bind('workflow', follower)
    const seed = Y.encodeStateAsUpdate(hostDoc)
    follower.applyRemoteUpdate(seed)
    expect(
      first.applyFrame({ workflowId: 'workflow', seq: 1, update: seed })
    ).toMatchObject({ applied: true })
    const host = graph.getNodeById(toNodeId(HOST_ID))
    assert.instanceOf(host, SubgraphNode)
    const subgraph = host.subgraph

    const order = [141, 119, 128]
    subgraph._nodes.sort(
      (a, b) => order.indexOf(Number(a.id)) - order.indexOf(Number(b.id))
    )
    expect(interiorTypes(subgraph)).toEqual([
      'MiniMaxH3SigmaShift',
      'VAELoader',
      'CLIPLoader'
    ])

    const fresh = new AgentCrdtProjection(() => graph)
    fresh.bind('workflow', follower)
    const vector = Y.encodeStateVector(hostDoc)
    const op: Op = {
      op_id: 'op-shift',
      actor: 'agent:test',
      base_version: 2,
      stamp: [2, 'agent:test'],
      ...({
        op: 'set_widget',
        node_id: 141,
        widget: 'shift',
        value: 7,
        path: ['1', '141'],
        inner_widget: 'shift'
      } satisfies GraphOperation)
    }
    expect(applyOps(hostDoc, [op], CATALOG).outcomes).toEqual([
      { op_id: 'op-shift', outcome: 'applied' }
    ])
    const update = Y.encodeStateAsUpdate(hostDoc, vector)
    follower.applyRemoteUpdate(update)
    expect(
      fresh.applyFrame({ workflowId: 'workflow', seq: 2, update })
    ).toMatchObject({ applied: true })

    expect(liveInterior(subgraph, 141)).toEqual({ shift: 7 })
    expect(liveInterior(subgraph, 128)).toEqual({
      clip_name: 'clip.safetensors'
    })
    expect(liveInterior(subgraph, 119)).toEqual({
      vae_name: 'vae.safetensors'
    })
    expect(reportError).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        errorType: 'agent_graph_interior_type_mismatch'
      })
    )
  })

  it('pairs by id before position when same-type interiors are reordered', () => {
    const { subgraph, apply } = followerSession(
      [
        { id: 11, type: SAMPLER },
        { id: 12, type: SAMPLER }
      ],
      [
        { id: 12, type: SAMPLER },
        { id: 11, type: SAMPLER }
      ]
    )

    apply(setSteps(11, 7))

    expect(steps(subgraph, 11)).toBe(7)
    expect(steps(subgraph, 12)).toBe(20)
  })

  it('keeps a valid reminted pair when a different cached target disappears', () => {
    const { subgraph, apply } = followerSession(
      [
        { id: 11, type: SAMPLER },
        { id: 12, type: SAMPLER }
      ],
      [
        { id: 101, type: SAMPLER },
        { id: 102, type: SAMPLER }
      ]
    )
    apply(setSteps(11, 5))
    expect(steps(subgraph, 101)).toBe(5)

    removeLiveInterior(subgraph, 101)
    apply(setSteps(12, 77))

    expect(steps(subgraph, 102)).toBe(77)
  })

  it('deletes a restored exact-id interior after an unresolved pairing was cached', () => {
    const { subgraph, apply } = followerSession(
      [
        { id: 11, type: SAMPLER },
        { id: 12, type: SAMPLER }
      ],
      []
    )
    apply(setSteps(11, 5))
    addLiveInterior(subgraph, { id: 12, type: SAMPLER })

    apply(deleteInterior(12))

    expect(subgraph.getNodeById(toNodeId(12))).toBeNull()
  })

  it('does not delete a live node that another document interior claims', () => {
    const { subgraph, apply } = followerSession(
      [
        { id: 11, type: SAMPLER },
        { id: 12, type: 'VAELoader' }
      ],
      [
        { id: 12, type: SAMPLER },
        { id: 102, type: 'VAELoader' }
      ]
    )
    apply(setSteps(11, 5))
    expect(steps(subgraph, 12)).toBe(5)

    apply(deleteInterior(12))

    expect(steps(subgraph, 12)).toBe(5)
  })

  describe('repairs a populated mapping', () => {
    it('when the cached target is gone', () => {
      const { subgraph, apply } = followerSession(
        [{ id: 11, type: SAMPLER }],
        [{ id: 101, type: SAMPLER }]
      )
      apply(setSteps(11, 5))
      expect(steps(subgraph, 101)).toBe(5)

      removeLiveInterior(subgraph, 101)
      addLiveInterior(subgraph, { id: 102, type: SAMPLER })
      apply(setSteps(11, 6))

      expect(steps(subgraph, 102)).toBe(6)
    })

    it('when the cached target now has another type', () => {
      const { subgraph, apply } = followerSession(
        [{ id: 11, type: SAMPLER }],
        [{ id: 101, type: SAMPLER }]
      )
      apply(setSteps(11, 5))

      removeLiveInterior(subgraph, 101)
      addLiveInterior(subgraph, { id: 101, type: 'VAELoader' })
      addLiveInterior(subgraph, { id: 102, type: SAMPLER })
      apply(setSteps(11, 6))

      expect(steps(subgraph, 102)).toBe(6)
      expect(liveInterior(subgraph, 101)).toEqual({
        vae_name: 'vae.safetensors'
      })
    })
  })

  describe('unique-type fallback', () => {
    it('pairs a reminted interior whose positional peer has another type', () => {
      const { subgraph, apply } = followerSession(
        [
          { id: 11, type: SAMPLER },
          { id: 12, type: 'VAELoader' }
        ],
        [
          { id: 102, type: 'VAELoader' },
          { id: 101, type: SAMPLER }
        ]
      )

      apply(setSteps(11, 9))

      expect(steps(subgraph, 101)).toBe(9)
    })

    it('refuses two matching live candidates', () => {
      const { subgraph, apply } = followerSession(
        [{ id: 11, type: SAMPLER }],
        [
          { id: 101, type: SAMPLER },
          { id: 102, type: SAMPLER }
        ]
      )

      apply(setSteps(11, 9))

      expect(steps(subgraph, 101)).toBe(20)
      expect(steps(subgraph, 102)).toBe(20)
    })

    it('refuses two document interiors competing for one live candidate', () => {
      const { subgraph, apply } = followerSession(
        [
          { id: 11, type: SAMPLER },
          { id: 12, type: SAMPLER }
        ],
        [{ id: 101, type: SAMPLER }]
      )

      apply(setSteps(11, 9))

      expect(steps(subgraph, 101)).toBe(20)
    })

    it('leaves an id-claimed peer out of the candidates', () => {
      const { subgraph, apply } = followerSession(
        [
          { id: 11, type: SAMPLER },
          { id: 12, type: SAMPLER }
        ],
        [
          { id: 11, type: SAMPLER },
          { id: 102, type: SAMPLER },
          { id: 200, type: 'VAELoader' }
        ]
      )

      apply(setSteps(12, 9))

      expect(steps(subgraph, 102)).toBe(9)
      expect(steps(subgraph, 11)).toBe(20)
    })
  })
})
