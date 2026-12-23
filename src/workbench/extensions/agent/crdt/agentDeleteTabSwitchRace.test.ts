import type { Op, WidgetCatalog } from '@comfyorg/comfy-multi-player'
import { applyOps, mint } from '@comfyorg/comfy-multi-player'
import { beforeEach, describe, expect, it } from 'vitest'
import * as Y from 'yjs'

import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { toNodeId } from '@comfyorg/graph-model/nodeId'

import { AgentCrdtProjection } from './agentCrdtProjection'
import { FollowerDoc } from './followerDoc'
import type { GraphOperation } from './graphOperations'
import { mintWireOps } from './opEnvelope'
import type { BatchOutcome, OpsResultView } from './opSender'
import { createOpSender } from './opSender'

class DummyNode extends LGraphNode {
  constructor() {
    super('dummy')
  }
}

const WORKFLOW = 'wf-a'
const CATALOG: WidgetCatalog = { types: { dummy: { widget_order: [] } } }

function addNodePayload(id: number): GraphOperation {
  return {
    op: 'add_node',
    node_id: id,
    class_type: 'dummy',
    pos: [0, 0],
    node: {
      id,
      type: 'dummy',
      pos: [0, 0],
      size: [100, 80],
      inputs: [],
      outputs: [],
    },
  }
}

function deleteNodeOp(nodeId: number): GraphOperation {
  return { op: 'delete_node', node_id: nodeId, removed_links: [] }
}

beforeEach(() => {
  LiteGraph.registerNodeType('dummy', DummyNode)
})

function setupRaceUntilReturn() {
  const graph = new LGraph()
  const host = mint({ nodes: [], links: [] }, CATALOG)
  const follower = new FollowerDoc()

  let boundWorkflow: string | null = WORKFLOW
  let frameSeq = 0
  const sent: Array<{ workflowId: string; ops: Op[] }> = []
  const settled: BatchOutcome[] = []
  const listenerBox: {
    resultListener: ((result: OpsResultView) => void) | null
  } = { resultListener: null }
  const sender = createOpSender({
    sendOps: (workflowId) => {
      const [inFlightBatch] = sender.pendingOps()
      sent.push({ workflowId, ops: inFlightBatch.ops })
      return true
    },
    onOpsResult: (listener) => {
      listenerBox.resultListener = listener
      return () => {
        listenerBox.resultListener = null
      }
    },
    workflowId: () => boundWorkflow,
    tab: 'tab-1',
    actor: () => 'human:test-user:tab-1',
    baseVersion: () => frameSeq,
    observedCounter: () => undefined,
    onBatchSettled: (outcome) => settled.push(outcome),
  })
  const projection = new AgentCrdtProjection(() => graph)
  projection.bind(WORKFLOW, follower)

  let opSequence = 0
  let sentInitialFrame = false
  const applyToHost = (ops: Op[]) => {
    const result = applyOps(host, ops, CATALOG)
    expect(result.outcomes.map(({ outcome }) => outcome)).toEqual(
      ops.map(() => 'applied'),
    )
  }
  const deliverFromHost = (payload?: GraphOperation) => {
    const stateVector = Y.encodeStateVector(host)
    let opId: string | undefined
    if (payload) {
      const ops = mintWireOps([payload], {
        actor: 'agent:test',
        baseVersion: ++opSequence,
      })
      opId = ops[0].op_id
      applyToHost(ops)
    }
    const update = sentInitialFrame
      ? Y.encodeStateAsUpdate(host, stateVector)
      : Y.encodeStateAsUpdate(host)
    sentInitialFrame = true
    follower.applyRemoteUpdate(update)
    projection.applyFrame({
      workflowId: WORKFLOW,
      seq: ++frameSeq,
      update,
      actor: 'agent:test',
      opIds: opId ? [opId] : [],
    })
  }
  const acknowledge = (ops: Op[]) => {
    listenerBox.resultListener?.({
      ok: true,
      applied: ops.map((op) => op.op_id),
      skipped: [],
    })
  }

  deliverFromHost(addNodePayload(1))
  expect(graph.getNodeById(toNodeId(1))).toBeTruthy()

  sender.enqueue([{ op: 'set_widget', node_id: 2, widget: 'x', value: 1 }])
  expect(sent).toHaveLength(1)

  sender.enqueue([deleteNodeOp(1)])
  expect(
    sent,
    "the human's delete queues behind the unrelated edit already in flight",
  ).toHaveLength(1)

  const node = graph.getNodeById(toNodeId(1))!
  graph.remove(node)
  expect(graph.getNodeById(toNodeId(1))).toBeNull()

  sender.suspend()
  boundWorkflow = null

  acknowledge(sent[0].ops)
  expect(sent).toHaveLength(1)
  expect(settled.map((outcome) => outcome.state)).toEqual(['acknowledged'])
  expect(
    sender.pending(),
    'queued delete is held while away, not dropped',
  ).toBe(1)

  boundWorkflow = WORKFLOW
  projection.bind(WORKFLOW, follower)
  projection.applyCollected(WORKFLOW)
  expect(graph.getNodeById(toNodeId(1))).toBeNull()
  sender.abortIfUnbound()
  sender.resume()
  expect(sent).toHaveLength(2)
  expect(sent[1].workflowId).toBe(WORKFLOW)
  expect(sent[1].ops[0]).toMatchObject({ op: 'delete_node', node_id: 1 })

  const teardown = () => {
    sender.detach()
    projection.destroy()
    follower.destroy()
    host.destroy()
  }
  return {
    graph,
    sent,
    applyToHost,
    deliverFromHost,
    acknowledge,
    teardown,
  }
}

describe('agent-added node delete across a tab switch', () => {
  it('delivers a delete held across the switch and the node stays gone once its effect lands', () => {
    const race = setupRaceUntilReturn()

    race.applyToHost(race.sent[1].ops)
    race.deliverFromHost()
    race.acknowledge(race.sent[1].ops)

    expect(race.graph.getNodeById(toNodeId(1))).toBeNull()
    race.teardown()
  })

  it('the rebind sync leaves the node alone while its delete is still in flight', () => {
    const race = setupRaceUntilReturn()

    race.deliverFromHost()
    expect(race.graph.getNodeById(toNodeId(1))).toBeNull()

    race.applyToHost(race.sent[1].ops)
    race.deliverFromHost()
    race.acknowledge(race.sent[1].ops)
    expect(race.graph.getNodeById(toNodeId(1))).toBeNull()
    race.teardown()
  })
})
