/**
 * PM-2809 / Sentry CLOUD-FRONTEND-PROD-3SK: an Agent edit to a subgraph
 * interior must land on the live node with the same id and type, even when
 * the live interior order differs from the document's node order.
 * https://linear.app/comfyorg/issue/PM-2809
 * https://comfy-org.sentry.io/issues/7893133566/
 */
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

import { AgentCrdtProjection } from './agentCrdtProjection'
import { FollowerDoc } from './followerDoc'
import type { GraphOperation } from './graphOperations'

const INTERIORS = [
  {
    id: 128,
    type: 'CLIPLoader',
    widget: 'clip_name',
    value: 'clip.safetensors'
  },
  { id: 141, type: 'MiniMaxH3SigmaShift', widget: 'shift', value: 1 },
  { id: 119, type: 'VAELoader', widget: 'vae_name', value: 'vae.safetensors' }
] as const

function registerInteriorTypes() {
  for (const { type, widget, value } of INTERIORS) {
    class Interior extends LGraphNode {
      constructor() {
        super(type)
        this.addWidget(
          typeof value === 'number' ? 'number' : 'text',
          widget,
          value,
          () => {}
        )
        this.serialize_widgets = true
      }
    }
    LiteGraph.registerNodeType(type, Interior)
  }
}

const CATALOG: WidgetCatalog = {
  types: Object.fromEntries(
    INTERIORS.map(({ type, widget }) => [type, { widget_order: [widget] }])
  )
}

function workflow(): WorkflowJSON {
  const graph = new LGraph()
  const subgraph = createTestSubgraph({ rootGraph: graph })
  graph.subgraphs.set(subgraph.id, subgraph)
  for (const { id, type } of INTERIORS) {
    const node = LiteGraph.createNode(type)!
    node.id = toNodeId(id)
    subgraph.add(node)
  }
  graph.add(createTestSubgraphNode(subgraph, { id: 1 }))
  return graph.serialize() as unknown as WorkflowJSON
}

function liveInterior(subgraph: LGraph, id: number) {
  const node = subgraph.getNodeById(toNodeId(id))
  assert.exists(node)
  return Object.fromEntries(
    (node.widgets ?? []).map((widget) => [widget.name, widget.value])
  )
}

beforeEach(registerInteriorTypes)

describe('PM-2809 subgraph interior identity', () => {
  it('lands an interior edit on the same-id node when live order differs from document order', () => {
    const graph = new LGraph()
    onTestFinished(enableSubgraphNodeCreation(graph))
    const hostDoc = mint(workflow(), CATALOG)
    const follower = new FollowerDoc()
    const first = new AgentCrdtProjection(() => graph)
    first.bind('workflow', follower)
    const seed = Y.encodeStateAsUpdate(hostDoc)
    follower.applyRemoteUpdate(seed)
    expect(
      first.applyFrame({ workflowId: 'workflow', seq: 1, update: seed })
    ).toMatchObject({ applied: true })
    const host = graph.getNodeById(toNodeId(1)) as SubgraphNode
    expect(host).toBeInstanceOf(SubgraphNode)
    const subgraph = host.subgraph

    // The canvas holds the same interiors in another order: 141, 119, 128.
    const order = [141, 119, 128]
    subgraph._nodes.sort(
      (a, b) => order.indexOf(Number(a.id)) - order.indexOf(Number(b.id))
    )
    expect(subgraph.nodes.map((node) => node.type)).toEqual([
      'MiniMaxH3SigmaShift',
      'VAELoader',
      'CLIPLoader'
    ])

    // A fresh applier (reload, rebind) meets the pre-existing definition.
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
})
