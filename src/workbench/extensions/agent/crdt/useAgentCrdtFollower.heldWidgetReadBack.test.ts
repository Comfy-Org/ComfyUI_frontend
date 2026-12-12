import { applyOps, mint } from '@comfyorg/comfy-multi-player'
import type {
  Op,
  WidgetCatalog,
  WorkflowJSON
} from '@comfyorg/comfy-multi-player'
import type { DocSubscribedData, DocUpdateData } from '@comfyorg/ingest-types'
import { render } from '@testing-library/vue'
import { getActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { defineComponent, ref, shallowRef } from 'vue'
import * as Y from 'yjs'

import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { ISerialisedGraph } from '@comfyorg/graph-model/serialisation'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import { parseWireOps } from '@e2e/fixtures/agentWireFrame'

import { createFakeAgentSocket } from './__fixtures__/agentSocket'
import { encodeBase64 } from './docFrameClient'
import { mintWireOps } from './opEnvelope'
import { useAgentCrdtFollower } from './useAgentCrdtFollower'

const WORKFLOW_ID = 'wf-held-widget'
const AGENT_ACTOR = 'agent:comfy'
const CATALOG: WidgetCatalog = {
  types: { HeldSource: { widget_order: ['steps'] } }
}

class HeldSource extends LGraphNode {
  constructor() {
    super('Held Source')
    this.addWidget('number', 'steps', 20, () => {}, { min: 1, max: 100 })
    this.serialize_widgets = true
  }
}

function toWorkflowJson({ nodes, ...rest }: ISerialisedGraph): WorkflowJSON {
  return {
    ...rest,
    nodes: nodes.map(({ flags, ...node }) => ({
      ...node,
      flags: { ...flags }
    }))
  }
}

function buildGraph(steps: number) {
  const graph = new LGraph()
  const node = LiteGraph.createNode('HeldSource')
  if (!node) throw new Error('HeldSource not registered')
  graph.add(node)
  node.widgets![0].value = steps
  return { graph, widget: node.widgets![0], nodeId: node.id }
}

function sentOps(raw: string): Op[] {
  const frame = JSON.parse(raw) as { type: string; data: { ops?: unknown } }
  if (frame.type !== 'doc_ops') return []
  const parsed = parseWireOps(frame.data.ops)
  return parsed.ok ? (parsed.ops as Op[]) : []
}

/**
 * One tab's follower over a live graph, with a hand-driven host. The local
 * edit reaches the host, the host's echo of it is lost, and a later remote
 * write rides the same frame, so the hold turns that frame's value away.
 */
function mountHeldEdit() {
  const { graph, widget, nodeId } = buildGraph(20)
  const liveGraph = shallowRef<LGraph | null>(graph)
  const isTargetActive = ref(true)
  const agentSocket = createFakeAgentSocket()
  const sent: string[] = []
  agentSocket.send.mockImplementation((frame) => {
    sent.push(frame)
    return true
  })
  const host = mint(toWorkflowJson(graph.serialize()), CATALOG)
  onTestFinished(() => host.destroy())

  let follower!: ReturnType<typeof useAgentCrdtFollower>
  const view = render(
    defineComponent({
      setup() {
        follower = useAgentCrdtFollower(ref(WORKFLOW_ID), {
          transport: agentSocket.transport,
          getGraph: () => liveGraph.value,
          isTargetActive
        })
        return () => null
      }
    }),
    { global: { plugins: [getActivePinia()!] } }
  )
  onTestFinished(() => view.unmount())

  let seq = 1
  const deliverDelta = (before: Uint8Array): void => {
    agentSocket.receive('doc_update', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      seq,
      lineage_seq: 1,
      update_b64: encodeBase64(Y.encodeStateAsUpdate(host, before)),
      actor: 'agent:comfy:host',
      op_ids: []
    } satisfies DocUpdateData)
  }
  const hostSets = (value: number): void => {
    const before = Y.encodeStateVector(host)
    seq += 1
    const ops = mintWireOps(
      [{ op: 'set_widget', node_id: nodeId, widget: 'steps', value }],
      { actor: AGENT_ACTOR, baseVersion: seq + 1 }
    )
    expect(applyOps(host, ops, CATALOG).outcomes[0].outcome).toBe('applied')
    deliverDelta(before)
  }

  agentSocket.open()
  agentSocket.receive('doc_subscribed', {
    v: 1,
    workflow_id: WORKFLOW_ID,
    ok: true,
    seq,
    lineage_seq: 1
  } satisfies DocSubscribedData)
  deliverDelta(new Uint8Array([0]))

  async function editThenHostAppliesLaterRemote(
    local: number,
    remote: number
  ): Promise<string> {
    widget.value = local
    follower.enqueueHumanOperations([
      { op: 'set_widget', node_id: nodeId, widget: 'steps', value: local }
    ])
    await vi.waitFor(() => expect(sent.flatMap(sentOps)).toHaveLength(1))
    const [localOp] = sent.flatMap(sentOps)
    const before = Y.encodeStateVector(host)
    expect(applyOps(host, [localOp], CATALOG).outcomes[0].outcome).toBe(
      'applied'
    )
    const remoteOps = mintWireOps(
      [{ op: 'set_widget', node_id: nodeId, widget: 'steps', value: remote }],
      { actor: AGENT_ACTOR, baseVersion: seq + 1 }
    )
    expect(applyOps(host, remoteOps, CATALOG).outcomes[0].outcome).toBe(
      'applied'
    )
    seq += 1
    deliverDelta(before)
    return localOp.op_id
  }

  const acknowledge = (opId: string): void =>
    agentSocket.receive('doc_ops_result', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq,
      lineage_seq: 1,
      applied: [opId],
      skipped: []
    })

  return {
    graph,
    widget,
    nodeId,
    liveGraph,
    isTargetActive,
    follower,
    editThenHostAppliesLaterRemote,
    acknowledge,
    hostSets
  }
}

describe('a held widget write whose ack lands after a turned-away remote value', () => {
  beforeEach(() => {
    vi.stubGlobal('WebSocket', { OPEN: 1 })
    useAgentPanelStore().enabled = true
    LiteGraph.registerNodeType('HeldSource', HeldSource)
  })

  it('puts the remote value on the canvas once the batch is acknowledged', async () => {
    const { graph, widget, editThenHostAppliesLaterRemote, acknowledge } =
      mountHeldEdit()

    const opId = await editThenHostAppliesLaterRemote(25, 40)
    expect(widget.value).toBe(25)

    acknowledge(opId)
    expect({
      live: widget.value,
      serialized: graph.serialize().nodes[0].widgets_values
    }).toEqual({ live: 40, serialized: [40] })
  })

  it('leaves another workflow alone when the ack lands after the tab went inactive', async () => {
    const {
      widget,
      nodeId,
      liveGraph,
      isTargetActive,
      editThenHostAppliesLaterRemote,
      acknowledge
    } = mountHeldEdit()
    const other = buildGraph(77)
    expect(other.nodeId).toBe(nodeId)

    const opId = await editThenHostAppliesLaterRemote(25, 40)
    isTargetActive.value = false
    liveGraph.value = other.graph

    acknowledge(opId)
    expect({
      local: widget.value,
      other: other.widget.value,
      otherSerialized: other.graph.serialize().nodes[0].widgets_values
    }).toEqual({ local: 25, other: 77, otherSerialized: [77] })
  })

  it('keeps the local value when the batch is never acknowledged, then applies the next remote frame', async () => {
    const { graph, widget, editThenHostAppliesLaterRemote, hostSets } =
      mountHeldEdit()

    await editThenHostAppliesLaterRemote(25, 40)
    vi.advanceTimersByTime(10_000)
    vi.advanceTimersByTime(10_000)
    expect({
      live: widget.value,
      serialized: graph.serialize().nodes[0].widgets_values
    }).toEqual({ live: 25, serialized: [25] })

    hostSets(50)
    expect(widget.value).toBe(50)
  })

  it('reports the canvas as possibly stale when putting the remote value back fails', async () => {
    const { widget, follower, editThenHostAppliesLaterRemote, acknowledge } =
      mountHeldEdit()

    const opId = await editThenHostAppliesLaterRemote(25, 40)
    widget.callback = () => {
      throw new Error('custom widget callback failed')
    }

    acknowledge(opId)
    expect(follower.status.value).toMatchObject({
      canvasMayBeStale: true,
      canvasStaleCause: 'projection_failed'
    })
  })
})
