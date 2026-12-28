import { applyOps, mint } from '@comfyorg/comfy-multi-player'
import type { Op, WidgetCatalog } from '@comfyorg/comfy-multi-player'
import type { DocSubscribedData, DocUpdateData } from '@comfyorg/ingest-types'
import { LGraph, LGraphNode, LiteGraph } from '@comfyorg/litegraph/litegraph'
import { useTelemetry } from '@comfyorg/telemetry'
import { parseWireOps } from '@e2e/fixtures/agentWireFrame'
import type { WireOpEnvelope } from '@e2e/fixtures/agentWireFrame'
import { render } from '@testing-library/vue'
import { isPlainObject } from 'es-toolkit'
import { getActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { defineComponent, ref, shallowRef } from 'vue'
import * as Y from 'yjs'

import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import { createFakeAgentSocket } from './__fixtures__/agentSocket'
import { toWorkflowJson } from './__fixtures__/workflowJson'
import { encodeBase64 } from './docFrameClient'
import { mintWireOps } from './opEnvelope'
import { RESULT_TIMEOUT_MS } from './opSender'
import { useAgentCrdtFollower } from './useAgentCrdtFollower'

vi.mock(import('@comfyorg/telemetry'))

const WORKFLOW_ID = 'wf-held-widget'
const AGENT_ACTOR = 'agent:comfy'
const CATALOG: WidgetCatalog = {
  types: { HeldSource: { widget_order: ['steps'] } },
}

class HeldSource extends LGraphNode {
  constructor() {
    super('Held Source')
    this.addWidget('number', 'steps', 20, () => {}, { min: 1, max: 100 })
    this.serialize_widgets = true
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

function sentOps(raw: string): WireOpEnvelope[] {
  const frame: unknown = JSON.parse(raw)
  if (
    !isPlainObject(frame) ||
    frame.type !== 'doc_ops' ||
    !isPlainObject(frame.data)
  )
    return []
  const parsed = parseWireOps(frame.data.ops)
  switch (parsed.ok) {
    case true:
      return parsed.ops
    case false:
      return []
  }
}

function sentOpsFromCall([frame]: [frame: string]): WireOpEnvelope[] {
  return sentOps(frame)
}

function mountHeldEdit() {
  const { graph, widget, nodeId } = buildGraph(20)
  const liveGraph = shallowRef<LGraph | null>(graph)
  const isTargetActive = ref(true)
  const agentSocket = createFakeAgentSocket()
  const sentFrameOps = () =>
    agentSocket.send.mock.calls.flatMap(sentOpsFromCall)
  const host = mint(toWorkflowJson(graph.serialize()), CATALOG)
  onTestFinished(() => host.destroy())

  let follower!: ReturnType<typeof useAgentCrdtFollower>
  const view = render(
    defineComponent({
      setup() {
        follower = useAgentCrdtFollower(ref(WORKFLOW_ID), {
          transport: agentSocket.transport,
          getGraph: () => liveGraph.value,
          isTargetActive,
        })
        return () => null
      },
    }),
    { global: { plugins: [getActivePinia()!] } },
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
      op_ids: [],
    } satisfies DocUpdateData)
  }
  const hostSets = (value: number): void => {
    const before = Y.encodeStateVector(host)
    seq += 1
    const ops = mintWireOps(
      [{ op: 'set_widget', node_id: nodeId, widget: 'steps', value }],
      { actor: AGENT_ACTOR, baseVersion: seq + 1 },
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
    lineage_seq: 1,
  } satisfies DocSubscribedData)
  deliverDelta(new Uint8Array([0]))

  async function editThenHostAppliesLaterRemote(
    local: number,
    remote: number,
  ): Promise<string> {
    widget.value = local
    follower.enqueueHumanOperations([
      { op: 'set_widget', node_id: nodeId, widget: 'steps', value: local },
    ])
    await vi.waitFor(() => expect(sentFrameOps()).toHaveLength(1))
    const [localOp] = sentFrameOps()
    const before = Y.encodeStateVector(host)
    expect(applyOps(host, [localOp] as Op[], CATALOG).outcomes[0].outcome).toBe(
      'applied',
    )
    const remoteOps = mintWireOps(
      [{ op: 'set_widget', node_id: nodeId, widget: 'steps', value: remote }],
      { actor: AGENT_ACTOR, baseVersion: seq + 1 },
    )
    expect(applyOps(host, remoteOps, CATALOG).outcomes[0].outcome).toBe(
      'applied',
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
      skipped: [],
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
    hostSets,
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
      serialized: graph.serialize().nodes[0].widgets_values,
    }).toEqual({ live: 40, serialized: [40] })
    expect(useTelemetry()?.trackAgentGraphProjection).toHaveBeenCalledWith(
      expect.objectContaining({ op_id: opId, op_count: 1, stage: 'read_back' }),
    )
  })

  it('leaves another workflow alone when the ack lands after the tab went inactive', async () => {
    const {
      widget,
      nodeId,
      liveGraph,
      isTargetActive,
      editThenHostAppliesLaterRemote,
      acknowledge,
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
      otherSerialized: other.graph.serialize().nodes[0].widgets_values,
    }).toEqual({ local: 25, other: 77, otherSerialized: [77] })
  })

  it('keeps the local value when the batch is never acknowledged, then applies the next remote frame', async () => {
    const { graph, widget, editThenHostAppliesLaterRemote, hostSets } =
      mountHeldEdit()

    vi.mocked(useTelemetry()!.trackAgentGraphProjection).mockClear()
    await editThenHostAppliesLaterRemote(25, 40)
    vi.advanceTimersByTime(RESULT_TIMEOUT_MS)
    vi.advanceTimersByTime(RESULT_TIMEOUT_MS)
    expect({
      live: widget.value,
      serialized: graph.serialize().nodes[0].widgets_values,
    }).toEqual({ live: 25, serialized: [25] })
    expect(useTelemetry()?.trackAgentGraphProjection).not.toHaveBeenCalledWith(
      expect.objectContaining({ stage: 'read_back' }),
    )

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
      canvasStaleCause: 'projection_failed',
    })
  })
})
