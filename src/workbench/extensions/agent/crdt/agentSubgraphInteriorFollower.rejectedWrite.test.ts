import { mint } from '@comfyorg/comfy-multi-player'
import type {
  Op,
  WidgetCatalog,
  WorkflowJSON,
} from '@comfyorg/comfy-multi-player'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { fromAny } from '@total-typescript/shoehorn'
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

const HOST_ID = 1
const INTERIOR_ID = 7

class InteriorNode extends LGraphNode {
  constructor() {
    super('interior-node')
    this.addWidget('number', 'value', 1, () => {})
    this.addWidget('number', 'detail', 10, () => {})
    this.serialize_widgets = true
  }
}

const CATALOG: WidgetCatalog = {
  types: { 'interior-node': { widget_order: ['value', 'detail'] } },
}

function workflow(): WorkflowJSON {
  const graph = new LGraph()
  const subgraph = createTestSubgraph({ rootGraph: graph })
  graph.subgraphs.set(subgraph.id, subgraph)
  const interior = LiteGraph.createNode('interior-node')!
  interior.id = toNodeId(INTERIOR_ID)
  subgraph.add(interior)
  graph.add(createTestSubgraphNode(subgraph, { id: HOST_ID }))
  return fromAny<WorkflowJSON, unknown>(graph.serialize())
}

function startFollower(catalog: WidgetCatalog = CATALOG) {
  const graph = new LGraph()
  const disable = enableSubgraphNodeCreation(graph)
  const hostDoc = mint(workflow(), catalog)
  const follower = new FollowerDoc()
  const adapter = new AgentCrdtProjection(() => graph)
  adapter.bind('workflow', follower)
  const update = Y.encodeStateAsUpdate(hostDoc)
  follower.applyRemoteUpdate(update)
  expect(
    adapter.applyFrame({ workflowId: 'workflow', seq: 1, update }),
  ).toMatchObject({ applied: true })
  const host = graph.getNodeById(toNodeId(HOST_ID)) as SubgraphNode
  expect(host).toBeInstanceOf(SubgraphNode)
  const interior = host.subgraph.getNodeById(toNodeId(INTERIOR_ID))
  if (!interior) throw new Error('interior node was not created')
  onTestFinished(disable)
  return { adapter, interior }
}

function interiorWidgetWrite(widget: string, value: number): Op {
  return {
    op_id: 'op-rejected',
    actor: 'human:test:tab',
    base_version: 1,
    stamp: [1, 'human:test:tab'],
    op: 'set_widget',
    node_id: INTERIOR_ID,
    widget,
    value,
    path: [String(HOST_ID), String(INTERIOR_ID)],
    inner_widget: widget,
  }
}

function widgetValue(node: LGraphNode, name: string): unknown {
  return node.widgets?.find((widget) => widget.name === name)?.value
}

beforeEach(() => {
  LiteGraph.registerNodeType('interior-node', InteriorNode)
})

describe('revertRejected on a rejected interior widget write (FRONT-5238)', () => {
  it('puts the document value back on the canvas', () => {
    const { adapter, interior } = startFollower()
    interior.widgets![0].value = 99
    interior.widgets![1].value = 55

    adapter.revertRejected('workflow', [interiorWidgetWrite('value', 99)])

    expect(widgetValue(interior, 'value')).toBe(1)
  })

  it('leaves an interior widget the rejected batch did not name', () => {
    const { adapter, interior } = startFollower()
    interior.widgets![0].value = 99
    interior.widgets![1].value = 55

    adapter.revertRejected('workflow', [interiorWidgetWrite('value', 99)])

    expect(widgetValue(interior, 'detail')).toBe(55)
  })

  it.for<[string, WidgetCatalog]>([
    ['named', CATALOG],
    ['positional', { types: {} } satisfies WidgetCatalog],
  ])(
    'keeps a newer pending write to another widget of a %s interior node',
    ([, catalog]) => {
      const { adapter, interior } = startFollower(catalog)
      interior.widgets![0].value = 99
      interior.widgets![1].value = 55

      adapter.revertRejected(
        'workflow',
        [interiorWidgetWrite('value', 99)],
        undefined,
        [interiorWidgetWrite('detail', 55)],
      )

      expect(widgetValue(interior, 'value')).toBe(1)
      expect(widgetValue(interior, 'detail')).toBe(55)
    },
  )
})
