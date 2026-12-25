import { applyOps, mint } from '@comfyorg/comfy-multi-player'
import type {
  Op,
  WidgetCatalog,
  WorkflowJSON,
} from '@comfyorg/comfy-multi-player'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import { reportError } from '@comfyorg/telemetry/reportError'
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
import {
  createTestSubgraph,
  createTestSubgraphNode,
  enableSubgraphNodeCreation,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'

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
  { type: SAMPLER, widget: 'steps', value: 20 },
] as const

type InteriorType = (typeof INTERIOR_TYPES)[number]['type']

interface InteriorSpec {
  id: number
  type: InteriorType
}

function noop() {}

function registerInteriorTypes() {
  for (const { type, widget, value } of INTERIOR_TYPES) {
    class Interior extends LGraphNode {
      constructor() {
        super(type)
        this.addWidget(
          typeof value === 'number' ? 'number' : 'text',
          widget,
          value,
          noop,
        )
        this.serialize_widgets = true
      }
    }
    LiteGraph.registerNodeType(type, Interior)
  }
}

const CATALOG: WidgetCatalog = {
  types: Object.fromEntries(
    INTERIOR_TYPES.map(({ type, widget }) => [
      type,
      { widget_order: [widget] },
    ]),
  ),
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

type SerializedNode = ReturnType<LGraph['serialize']>['nodes'][number]

function withCopiedFlags(node: SerializedNode) {
  return { ...node, flags: { ...node.flags } }
}

function toWorkflow(graph: LGraph): WorkflowJSON {
  const serialized = graph.serialize()
  return { ...serialized, nodes: serialized.nodes.map(withCopiedFlags) }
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

function nodeType(node: LGraphNode) {
  return node.type
}

function setSteps(nodeId: number, value: number): GraphOperation {
  return {
    op: 'set_widget',
    node_id: nodeId,
    widget: 'steps',
    value,
    path: [String(HOST_ID), String(nodeId)],
    inner_widget: 'steps',
  }
}

function appliedOutcome({ op_id }: Op) {
  return { op_id, outcome: 'applied' }
}

function followerSession(
  documentInteriors: readonly InteriorSpec[],
  liveInteriors: readonly InteriorSpec[],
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
  let opCount = 0
  function toOp(operation: GraphOperation): Op {
    opCount += 1
    return {
      op_id: `op-${opCount}`,
      actor: 'agent:test',
      base_version: opCount,
      stamp: [opCount, 'agent:test'],
      ...operation,
    }
  }
  function apply(...operations: GraphOperation[]) {
    seq += 1
    const vector = Y.encodeStateVector(hostDoc)
    const ops = operations.map(toOp)
    expect(applyOps(hostDoc, ops, CATALOG).outcomes).toEqual(
      ops.map(appliedOutcome),
    )
    const update = Y.encodeStateAsUpdate(hostDoc, vector)
    follower.applyRemoteUpdate(update)
    expect(
      projection.applyFrame({ workflowId: 'workflow', seq, update }),
    ).toMatchObject({ applied: true })
  }
  return { subgraph, apply, projection }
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
          { id: 119, type: 'VAELoader' },
        ]),
      ),
      CATALOG,
    )
    const follower = new FollowerDoc()
    const first = new AgentCrdtProjection(() => graph)
    first.bind('workflow', follower)
    const seed = Y.encodeStateAsUpdate(hostDoc)
    follower.applyRemoteUpdate(seed)
    expect(
      first.applyFrame({ workflowId: 'workflow', seq: 1, update: seed }),
    ).toMatchObject({ applied: true })
    const host = graph.getNodeById(toNodeId(HOST_ID))
    assert.instanceOf(host, SubgraphNode)
    const subgraph = host.subgraph

    const order = [141, 119, 128]
    subgraph._nodes.sort(
      (a, b) => order.indexOf(Number(a.id)) - order.indexOf(Number(b.id)),
    )
    expect(subgraph.nodes.map(nodeType)).toEqual([
      'MiniMaxH3SigmaShift',
      'VAELoader',
      'CLIPLoader',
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
        inner_widget: 'shift',
      } satisfies GraphOperation),
    }
    expect(applyOps(hostDoc, [op], CATALOG).outcomes).toEqual([
      { op_id: 'op-shift', outcome: 'applied' },
    ])
    const update = Y.encodeStateAsUpdate(hostDoc, vector)
    follower.applyRemoteUpdate(update)
    expect(
      fresh.applyFrame({ workflowId: 'workflow', seq: 2, update }),
    ).toMatchObject({ applied: true })

    expect(liveInterior(subgraph, 141)).toEqual({ shift: 7 })
    expect(liveInterior(subgraph, 128)).toEqual({
      clip_name: 'clip.safetensors',
    })
    expect(liveInterior(subgraph, 119)).toEqual({
      vae_name: 'vae.safetensors',
    })
    expect(reportError).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        errorType: 'agent_graph_interior_type_mismatch',
      }),
    )
  })

  it('pairs by id before position when same-type interiors are reordered', () => {
    const { subgraph, apply } = followerSession(
      [
        { id: 11, type: SAMPLER },
        { id: 12, type: SAMPLER },
      ],
      [
        { id: 12, type: SAMPLER },
        { id: 11, type: SAMPLER },
      ],
    )

    apply(setSteps(11, 7))

    expect(steps(subgraph, 11)).toBe(7)
    expect(steps(subgraph, 12)).toBe(20)
  })

  it.for([
    {
      name: 'a retained compatible id',
      liveInteriors: [
        { id: 10, type: 'CLIPLoader' },
        { id: 12, type: SAMPLER },
      ],
      clipId: 10,
    },
    {
      name: 'an incompatible occupant of the old id',
      liveInteriors: [
        { id: 12, type: SAMPLER },
        { id: 11, type: 'CLIPLoader' },
      ],
      clipId: 11,
    },
  ] as const)(
    'pairs a re-numbered interior by remaining position with $name',
    ({ liveInteriors, clipId }) => {
      const { subgraph, apply } = followerSession(
        [
          { id: 11, type: SAMPLER },
          { id: 10, type: 'CLIPLoader' },
        ],
        liveInteriors,
      )

      apply(setSteps(11, 7))

      expect(steps(subgraph, 12)).toBe(7)
      expect(liveInterior(subgraph, clipId)).toEqual({
        clip_name: 'clip.safetensors',
      })
    },
  )

  it('pairs re-numbered interiors by type before position', () => {
    const { subgraph, apply } = followerSession(
      [
        { id: 11, type: 'CLIPLoader' },
        { id: 12, type: 'VAELoader' },
        { id: 13, type: SAMPLER },
      ],
      [
        { id: 81, type: SAMPLER },
        { id: 82, type: 'CLIPLoader' },
        { id: 83, type: 'VAELoader' },
      ],
    )

    apply(setSteps(13, 7))

    expect(steps(subgraph, 81)).toBe(7)
    expect(reportError).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        errorType: 'agent_graph_interior_type_mismatch',
      }),
    )
  })

  it('keeps position for re-numbered interiors whose type is not unique', () => {
    const { subgraph, apply } = followerSession(
      [
        { id: 11, type: 'CLIPLoader' },
        { id: 12, type: SAMPLER },
        { id: 13, type: SAMPLER },
      ],
      [
        { id: 83, type: SAMPLER },
        { id: 82, type: SAMPLER },
        { id: 81, type: 'CLIPLoader' },
      ],
    )

    apply(setSteps(12, 7))

    expect(steps(subgraph, 82)).toBe(7)
    expect(steps(subgraph, 83)).toBe(20)
  })

  it('still reports a re-numbered interior whose type is not on the canvas', () => {
    const { subgraph, apply } = followerSession(
      [
        { id: 11, type: 'CLIPLoader' },
        { id: 12, type: SAMPLER },
      ],
      [
        { id: 81, type: 'CLIPLoader' },
        { id: 82, type: 'VAELoader' },
      ],
    )

    apply(setSteps(12, 7))

    expect(liveInterior(subgraph, 82)).toEqual({
      vae_name: 'vae.safetensors',
    })
    expect(reportError).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        errorType: 'agent_graph_interior_type_mismatch',
      }),
    )
  })
})
