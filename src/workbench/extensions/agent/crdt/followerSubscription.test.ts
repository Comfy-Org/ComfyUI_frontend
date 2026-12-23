import { SCHEMA_VERSION, mint, nodesMap } from '@comfyorg/comfy-multi-player'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import * as Y from 'yjs'

import { reportError } from '@comfyorg/telemetry/reportError'

import type { DocFrameTransport, DocOp, DocUpdate } from './docFrameClient'
import { DocFrameClient, encodeBase64 } from './docFrameClient'
import { FollowerDoc } from './followerDoc'
import { LayoutFollowerBridge } from './layoutFollowerBridge'
import { FollowerSchemaError, assertReadableSchema } from './schemaGuard'

const WORKFLOW_ID = 'wf-1'

class SocketTransport extends EventTarget implements DocFrameTransport {
  open = false
  readonly sent: string[] = []
  private listeners = 0

  send(frame: string): boolean {
    if (!this.open) throw new Error('The ComfyUI WebSocket is not connected')
    this.sent.push(frame)
    return true
  }

  override addEventListener(type: string, listener: EventListener): void {
    this.listeners += 1
    super.addEventListener(type, listener)
  }

  override removeEventListener(type: string, listener: EventListener): void {
    this.listeners -= 1
    super.removeEventListener(type, listener)
  }

  get listenerCount(): number {
    return this.listeners
  }

  deliver(type: string, data: unknown): void {
    this.dispatchEvent(new CustomEvent(type, { detail: data }))
  }

  framesOfType(type: string): unknown[] {
    return this.sent
      .map((frame) => JSON.parse(frame) as { type: string })
      .filter((frame) => frame.type === type)
  }
}

function hostDocUpdate(mutate?: (doc: Y.Doc) => void): Uint8Array {
  const doc = mint({ nodes: [], links: [] }, { types: {} })
  const node = new Y.Map<unknown>()
  node.set('type', 'LoadImage')
  node.set('pos', [10, 20])
  nodesMap(doc).set('1', node)
  mutate?.(doc)
  return Y.encodeStateAsUpdate(doc)
}

function docUpdateFrame(
  update: Uint8Array,
  workflowId = WORKFLOW_ID,
  seq = 1,
  lineageSeq = 0,
) {
  return {
    v: 1,
    workflow_id: workflowId,
    seq,
    lineage_seq: lineageSeq,
    update_b64: encodeBase64(update),
  }
}

function wire() {
  const transport = new SocketTransport()
  const client = new DocFrameClient(transport)
  const bridge = new LayoutFollowerBridge(client)
  const projected: DocUpdate[] = []
  const schemaErrors: unknown[] = []
  bridge.addEventListener('doc_update', (event) => {
    if (event instanceof CustomEvent) projected.push(event.detail as DocUpdate)
  })
  bridge.addEventListener('schema_error', (event) => {
    if (event instanceof CustomEvent) schemaErrors.push(event.detail)
  })
  return { transport, client, bridge, projected, schemaErrors }
}

describe('follower commit boundary', () => {
  it('does not integrate Yjs structs when a truncated update throws', () => {
    const host = new Y.Doc()
    onTestFinished(() => host.destroy())
    host.transact(() => {
      host.getMap('nodes').set('1', { type: 'Source' })
      host.getMap('nodes').set('2', { type: 'Sink' })
      host.getMap('nodes').delete('2')
    })
    const follower = new FollowerDoc()
    onTestFinished(() => follower.destroy())
    const initialVector = encodeBase64(follower.stateVector())
    const update = Y.encodeStateAsUpdate(host)

    expect(() => follower.applyRemoteUpdate(update.slice(0, -1))).toThrow(
      /Unexpected end/,
    )
    expect({
      nodeIds: [...nodesMap(follower.doc).keys()],
      stateVector: encodeBase64(follower.stateVector()),
      updatesApplied: follower.updatesApplied,
    }).toEqual({ nodeIds: [], stateVector: initialVector, updatesApplied: 0 })
  })
})

describe('FE-SUBSCRIBE-1 — a subscribe raced against socket startup recovers', () => {
  it('retries the subscribe when the socket becomes usable, and then follows', () => {
    const { transport, bridge, projected } = wire()

    bridge.subscribe(WORKFLOW_ID)
    expect(transport.framesOfType('doc_subscribe')).toHaveLength(0)
    expect(bridge.subscribedWorkflowId).toBeNull()
    expect(bridge.hasPendingSubscribe).toBe(true)

    transport.deliver('doc_update', docUpdateFrame(hostDocUpdate()))
    expect(
      projected,
      'an update before the subscription landed is not followed',
    ).toHaveLength(0)

    transport.open = true
    bridge.reconcile()

    expect(transport.framesOfType('doc_subscribe')).toHaveLength(1)
    expect(bridge.subscribedWorkflowId).toBe(WORKFLOW_ID)
    expect(bridge.hasPendingSubscribe).toBe(false)

    transport.deliver('doc_update', docUpdateFrame(hostDocUpdate()))
    expect(projected).toHaveLength(1)
    expect(bridge.follower.updatesApplied).toBe(1)
  })

  it('re-driving intent while already subscribed sends nothing new', () => {
    const { transport, bridge } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    bridge.reconcile()
    bridge.reconcile()
    expect(transport.framesOfType('doc_subscribe')).toHaveLength(1)
  })

  it('a workflow switch made while the socket is down lands on the next open', () => {
    const { transport, bridge } = wire()
    transport.open = true
    bridge.subscribe('wf-a')
    expect(bridge.subscribedWorkflowId).toBe('wf-a')

    transport.open = false
    bridge.subscribe('wf-b')
    expect(
      bridge.subscribedWorkflowId,
      'the server dropped the old subscription with the socket',
    ).toBeNull()
    expect(bridge.hasPendingSubscribe).toBe(true)

    transport.open = true
    bridge.reconcile()
    expect(bridge.subscribedWorkflowId).toBe('wf-b')
    expect(transport.framesOfType('doc_subscribe')).toHaveLength(2)
  })
})

describe('human op gating around subscription acknowledgement', () => {
  it('sends distinct human ops before and after acknowledgement', () => {
    const { transport, bridge } = wire()
    const preAckOp: DocOp = {
      op_id: 'op-before-ack',
      actor: 'human:user:tab-a',
      type: 'node.move',
    }
    const postAckOp: DocOp = {
      op_id: 'op-after-ack',
      actor: 'human:user:tab-a',
      type: 'node.move',
    }
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)

    bridge.sendHumanOps('tab-a', [preAckOp])
    expect(transport.framesOfType('doc_ops')).toEqual([
      {
        type: 'doc_ops',
        data: {
          v: 1,
          workflow_id: WORKFLOW_ID,
          tab: 'tab-a',
          ops: [preAckOp],
        },
      },
    ])

    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 1,
    })
    bridge.sendHumanOps('tab-a', [postAckOp])

    expect(transport.framesOfType('doc_ops')).toEqual([
      {
        type: 'doc_ops',
        data: {
          v: 1,
          workflow_id: WORKFLOW_ID,
          tab: 'tab-a',
          ops: [preAckOp],
        },
      },
      {
        type: 'doc_ops',
        data: {
          v: 1,
          workflow_id: WORKFLOW_ID,
          tab: 'tab-a',
          ops: [postAckOp],
        },
      },
    ])
  })

  it('stops sending human ops after the host rejects the subscription', () => {
    const { transport, bridge } = wire()
    const preNackOp: DocOp = {
      op_id: 'op-before-nack',
      actor: 'human:user:tab-a',
      type: 'node.move',
    }
    const postNackOp: DocOp = {
      op_id: 'op-after-nack',
      actor: 'human:user:tab-a',
      type: 'node.move',
    }
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    bridge.sendHumanOps('tab-a', [preNackOp])

    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: false,
      seq: 0,
      reason: 'not_found',
    })
    bridge.sendHumanOps('tab-a', [postNackOp])

    expect(bridge.subscribedWorkflowId).toBeNull()
    expect(bridge.hasPendingSubscribe).toBe(true)
    expect(transport.framesOfType('doc_ops')).toEqual([
      {
        type: 'doc_ops',
        data: {
          v: 1,
          workflow_id: WORKFLOW_ID,
          tab: 'tab-a',
          ops: [preNackOp],
        },
      },
    ])
  })
})

describe('FE-TEARDOWN-1 — teardown completes with a dead socket', () => {
  it('releases every transport listener and the doc when unsubscribe cannot send', () => {
    const { transport, client, bridge, projected } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)

    transport.open = false
    expect(() => {
      bridge.destroy()
      client.destroy()
    }).not.toThrow()

    expect(transport.listenerCount).toBe(0)
    expect(bridge.subscribedWorkflowId).toBeNull()
    expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
      surface: 'agent',
      errorType: 'failure_sending_agent_doc_frame',
      logToConsole: false,
      tags: {
        failure_kind: 'caught_unexpected',
        feature_area: 'agent',
        operation: 'sync',
        outcome: 'recovered',
      },
      level: 'error',
    })

    transport.open = true
    transport.deliver('doc_update', docUpdateFrame(hostDocUpdate()))
    expect(
      projected,
      'a surviving bridge would double-apply every update against the live canvas',
    ).toHaveLength(0)
    expect(bridge.follower.updatesApplied).toBe(0)
  })

  it('a doc_update delivered mid-teardown cannot resurrect the follower', () => {
    const { transport, client, bridge, projected } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    transport.open = false
    bridge.destroy()
    client.destroy()
    transport.open = true

    const second = wire()
    second.transport.open = true
    second.bridge.subscribe(WORKFLOW_ID)
    transport.deliver('doc_update', docUpdateFrame(hostDocUpdate()))
    second.transport.deliver('doc_update', docUpdateFrame(hostDocUpdate()))

    expect(projected).toHaveLength(0)
    expect(second.projected).toHaveLength(1)
  })
})

describe('doc_reset — a lineage break drops the doc and resubscribes from zero', () => {
  it('replaces the follower doc and resubscribes with an empty state vector', () => {
    const { transport, bridge, projected } = wire()
    const resets: unknown[] = []
    let followerSeenDuringReset: unknown = null
    bridge.addEventListener('doc_reset', (event) => {
      if (event instanceof CustomEvent) {
        resets.push(event.detail)
        followerSeenDuringReset = bridge.follower
      }
    })
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    transport.deliver('doc_update', docUpdateFrame(hostDocUpdate()))
    const oldDoc = bridge.follower
    expect(oldDoc.updatesApplied).toBe(1)

    transport.deliver('doc_reset', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      seq: 43,
      lineage_seq: 43,
    })

    expect(bridge.follower).not.toBe(oldDoc)
    expect(bridge.follower.updatesApplied).toBe(0)
    expect(bridge.follower.doc.getMap('nodes').size).toBe(0)
    expect(resets).toEqual([
      { workflowId: WORKFLOW_ID, lineageSeq: 43, seq: 43 },
    ])
    expect(followerSeenDuringReset).toBe(oldDoc)

    const subscribes = transport.framesOfType('doc_subscribe') as {
      data: { state_vector_b64: string }
    }[]
    expect(subscribes).toHaveLength(2)
    expect(subscribes[1].data.state_vector_b64).toBe(
      encodeBase64(Y.encodeStateVector(new Y.Doc())),
    )
    expect(bridge.subscribedWorkflowId).toBe(WORKFLOW_ID)

    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 1, 43),
    )
    expect(bridge.follower.updatesApplied).toBe(1)
    expect(projected).toHaveLength(2)

    const writes = transport.sent
      .map((frame) => JSON.parse(frame) as { type: string })
      .filter(
        (frame) =>
          frame.type !== 'doc_subscribe' && frame.type !== 'doc_unsubscribe',
      )
    expect(writes).toEqual([])
  })

  it('ignores a reset for a workflow it does not follow', () => {
    const { transport, bridge } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    transport.deliver('doc_update', docUpdateFrame(hostDocUpdate()))
    const oldDoc = bridge.follower

    transport.deliver('doc_reset', {
      v: 1,
      workflow_id: 'wf-other',
      seq: 9,
      lineage_seq: 9,
    })

    expect(bridge.follower).toBe(oldDoc)
    expect(bridge.follower.updatesApplied).toBe(1)
    expect(transport.framesOfType('doc_subscribe')).toHaveLength(1)
  })

  it('discards a reset missing lineage_seq instead of falling back to seq', () => {
    const { transport, bridge } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    transport.deliver('doc_update', docUpdateFrame(hostDocUpdate()))
    const oldDoc = bridge.follower

    transport.deliver('doc_reset', { v: 1, workflow_id: WORKFLOW_ID, seq: 43 })

    expect(bridge.follower).toBe(oldDoc)
    expect(bridge.follower.updatesApplied).toBe(1)
    expect(transport.framesOfType('doc_subscribe')).toHaveLength(1)
    expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
      surface: 'agent',
      errorType: 'agent_crdt_invalid_server_frame',
      tags: { frame_type: 'doc_reset' },
      level: 'warning',
    })
  })

  it('a reset on a dead socket still drops the doc; the resubscribe lands on the next reconcile', () => {
    const { transport, bridge } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    transport.deliver('doc_update', docUpdateFrame(hostDocUpdate()))

    transport.open = false
    transport.deliver('doc_reset', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      seq: 43,
      lineage_seq: 43,
    })

    expect(
      bridge.follower.updatesApplied,
      'the lineage break is honoured even though the resubscribe cannot leave',
    ).toBe(0)
    expect(bridge.subscribedWorkflowId).toBeNull()
    expect(bridge.hasPendingSubscribe).toBe(true)

    transport.open = true
    bridge.reconcile()
    expect(bridge.subscribedWorkflowId).toBe(WORKFLOW_ID)
    expect(transport.framesOfType('doc_subscribe')).toHaveLength(2)
  })
})

describe('FE-GAP-1 — a seq jump means a dropped frame and forces a resync', () => {
  it('applies the catch-up update when its seq equals the preceding subscribe acknowledgement', () => {
    const { transport, bridge, projected } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 1,
    })
    expect(bridge.lastSequence).toBe(1)

    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 1),
    )

    expect(projected).toHaveLength(1)
    expect(bridge.follower.updatesApplied).toBe(1)
    expect(bridge.lastSequence).toBe(1)
    expect(transport.framesOfType('doc_subscribe')).toHaveLength(1)
    expect(nodesMap(bridge.follower.doc).get('1')?.toJSON()).toEqual({
      type: 'LoadImage',
      pos: [10, 20],
    })
  })

  it('an already-current follower gets an ack and no catch-up, and stays live from the ack seq', () => {
    const { transport, bridge, projected } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 7,
    })

    expect(bridge.lastSequence).toBe(7)

    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 8),
    )
    expect(projected).toHaveLength(1)
    expect(bridge.lastSequence).toBe(8)
    expect(transport.framesOfType('doc_subscribe')).toHaveLength(1)
  })

  it.for([
    { label: 'absent seq', ack: {} },
    { label: 'seq 0', ack: { seq: 0 } },
  ])(
    'treats a doc_subscribed ok ack with $label as a valid baseline-0 subscription',
    ({ ack }) => {
      const { transport, bridge, projected } = wire()
      transport.open = true
      bridge.subscribe(WORKFLOW_ID)
      transport.deliver('doc_subscribed', {
        v: 1,
        workflow_id: WORKFLOW_ID,
        ok: true,
        ...ack,
      })

      expect(bridge.subscribedWorkflowId).toBe(WORKFLOW_ID)
      expect(bridge.hasPendingSubscribe).toBe(false)
      expect(bridge.lastSequence).toBe(0)
      expect(transport.framesOfType('doc_unsubscribe')).toHaveLength(0)
      expect(transport.framesOfType('doc_subscribe')).toHaveLength(1)

      transport.deliver(
        'doc_update',
        docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 1),
      )
      expect(projected).toHaveLength(1)
      expect(bridge.lastSequence).toBe(1)
      expect(transport.framesOfType('doc_subscribe')).toHaveLength(1)
    },
  )

  it('arms the gap detector from the ack: a first frame beyond ack+1 forces a resync', () => {
    const { transport, bridge, projected } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 1,
    })

    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 3),
    )

    expect(projected).toHaveLength(0)
    expect(bridge.follower.updatesApplied).toBe(0)
    expect(transport.framesOfType('doc_subscribe')).toHaveLength(2)
    expect(bridge.subscribedWorkflowId).toBe(WORKFLOW_ID)
  })

  it('s5-metrics-1: dispatches doc_gap at the exact boundary a jump is detected', () => {
    const { transport, bridge } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 1,
    })

    const gaps: unknown[] = []
    bridge.addEventListener('doc_gap', (event) => {
      gaps.push((event as CustomEvent).detail)
    })

    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 3),
    )

    expect(gaps).toEqual([
      { workflowId: WORKFLOW_ID, expected: 2, received: 3 },
    ])
  })

  it('an update that beats the ack to the follower keeps its baseline when the ack lands', () => {
    const { transport, bridge, projected } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)

    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 5),
    )
    expect(bridge.lastSequence).toBe(5)

    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 4,
    })

    expect(
      bridge.lastSequence,
      'the ack never rewinds an applied baseline',
    ).toBe(5)
    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 5),
    )
    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 6),
    )
    expect(projected).toHaveLength(2)
    expect(bridge.lastSequence).toBe(6)
    expect(transport.framesOfType('doc_subscribe')).toHaveLength(1)
  })

  it('still applies the catch-up (seq == ack) after a live frame beat the ack, then stays live', () => {
    const { transport, bridge, projected } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)

    transport.deliver(
      'doc_update',
      docUpdateFrame(
        hostDocUpdate((doc) => {
          const node = new Y.Map<unknown>()
          node.set('type', 'SaveImage')
          nodesMap(doc).set('2', node)
        }),
        WORKFLOW_ID,
        5,
      ),
    )
    expect(bridge.lastSequence).toBe(5)

    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 4,
    })
    expect(bridge.lastSequence).toBe(5)

    const catchUp = hostDocUpdate((doc) => {
      const node = new Y.Map<unknown>()
      node.set('type', 'PreviewImage')
      nodesMap(doc).set('3', node)
    })
    transport.deliver('doc_update', docUpdateFrame(catchUp, WORKFLOW_ID, 4))
    expect(bridge.follower.updatesApplied).toBe(2)
    expect(nodesMap(bridge.follower.doc).get('3')?.toJSON()).toEqual({
      type: 'PreviewImage',
    })
    expect(
      bridge.lastSequence,
      'the catch-up never rewinds the applied baseline',
    ).toBe(5)

    transport.deliver('doc_update', docUpdateFrame(catchUp, WORKFLOW_ID, 4))
    expect(
      bridge.follower.updatesApplied,
      'the catch-up window is one frame, so a second seq-4 replay is stale',
    ).toBe(2)

    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 6),
    )
    expect(projected).toMatchObject([
      { beforeSubscribeAck: true, catchUp: false },
      { beforeSubscribeAck: false, catchUp: true },
      { beforeSubscribeAck: false, catchUp: false },
    ])
    expect(bridge.lastSequence).toBe(6)
    expect(transport.framesOfType('doc_subscribe')).toHaveLength(1)
  })

  it('a resubscribe forgets the previous ack so the new catch-up re-baselines', () => {
    const { transport, bridge, projected } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 10,
    })
    expect(bridge.lastSequence).toBe(10)

    bridge.resubscribe()
    expect(bridge.lastSequence).toBe(0)

    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 12,
    })
    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 12),
    )
    expect(projected).toHaveLength(1)
    expect(bridge.lastSequence).toBe(12)
    expect(transport.framesOfType('doc_subscribe')).toHaveLength(2)
  })

  it('applies contiguous seqs without resubscribing', () => {
    const { transport, bridge, projected } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 1,
    })

    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 2),
    )
    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 3),
    )

    expect(projected).toHaveLength(2)
    expect(transport.framesOfType('doc_subscribe')).toHaveLength(1)
  })

  it('withholds the gapped frame, retains the exact doc, and replays from its state vector', () => {
    const { transport, bridge, projected } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 1,
    })

    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 2),
    )
    const retained = bridge.follower
    const retainedVector = encodeBase64(retained.stateVector())

    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 4),
    )

    expect(projected).toHaveLength(1)
    expect(bridge.follower).toBe(retained)
    expect(bridge.follower.updatesApplied).toBe(1)
    expect(transport.framesOfType('doc_subscribe')).toHaveLength(2)
    expect(bridge.subscribedWorkflowId).toBe(WORKFLOW_ID)

    const gapSubscribes = transport.framesOfType('doc_subscribe') as {
      data: { state_vector_b64: string }
    }[]
    expect(gapSubscribes[1].data.state_vector_b64).toBe(retainedVector)

    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 4),
    )
    expect(projected).toHaveLength(2)
    expect(bridge.follower).toBe(retained)
    expect(transport.framesOfType('doc_subscribe')).toHaveLength(2)
  })

  it('ignores a duplicate or stale seq and provokes no resubscribe', () => {
    const { transport, bridge, projected } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)

    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 2),
    )
    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 2),
    )

    expect(projected).toHaveLength(1)
    expect(bridge.follower.updatesApplied).toBe(1)
    expect(transport.framesOfType('doc_subscribe')).toHaveLength(1)
  })

  it('s5-metrics-1: dispatches doc_stale at the exact boundary a duplicate is discarded', () => {
    const { transport, bridge } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)

    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 2),
    )

    const stale: unknown[] = []
    bridge.addEventListener('doc_stale', (event) => {
      stale.push((event as CustomEvent).detail)
    })

    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 2),
    )

    expect(stale).toEqual([{ workflowId: WORKFLOW_ID, seq: 2 }])
  })

  it('clears send reality BEFORE re-dispatching the refusal, so listeners observe the unbind synchronously', () => {
    const { transport, bridge } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    const seenDuringDispatch: Array<string | null> = []
    bridge.addEventListener('doc_subscribed', () => {
      seenDuringDispatch.push(bridge.subscribedWorkflowId)
    })

    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: false,
      code: 'not_found',
    })

    expect(seenDuringDispatch).toEqual([null])
  })

  it('a refused subscribe re-opens intent so the next reconcile retries', () => {
    const { transport, bridge } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    expect(bridge.subscribedWorkflowId).toBe(WORKFLOW_ID)

    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: false,
      code: 'not_found',
    })

    expect(bridge.subscribedWorkflowId).toBeNull()
    expect(bridge.hasPendingSubscribe).toBe(true)

    bridge.reconcile()
    expect(bridge.subscribedWorkflowId).toBe(WORKFLOW_ID)
    expect(transport.framesOfType('doc_subscribe')).toHaveLength(2)
  })

  it('ignores a late acknowledgement for the previous workflow', () => {
    const { transport, bridge } = wire()
    transport.open = true
    bridge.subscribe('wf-a')
    bridge.subscribe('wf-b')

    const forwarded: unknown[] = []
    bridge.addEventListener('doc_subscribed', (event) => {
      if (event instanceof CustomEvent) forwarded.push(event.detail)
    })
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: 'wf-a',
      ok: true,
      seq: 9,
    })

    expect(forwarded).toEqual([])
    expect(bridge.subscribedWorkflowId).toBe('wf-b')
  })

  it('still discards a replayed frame after a same-lineage resubscribe', () => {
    const { transport, bridge, projected } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 1,
    })
    const frame = docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 1)
    transport.deliver('doc_update', frame)

    bridge.resubscribe()
    transport.deliver('doc_update', frame)

    expect(projected).toHaveLength(1)
  })
})

describe('subscribe catch-up state', () => {
  it('stays closed until the acknowledged baseline is integrated', () => {
    const { transport, bridge } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)

    expect(bridge.isSubscribeBaselineIntegrated).toBe(false)
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 1,
    })
    expect(bridge.isSubscribeBaselineIntegrated).toBe(false)

    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 1),
    )
    expect(bridge.isSubscribeBaselineIntegrated).toBe(true)
  })

  it('reports a pre-mint baseline only until the first document update', () => {
    const { transport, bridge } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    expect(bridge.isPreMintBaseline).toBe(false)

    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 0,
    })
    expect(bridge.isPreMintBaseline).toBe(true)
    expect(bridge.isSubscribeBaselineIntegrated).toBe(false)

    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 1),
    )
    expect(bridge.isPreMintBaseline).toBe(false)
    expect(bridge.isSubscribeBaselineIntegrated).toBe(true)
  })

  it('reports no pre-mint baseline when a document frame landed before a seq-0 ack', () => {
    const { transport, bridge } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 1),
    )
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 0,
    })

    expect(bridge.lastSequence).toBe(1)
    expect(bridge.isPreMintBaseline).toBe(false)
  })

  it('reports no pre-mint baseline for a document that has a sequence', () => {
    const { transport, bridge } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 3,
    })

    expect(bridge.isPreMintBaseline).toBe(false)
  })

  it('recognizes an already-current same-lineage resubscribe', () => {
    const { transport, bridge } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 1,
    })
    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 1),
    )

    bridge.resubscribe()
    expect(bridge.isSubscribeBaselineIntegrated).toBe(false)
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 1,
    })

    expect(bridge.isSubscribeBaselineIntegrated).toBe(true)
  })

  it('keeps contiguous live progress when it overtakes a resubscribe ack', () => {
    const { transport, bridge } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 1,
    })
    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 1),
    )

    bridge.resubscribe()
    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 2),
    )
    expect(bridge.isSubscribeBaselineIntegrated).toBe(false)

    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 1,
    })

    expect(bridge.isSubscribeBaselineIntegrated).toBe(true)
  })

  it('retains integrated evidence across repeated resubscribe attempts', () => {
    const { transport, bridge } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 1,
    })
    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 1),
    )

    bridge.resubscribe()
    bridge.resubscribe()
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 1,
    })

    expect(bridge.isSubscribeBaselineIntegrated).toBe(true)
  })

  it('retains integrated evidence when a resubscribe is refused and retried', () => {
    const { transport, bridge } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 1,
    })
    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 1),
    )

    bridge.resubscribe()
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: false,
      reason: 'not_found',
    })
    bridge.reconcile()
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 1,
    })

    expect(bridge.isSubscribeBaselineIntegrated).toBe(true)
  })

  it('keeps a gap resubscribe closed until its catch-up frame lands', () => {
    const { transport, bridge } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 1,
    })
    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 1),
    )

    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 3),
    )
    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 4),
    )
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 3,
    })
    expect(bridge.isSubscribeBaselineIntegrated).toBe(false)

    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 3),
    )
    expect(bridge.isSubscribeBaselineIntegrated).toBe(true)
  })

  it.for([
    { code: 'overloaded', remainsIntegrated: true },
    { code: 'resubscribe', remainsIntegrated: false },
    { code: 'unsupported', remainsIntegrated: false },
  ])(
    'handles $code after the subscription confirmed',
    ({ code, remainsIntegrated }) => {
      const { transport, bridge } = wire()
      transport.open = true
      bridge.subscribe(WORKFLOW_ID)
      transport.deliver('doc_subscribed', {
        v: 1,
        workflow_id: WORKFLOW_ID,
        ok: true,
        seq: 1,
      })
      transport.deliver(
        'doc_update',
        docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 1),
      )

      transport.deliver('doc_subscribed', {
        v: 1,
        workflow_id: WORKFLOW_ID,
        ok: false,
        code,
      })

      expect(bridge.isSubscribeBaselineIntegrated).toBe(remainsIntegrated)
    },
  )

  it('stays closed while the caught-up document fails the schema gate', () => {
    const { transport, bridge } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 1,
    })

    transport.deliver(
      'doc_update',
      docUpdateFrame(
        hostDocUpdate((doc) =>
          doc.getMap('meta').set('schema_version', SCHEMA_VERSION + 1),
        ),
        WORKFLOW_ID,
        1,
      ),
    )

    expect(bridge.isSubscribeBaselineIntegrated).toBe(false)
  })

  it('keeps a resubscribe closed when the prior baseline never integrated', () => {
    const { transport, bridge } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 1,
    })
    expect(bridge.isSubscribeBaselineIntegrated).toBe(false)

    bridge.resubscribe()
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 1,
    })

    expect(bridge.isSubscribeBaselineIntegrated).toBe(false)

    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 1),
    )
    expect(bridge.isSubscribeBaselineIntegrated).toBe(true)
  })

  it('keeps a stale non-empty same-lineage document closed', () => {
    const { transport, bridge } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 1,
    })
    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 1),
    )

    bridge.resubscribe()
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 2,
    })
    expect(bridge.isSubscribeBaselineIntegrated).toBe(false)

    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 2),
    )
    expect(bridge.isSubscribeBaselineIntegrated).toBe(true)
  })

  it('does not carry an equal sequence across a lineage change', () => {
    const { transport, bridge } = wire()
    transport.open = true
    bridge.subscribe('wf-a')
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: 'wf-a',
      ok: true,
      seq: 1,
    })
    transport.deliver('doc_update', docUpdateFrame(hostDocUpdate(), 'wf-a', 1))

    bridge.subscribe('wf-b')
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: 'wf-b',
      ok: true,
      seq: 1,
    })

    expect(bridge.isSubscribeBaselineIntegrated).toBe(false)
    transport.deliver('doc_update', docUpdateFrame(hostDocUpdate(), 'wf-b', 1))
    expect(bridge.isSubscribeBaselineIntegrated).toBe(true)
  })

  it('keeps a baseline-zero acknowledgement closed until the document arrives', () => {
    const { transport, bridge } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)

    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
    })

    expect(bridge.isSubscribeBaselineIntegrated).toBe(false)

    transport.deliver(
      'doc_update',
      docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 1),
    )
    expect(bridge.isSubscribeBaselineIntegrated).toBe(true)
  })
})

describe('follower catch-up evidence', () => {
  function frameAt(seq: number) {
    return docUpdateFrame(
      hostDocUpdate((doc) => doc.getMap('meta').set('probe', seq)),
      WORKFLOW_ID,
      seq,
    )
  }

  function acknowledge(transport: SocketTransport, seq: number) {
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq,
    })
  }

  function integratedAtOne() {
    const wired = wire()
    wired.transport.open = true
    wired.bridge.subscribe(WORKFLOW_ID)
    acknowledge(wired.transport, 1)
    wired.transport.deliver('doc_update', frameAt(1))
    return wired
  }

  it('reports a gap when the first pre-ack frame skips past the ack', () => {
    const { transport, bridge } = integratedAtOne()
    const gaps: unknown[] = []
    bridge.addEventListener('doc_gap', (event) => {
      if (event instanceof CustomEvent) gaps.push(event.detail)
    })

    bridge.resubscribe()
    transport.deliver('doc_update', frameAt(9))
    acknowledge(transport, 4)

    expect(gaps).toEqual([
      { workflowId: WORKFLOW_ID, expected: 5, received: 9 },
    ])
    expect(bridge.isSubscribeBaselineIntegrated).toBe(false)
  })

  it('counts contiguous pre-ack frames once the catch-up reaches them', () => {
    const { transport, bridge } = integratedAtOne()

    bridge.resubscribe()
    transport.deliver('doc_update', frameAt(5))
    acknowledge(transport, 4)
    transport.deliver('doc_update', frameAt(4))

    bridge.resubscribe()
    acknowledge(transport, 5)
    expect(bridge.isSubscribeBaselineIntegrated).toBe(true)
  })

  it('stamps outbound operations at least at the acknowledged seq', () => {
    const { transport, bridge } = integratedAtOne()

    bridge.resubscribe()
    acknowledge(transport, 5)

    expect(bridge.lastSequence).toBe(5)
  })
})

describe('FE-KA11-1 — the read-time schema gate fails closed', () => {
  it('accepts a doc the shared package seeded at the version this build reads', () => {
    const { transport, bridge, projected, schemaErrors } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)

    transport.deliver('doc_update', docUpdateFrame(hostDocUpdate()))

    expect(projected).toHaveLength(1)
    expect(schemaErrors).toHaveLength(0)
    expect(bridge.lastSchemaError).toBeNull()
  })

  it('refuses to project a doc whose schema_version is newer than this build', () => {
    const { transport, bridge, projected, schemaErrors } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)

    const newerSchema = hostDocUpdate((doc) =>
      doc.getMap('meta').set('schema_version', SCHEMA_VERSION + 1),
    )
    transport.deliver('doc_update', docUpdateFrame(newerSchema))

    expect(projected).toHaveLength(0)
    expect(
      schemaErrors,
      'the failure is distinguishable, not a silent disconnect',
    ).toEqual([{ workflowId: WORKFLOW_ID, found: SCHEMA_VERSION + 1 }])
    expect(bridge.lastSchemaError).toBeInstanceOf(FollowerSchemaError)
    expect(console.error).toHaveBeenCalled()
  })

  it('un-latches when a later same-lineage frame restores a readable schema_version', () => {
    const { transport, bridge, projected, schemaErrors } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)

    const tooNewForThisReader = SCHEMA_VERSION + 1
    const host = mint({ nodes: [], links: [] }, { types: {} })
    const incompatibleNode = new Y.Map<unknown>()
    incompatibleNode.set('type', 'SchemaV3Node')
    nodesMap(host).set('incompatible', incompatibleNode)
    host.getMap('meta').set('schema_version', tooNewForThisReader)
    const incompatibleUpdate = Y.encodeStateAsUpdate(host)
    const incompatibleState = Y.encodeStateVector(host)
    const follower = bridge.follower

    transport.deliver('doc_update', docUpdateFrame(incompatibleUpdate))

    expect(bridge.lastSchemaError).toBeInstanceOf(FollowerSchemaError)
    expect(nodesMap(follower.doc).get('incompatible')?.get('type')).toBe(
      'SchemaV3Node',
    )
    expect(projected).toHaveLength(0)

    host.getMap('meta').set('schema_version', SCHEMA_VERSION)
    const compatibleNode = new Y.Map<unknown>()
    compatibleNode.set('type', 'SchemaV2Node')
    nodesMap(host).set('compatible', compatibleNode)
    const compatibleUpdate = Y.encodeStateAsUpdate(host, incompatibleState)
    transport.deliver(
      'doc_update',
      docUpdateFrame(compatibleUpdate, WORKFLOW_ID, 2),
    )

    expect(bridge.follower).toBe(follower)
    expect(nodesMap(follower.doc).get('incompatible')?.get('type')).toBe(
      'SchemaV3Node',
    )
    expect(nodesMap(follower.doc).has('compatible')).toBe(true)
    expect(follower.updatesApplied).toBe(2)
    expect(bridge.lastSequence).toBe(2)
    expect(projected).toEqual([expect.objectContaining({ seq: 2 })])
    expect(schemaErrors).toEqual([
      { workflowId: WORKFLOW_ID, found: tooNewForThisReader },
    ])
    expect(bridge.lastSchemaError).toBeNull()
    expect(transport.framesOfType('doc_subscribe')).toHaveLength(1)
  })

  it('refuses a doc that declares no schema_version at all', () => {
    const { transport, bridge, projected, schemaErrors } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)

    const stranger = new Y.Doc()
    stranger.getMap('nodes').set('1', { type: 'LoadImage' })
    transport.deliver(
      'doc_update',
      docUpdateFrame(Y.encodeStateAsUpdate(stranger)),
    )

    expect(projected).toHaveLength(0)
    expect(schemaErrors).toEqual([
      { workflowId: WORKFLOW_ID, found: undefined },
    ])
  })

  it('un-latches an undefined schema_version once a later frame merges a defined one', () => {
    const { transport, bridge, projected, schemaErrors } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)

    const host = new Y.Doc()
    const unreadableNode = new Y.Map<unknown>()
    unreadableNode.set('type', 'LoadImage')
    host.getMap('nodes').set('unreadable-seed', unreadableNode)
    const unreadableState = Y.encodeStateVector(host)
    transport.deliver('doc_update', docUpdateFrame(Y.encodeStateAsUpdate(host)))

    expect(bridge.lastSchemaError).toBeInstanceOf(FollowerSchemaError)
    expect(projected).toHaveLength(0)

    host.getMap('meta').set('schema_version', SCHEMA_VERSION)
    const laterNode = new Y.Map<unknown>()
    laterNode.set('type', 'MarkdownNote')
    nodesMap(host).set('added-after-latch', laterNode)
    const laterUpdate = Y.encodeStateAsUpdate(host, unreadableState)
    transport.deliver('doc_update', docUpdateFrame(laterUpdate, WORKFLOW_ID, 2))

    expect(
      projected,
      'a later schema-valid frame on the same lineage merges and un-latches the gate',
    ).toEqual([expect.objectContaining({ seq: 2 })])
    expect(nodesMap(bridge.follower.doc).has('added-after-latch')).toBe(true)
    expect(nodesMap(bridge.follower.doc).has('unreadable-seed')).toBe(true)
    expect(schemaErrors).toEqual([
      { workflowId: WORKFLOW_ID, found: undefined },
    ])
    expect(bridge.lastSchemaError).toBeNull()
  })

  it('reads the version through the package public API, not a local copy', () => {
    const doc = mint({ nodes: [], links: [] }, { types: {} })
    expect(() => {
      assertReadableSchema(doc)
    }).not.toThrow()

    doc.getMap('meta').set('schema_version', 99)
    expect(() => {
      assertReadableSchema(doc)
    }).toThrow(FollowerSchemaError)
    expect(() => {
      assertReadableSchema(doc)
    }).toThrow(/KA-11/)
  })
})

describe('FEB-5 — switching workflows is a lineage break, never a fold', () => {
  it('replaces the doc and subscribes from an EMPTY state vector on switch', () => {
    const { transport, bridge } = wire()
    const replaced: unknown[] = []
    const switchEvents: string[] = []
    const send = transport.send.bind(transport)
    vi.spyOn(transport, 'send').mockImplementation((frame) => {
      const { type, data } = JSON.parse(frame) as {
        type: string
        data?: { workflow_id?: string }
      }
      if (type === 'doc_subscribe' && data?.workflow_id === 'wf-2')
        switchEvents.push('subscribe')
      return send(frame)
    })
    bridge.addEventListener('follower_replaced', (event) => {
      if (event instanceof CustomEvent) {
        replaced.push(event.detail)
        switchEvents.push('replaced')
      }
    })
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    transport.deliver('doc_update', docUpdateFrame(hostDocUpdate()))
    const oldDoc = bridge.follower
    expect(oldDoc.updatesApplied).toBe(1)

    bridge.subscribe('wf-2')

    expect(bridge.follower).not.toBe(oldDoc)
    expect(bridge.follower.updatesApplied).toBe(0)
    expect(bridge.follower.doc.getMap('nodes').size).toBe(0)
    expect(replaced).toEqual([{ workflowId: 'wf-2' }])
    expect(switchEvents).toEqual(['replaced', 'subscribe'])

    expect(transport.framesOfType('doc_unsubscribe')).toHaveLength(1)
    const subscribes = transport.framesOfType('doc_subscribe') as {
      data: { workflow_id: string; state_vector_b64: string }
    }[]
    expect(subscribes).toHaveLength(2)
    expect(subscribes[1].data.workflow_id).toBe('wf-2')
    expect(subscribes[1].data.state_vector_b64).toBe(
      encodeBase64(Y.encodeStateVector(new Y.Doc())),
    )

    transport.deliver('doc_update', docUpdateFrame(hostDocUpdate(), 'wf-2'))
    expect(bridge.follower.updatesApplied).toBe(1)
  })

  it('re-subscribing to the SAME workflow keeps the doc (same-lineage catch-up)', () => {
    const { transport, bridge } = wire()
    const replaced: unknown[] = []
    bridge.addEventListener('follower_replaced', (event) => {
      replaced.push(event)
    })
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    transport.deliver('doc_update', docUpdateFrame(hostDocUpdate()))
    const oldDoc = bridge.follower

    bridge.subscribe(WORKFLOW_ID)
    bridge.resubscribe()

    expect(bridge.follower).toBe(oldDoc)
    expect(bridge.follower.updatesApplied).toBe(1)
    expect(replaced).toEqual([])
  })

  it('a detach then a switch still breaks lineage: unsubscribe does not empty the doc', () => {
    const { transport, bridge } = wire()
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    transport.deliver('doc_update', docUpdateFrame(hostDocUpdate()))
    const oldDoc = bridge.follower

    bridge.unsubscribe()
    bridge.subscribe('wf-2')

    expect(bridge.follower).not.toBe(oldDoc)
    expect(bridge.follower.updatesApplied).toBe(0)
  })

  it('a switch on a dead socket still replaces the doc and announces it', () => {
    const { transport, bridge } = wire()
    const replaced: unknown[] = []
    bridge.addEventListener('follower_replaced', (event) => {
      if (event instanceof CustomEvent) replaced.push(event.detail)
    })
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    transport.deliver('doc_update', docUpdateFrame(hostDocUpdate()))

    transport.open = false
    bridge.subscribe('wf-2')

    expect(bridge.follower.updatesApplied).toBe(0)
    expect(
      replaced,
      'the lineage break is honoured while the subscribe cannot leave, so consumers rebind',
    ).toEqual([{ workflowId: 'wf-2' }])
    expect(bridge.subscribedWorkflowId).toBeNull()
    expect(bridge.hasPendingSubscribe).toBe(true)

    transport.open = true
    bridge.reconcile()
    expect(bridge.subscribedWorkflowId).toBe('wf-2')
  })
})

describe('doc_subscribe_sent — the ack-timeout arming signal', () => {
  function observeSent(bridge: LayoutFollowerBridge): unknown[] {
    const sent: unknown[] = []
    bridge.addEventListener('doc_subscribe_sent', (event) => {
      if (event instanceof CustomEvent) sent.push(event.detail)
    })
    return sent
  }

  it('is dispatched once per subscribe frame that leaves the transport', () => {
    const { transport, bridge } = wire()
    const sent = observeSent(bridge)
    transport.open = true

    bridge.subscribe(WORKFLOW_ID)
    bridge.reconcile()

    expect(sent).toEqual([{ workflowId: WORKFLOW_ID }])
  })

  it('is not dispatched while the frame cannot leave a closed socket', () => {
    const { transport, bridge } = wire()
    const sent = observeSent(bridge)

    bridge.subscribe(WORKFLOW_ID)
    expect(sent).toEqual([])

    transport.open = true
    bridge.reconcile()
    expect(sent).toEqual([{ workflowId: WORKFLOW_ID }])
  })

  it('reports whether an explicit resubscribe left the socket', () => {
    const { transport, bridge } = wire()
    bridge.subscribe(WORKFLOW_ID)

    expect(bridge.resubscribe()).toBe(false)

    transport.open = true
    expect(bridge.resubscribe()).toBe(true)
  })

  it.for([
    {
      label: 'an explicit resubscribe',
      provoke: ({ bridge }: ReturnType<typeof wire>) => bridge.resubscribe(),
    },
    {
      label: 'a gap-forced resync',
      provoke: ({ transport }: ReturnType<typeof wire>) => {
        transport.deliver('doc_subscribed', {
          v: 1,
          workflow_id: WORKFLOW_ID,
          ok: true,
          seq: 1,
        })
        transport.deliver(
          'doc_update',
          docUpdateFrame(hostDocUpdate(), WORKFLOW_ID, 3),
        )
      },
    },
    {
      label: 'a doc_reset',
      provoke: ({ transport }: ReturnType<typeof wire>) =>
        transport.deliver('doc_reset', {
          v: 1,
          workflow_id: WORKFLOW_ID,
          seq: 43,
          lineage_seq: 43,
        }),
    },
  ])('is dispatched again on $label', ({ provoke }) => {
    const wired = wire()
    const sent = observeSent(wired.bridge)
    wired.transport.open = true
    wired.bridge.subscribe(WORKFLOW_ID)

    provoke(wired)

    expect(sent).toEqual([
      { workflowId: WORKFLOW_ID },
      { workflowId: WORKFLOW_ID },
    ])
    expect(wired.transport.framesOfType('doc_subscribe')).toHaveLength(2)
  })

  it('accepts a late acknowledgement of a superseded subscribe to the same workflow', () => {
    const { transport, bridge } = wire()
    const acks: unknown[] = []
    bridge.addEventListener('doc_subscribed', (event) => {
      if (event instanceof CustomEvent) acks.push(event.detail)
    })
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    bridge.resubscribe()

    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 2,
    })

    expect(acks).toEqual([
      expect.objectContaining({ workflowId: WORKFLOW_ID, ok: true, seq: 2 }),
    ])
    expect(bridge.lastSequence).toBe(2)
    expect(bridge.subscribedWorkflowId).toBe(WORKFLOW_ID)
  })

  it('a slow first subscribe answered after the retry merges idempotently with no stale or gap signal', () => {
    const { transport, bridge } = wire()
    const stale: unknown[] = []
    const gaps: unknown[] = []
    bridge.addEventListener('doc_stale', (event) => {
      if (event instanceof CustomEvent) stale.push(event.detail)
    })
    bridge.addEventListener('doc_gap', (event) => {
      if (event instanceof CustomEvent) gaps.push(event.detail)
    })
    transport.open = true
    bridge.subscribe(WORKFLOW_ID)
    bridge.resubscribe()
    const catchUp = hostDocUpdate()

    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 2,
    })
    transport.deliver('doc_update', docUpdateFrame(catchUp, WORKFLOW_ID, 2))
    transport.deliver('doc_subscribed', {
      v: 1,
      workflow_id: WORKFLOW_ID,
      ok: true,
      seq: 2,
    })
    transport.deliver('doc_update', docUpdateFrame(catchUp, WORKFLOW_ID, 2))

    expect(nodesMap(bridge.follower.doc).size).toBe(1)
    expect(stale).toEqual([])
    expect(gaps).toEqual([])
    expect(bridge.lastSequence).toBe(2)
    expect(transport.framesOfType('doc_subscribe')).toHaveLength(2)
  })
})
