import { applyOps, mint } from '@comfyorg/comfy-multi-player'
import type {
  Op,
  WidgetCatalog,
  WorkflowJSON,
} from '@comfyorg/comfy-multi-player'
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
import { reportError } from '@comfyorg/telemetry/reportError'
import { toNodeId } from '@comfyorg/graph-model/nodeId'

import { AgentCrdtProjection } from './agentCrdtProjection'
import { FollowerDoc } from './followerDoc'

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

const BLUEPRINT_VALUE = 7

const CATALOG: WidgetCatalog = {
  types: {
    'promoted-widget': { widget_order: ['value'] },
    source: { widget_order: [] },
  },
}

function blueprint(): WorkflowJSON {
  const graph = new LGraph()
  const subgraph = createTestSubgraph({
    rootGraph: graph,
    inputs: [{ name: 'value', type: 'NUMBER' }],
  })
  graph.subgraphs.set(subgraph.id, subgraph)
  const interior = LiteGraph.createNode('promoted-widget')!
  interior.id = toNodeId(7)
  subgraph.add(interior)
  subgraph.inputNode.slots[0].connect(interior.inputs[0], interior)

  const host = createTestSubgraphNode(subgraph, { id: 1 })
  graph.add(host)
  host.widgets[0].value = BLUEPRINT_VALUE

  const wireJsonWithoutUndefinedFieldsTheOpLayerRejects = JSON.parse(
    JSON.stringify(graph.serialize()),
  ) as WorkflowJSON
  return wireJsonWithoutUndefinedFieldsTheOpLayerRejects
}

function insertOp(workflow: WorkflowJSON): Op {
  return {
    op_id: 'insert-blueprint-op'.padEnd(32, '0'),
    actor: 'agent:test',
    base_version: 1,
    stamp: [1, 'agent:test'],
    op: 'insert_workflow',
    workflow,
  } as unknown as Op
}

beforeEach(() => {
  LiteGraph.registerNodeType('promoted-widget', PromotedWidgetNode)
  LiteGraph.registerNodeType('source', SourceNode)
})

describe('pasting a subgraph blueprint through insert_workflow', () => {
  it('promotes the host widgets the definition declares', () => {
    const graph = new LGraph()
    onTestFinished(enableSubgraphNodeCreation(graph))

    const hostDoc = mint(
      {
        nodes: [
          {
            id: 2,
            type: 'source',
            outputs: [{ name: 'value', type: 'NUMBER', links: [] }],
          },
        ],
        links: [],
      },
      CATALOG,
    )
    const follower = new FollowerDoc()
    const projection = new AgentCrdtProjection(() => graph)
    projection.bind('workflow', follower)
    onTestFinished(() => {
      projection.destroy()
      follower.destroy()
      hostDoc.destroy()
    })

    const seed = Y.encodeStateAsUpdate(hostDoc)
    follower.applyRemoteUpdate(seed)
    expect(
      projection.applyFrame({ workflowId: 'workflow', seq: 1, update: seed }),
    ).toMatchObject({ applied: true })

    const op = insertOp(blueprint())
    const vector = Y.encodeStateVector(hostDoc)
    expect(applyOps(hostDoc, [op], CATALOG).outcomes).toEqual([
      { op_id: op.op_id, outcome: 'applied' },
    ])
    const update = Y.encodeStateAsUpdate(hostDoc, vector)
    follower.applyRemoteUpdate(update)
    expect(
      projection.applyFrame({
        workflowId: 'workflow',
        seq: 2,
        update,
        actor: 'agent:test',
        opIds: [op.op_id],
      }),
    ).toMatchObject({ applied: true })

    const instance = graph.nodes.find(
      (node): node is SubgraphNode => node instanceof SubgraphNode,
    )
    expect(instance).toBeDefined()

    expect(reportError).not.toHaveBeenCalled()
    expect(instance!.widgets.map((widget) => widget.name)).toEqual(['value'])
    expect(instance!.widgets[0]?.value).toBe(BLUEPRINT_VALUE)
  })
})
