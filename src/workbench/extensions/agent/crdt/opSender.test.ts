import type { Op } from '@comfyorg/comfy-multi-player'
import { reportError } from '@comfyorg/telemetry/reportError'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import type { Mock } from 'vitest'

import { api } from '@/scripts/api'

import type { DocOp } from './docFrameClient'
import type { GraphOperation } from './graphOperations'
import {
  mintWireOps,
  WIRE_MAX_BATCH_BYTES,
  WIRE_MAX_OPS_PER_BATCH,
} from './opEnvelope'
import { createOpSender } from './opSender'
import type { BatchOutcome, OpsResultView } from './opSender'

const devLogState = vi.hoisted(() => ({
  recordDevEvent: vi.fn(),
}))

vi.mock(import('./crdtLog'), () => ({
  recordDevEvent: devLogState.recordDevEvent,
}))

const WORKFLOW = 'wf-1'
const TAB = 'tab-1'
const ACTOR = 'human:test-user:tab-1'

type SettlementListener = (outcome: BatchOutcome) => void
type SettlementSummary = { state: BatchOutcome['state']; nodeIds: unknown[] }
type AddNodeOperation = Extract<GraphOperation, { op: 'add_node' }>

function nodeIdsOf(ops: ReadonlyArray<Op | DocOp>): unknown[] {
  return ops.map((op) => ('node_id' in op ? op.node_id : undefined))
}

function summarizeSettlement(outcome: BatchOutcome): SettlementSummary {
  return {
    state: outcome.state,
    nodeIds: nodeIdsOf(outcome.ops),
  }
}

function reportsOfType(errorType: string) {
  return vi
    .mocked(reportError)
    .mock.calls.filter(([, options]) => options.errorType === errorType)
}

const detachListenerFailureCases = [
  [
    'in-flight',
    (
      listener: Mock<SettlementListener>,
      _record: SettlementListener,
      fail: SettlementListener,
    ) => listener.mockImplementationOnce(fail),
    [
      { state: 'undeliverable', nodeIds: [2] },
      { state: 'undeliverable', nodeIds: [3] },
    ],
  ],
  [
    'queued',
    (
      listener: Mock<SettlementListener>,
      record: SettlementListener,
      fail: SettlementListener,
    ) => listener.mockImplementationOnce(record).mockImplementationOnce(fail),
    [
      { state: 'unconfirmed', nodeIds: [1] },
      { state: 'undeliverable', nodeIds: [3] },
    ],
  ],
  [
    'open',
    (
      listener: Mock<SettlementListener>,
      record: SettlementListener,
      fail: SettlementListener,
    ) =>
      listener
        .mockImplementationOnce(record)
        .mockImplementationOnce(record)
        .mockImplementationOnce(fail),
    [
      { state: 'unconfirmed', nodeIds: [1] },
      { state: 'undeliverable', nodeIds: [2] },
    ],
  ],
] as const satisfies ReadonlyArray<
  readonly [
    string,
    (
      listener: Mock<SettlementListener>,
      record: SettlementListener,
      fail: SettlementListener,
    ) => unknown,
    readonly SettlementSummary[],
  ]
>

function addNode(id: number): AddNodeOperation {
  return {
    op: 'add_node',
    node_id: id,
    class_type: 'TestNode',
    pos: [0, 0],
    node: { id, type: 'TestNode' },
  }
}

const MINTED_COUNTER = 1000
const LIFTED_COUNTER = 9_007_199_254_739_001
const LIFT_GROWTH_PER_OP =
  2 * (String(LIFTED_COUNTER).length - String(MINTED_COUNTER).length)
const CAP_FILLING_OP_BYTES =
  WIRE_MAX_BATCH_BYTES / WIRE_MAX_OPS_PER_BATCH - LIFT_GROWTH_PER_OP / 2

function wireBytesOf(operation: GraphOperation, baseVersion: number): number {
  return new TextEncoder().encode(
    JSON.stringify({
      ...operation,
      op_id: 'f'.repeat(32),
      actor: ACTOR,
      base_version: baseVersion,
      stamp: [baseVersion, ACTOR],
    }),
  ).length
}

function paddedAddNode(id: number, bytes: number): AddNodeOperation {
  const operation = addNode(id)
  const padded = { ...operation.node, pad: '' }
  operation.node = padded
  padded.pad = 'x'.repeat(bytes - wireBytesOf(operation, MINTED_COUNTER))
  return operation
}

function batchBytesOf(ops: readonly DocOp[]): number {
  return ops.reduce(
    (total, op) => total + new TextEncoder().encode(JSON.stringify(op)).length,
    0,
  )
}

function circularAddNode(id: number): AddNodeOperation {
  const operation = addNode(id)
  const node: AddNodeOperation['node'] & Record<string, unknown> = {
    ...operation.node,
  }
  node.circular = node
  operation.node = node
  return operation
}

function clearDisguisedAddNode(id: number): AddNodeOperation {
  const operation: AddNodeOperation & Record<string, unknown> = addNode(id)
  operation.toJSON = function serializeAsClear(this: Op) {
    return { ...this, op: 'clear' }
  }
  return operation
}

function enqueueNodeBacklog(
  sender: ReturnType<typeof createOpSender>,
  count: number,
): void {
  for (let id = 0; id < count; id++) sender.enqueue([addNode(id)])
}

function disconnect(linkId: number): GraphOperation {
  return { op: 'disconnect', link_id: linkId, to_node: 2, to_slot: 0 }
}

function connect(linkId: number): GraphOperation {
  return {
    op: 'connect',
    link_id: linkId,
    from_node: 1,
    from_slot: 0,
    to_node: 2,
    to_slot: 0,
    link_type: 'IMAGE',
  }
}

describe('createOpSender', () => {
  let sent: Array<{ workflowId: string; tab: string; ops: readonly DocOp[] }>
  let settled: BatchOutcome[]
  let resultListener: ((result: OpsResultView) => void) | null
  let transportUp: boolean
  let transportThrows: boolean
  let boundWorkflow: string | null
  let observedSequence: number
  let observedCounter: number | undefined
  let actor: string
  let sender: ReturnType<typeof createOpSender>
  let settleBatch: (outcome: BatchOutcome) => void
  const unsubscribe = vi.fn(() => {
    resultListener = null
  })

  function ackInFlight(): void {
    const last = sent[sent.length - 1]
    resultListener?.({
      ok: true,
      applied: last.ops.map((op) => op.op_id),
      skipped: [],
    })
  }

  function acknowledgePending(maximumBatches: number): void {
    for (
      let remaining = maximumBatches;
      remaining > 0 && sender.pending() > 0;
      remaining--
    ) {
      ackInFlight()
    }
  }

  beforeEach(() => {
    vi.useFakeTimers()
    sent = []
    settled = []
    resultListener = null
    transportUp = true
    transportThrows = false
    boundWorkflow = WORKFLOW
    observedSequence = 41
    observedCounter = undefined
    actor = ACTOR
    settleBatch = (outcome) => settled.push(outcome)
    sender = createOpSender({
      sendOps: (workflowId, tab, ops) => {
        if (transportThrows) throw new Error('frame serialization failed')
        if (!transportUp) return false
        sent.push({ workflowId, tab, ops })
        return true
      },
      onOpsResult: (listener) => {
        resultListener = listener
        return unsubscribe
      },
      workflowId: () => boundWorkflow,
      tab: TAB,
      actor: () => actor,
      baseVersion: () => observedSequence,
      observedCounter: () => observedCounter,
      onBatchSettled: (outcome) => settleBatch(outcome),
    })
  })

  afterEach(() => {
    sender.detach()
  })

  it.for([
    ['undeliverable', false, WORKFLOW, 3_000, 'detached'],
    ['undeliverable', true, null, 0, 'unbound'],
    ['unconfirmed', true, WORKFLOW, 0, 'detached'],
    ['unacknowledged', true, WORKFLOW, 20_000, 'result_timeout'],
  ] as const)(
    'reports %s exactly once with transport=%s, workflow=%s, elapsed=%s',
    ([state, available, workflow, elapsed, code]) => {
      transportUp = available
      boundWorkflow = workflow
      const previousClientId = api.clientId
      api.clientId = 'api-tab'
      onTestFinished(() => {
        api.clientId = previousClientId
      })

      sender.enqueue([addNode(7), addNode(12)])
      vi.advanceTimersByTime(elapsed)
      sender.detach()
      sender.abortAll()
      vi.advanceTimersByTime(60_000)

      expect(settled).toHaveLength(1)
      expect(settled[0].state).toBe(state)
      expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
        surface: 'agent',
        errorType: `failure_syncing_agent_edit_${state}`,
        fingerprint: [`failure_syncing_agent_edit_${state}`],
        level: 'error',
        tags: { tab: 'api-tab', outcome: state, code },
        context: {
          code,
          workflowId: workflow ?? undefined,
          opId: settled[0].ops[0].op_id,
          opIds: settled[0].ops.map((op) => op.op_id),
          operations: ['add_node', 'add_node'],
        },
      })
    },
  )

  it('mints once and sends a doc_ops batch with the wire envelope', () => {
    sender.enqueue([addNode(1), addNode(2)])

    expect(sent).toHaveLength(1)
    expect(sent[0].workflowId).toBe(WORKFLOW)
    expect(sent[0].tab).toBe(TAB)
    expect(sent[0].ops).toHaveLength(2)
    for (const [index, op] of sent[0].ops.entries()) {
      expect(op.op_id).toMatch(/^[0-9a-f]{32}$/)
      expect(op.actor).toBe(ACTOR)
      expect(op.base_version).toBe(41 + index)
      expect(op.stamp).toEqual([41 + index, ACTOR])
    }
  })

  it('returns the admitted ops with the op ids they are sent under', () => {
    const admitted = sender.admit([addNode(1), addNode(2)])
    sender.flush()

    expect(admitted.map((op) => op.op_id)).toEqual(
      sent[0].ops.map((op) => op.op_id),
    )
  })

  it('orders a reconnect after its disconnect before the host sequence advances', () => {
    sender.admit([disconnect(1)])
    sender.admit([connect(2)])
    sender.flush()

    expect(sent[0].ops.map((op) => op.base_version)).toEqual([41, 42])
  })

  it('restarts local operation versions after a document reset', () => {
    sender.enqueue([addNode(1)])
    sender.abortAll()
    sender.enqueue([addNode(2)])

    expect(sent[1].ops[0].base_version).toBe(41)
  })

  it('a document reset restarts only the reset document, not every workflow visited', () => {
    sender.admit([addNode(1)])
    sender.admit([addNode(2)])
    sender.flush()
    boundWorkflow = 'wf-2'
    sender.admit([addNode(3)])
    sender.abortAll()
    sender.admit([addNode(4)])
    // Back on wf-1 before its re-subscribe is acknowledged.
    boundWorkflow = WORKFLOW
    observedSequence = 0
    sender.admit([addNode(5)])

    expect(
      sender.pendingOps().map(({ workflowId, ops }) => ({
        workflowId,
        versions: ops.map((op) => op.base_version),
      })),
    ).toEqual([
      { workflowId: 'wf-2', versions: [41] },
      { workflowId: WORKFLOW, versions: [43] },
    ])
  })

  it('an admission taken while unbound leaves the bound workflow its own counter', () => {
    sender.admit([addNode(1)])
    boundWorkflow = null

    sender.admit([addNode(2)])

    boundWorkflow = WORKFLOW
    sender.admit([addNode(3)])
    sender.flush()

    expect(
      sender
        .pendingOps()
        .flatMap(({ ops }) => ops.map((op) => op.base_version)),
    ).toEqual([41, 42])
    expect(settled.map(summarizeSettlement)).toEqual([
      { state: 'undeliverable', nodeIds: [2] },
    ])
  })

  it('keeps one Lamport counter per workflow across a switch away and back', () => {
    sender.admit([addNode(1)])
    boundWorkflow = 'wf-2'
    sender.admit([addNode(2)])
    boundWorkflow = WORKFLOW
    sender.admit([addNode(3)])
    sender.flush()

    const minted = sender.pendingOps().map(({ workflowId, ops }) => ({
      workflowId,
      versions: ops.map((op) => op.base_version),
    }))
    expect(minted).toEqual([
      { workflowId: WORKFLOW, versions: [41] },
      { workflowId: 'wf-2', versions: [41] },
      { workflowId: WORKFLOW, versions: [42] },
    ])
  })

  it('keeps a workflow its counter while a re-subscribe has not been acknowledged', () => {
    sender.admit([addNode(1)])
    sender.admit([addNode(2)])
    boundWorkflow = 'wf-2'
    observedSequence = 0
    sender.admit([addNode(3)])
    boundWorkflow = WORKFLOW
    sender.admit([addNode(4)])
    sender.flush()

    expect(
      sender.pendingOps().map(({ workflowId, ops }) => ({
        workflowId,
        versions: ops.map((op) => op.base_version),
      })),
    ).toEqual([
      { workflowId: WORKFLOW, versions: [41, 42] },
      { workflowId: 'wf-2', versions: [0] },
      { workflowId: WORKFLOW, versions: [43] },
    ])
  })

  it('mints past every stamp in a multi-operation admission', () => {
    sender.admit([addNode(1), addNode(2), addNode(3)])
    sender.admit([addNode(4)])
    sender.flush()

    expect(
      sender
        .pendingOps()
        .flatMap(({ ops }) => ops.map((op) => op.base_version)),
    ).toEqual([41, 42, 43, 44])
  })

  it('mints from the observed sequence once the document advances past this actor', () => {
    sender.admit([addNode(1)])
    observedSequence = 90
    sender.admit([addNode(2)])
    sender.flush()

    expect(
      sender
        .pendingOps()
        .flatMap(({ ops }) => ops.map((op) => op.base_version)),
    ).toEqual([41, 90])
  })

  it('serializes batches: the next sends only after the result settles the first', () => {
    sender.enqueue([addNode(1)])
    sender.enqueue([addNode(2)])
    expect(sent).toHaveLength(1)
    expect(sender.pending()).toBe(2)

    ackInFlight()

    expect(sent).toHaveLength(2)
    expect(settled).toHaveLength(1)
    expect(settled[0].state).toBe('acknowledged')

    ackInFlight()
    expect(sender.pending()).toBe(0)
    expect(settled).toHaveLength(2)
  })

  it('retries a down transport with the SAME minted ops and never re-mints', () => {
    transportUp = false
    sender.enqueue([addNode(1)])
    expect(sent).toHaveLength(0)

    transportUp = true
    vi.advanceTimersByTime(500)

    expect(sent).toHaveLength(1)
    expect(sent[0].workflowId).toBe(WORKFLOW)
    const firstIds = sent[0].ops.map((op) => op.op_id)

    ackInFlight()
    expect(settled[0].state).toBe('acknowledged')
    expect(
      settled[0].state === 'acknowledged' &&
        settled[0].ops.map((op) => op.op_id),
    ).toEqual(firstIds)
  })

  it('never re-addresses a queued batch: an unbound mint-time workflow settles it undeliverable at once', () => {
    sender.enqueue([addNode(1)])
    sender.enqueue([addNode(2)])
    sender.enqueue([addNode(3)])
    boundWorkflow = 'wf-2'

    ackInFlight()

    expect(sent).toHaveLength(1)
    expect(settled.map((outcome) => outcome.state)).toEqual([
      'acknowledged',
      'undeliverable',
      'undeliverable',
    ])
    expect(settled[1].ops[0].op_id).not.toBe(settled[2].ops[0].op_id)
  })

  it('a bound workflow restored before the next send still carries the queued batch', () => {
    sender.enqueue([addNode(1)])
    sender.enqueue([addNode(2)])
    boundWorkflow = null
    boundWorkflow = WORKFLOW

    ackInFlight()

    expect(sent).toHaveLength(2)
    expect(sent[1].workflowId).toBe(WORKFLOW)
  })

  it('settles a transmitted in-flight batch unconfirmed at the silence resend once its workflow is unbound', () => {
    sender.enqueue([addNode(1)])
    boundWorkflow = null

    vi.advanceTimersByTime(10_000)

    expect(sent).toHaveLength(1)
    expect(settled).toEqual([{ state: 'unconfirmed', ops: expect.any(Array) }])
  })

  it('abortIfUnbound settles a transmitted in-flight batch unconfirmed immediately, without waiting the 10s silence window', () => {
    sender.enqueue([addNode(1)])
    boundWorkflow = null

    sender.abortIfUnbound()

    expect(settled).toEqual([{ state: 'unconfirmed', ops: expect.any(Array) }])
    // No resend was burned reaching this outcome.
    expect(sent).toHaveLength(1)
  })

  it('abortIfUnbound frees the queue for the next bound batch immediately', () => {
    sender.enqueue([addNode(1)])
    boundWorkflow = 'wf-2'
    sender.enqueue([addNode(2)])
    expect(sent).toHaveLength(1)

    sender.abortIfUnbound()

    expect(sent).toHaveLength(2)
    expect(sent[1].workflowId).toBe('wf-2')
    expect(settled[0].state).toBe('unconfirmed')
    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
      expect.objectContaining({
        context: expect.objectContaining({
          code: 'unbound',
          workflowId: WORKFLOW,
        }),
      }),
    )
  })

  it('abortIfUnbound reports which caller triggered it, so a subscribe refusal is distinguishable from a retarget', () => {
    sender.enqueue([addNode(1)])
    boundWorkflow = null

    sender.abortIfUnbound('subscribe_refused')

    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
      expect.objectContaining({
        tags: expect.objectContaining({ reason: 'subscribe_refused' }),
        context: expect.objectContaining({
          code: 'unbound',
          reason: 'subscribe_refused',
        }),
      }),
    )
  })

  it('abortIfUnbound omits the reason tag/context when the caller gives none', () => {
    sender.enqueue([addNode(1)])
    boundWorkflow = null

    sender.abortIfUnbound()

    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
      expect.objectContaining({
        tags: expect.not.objectContaining({ reason: expect.anything() }),
        context: expect.objectContaining({
          code: 'unbound',
          reason: undefined,
        }),
      }),
    )
  })

  it('drains 20,000 queued batches after unbinding without overflowing the stack', () => {
    enqueueNodeBacklog(sender, 20_000)
    boundWorkflow = null

    expect(() => sender.abortIfUnbound()).not.toThrow()
    expect(settled).toHaveLength(20_000)
    expect(settled[0].state).toBe('unconfirmed')
    expect(
      settled.slice(1).every(({ state }) => state === 'undeliverable'),
    ).toBe(true)
    expect(
      new Set(settled.flatMap((outcome) => outcome.ops.map((op) => op.op_id)))
        .size,
    ).toBe(20_000)
    expect(sender.pending()).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('drains an old-workflow backlog before sending the next workflow batch', () => {
    enqueueNodeBacklog(sender, 20_000)
    boundWorkflow = 'wf-2'
    sender.enqueue([addNode(20_000)])

    expect(() => sender.abortIfUnbound()).not.toThrow()
    expect(settled).toHaveLength(20_000)
    expect(sent).toHaveLength(2)
    expect(sent[1].workflowId).toBe('wf-2')
    expect(sent[1].ops[0]).toMatchObject({ node_id: 20_000 })
    expect(sender.pending()).toBe(1)

    ackInFlight()
    expect(settled).toHaveLength(20_001)
    expect(settled.at(-1)?.state).toBe('acknowledged')
    expect(sender.pending()).toBe(0)
  })

  it('abortIfUnbound cascades through every queued batch minted for the dead workflow, synchronously', () => {
    sender.enqueue([addNode(1)])
    sender.enqueue([addNode(2)])
    sender.enqueue([addNode(3)])
    boundWorkflow = 'wf-2'
    sender.enqueue([addNode(4)])
    expect(sent).toHaveLength(1)

    sender.abortIfUnbound()

    // No timer advance: settle -> pump -> transmit re-reads the binding and
    // settles each wf-1 batch in turn until it reaches the wf-2 one. Only the
    // first had left the client.
    expect(settled.map((outcome) => outcome.state)).toEqual([
      'unconfirmed',
      'undeliverable',
      'undeliverable',
    ])
    expect(sent).toHaveLength(2)
    expect(sent[1].workflowId).toBe('wf-2')
    expect(sender.pending()).toBe(1)
  })

  it('abortIfUnbound attributes its reason to every cascaded queued batch for the dead workflow, not just the first', () => {
    sender.enqueue([addNode(1)])
    sender.enqueue([addNode(2)])
    sender.enqueue([addNode(3)])
    boundWorkflow = 'wf-2'
    sender.enqueue([addNode(4)])

    sender.abortIfUnbound('retarget')

    const unboundReports = vi
      .mocked(reportError)
      .mock.calls.filter(([, options]) => options.tags?.code === 'unbound')
    expect(unboundReports).toHaveLength(3)
    expect(
      unboundReports.every(
        ([, options]) => options.tags?.reason === 'retarget',
      ),
    ).toBe(true)
    expect(sent[1].workflowId).toBe('wf-2')
  })

  it('abortIfUnbound attributes its reason to every dead-workflow batch while delivery is suspended', () => {
    sender.enqueue([addNode(1)])
    sender.enqueue([addNode(2)])
    sender.enqueue([addNode(3)])
    boundWorkflow = 'wf-2'
    sender.enqueue([addNode(4)])
    sender.suspend()

    sender.abortIfUnbound('subscribe_refused')

    const unboundReports = vi
      .mocked(reportError)
      .mock.calls.filter(([, options]) => options.tags?.code === 'unbound')
    expect(unboundReports).toHaveLength(3)
    expect(
      unboundReports.every(
        ([, options]) => options.tags?.reason === 'subscribe_refused',
      ),
    ).toBe(true)
    expect(sender.pending()).toBe(1)
    expect(sent).toHaveLength(1)

    sender.resume()
    expect(sent[1].workflowId).toBe('wf-2')
  })

  it('keeps the next batch parked when settlement rebinds its workflow while suspended', () => {
    sender.enqueue([addNode(1)])
    sender.enqueue([addNode(2)])
    boundWorkflow = 'wf-2'
    sender.suspend()
    settleBatch = (outcome) => {
      settled.push(outcome)
      boundWorkflow = WORKFLOW
    }

    sender.abortIfUnbound('retarget')

    expect(sent).toHaveLength(1)
    expect(sender.pending()).toBe(1)
    sender.resume()
    expect(sent).toHaveLength(2)
    expect(sent[1].workflowId).toBe(WORKFLOW)
  })

  it('abortIfUnbound clears a pending send retry so no timer outlives the batch', () => {
    transportUp = false
    sender.enqueue([addNode(1)])
    expect(vi.getTimerCount()).toBe(1)
    boundWorkflow = null

    sender.abortIfUnbound()

    expect(settled.map((outcome) => outcome.state)).toEqual(['undeliverable'])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('abortIfUnbound is a no-op while the in-flight batch is still addressed to the bound workflow', () => {
    sender.enqueue([addNode(1)])

    sender.abortIfUnbound()

    expect(settled).toHaveLength(0)
    expect(sent).toHaveLength(1)
  })

  it('abortIfUnbound is a no-op with no batch in flight', () => {
    expect(() => sender.abortIfUnbound()).not.toThrow()
    expect(settled).toHaveLength(0)
  })

  it('an unbound workflow at the resend frees the queue for the next bound batch without a retry burn', () => {
    sender.enqueue([addNode(1)])
    boundWorkflow = 'wf-2'
    sender.enqueue([addNode(2)])
    expect(sent).toHaveLength(1)

    vi.advanceTimersByTime(10_000)

    expect(sent).toHaveLength(2)
    expect(sent[1].workflowId).toBe('wf-2')
    expect(settled[0].state).toBe('unconfirmed')
  })

  it('holds a batch the transport retry budget could not carry', () => {
    transportUp = false
    sender.enqueue([addNode(1)])

    vi.advanceTimersByTime(500 * 6)

    expect(sent).toHaveLength(0)
    expect(settled).toEqual([])
    expect(sender.pending()).toBe(1)
  })

  it('resends the held batch unchanged when the transport returns', () => {
    transportUp = false
    sender.enqueue([addNode(1)])
    vi.advanceTimersByTime(500 * 6)
    sender.enqueue([addNode(2)])
    vi.advanceTimersByTime(500 * 6)

    transportUp = true
    sender.retryTransport()
    expect(sent.map((frame) => frame.ops.map((op) => op.op))).toEqual([
      ['add_node'],
    ])
    const [firstOpId] = sent[0].ops.map((op) => op.op_id)
    resultListener?.({
      ok: true,
      seq: 42,
      applied: [firstOpId],
      skipped: [],
      workflowId: WORKFLOW,
    })

    expect(settled).toEqual([
      {
        state: 'acknowledged',
        ops: expect.any(Array),
        result: expect.any(Object),
      },
    ])
    expect(sent).toHaveLength(2)
    expect(sent[1].ops[0].op_id).not.toBe(firstOpId)
  })

  it('does not send a held batch after the signed-in actor changes', () => {
    transportUp = false
    sender.enqueue([addNode(1)])
    vi.advanceTimersByTime(500 * 6)

    actor = 'human:account-b:tab'
    transportUp = true
    sender.retryTransport()

    expect(sent).toHaveLength(0)
    expect(settled).toEqual([
      expect.objectContaining({ state: 'undeliverable' }),
    ])
  })

  it('settles held batches immediately when the identity owner changes', () => {
    transportUp = false
    sender.enqueue([addNode(1)])

    sender.abortForIdentityChange()

    expect(sender.pending()).toBe(0)
    expect(settled).toEqual([
      expect.objectContaining({ state: 'undeliverable' }),
    ])
  })

  it('stamps a new op above the highest counter in the document', () => {
    observedCounter = 90

    sender.enqueue([addNode(1)])

    expect(sent[0].ops[0]).toMatchObject({
      base_version: 91,
      stamp: [91, ACTOR],
    })
  })

  it('stamps a held batch above what arrived while it waited, keeping its op_id', () => {
    transportUp = false
    sender.enqueue([addNode(1), addNode(2)])
    vi.advanceTimersByTime(500 * 6)
    const [held] = sender.pendingOps()
    const heldIds = held.ops.map((op) => op.op_id)

    observedCounter = 90
    transportUp = true
    sender.retryTransport()

    expect(sent[0].ops.map((op) => op.op_id)).toEqual(heldIds)
    expect(sent[0].ops.map((op) => op.base_version)).toEqual([91, 92])
    expect(sent[0].ops.map((op) => op.stamp)).toEqual([
      [91, ACTOR],
      [92, ACTOR],
    ])
  })

  it('keeps later held batches above the one sent before them', () => {
    transportUp = false
    sender.enqueue([addNode(1), addNode(2)])
    vi.advanceTimersByTime(500 * 6)
    sender.enqueue([addNode(3)])

    observedCounter = 90
    transportUp = true
    sender.retryTransport()
    ackInFlight()

    expect(sent[1].ops[0].base_version).toBe(93)
    sender.enqueue([addNode(4)])
    ackInFlight()
    expect(sent[2].ops[0].base_version).toBe(94)
  })

  it('keeps a cap-filling held batch inside the wire byte cap once lifted', () => {
    observedSequence = MINTED_COUNTER
    const operations = Array.from(
      { length: WIRE_MAX_OPS_PER_BATCH },
      (_, index) => paddedAddNode(index + 1, CAP_FILLING_OP_BYTES),
    )
    transportUp = false
    sender.enqueue(operations)
    vi.advanceTimersByTime(500 * 6)

    observedCounter = LIFTED_COUNTER - 1
    transportUp = true
    sender.retryTransport()
    acknowledgePending(operations.length)

    expect(sender.pending()).toBe(0)
    expect(sent[0].ops[0].base_version).toBe(LIFTED_COUNTER)
    expect(sent.flatMap(({ ops }) => ops.map((op) => op.op_id))).toHaveLength(
      WIRE_MAX_OPS_PER_BATCH,
    )
    expect(
      Math.max(...sent.map(({ ops }) => batchBytesOf(ops))),
    ).toBeLessThanOrEqual(WIRE_MAX_BATCH_BYTES)
  })

  it('leaves a batch as minted when lifting it would leave the safe integers', () => {
    transportUp = false
    sender.enqueue([addNode(1)])
    vi.advanceTimersByTime(500 * 6)

    observedCounter = Number.MAX_SAFE_INTEGER
    transportUp = true
    sender.retryTransport()

    expect(sent[0].ops[0].base_version).toBe(41)
  })

  it('leaves a held batch as minted when only its highest op would overflow', () => {
    transportUp = false
    sender.enqueue([addNode(1), addNode(2)])
    vi.advanceTimersByTime(500 * 6)

    observedCounter = Number.MAX_SAFE_INTEGER - 1
    transportUp = true
    sender.retryTransport()

    expect(sent[0].ops.map((op) => op.base_version)).toEqual([41, 42])
    expect(sent[0].ops.map((op) => op.stamp)).toEqual([
      [41, ACTOR],
      [42, ACTOR],
    ])
  })

  it.for([{ nodeIds: [1, 2] }, { nodeIds: [1, 2, 3] }])(
    'refuses an admission of $nodeIds.length whose counter range would leave the safe integers',
    ({ nodeIds }) => {
      observedCounter = Number.MAX_SAFE_INTEGER - 1

      sender.enqueue(nodeIds.map((nodeId) => addNode(nodeId)))

      expect(sent).toEqual([])
      expect(settled.map(summarizeSettlement)).toEqual([
        { state: 'undeliverable', nodeIds },
      ])
      expect(sender.pending()).toBe(0)
      expect(reportsOfType('failure_minting_agent_op_counter')).toEqual([
        [expect.any(RangeError), expect.objectContaining({ surface: 'agent' })],
      ])
      expect(reportsOfType('failure_syncing_agent_edit_undeliverable')).toEqual(
        [
          [
            expect.any(Error),
            expect.objectContaining({
              context: expect.objectContaining({
                code: 'counter_exhausted',
                workflowId: WORKFLOW,
              }),
            }),
          ],
        ],
      )
    },
  )

  it('refuses the next admission after a batch has minted the highest safe counter', () => {
    observedCounter = Number.MAX_SAFE_INTEGER - 2
    sender.enqueue([addNode(1), addNode(2)])

    sender.enqueue([addNode(3)])

    expect(sent).toHaveLength(1)
    expect(settled.map(summarizeSettlement)).toEqual([
      { state: 'undeliverable', nodeIds: [3] },
    ])
  })

  it('reports an exhausted admission with no bound doc as unbound', () => {
    boundWorkflow = null
    observedCounter = Number.MAX_SAFE_INTEGER - 1

    sender.enqueue([addNode(1), addNode(2), addNode(3)])

    expect(settled.map(summarizeSettlement)).toEqual([
      { state: 'undeliverable', nodeIds: [1, 2, 3] },
    ])
    expect(reportsOfType('failure_minting_agent_op_counter')).toEqual([])
    expect(
      reportsOfType('failure_syncing_agent_edit_undeliverable')[0][1],
    ).toMatchObject({ context: { code: 'unbound' } })
  })

  it('still mints safe counters after refusing an exhausted admission', () => {
    observedCounter = Number.MAX_SAFE_INTEGER - 1
    sender.enqueue([addNode(1), addNode(2), addNode(3)])

    observedCounter = 90
    sender.enqueue([addNode(4)])

    expect(sent[0].ops.map((op) => op.base_version)).toEqual([91])
  })

  it('admits the widest range that still fits the safe integers', () => {
    observedCounter = Number.MAX_SAFE_INTEGER - 2

    sender.enqueue([addNode(1), addNode(2)])

    expect(sent[0].ops.map((op) => op.base_version)).toEqual([
      Number.MAX_SAFE_INTEGER - 1,
      Number.MAX_SAFE_INTEGER,
    ])
  })

  it('never re-stamps a batch whose send threw', () => {
    transportThrows = true
    sender.enqueue([addNode(1)])
    transportThrows = false
    transportUp = false
    observedCounter = 90
    vi.advanceTimersByTime(500)
    transportUp = true
    vi.advanceTimersByTime(500)

    expect(sent[0].ops[0].base_version).toBe(41)
  })

  it('keeps a later edit above a lifted batch whose send threw and was acknowledged', () => {
    transportUp = false
    sender.enqueue([addNode(1)])
    vi.advanceTimersByTime(500 * 6)

    observedCounter = 90
    transportThrows = true
    sender.retryTransport()
    const lifted = sender.pendingOps()[0].ops[0]
    expect(lifted.base_version).toBe(91)
    expect(sent).toEqual([])

    transportThrows = false
    transportUp = true
    resultListener?.({ ok: true, applied: [lifted.op_id], skipped: [] })
    sender.enqueue([addNode(2)])

    expect(sent[0].ops[0].base_version).toBeGreaterThan(lifted.base_version)
  })

  it('never re-stamps a batch the wire already carried', () => {
    sender.enqueue([addNode(1)])
    const stamped = sent[0].ops[0].base_version

    observedCounter = 90
    vi.advanceTimersByTime(10_000)

    expect(sent).toHaveLength(2)
    expect(sent[1].ops[0].base_version).toBe(stamped)
  })

  it('settles a held batch undeliverable when its doc is unbound', () => {
    transportUp = false
    sender.enqueue([addNode(1)])
    vi.advanceTimersByTime(500 * 6)

    boundWorkflow = null
    sender.abortIfUnbound()

    expect(settled).toEqual([
      { state: 'undeliverable', ops: expect.any(Array) },
    ])
  })

  it('drops a batch as undeliverable when no doc is bound', () => {
    boundWorkflow = null
    sender.enqueue([addNode(1)])

    expect(sent).toHaveLength(0)
    expect(settled[0].state).toBe('undeliverable')
  })

  it('resends the same ops exactly once after result silence, then reports unacknowledged', () => {
    sender.enqueue([addNode(1)])
    expect(sent).toHaveLength(1)

    vi.advanceTimersByTime(10_000)
    expect(sent).toHaveLength(2)
    expect(sent[1].ops.map((op) => op.op_id)).toEqual(
      sent[0].ops.map((op) => op.op_id),
    )

    vi.advanceTimersByTime(10_000)
    expect(settled).toEqual([
      { state: 'unacknowledged', ops: expect.any(Array) },
    ])
  })

  it('a late result after the resend still acknowledges the batch', () => {
    sender.enqueue([addNode(1)])
    vi.advanceTimersByTime(10_000)
    expect(sent).toHaveLength(2)

    ackInFlight()

    expect(settled).toHaveLength(1)
    expect(settled[0].state).toBe('acknowledged')
  })

  it('counts all pending wire batches before flush so export deadlines survive splitting', () => {
    sender.admit(
      Array.from({ length: WIRE_MAX_OPS_PER_BATCH }, (_, index) =>
        addNode(index),
      ),
    )
    expect(sender.pending()).toBe(1)
    sender.admit([addNode(WIRE_MAX_OPS_PER_BATCH)])
    expect(sender.pending()).toBe(2)
    expect(sent).toHaveLength(0)
    sender.flush()
    expect(sender.pending()).toBe(2)
    ackInFlight()
    expect(sender.pending()).toBe(1)
  })

  it('splits an oversized enqueue into serialized wire batches', () => {
    sender.enqueue(Array.from({ length: 300 }, (_, index) => addNode(index)))

    expect(sent).toHaveLength(1)
    expect(sent[0].ops).toHaveLength(256)
    expect(sender.pending()).toBe(2)

    ackInFlight()
    expect(sent[1].ops).toHaveLength(44)
  })

  it('ignores a result for other ops while a batch is in flight', () => {
    sender.enqueue([addNode(1)])

    resultListener?.({ ok: true, applied: ['ffff'.repeat(8)], skipped: [] })

    expect(settled).toHaveLength(0)
  })

  it('ignores an anonymous result for another workflow', () => {
    sender.enqueue([addNode(1)])
    boundWorkflow = 'wf-2'
    sender.abortIfUnbound()
    sender.enqueue([addNode(2)])

    resultListener?.({
      workflowId: WORKFLOW,
      ok: false,
      applied: [],
      skipped: [],
    })

    expect(settled).toHaveLength(1)
    expect(sender.pending()).toBe(1)
  })

  it('late results addressed to the old workflow drain the stale credits', () => {
    sender.enqueue([addNode(1)])
    vi.advanceTimersByTime(10_000)
    vi.advanceTimersByTime(10_000)
    expect(settled.map((outcome) => outcome.state)).toEqual(['unacknowledged'])

    boundWorkflow = 'wf-2'
    sender.enqueue([addNode(2)])

    resultListener?.({
      workflowId: WORKFLOW,
      ok: false,
      applied: [],
      skipped: [],
    })
    resultListener?.({
      workflowId: WORKFLOW,
      ok: false,
      applied: [],
      skipped: [],
    })
    expect(settled).toHaveLength(1)

    resultListener?.({
      workflowId: 'wf-2',
      ok: false,
      applied: [],
      skipped: [],
    })

    expect(settled.map((outcome) => outcome.state)).toEqual([
      'unacknowledged',
      'acknowledged',
    ])
  })

  it('a late anonymous failure from an unacknowledged batch never settles the next batch', () => {
    sender.enqueue([addNode(1)])
    vi.advanceTimersByTime(10_000)
    vi.advanceTimersByTime(10_000)
    expect(settled).toEqual([
      { state: 'unacknowledged', ops: expect.any(Array) },
    ])

    sender.enqueue([addNode(2)])
    expect(sent).toHaveLength(3)

    resultListener?.({ ok: false, applied: [], skipped: [] })
    expect(settled).toHaveLength(1)

    ackInFlight()
    expect(settled).toHaveLength(2)
    expect(settled[1].state).toBe('acknowledged')
  })

  it('an identified empty-list failure settles the batch it names via failed.op_id', () => {
    sender.enqueue([addNode(1)])
    const opId = sent[0].ops[0].op_id

    resultListener?.({
      ok: false,
      applied: [],
      skipped: [],
      failed: {
        index: 0,
        op_id: opId,
        code: 'opaque_widgets',
        message: 'rejected',
      },
    })

    expect(settled).toHaveLength(1)
    expect(settled[0].state).toBe('acknowledged')
  })

  it('an identified failure for other ops never settles the in-flight batch', () => {
    sender.enqueue([addNode(1)])

    resultListener?.({
      ok: false,
      applied: [],
      skipped: [],
      failed: {
        index: 0,
        op_id: 'ffff'.repeat(8),
        code: 'opaque_widgets',
        message: 'rejected',
      },
    })

    expect(settled).toHaveLength(0)
  })

  it('idle late results drain the stale credits so a fresh batch can settle anonymously', () => {
    sender.enqueue([addNode(1)])
    vi.advanceTimersByTime(10_000)
    vi.advanceTimersByTime(10_000)
    expect(settled).toHaveLength(1)

    resultListener?.({ ok: false, applied: [], skipped: [] })
    resultListener?.({ ok: false, applied: [], skipped: [] })

    sender.enqueue([addNode(2)])
    resultListener?.({ ok: false, applied: [], skipped: [] })

    expect(settled).toHaveLength(2)
    expect(settled[1].state).toBe('acknowledged')
  })

  it('stops sending after detach', () => {
    sender.enqueue([addNode(1)])
    ackInFlight()
    sender.detach()
    sender.enqueue([addNode(2)])

    expect(sent).toHaveLength(1)
    expect(settled.at(-1)).toMatchObject({
      state: 'undeliverable',
      ops: [expect.objectContaining({ node_id: 2 })],
    })
  })

  it('detach clears the armed result-timeout timer so no late resend or settlement follows', () => {
    sender.enqueue([addNode(1)])
    expect(sent).toHaveLength(1)
    expect(vi.getTimerCount()).toBeGreaterThan(0)

    sender.detach()

    expect(vi.getTimerCount()).toBe(0)
    const settledAfterDetach = settled.length
    vi.advanceTimersByTime(10_000)

    expect(sent).toHaveLength(1)
    expect(settled).toHaveLength(settledAfterDetach)
  })

  it('detach clears an armed transport-retry timer so no late retry send follows', () => {
    transportUp = false
    const ops = [addNode(1)]
    sender.enqueue(ops)
    expect(sent).toHaveLength(0)
    expect(vi.getTimerCount()).toBeGreaterThan(0)

    sender.detach()

    expect(vi.getTimerCount()).toBe(0)
    expect(settled).toHaveLength(1)
    expect(settled[0]).toMatchObject({ state: 'undeliverable', ops })
    vi.advanceTimersByTime(500 * 6)

    expect(sent).toHaveLength(0)
    expect(settled).toHaveLength(1)
  })

  it('detach settles every outstanding batch instead of dropping it silently', () => {
    sender.enqueue([addNode(1)])
    sender.enqueue([addNode(2)])
    sender.admit([addNode(3)])
    expect(sent).toHaveLength(1)

    sender.detach()

    expect(settled.map((outcome) => outcome.state)).toEqual([
      'unconfirmed',
      'undeliverable',
      'undeliverable',
    ])
    expect(
      settled.map((outcome) =>
        outcome.ops.map((op) => ('node_id' in op ? op.node_id : undefined)),
      ),
    ).toEqual([[1], [2], [3]])
  })

  it('continues pumping queued work when an ordinary settlement listener throws', () => {
    const localSettled: BatchOutcome[] = []
    const onBatchSettled = vi
      .fn<SettlementListener>()
      .mockImplementationOnce(() => {
        throw new Error('listener boom')
      })
      .mockImplementation((outcome) => localSettled.push(outcome))
    const localSender = createOpSender({
      sendOps: (workflowId, tab, ops) => {
        sent.push({ workflowId, tab, ops })
        return true
      },
      onOpsResult: (listener) => {
        resultListener = listener
        return vi.fn()
      },
      workflowId: () => boundWorkflow,
      tab: TAB,
      actor: () => ACTOR,
      baseVersion: () => 41,
      observedCounter: () => undefined,
      onBatchSettled,
    })
    localSender.enqueue([addNode(1)])
    localSender.enqueue([addNode(2)])

    expect(() => ackInFlight()).not.toThrow()

    expect(sent).toHaveLength(2)
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        errorType: 'failure_settling_agent_op_sender',
      }),
    )
    ackInFlight()
    expect(localSettled).toHaveLength(1)
    localSender.detach()
  })

  it('reports settlement failures again for later batches', () => {
    const localSender = createOpSender({
      sendOps: (workflowId, tab, ops) => {
        sent.push({ workflowId, tab, ops })
        return true
      },
      onOpsResult: (listener) => {
        resultListener = listener
        return vi.fn()
      },
      workflowId: () => boundWorkflow,
      tab: TAB,
      actor: () => ACTOR,
      baseVersion: () => 41,
      observedCounter: () => undefined,
      onBatchSettled: () => {
        throw new Error('listener boom')
      },
    })
    localSender.enqueue([addNode(1)])
    localSender.enqueue([addNode(2)])

    ackInFlight()
    ackInFlight()

    expect(reportError).toHaveBeenCalledTimes(2)
    localSender.detach()
  })

  it('bounds repeated settlement failure telemetry for one sender', () => {
    const localSender = createOpSender({
      sendOps: (workflowId, tab, ops) => {
        sent.push({ workflowId, tab, ops })
        return true
      },
      onOpsResult: (listener) => {
        resultListener = listener
        return vi.fn()
      },
      workflowId: () => boundWorkflow,
      tab: TAB,
      actor: () => ACTOR,
      baseVersion: () => 41,
      observedCounter: () => undefined,
      onBatchSettled: () => {
        throw new Error('listener boom')
      },
    })

    localSender.enqueue([addNode(1)])
    ackInFlight()
    localSender.enqueue([addNode(2)])
    ackInFlight()
    localSender.enqueue([addNode(3)])
    ackInFlight()
    localSender.enqueue([addNode(4)])
    ackInFlight()
    localSender.enqueue([addNode(5)])
    ackInFlight()

    expect(reportError).toHaveBeenCalledTimes(3)

    vi.advanceTimersByTime(60_000)
    localSender.enqueue([addNode(6)])
    ackInFlight()
    expect(reportError).toHaveBeenCalledTimes(4)
    localSender.detach()
  })

  it('keeps settlement telemetry bounded across intermittent successes', () => {
    let shouldFail = true
    const localSender = createOpSender({
      sendOps: (workflowId, tab, ops) => {
        sent.push({ workflowId, tab, ops })
        return true
      },
      onOpsResult: (listener) => {
        resultListener = listener
        return vi.fn()
      },
      workflowId: () => boundWorkflow,
      tab: TAB,
      actor: () => ACTOR,
      baseVersion: () => 41,
      observedCounter: () => undefined,
      onBatchSettled: () => {
        if (shouldFail) throw new Error('listener boom')
      },
    })

    localSender.enqueue([addNode(1)])
    ackInFlight()
    localSender.enqueue([addNode(2)])
    ackInFlight()
    localSender.enqueue([addNode(3)])
    ackInFlight()
    expect(reportError).toHaveBeenCalledTimes(3)

    shouldFail = false
    localSender.enqueue([addNode(4)])
    ackInFlight()
    shouldFail = true
    localSender.enqueue([addNode(5)])
    ackInFlight()

    expect(reportError).toHaveBeenCalledTimes(3)
    shouldFail = false
    localSender.detach()
  })

  it('contains settlement failures when admitting while unbound', () => {
    boundWorkflow = null
    const localSender = createOpSender({
      sendOps: () => true,
      onOpsResult: () => vi.fn(),
      workflowId: () => boundWorkflow,
      tab: TAB,
      actor: () => ACTOR,
      baseVersion: () => 41,
      observedCounter: () => undefined,
      onBatchSettled: () => {
        throw new Error('listener boom')
      },
    })

    expect(() => localSender.enqueue([addNode(1)])).not.toThrow()
    expect(localSender.pending()).toBe(0)
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        errorType: 'failure_settling_agent_op_sender',
      }),
    )
    localSender.detach()
  })

  it('a second detach() call is a no-op: no double-settle and no timer left armed', () => {
    sender.enqueue([addNode(1)])
    expect(vi.getTimerCount()).toBeGreaterThan(0)

    sender.detach()
    const settledAfterFirstDetach = [...settled]
    expect(vi.getTimerCount()).toBe(0)

    sender.detach()

    expect(settled).toEqual(settledAfterFirstDetach)
    expect(vi.getTimerCount()).toBe(0)
    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })

  it.for(detachListenerFailureCases)(
    'detach settles every other batch and still unsubscribes when the %s listener throws',
    ([, configureListener, expectedSurvivors]) => {
      const localSettled: BatchOutcome[] = []
      let unsubscribed = false
      const recordSettlement: SettlementListener = (outcome) => {
        localSettled.push(outcome)
      }
      const onBatchSettled = vi.fn(recordSettlement)
      configureListener(onBatchSettled, recordSettlement, () => {
        throw new Error('listener boom')
      })
      const localSender = createOpSender({
        sendOps: (workflowId, tab, ops) => {
          sent.push({ workflowId, tab, ops })
          return true
        },
        onOpsResult: (listener) => {
          resultListener = listener
          return () => {
            unsubscribed = true
          }
        },
        workflowId: () => boundWorkflow,
        tab: TAB,
        actor: () => ACTOR,
        baseVersion: () => 41,
        observedCounter: () => undefined,
        onBatchSettled,
      })

      localSender.enqueue([addNode(1)])
      localSender.enqueue([addNode(2)])
      localSender.admit([addNode(3)])
      expect(sent).toHaveLength(1)

      localSender.detach()

      expect(localSettled.map(summarizeSettlement)).toEqual(expectedSurvivors)
      expect(
        reportsOfType('failure_settling_agent_op_sender_detach'),
      ).toHaveLength(1)
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'failure_settling_agent_op_sender_detach',
        }),
      )
      expect(unsubscribed).toBe(true)
    },
  )

  it('reports a systematically failing detach listener only once', () => {
    const localUnsubscribe = vi.fn()
    const localSender = createOpSender({
      sendOps: () => true,
      onOpsResult: () => localUnsubscribe,
      workflowId: () => boundWorkflow,
      tab: TAB,
      actor: () => ACTOR,
      baseVersion: () => 41,
      observedCounter: () => undefined,
      onBatchSettled: () => {
        throw new Error('listener boom')
      },
    })
    localSender.enqueue([addNode(1)])
    localSender.enqueue([addNode(2)])
    localSender.admit([addNode(3)])

    localSender.detach()

    expect(
      reportsOfType('failure_settling_agent_op_sender_detach'),
    ).toHaveLength(1)
    expect(localUnsubscribe).toHaveBeenCalledOnce()
  })

  it('reports post-detach settlement failures only once across admissions', () => {
    const localSender = createOpSender({
      sendOps: () => true,
      onOpsResult: () => vi.fn(),
      workflowId: () => boundWorkflow,
      tab: TAB,
      actor: () => ACTOR,
      baseVersion: () => 41,
      observedCounter: () => undefined,
      onBatchSettled: () => {
        throw new Error('listener boom')
      },
    })
    localSender.detach()

    localSender.enqueue([addNode(1)])
    localSender.enqueue([addNode(2)])

    expect(
      reportsOfType('failure_settling_agent_op_sender_detach'),
    ).toHaveLength(1)
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        errorType: 'failure_settling_agent_op_sender_detach',
      }),
    )
  })

  it('rejects a malformed op at admission, reports it once, and leaves teardown clean', () => {
    expect(() => sender.admit([circularAddNode(1)])).not.toThrow()

    expect(settled.map(summarizeSettlement)).toEqual([
      { state: 'undeliverable', nodeIds: [1] },
    ])
    expect(sender.pending()).toBe(0)
    expect(reportsOfType('failure_serializing_agent_op_sender')).toEqual([
      [expect.any(TypeError), expect.objectContaining({ surface: 'agent' })],
    ])
    expect(reportsOfType('failure_syncing_agent_edit_undeliverable')).toEqual([
      [
        expect.any(Error),
        expect.objectContaining({
          context: expect.objectContaining({
            code: 'serialization_failed',
            workflowId: WORKFLOW,
          }),
        }),
      ],
    ])

    sender.detach()

    expect(settled).toHaveLength(1)
    expect(unsubscribe).toHaveBeenCalledOnce()
  })

  it.for([
    { label: 'a cycle', malformed: circularAddNode },
    {
      label: 'a toJSON that rewrites it as clear',
      malformed: clearDisguisedAddNode,
    },
  ])(
    'sends the valid ops around an op with $label and rejects only that op',
    ({ malformed }) => {
      sender.admit([addNode(1), malformed(2), addNode(3)])
      expect(() => sender.flush()).not.toThrow()

      expect(sent).toHaveLength(1)
      expect(nodeIdsOf(sent[0].ops)).toEqual([1, 3])
      expect(sent[0].ops.map((op) => op.op)).toEqual(['add_node', 'add_node'])
      expect(settled.map(summarizeSettlement)).toEqual([
        { state: 'undeliverable', nodeIds: [2] },
      ])
      ackInFlight()
      expect(sent).toHaveLength(1)
    },
  )

  it.for([
    { label: 'returns a different value', secondCall: (): unknown => 'second' },
    {
      label: 'throws',
      secondCall: (): unknown => {
        throw new Error('stateful toJSON')
      },
    },
  ])(
    'hands the transport the admission payload when a nested toJSON $label on its second call',
    ({ secondCall }) => {
      const operation = addNode(1)
      const node: AddNodeOperation['node'] & Record<string, unknown> = {
        ...operation.node,
      }
      let serializations = 0
      node.toJSON = () =>
        ++serializations === 1 ? { id: 1, type: 'TestNode' } : secondCall()
      operation.node = node

      sender.enqueue([operation])
      const frame: unknown = JSON.parse(JSON.stringify(sent[0].ops))

      expect(frame).toEqual([
        expect.objectContaining({ node: { id: 1, type: 'TestNode' } }),
      ])
      expect(reportError).not.toHaveBeenCalled()
      expect(settled).toHaveLength(0)
    },
  )

  it('bounds repeated serialization failure telemetry for one sender', () => {
    const enqueueCircular = (id: number) =>
      sender.enqueue([circularAddNode(id)])

    enqueueCircular(1)
    enqueueCircular(2)
    enqueueCircular(3)
    enqueueCircular(4)
    enqueueCircular(5)

    expect(reportsOfType('failure_serializing_agent_op_sender')).toHaveLength(3)
  })

  it('keeps serialization telemetry bounded across successful sends and re-arms by time', () => {
    const enqueueCircular = (id: number) =>
      sender.enqueue([circularAddNode(id)])

    enqueueCircular(1)
    enqueueCircular(2)
    enqueueCircular(3)
    expect(reportsOfType('failure_serializing_agent_op_sender')).toHaveLength(3)

    sender.enqueue([addNode(4)])
    ackInFlight()
    enqueueCircular(5)

    expect(reportsOfType('failure_serializing_agent_op_sender')).toHaveLength(3)

    vi.advanceTimersByTime(60_000)
    enqueueCircular(6)
    expect(reportsOfType('failure_serializing_agent_op_sender')).toHaveLength(4)
  })

  it('rejects an unserializable non-batchable op before transport', () => {
    const clear = {
      op: 'clear',
      removed_nodes: [1],
    } as GraphOperation & Record<string, unknown>
    clear.circular = clear

    sender.admit([clear])

    expect(() => sender.flush()).not.toThrow()
    expect(sent).toHaveLength(0)
    expect(settled).toHaveLength(1)
    expect(settled[0]).toMatchObject({ state: 'undeliverable' })
  })

  it('settles a later admission under the detach error type after a rejection settlement detaches', () => {
    const circularNode = circularAddNode(1)
    const localSettled: BatchOutcome[] = []
    let workflow = 'wf-old'
    const localSender = createOpSender({
      sendOps: () => true,
      onOpsResult: () => vi.fn(),
      workflowId: () => workflow,
      tab: TAB,
      actor: () => ACTOR,
      baseVersion: () => 41,
      observedCounter: () => undefined,
      onBatchSettled: (outcome) => {
        localSettled.push(outcome)
        if (outcome.ops.some((op) => 'node_id' in op && op.node_id === 1))
          localSender.detach()
        throw new Error('listener boom')
      },
    })
    localSender.admit([circularNode])
    workflow = 'wf-new'

    localSender.admit([addNode(2)])

    expect(localSender.pending()).toBe(0)
    expect(localSettled.map(summarizeSettlement)).toEqual([
      { state: 'undeliverable', nodeIds: [1] },
      { state: 'undeliverable', nodeIds: [2] },
    ])
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        errorType: 'failure_settling_agent_op_sender_detach',
      }),
    )
  })

  it('keeps the outer admission when a nested admit only settles itself unbound', () => {
    const circularNode = circularAddNode(1)
    const localSettled: BatchOutcome[] = []
    let workflow: string | null = 'wf-old'
    const localSender = createOpSender({
      sendOps: (workflowId, tab, ops) => {
        sent.push({ workflowId, tab, ops })
        return true
      },
      onOpsResult: () => vi.fn(),
      workflowId: () => workflow,
      tab: TAB,
      actor: () => ACTOR,
      baseVersion: () => 41,
      observedCounter: () => undefined,
      onBatchSettled: (outcome) => {
        localSettled.push(outcome)
        if (outcome.ops.some((op) => 'node_id' in op && op.node_id === 1)) {
          workflow = null
          localSender.admit([addNode(3)])
          workflow = 'wf-new'
        }
      },
    })
    localSender.admit([circularNode])
    workflow = 'wf-new'

    localSender.admit([addNode(2)])
    localSender.flush()

    expect(sent).toHaveLength(1)
    expect(sent[0].workflowId).toBe('wf-new')
    expect(
      sent[0].ops.map((op) => ('node_id' in op ? op.node_id : null)),
    ).toEqual([2])
    expect(localSettled.map(summarizeSettlement)).toEqual([
      { state: 'undeliverable', nodeIds: [1] },
      { state: 'undeliverable', nodeIds: [3] },
    ])
    localSender.detach()
  })

  it('commits the admitted ops before notifying a rejection, so a reentrant admit appends', () => {
    const localSender = createOpSender({
      sendOps: (workflowId, tab, ops) => {
        sent.push({ workflowId, tab, ops })
        return true
      },
      onOpsResult: () => vi.fn(),
      workflowId: () => WORKFLOW,
      tab: TAB,
      actor: () => ACTOR,
      baseVersion: () => 41,
      observedCounter: () => undefined,
      onBatchSettled: (outcome) => {
        if (outcome.ops.some((op) => 'node_id' in op && op.node_id === 1))
          localSender.admit([addNode(3)])
      },
    })

    localSender.admit([circularAddNode(1), addNode(2)])
    localSender.flush()

    expect(sent).toHaveLength(1)
    expect(nodeIdsOf(sent[0].ops)).toEqual([2, 3])
    localSender.detach()
  })

  it.for([
    { label: 'admits', reenter: 'admit' },
    { label: 'enqueues', reenter: 'enqueue' },
  ] as const)(
    'keeps mint order when a toJSON $label another op during admission',
    ({ reenter }) => {
      const operation = addNode(1)
      operation.node = {
        ...operation.node,
        toJSON() {
          sender[reenter]([addNode(2)])
          return { id: 1, type: 'TestNode' }
        },
      }

      sender.admit([operation])
      sender.flush()

      expect(sent).toHaveLength(1)
      expect(nodeIdsOf(sent[0].ops)).toEqual([1, 2])
      expect(sent[0].ops.map((op) => op.base_version)).toEqual([41, 42])
    },
  )

  it('reads detachment after measurement, so a toJSON that detaches settles its op undeliverable', () => {
    const localSettled: BatchOutcome[] = []
    const localSender = createOpSender({
      sendOps: () => true,
      onOpsResult: () => vi.fn(),
      workflowId: () => WORKFLOW,
      tab: TAB,
      actor: () => ACTOR,
      baseVersion: () => 41,
      observedCounter: () => undefined,
      onBatchSettled: (outcome) => localSettled.push(outcome),
    })
    const operation = addNode(1)
    operation.node = {
      ...operation.node,
      toJSON() {
        localSender.detach()
        return { id: 1, type: 'TestNode' }
      },
    }

    localSender.admit([operation])
    localSender.flush()

    expect(localSender.pending()).toBe(0)
    expect(localSettled.map(summarizeSettlement)).toEqual([
      { state: 'undeliverable', nodeIds: [1] },
    ])
  })

  it('contains a large malformed admission without argument spread overflow', () => {
    const operations = Array.from({ length: 140_000 }, (_, id) => addNode(id))
    let serializations = 0
    operations[0].node = {
      ...operations[0].node,
      toJSON() {
        serializations++
        if (serializations >= 3) throw new Error('stateful toJSON failed')
        return { id: 0, type: 'TestNode' }
      },
    }
    const circularNode = operations.at(-1)!
    const node: AddNodeOperation['node'] & Record<string, unknown> = {
      ...circularNode.node,
    }
    node.circular = node
    circularNode.node = node

    sender.admit([addNode(-1)])
    expect(() => sender.admit(operations)).not.toThrow()

    expect(() => sender.flush()).not.toThrow()
    expect(settled.at(-1)?.state).toBe('undeliverable')
    expect(settled.every((outcome) => outcome.ops.length <= 256)).toBe(true)
  })

  it('settles the admitted ops when a rejection settlement detaches the sender', () => {
    const localSettled: BatchOutcome[] = []
    const localSender = createOpSender({
      sendOps: () => true,
      onOpsResult: () => vi.fn(),
      workflowId: () => boundWorkflow,
      tab: TAB,
      actor: () => ACTOR,
      baseVersion: () => 41,
      observedCounter: () => undefined,
      onBatchSettled: (outcome) => {
        localSettled.push(outcome)
        if (outcome.ops.some((op) => 'node_id' in op && op.node_id === 2)) {
          localSender.detach()
        }
      },
    })

    localSender.admit([addNode(1), circularAddNode(2), addNode(3)])
    localSender.flush()

    expect(localSender.pending()).toBe(0)
    expect(localSettled.map(summarizeSettlement)).toEqual([
      { state: 'undeliverable', nodeIds: [2] },
      { state: 'undeliverable', nodeIds: [1, 3] },
    ])
  })

  it('contains unsubscribe failures after completing teardown', () => {
    const localSender = createOpSender({
      sendOps: () => true,
      onOpsResult: () => () => {
        throw new Error('unsubscribe boom')
      },
      workflowId: () => boundWorkflow,
      tab: TAB,
      actor: () => ACTOR,
      baseVersion: () => 41,
      observedCounter: () => undefined,
      onBatchSettled: (outcome) => settled.push(outcome),
    })
    localSender.enqueue([addNode(1)])

    expect(() => localSender.detach()).not.toThrow()

    expect(localSender.pending()).toBe(0)
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        errorType: 'failure_unsubscribing_agent_op_sender',
      }),
    )
  })

  it('abortAll settles the transmitted batch and every queued batch in mint order', () => {
    sender.enqueue([addNode(1)])
    sender.enqueue([addNode(2)])
    sender.enqueue([addNode(3)])
    expect(sent).toHaveLength(1)

    sender.abortAll()

    expect(sent).toHaveLength(1)
    expect(settled.map((outcome) => outcome.state)).toEqual([
      'unconfirmed',
      'undeliverable',
      'undeliverable',
    ])
    expect(
      settled.map((outcome) =>
        outcome.ops.map((op) => ('node_id' in op ? op.node_id : undefined)),
      ),
    ).toEqual([[1], [2], [3]])
    expect(sender.pending()).toBe(0)
    expect(
      vi.mocked(reportError).mock.calls.map(([, options]) => options.context),
    ).toEqual([
      expect.objectContaining({ code: 'doc_reset', workflowId: WORKFLOW }),
      expect.objectContaining({ code: 'doc_reset', workflowId: WORKFLOW }),
      expect.objectContaining({ code: 'doc_reset', workflowId: WORKFLOW }),
    ])
    expect(
      vi
        .mocked(reportError)
        .mock.calls.map(([, options]) => options.tags?.code),
    ).toEqual(['doc_reset', 'doc_reset', 'doc_reset'])

    sender.enqueue([addNode(4)])
    expect(sent).toHaveLength(2)
  })

  it('abortOps settles only the batches pending at the seal and keeps later ones', () => {
    sender.suspend()
    sender.admit([addNode(1)])
    sender.admit([addNode(2)])
    const unproven = sender.sealPendingOpIds()
    expect(unproven.size).toBe(2)
    sender.enqueue([addNode(3)])
    expect(sent).toHaveLength(0)

    expect(sender.abortOps(unproven)).toBe(true)
    expect(sender.abortOps(unproven)).toBe(false)

    expect(settled.map((outcome) => outcome.state)).toEqual(['undeliverable'])
    expect(
      settled[0].ops.map((op) => ('node_id' in op ? op.node_id : undefined)),
    ).toEqual([1, 2])
    expect(sender.pending()).toBe(1)

    sender.resume()
    expect(sent).toHaveLength(1)
    expect(sent[0].ops).toEqual([expect.objectContaining({ node_id: 3 })])
  })

  it('abortOps settles a transmitted batch as unconfirmed and sends the next', () => {
    sender.enqueue([addNode(1)])
    const unproven = sender.sealPendingOpIds()
    sender.enqueue([addNode(2)])
    expect(sent).toHaveLength(1)

    sender.abortOps(unproven)

    expect(settled.map((outcome) => outcome.state)).toEqual(['unconfirmed'])
    expect(sent).toHaveLength(2)
    expect(sent[1].ops).toEqual([expect.objectContaining({ node_id: 2 })])
  })

  it('abortOps forwards a deliberate discard and otherwise reports the edits as lost', () => {
    const dispositions: (string | undefined)[] = []
    const local = createOpSender({
      sendOps: () => true,
      onOpsResult: () => vi.fn(),
      workflowId: () => boundWorkflow,
      tab: TAB,
      actor: () => ACTOR,
      baseVersion: () => 41,
      observedCounter: () => undefined,
      onBatchSettled: (_outcome, _workflowId, disposition) =>
        dispositions.push(disposition),
    })
    local.suspend()
    local.admit([addNode(1)])
    local.abortOps(local.sealPendingOpIds(), 'hold_expired')
    local.admit([addNode(2)])
    local.abortOps(local.sealPendingOpIds(), 'doc_reset', 'discarded')
    expect(dispositions).toEqual([undefined, 'discarded'])
    local.detach()
  })

  it('budgets platform lost-edit reports without skipping settlement events', () => {
    sender.enqueue([addNode(1)])
    sender.enqueue([addNode(2)])
    sender.enqueue([addNode(3)])
    sender.enqueue([addNode(4)])
    sender.enqueue([addNode(5)])

    sender.abortAll()

    expect(reportError).toHaveBeenCalledTimes(3)
    expect(
      devLogState.recordDevEvent.mock.calls.filter(
        ([event]) => event === 'human_ops_settled',
      ),
    ).toHaveLength(5)
  })

  it('abortAll settles every other batch when one settlement listener throws', () => {
    const localSettled: BatchOutcome[] = []
    const localSender = createOpSender({
      sendOps: () => true,
      onOpsResult: () => vi.fn(),
      workflowId: () => boundWorkflow,
      tab: TAB,
      actor: () => ACTOR,
      baseVersion: () => 41,
      observedCounter: () => undefined,
      onBatchSettled: (outcome) => {
        if (outcome.ops.some((op) => 'node_id' in op && op.node_id === 2))
          throw new Error('listener boom')
        localSettled.push(outcome)
      },
    })
    localSender.enqueue([addNode(1)])
    localSender.enqueue([addNode(2)])
    localSender.enqueue([addNode(3)])

    expect(() => localSender.abortAll()).not.toThrow()

    expect(localSettled.map(summarizeSettlement)).toEqual([
      { state: 'unconfirmed', nodeIds: [1] },
      { state: 'undeliverable', nodeIds: [3] },
    ])
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        errorType: 'failure_settling_agent_op_sender_abort',
      }),
    )
  })

  it('abortAll settles each chunk from one oversized admission', () => {
    sender.enqueue(Array.from({ length: 300 }, (_, index) => addNode(index)))

    sender.abortAll()

    expect(settled.map((outcome) => outcome.state)).toEqual([
      'unconfirmed',
      'undeliverable',
    ])
    expect(
      settled.map((outcome) =>
        outcome.ops.map((op) => ('node_id' in op ? op.node_id : undefined)),
      ),
    ).toEqual([
      Array.from({ length: 256 }, (_, index) => index),
      Array.from({ length: 44 }, (_, index) => index + 256),
    ])
  })

  it('detach settles an unflushed oversized admission in wire-sized chunks', () => {
    sender.admit(Array.from({ length: 300 }, (_, index) => addNode(index)))

    sender.detach()

    expect(settled.map((outcome) => outcome.ops.length)).toEqual([256, 44])
  })

  it('does not attribute a late anonymous result from an aborted batch to the next batch', () => {
    sender.enqueue([addNode(1)])
    sender.abortAll()
    sender.enqueue([addNode(2)])

    resultListener?.({ ok: false, applied: [], skipped: [] })

    expect(sender.pending()).toBe(1)
    expect(settled.map((outcome) => outcome.state)).toEqual(['unconfirmed'])
  })

  it('a late anonymous result from a batch aborted in flight never acknowledges its successor', () => {
    sender.enqueue([addNode(1)])
    expect(sent).toHaveLength(1)

    sender.abortAll()
    expect(settled.map((outcome) => outcome.state)).toEqual(['unconfirmed'])

    sender.enqueue([addNode(2)])
    sender.enqueue([addNode(3)])
    expect(sent).toHaveLength(2)
    expect(
      sent[1].ops.map((op) => ('node_id' in op ? op.node_id : undefined)),
    ).toEqual([2])

    resultListener?.({ ok: false, applied: [], skipped: [] })

    expect(settled).toHaveLength(1)
    expect(sender.pending()).toBe(2)
    expect(sent).toHaveLength(2)

    ackInFlight()

    expect(settled.map((outcome) => outcome.state)).toEqual([
      'unconfirmed',
      'acknowledged',
    ])
    expect(sent).toHaveLength(3)
    expect(
      sent[2].ops.map((op) => ('node_id' in op ? op.node_id : undefined)),
    ).toEqual([3])
  })

  it('a late identified result from a batch aborted in flight retires its credit and leaves the successor to its own result', () => {
    sender.enqueue([addNode(1)])
    const abortedOpIds = sent[0].ops.map((op) => op.op_id)

    sender.abortAll()
    sender.enqueue([addNode(2)])
    expect(sent).toHaveLength(2)

    resultListener?.({ ok: true, applied: abortedOpIds, skipped: [] })
    expect(settled).toHaveLength(1)
    expect(sender.pending()).toBe(1)

    resultListener?.({ ok: false, applied: [], skipped: [] })

    expect(settled.map((outcome) => outcome.state)).toEqual([
      'unconfirmed',
      'acknowledged',
    ])
    expect(sender.pending()).toBe(0)
  })

  it('an aborted batch whose resend never left the client reserves one late-result credit, not two', () => {
    sender.enqueue([addNode(1)])
    boundWorkflow = null
    vi.advanceTimersByTime(10_000)
    expect(sent).toHaveLength(1)
    expect(settled.map((outcome) => outcome.state)).toEqual(['unconfirmed'])

    boundWorkflow = WORKFLOW
    sender.enqueue([addNode(2)])
    expect(sent).toHaveLength(2)

    resultListener?.({ ok: false, applied: [], skipped: [] })
    resultListener?.({ ok: false, applied: [], skipped: [] })

    expect(settled.map((outcome) => outcome.state)).toEqual([
      'unconfirmed',
      'acknowledged',
    ])
  })

  it('an identified result for ops the sender never minted leaves the aborted batch its late-result credit', () => {
    sender.enqueue([addNode(1)])
    sender.abortAll()
    sender.enqueue([addNode(2)])
    expect(sent).toHaveLength(2)

    resultListener?.({ ok: true, applied: ['ffff'.repeat(8)], skipped: [] })
    resultListener?.({ ok: false, applied: [], skipped: [] })

    expect(settled.map((outcome) => outcome.state)).toEqual(['unconfirmed'])

    ackInFlight()

    expect(settled.map((outcome) => outcome.state)).toEqual([
      'unconfirmed',
      'acknowledged',
    ])
  })

  it('a transport that throws is reported once and retried like a refused send, never a stalled queue', () => {
    transportThrows = true

    expect(() => sender.enqueue([addNode(1)])).not.toThrow()

    expect(sent).toHaveLength(0)
    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      new Error('frame serialization failed'),
      expect.objectContaining({ errorType: 'failure_sending_agent_human_ops' }),
    )

    vi.advanceTimersByTime(1_500)

    expect(reportError).toHaveBeenCalledTimes(1)

    transportThrows = false
    vi.advanceTimersByTime(500)
    expect(sent).toHaveLength(1)

    ackInFlight()

    expect(settled.map((outcome) => outcome.state)).toEqual(['acknowledged'])
  })

  it('a batch acknowledged by its own op id after a resend still reserves a credit', () => {
    sender.enqueue([addNode(1)])
    vi.advanceTimersByTime(10_000)
    expect(sent).toHaveLength(2)

    ackInFlight()
    expect(settled.map((outcome) => outcome.state)).toEqual(['acknowledged'])

    sender.enqueue([addNode(2)])
    expect(sent).toHaveLength(3)
    resultListener?.({ ok: false, applied: [], skipped: [] })

    expect(settled.map((outcome) => outcome.state)).toEqual(['acknowledged'])
    expect(sender.pending()).toBe(1)
  })

  it('a batch acknowledged after a resend still reserves a credit for the send left unanswered', () => {
    sender.enqueue([addNode(1)])
    vi.advanceTimersByTime(10_000)
    expect(sent).toHaveLength(2)

    resultListener?.({ ok: false, applied: [], skipped: [] })
    expect(settled.map((outcome) => outcome.state)).toEqual(['acknowledged'])

    sender.enqueue([addNode(2)])
    expect(sent).toHaveLength(3)
    resultListener?.({ ok: false, applied: [], skipped: [] })

    expect(settled.map((outcome) => outcome.state)).toEqual(['acknowledged'])
    expect(sender.pending()).toBe(1)

    ackInFlight()

    expect(settled.map((outcome) => outcome.state)).toEqual([
      'acknowledged',
      'acknowledged',
    ])
    expect(sender.pending()).toBe(0)
  })

  it('reports a throw that only starts on a retry, after the transport first refused', () => {
    transportUp = false

    sender.enqueue([addNode(1)])

    expect(reportError).not.toHaveBeenCalled()

    transportThrows = true
    vi.advanceTimersByTime(1_500)

    expect(sent).toHaveLength(0)
    expect(reportError).toHaveBeenCalledTimes(1)

    transportThrows = false
    transportUp = true
    vi.advanceTimersByTime(500)
    expect(sent).toHaveLength(1)

    ackInFlight()

    expect(settled.map((outcome) => outcome.state)).toEqual(['acknowledged'])
  })

  it('reports again when the silence resend throws, a second delivery', () => {
    // The first delivery has to throw and report before it succeeds, or the
    // resend reports from an unarmed flag and pins nothing.
    transportThrows = true
    sender.enqueue([addNode(1)])
    expect(reportError).toHaveBeenCalledTimes(1)

    transportThrows = false
    vi.advanceTimersByTime(500)
    expect(sent).toHaveLength(1)

    transportThrows = true
    vi.advanceTimersByTime(10_000)

    expect(reportError).toHaveBeenCalledTimes(2)
  })

  it('does not report again when resume continues the delivery suspend parked', () => {
    transportThrows = true
    sender.enqueue([addNode(1)])
    expect(reportError).toHaveBeenCalledTimes(1)

    sender.suspend()
    vi.advanceTimersByTime(500)
    sender.resume()

    expect(sent).toHaveLength(0)
    expect(reportError).toHaveBeenCalledTimes(1)
  })

  it('never settles a batch with a result whose ops it does not own', () => {
    const anonymousFailure = () =>
      resultListener?.({ ok: false, applied: [], skipped: [] })

    // A leaves two sends on the wire and settles on the first answer, so the
    // second is still owed to it.
    sender.enqueue([addNode(1)])
    vi.advanceTimersByTime(10_000)
    anonymousFailure()

    // A's second answer arrives while B holds the slot. It is A's, not B's.
    sender.enqueue([addNode(2)])
    anonymousFailure()

    // B likewise settles on its resend's answer, still owed one.
    vi.advanceTimersByTime(10_000)
    anonymousFailure()

    // B's second answer must not be read as C's.
    sender.enqueue([addNode(3)])
    anonymousFailure()

    expect(settled.map((outcome) => outcome.state)).toEqual([
      'acknowledged',
      'acknowledged',
    ])
    expect(sender.pending()).toBe(1)
  })

  describe('suspension', () => {
    function parkSecondBatch(): string {
      sender.enqueue([addNode(1)])
      sender.enqueue([addNode(2)])
      sender.suspend()
      boundWorkflow = null
      ackInFlight()
      return sender.pendingOps()[0].ops[0].op_id
    }

    it('parks the next batch instead of settling it undeliverable while suspended, and a result still settles the sent one', () => {
      parkSecondBatch()

      expect(sent).toHaveLength(1)
      expect(settled.map((outcome) => outcome.state)).toEqual(['acknowledged'])
      expect(sender.pending()).toBe(1)
    })

    it('does not attribute an anonymous result to a parked batch that was never sent', () => {
      parkSecondBatch()

      resultListener?.({ ok: false, applied: [], skipped: [] })

      expect(sent).toHaveLength(1)
      expect(settled.map((outcome) => outcome.state)).toEqual(['acknowledged'])
      expect(sender.pending()).toBe(1)
    })

    it('resume transmits the parked batch to its mint-time workflow with the same op ids', () => {
      const parkedOpId = parkSecondBatch()
      boundWorkflow = WORKFLOW

      sender.resume()

      expect(sent).toHaveLength(2)
      expect(sent[1].workflowId).toBe(WORKFLOW)
      expect(sent[1].ops[0].op_id).toBe(parkedOpId)
      expect(settled).toHaveLength(1)
    })

    it('resume after a real retarget still settles the parked batch undeliverable, never re-addressed', () => {
      parkSecondBatch()
      boundWorkflow = 'wf-2'

      sender.resume()

      expect(sent).toHaveLength(1)
      expect(settled.map((outcome) => outcome.state)).toEqual([
        'acknowledged',
        'undeliverable',
      ])
    })

    it('parks the result-silence resend of a sent batch and resends it on resume', () => {
      sender.enqueue([addNode(1)])
      sender.suspend()
      boundWorkflow = null
      vi.advanceTimersByTime(10_000)
      expect(sent).toHaveLength(1)
      expect(settled).toHaveLength(0)

      boundWorkflow = WORKFLOW
      sender.resume()

      expect(sent).toHaveLength(2)
      expect(sent[1].ops[0].op_id).toBe(sent[0].ops[0].op_id)
    })

    it('settles a batch that exhausts its resend budget while suspended', () => {
      sender.enqueue([addNode(1)])
      vi.advanceTimersByTime(10_000)
      expect(sent).toHaveLength(2)

      sender.suspend()
      vi.advanceTimersByTime(10_000)
      sender.resume()

      expect(sent).toHaveLength(2)
      expect(settled.map((outcome) => outcome.state)).toEqual([
        'unacknowledged',
      ])
    })

    it('detach settles a parked batch undeliverable instead of dropping it', () => {
      parkSecondBatch()

      sender.detach()
      boundWorkflow = WORKFLOW
      sender.resume()

      expect(sent).toHaveLength(1)
      expect(sender.pending()).toBe(0)
      expect(settled.map((outcome) => outcome.state)).toEqual([
        'acknowledged',
        'undeliverable',
      ])
    })

    it('suspend and resume are idempotent and leave an unsuspended sender sending', () => {
      sender.suspend()
      sender.suspend()
      sender.resume()
      sender.resume()

      sender.enqueue([addNode(1)])

      expect(sent).toHaveLength(1)
      expect(settled).toHaveLength(0)
    })

    it('pendingOps lists the in-flight, queued, and still-open batches with their workflow, in order, until they settle', () => {
      sender.enqueue([addNode(1)])
      sender.enqueue([addNode(2)])
      sender.admit([addNode(3)])

      expect(sender.pendingOps()).toEqual([
        {
          workflowId: WORKFLOW,
          ops: [expect.objectContaining({ op: 'add_node', node_id: 1 })],
        },
        {
          workflowId: WORKFLOW,
          ops: [expect.objectContaining({ op: 'add_node', node_id: 2 })],
        },
        {
          workflowId: WORKFLOW,
          ops: [expect.objectContaining({ op: 'add_node', node_id: 3 })],
        },
      ])

      sender.flush()
      ackInFlight()
      ackInFlight()
      ackInFlight()

      expect(sender.pendingOps()).toEqual([])
    })
  })

  describe('restore', () => {
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924
    const EARLIER_TAB = 'tab-0'
    const EARLIER_ACTOR = `human:test-user:${EARLIER_TAB}`
    const restoredOps = (baseVersion: number, author = EARLIER_ACTOR) =>
      mintWireOps([addNode(1)], { actor: author, baseVersion })

    it("resends an earlier page's op verbatim under the tab that minted it", () => {
      observedCounter = 200
      const [held] = restoredOps(90)
      sender.restore(WORKFLOW, [held])

      expect(sent).toHaveLength(1)
      expect(sent[0].tab).toBe(EARLIER_TAB)
      expect(sent[0].ops).toEqual([
        expect.objectContaining({
          op_id: held.op_id,
          actor: EARLIER_ACTOR,
          base_version: 90,
          stamp: [90, EARLIER_ACTOR],
        }),
      ])
    })

    it('sends restored ops ahead of queued edits, which then stamp above them', () => {
      sender.enqueue([addNode(2)])
      sender.enqueue([addNode(3)])
      const [held] = restoredOps(90)
      sender.restore(WORKFLOW, [held])
      ackInFlight()
      ackInFlight()

      expect(sent.map(({ tab }) => tab)).toEqual([TAB, EARLIER_TAB, TAB])
      expect(sent[1].ops[0].op_id).toBe(held.op_id)
      expect(sent[2].ops[0]).toMatchObject({ node_id: 3, base_version: 91 })
    })

    it('sends one frame per minting tab', () => {
      const later = 'human:test-user:tab-9'
      sender.restore(WORKFLOW, [...restoredOps(90), ...restoredOps(91, later)])
      ackInFlight()

      expect(sent.map(({ tab }) => tab)).toEqual([EARLIER_TAB, 'tab-9'])
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079#discussion_r5062437836
    it("settles a restored op's first result as a resend, so a skipped op stays in doubt", () => {
      const [held] = restoredOps(90)
      sender.restore(WORKFLOW, [held])
      resultListener?.({ ok: true, applied: [], skipped: [held.op_id] })

      expect(sent).toHaveLength(1)
      expect(settled).toEqual([
        expect.objectContaining({ state: 'acknowledged', resent: true }),
      ])
    })

    it("does not settle a fresh op's first result as a resend", () => {
      sender.enqueue([addNode(2)])
      const [wire] = sent[0].ops
      resultListener?.({ ok: true, applied: [], skipped: [wire.op_id] })

      expect(settled).toEqual([expect.not.objectContaining({ resent: true })])
    })

    it("never sends another user's op", () => {
      sender.restore(WORKFLOW, restoredOps(90, 'human:other-user:tab-0'))

      expect(sent).toHaveLength(0)
      expect(settled).toEqual([
        expect.objectContaining({ state: 'undeliverable' }),
      ])
    })
  })
})
