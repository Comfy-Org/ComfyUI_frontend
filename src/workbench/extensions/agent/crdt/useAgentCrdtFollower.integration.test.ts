import { mint, readSchemaVersion } from '@comfyorg/comfy-multi-player'
import type {
  DocResetData,
  DocSubscribedData,
  DocUpdateData
} from '@comfyorg/ingest-types'
import { getActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref, shallowRef } from 'vue'
import * as Y from 'yjs'

import { render } from '@testing-library/vue'

import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import {
  DOC_HOST_MINTED_SINK_UPDATE_B64,
  DOC_HOST_MULTI_PLAYER_VERSION,
  DOC_HOST_SCHEMA_VERSION
} from './__fixtures__/docHostMintedSink'
import { encodeBase64 } from './docFrameClient'
import { createFakeAgentSocket } from './__fixtures__/agentSocket'
import { STALE_AFTER_MS, useAgentCrdtFollower } from './useAgentCrdtFollower'

const sent: string[] = []

const WORKFLOW_ID = 'wf-late-graph'

class SinkNode extends LGraphNode {
  constructor(title?: string) {
    super(title ?? 'Sink', 'Sink')
  }
}

let agentSocket = createFakeAgentSocket()

function deliver(type: string, data: unknown): void {
  agentSocket.receive(type, data)
}

describe('useAgentCrdtFollower over a live graph', () => {
  beforeEach(() => {
    sent.length = 0
    vi.stubGlobal('WebSocket', { OPEN: 1 })
    useAgentPanelStore().enabled = true
    LiteGraph.registerNodeType('Sink', SinkNode)
    agentSocket = createFakeAgentSocket()
    agentSocket.send.mockImplementation((frame) => {
      sent.push(frame)
      return true
    })
  })

  it('applies a frame delivered before the graph existed once the graph appears', async () => {
    const graph = shallowRef<LGraph | null>(null)
    const host = mint(
      { nodes: [{ id: 99, type: 'Sink' }], links: [] },
      { types: {} }
    )
    const view = render(
      defineComponent({
        setup() {
          useAgentCrdtFollower(ref(WORKFLOW_ID), {
            transport: agentSocket.transport,
            getGraph: () => graph.value
          })
          return () => null
        }
      }),
      { global: { plugins: [getActivePinia()!] } }
    )

    try {
      deliver('doc_subscribed', {
        v: 1,
        workflow_id: WORKFLOW_ID,
        ok: true,
        seq: 1,
        lineage_seq: 1
      } satisfies DocSubscribedData)
      deliver('doc_update', {
        v: 1,
        workflow_id: WORKFLOW_ID,
        seq: 1,
        lineage_seq: 1,
        update_b64: encodeBase64(Y.encodeStateAsUpdate(host))
      } satisfies DocUpdateData)

      graph.value = new LGraph()
      await nextTick()

      expect(graph.value.getNodeById(toNodeId(99))?.type).toBe('Sink')
    } finally {
      view.unmount()
      host.destroy()
    }
  })

  it(`projects a document minted by the cloud doc-host (comfy-multi-player ${DOC_HOST_MULTI_PLAYER_VERSION})`, async () => {
    const hostDoc = new Y.Doc()
    Y.applyUpdate(
      hostDoc,
      Uint8Array.from(atob(DOC_HOST_MINTED_SINK_UPDATE_B64), (char) =>
        char.charCodeAt(0)
      )
    )
    expect(readSchemaVersion(hostDoc)).toBe(DOC_HOST_SCHEMA_VERSION)
    hostDoc.destroy()

    const graph = shallowRef<LGraph | null>(new LGraph())
    const view = render(
      defineComponent({
        setup() {
          useAgentCrdtFollower(ref(WORKFLOW_ID), {
            transport: agentSocket.transport,
            getGraph: () => graph.value
          })
          return () => null
        }
      }),
      { global: { plugins: [getActivePinia()!] } }
    )

    try {
      deliver('doc_subscribed', {
        v: 1,
        workflow_id: WORKFLOW_ID,
        ok: true,
        seq: 1,
        lineage_seq: 1
      } satisfies DocSubscribedData)
      deliver('doc_update', {
        v: 1,
        workflow_id: WORKFLOW_ID,
        seq: 1,
        lineage_seq: 1,
        update_b64: DOC_HOST_MINTED_SINK_UPDATE_B64
      } satisfies DocUpdateData)
      await nextTick()

      expect(graph.value?.getNodeById(toNodeId(99))?.type).toBe('Sink')
    } finally {
      view.unmount()
    }
  })

  it('does not attribute reordered same-fence acknowledgements to local refresh owners', async () => {
    const baselines: Array<{
      workflowId: string
      seq: number
      lineageSeq: number
      refreshAttemptId?: string
    }> = []
    let follower!: ReturnType<typeof useAgentCrdtFollower>
    const view = render(
      defineComponent({
        setup() {
          follower = useAgentCrdtFollower(ref(WORKFLOW_ID), {
            transport: agentSocket.transport,
            events: {
              onBaselineReady: (baseline) => baselines.push(baseline)
            }
          })
          return () => null
        }
      }),
      { global: { plugins: [getActivePinia()!] } }
    )
    const subscribeFrames = () =>
      sent.filter((frame) => JSON.parse(frame).type === 'doc_subscribe')

    try {
      deliver('doc_subscribed', {
        v: 1,
        workflow_id: WORKFLOW_ID,
        ok: true,
        seq: 0,
        lineage_seq: 3
      } satisfies DocSubscribedData)
      expect(baselines).toEqual([
        { workflowId: WORKFLOW_ID, seq: 0, lineageSeq: 3 }
      ])
      baselines.length = 0
      sent.length = 0
      vi.advanceTimersByTime(1)

      follower.refreshSubscription('refresh-a')
      follower.refreshSubscription('refresh-b')
      follower.refreshSubscription('refresh-c')
      expect(subscribeFrames()).toHaveLength(1)

      vi.advanceTimersByTime(STALE_AFTER_MS - 1)
      const framesBeforeExpiry = subscribeFrames().length
      vi.advanceTimersByTime(1)
      await Promise.resolve()
      expect(subscribeFrames()).toHaveLength(framesBeforeExpiry + 1)

      const sameFenceAck = {
        v: 1,
        workflow_id: WORKFLOW_ID,
        ok: true,
        seq: 0,
        lineage_seq: 3
      } satisfies DocSubscribedData
      deliver('doc_subscribed', sameFenceAck)
      deliver('doc_subscribed', sameFenceAck)
      await Promise.resolve()

      expect(baselines).toEqual([
        { workflowId: WORKFLOW_ID, seq: 0, lineageSeq: 3 },
        { workflowId: WORKFLOW_ID, seq: 0, lineageSeq: 3 }
      ])
      expect(subscribeFrames()).toHaveLength(framesBeforeExpiry + 1)
    } finally {
      view.unmount()
    }
  })

  it('sends a held edit once an empty reset is acknowledged while its projection still cannot retry', async () => {
    const failingGraph = new LGraph()
    vi.spyOn(failingGraph, 'add').mockImplementation(() => {
      throw new Error('custom node failed to construct')
    })
    const graph = shallowRef<LGraph | null>(failingGraph)
    const host = mint(
      { nodes: [{ id: 99, type: 'Sink' }], links: [] },
      { types: {} }
    )
    const recoveredHost = mint(
      { nodes: [{ id: 7, type: 'Sink' }], links: [] },
      { types: {} }
    )
    let follower!: ReturnType<typeof useAgentCrdtFollower>
    const view = render(
      defineComponent({
        setup() {
          follower = useAgentCrdtFollower(ref(WORKFLOW_ID), {
            transport: agentSocket.transport,
            getGraph: () => graph.value
          })
          return () => null
        }
      }),
      { global: { plugins: [getActivePinia()!] } }
    )
    const sentOps = () =>
      sent.filter((frame) => JSON.parse(frame).type === 'doc_ops')

    try {
      agentSocket.open()
      deliver('doc_subscribed', {
        v: 1,
        workflow_id: WORKFLOW_ID,
        ok: true,
        seq: 1,
        lineage_seq: 1
      } satisfies DocSubscribedData)
      deliver('doc_update', {
        v: 1,
        workflow_id: WORKFLOW_ID,
        seq: 1,
        lineage_seq: 1,
        update_b64: encodeBase64(Y.encodeStateAsUpdate(host))
      } satisfies DocUpdateData)
      expect(follower.status.value.canvasMayBeStale).toBe(true)

      graph.value = null
      agentSocket.drop()
      agentSocket.open()
      deliver('doc_reset', {
        v: 1,
        workflow_id: WORKFLOW_ID,
        seq: 0,
        lineage_seq: 2
      } satisfies DocResetData)

      follower.enqueueHumanOperations([
        { op: 'set_widget', node_id: '99', widget: 'cfg', value: 4.5 }
      ])
      await Promise.resolve()
      vi.advanceTimersByTime(10_000)
      expect(sentOps()).toHaveLength(0)

      deliver('doc_subscribed', {
        v: 1,
        workflow_id: WORKFLOW_ID,
        ok: true,
        seq: 0,
        lineage_seq: 2
      } satisfies DocSubscribedData)

      expect(sentOps()).toHaveLength(1)
      expect(follower.status.value.canvasMayBeStale).toBe(true)

      graph.value = new LGraph()
      deliver('doc_update', {
        v: 1,
        workflow_id: WORKFLOW_ID,
        seq: 1,
        lineage_seq: 2,
        update_b64: encodeBase64(Y.encodeStateAsUpdate(recoveredHost))
      } satisfies DocUpdateData)

      expect(graph.value.getNodeById(toNodeId(7))?.type).toBe('Sink')
      expect(follower.status.value.canvasMayBeStale).toBe(false)
    } finally {
      view.unmount()
      host.destroy()
      recoveredHost.destroy()
    }
  })
})
