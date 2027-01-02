import { render } from '@testing-library/vue'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { defineComponent, nextTick, ref } from 'vue'
import type { Ref } from 'vue'

import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import type { DocOp } from './docFrameClient'
import type { GraphOperation } from './graphOperations'

const bridgeState = vi.hoisted(() => {
  const transport = { up: true }
  class FakeBridge extends EventTarget {
    subscribe = vi.fn((workflowId: string) => {
      if (!transport.up) return
      this.subscribedWorkflowId = workflowId
      this.lastSequence = 0
    })

    unsubscribe = vi.fn(() => {
      this.subscribedWorkflowId = null
    })

    resubscribe = vi.fn()
    reconnect = vi.fn()
    reconcile = vi.fn()
    destroy = vi.fn()
    subscribedWorkflowId: string | null = null
    lastSequence = 0
    currentLineageSeq: number | null = 1
    isCatchingUp = false
    follower = {
      updatesApplied: 0,
      doc: {
        share: new Map(),
        getMap: () => ({ toJSON: () => ({}), get: () => undefined }),
      },
    }
  }

  return {
    FakeBridge,
    current: null as InstanceType<typeof FakeBridge> | null,
    transport,
  }
})

const clientState = vi.hoisted(() => ({
  destroy: vi.fn(),
  transportUp: true,
  attempts: [] as Array<{
    workflowId: string
    tab: string
    ops: readonly DocOp[]
  }>,
  sent: [] as Array<{ workflowId: string; tab: string; ops: readonly DocOp[] }>,
  sendOps: vi.fn((workflowId: string, tab: string, ops: readonly DocOp[]) => {
    clientState.attempts.push({ workflowId, tab, ops })
    if (!clientState.transportUp) return false
    clientState.sent.push({ workflowId, tab, ops })
    return true
  }),
}))

const projectionState = vi.hoisted(() => ({
  bind: vi.fn(),
  unbind: vi.fn(),
  applyFrame: vi.fn(() => ({
    applied: false as const,
    nodes: { added: [], removed: [] },
  })),
  applyCollected: vi.fn(() => []),
  retryFailed: vi.fn(() => null),
  hasPendingFailure: vi.fn(() => false),
  hasFailedRepair: vi.fn(() => false),
  revertRejected: vi.fn(() => []),
  replaceOnNextFrame: vi.fn(),
  discardPending: vi.fn(() => ({ added: [], removed: [] })),
  noteLocalWrites: vi.fn(),
  settleLocalWrites: vi.fn(),
  holdRestoredDeletes: vi.fn(),
  liftRestoredDeletes: vi.fn(),
  rebuildLiftedDeletes: vi.fn(() => null),
  destroy: vi.fn(),
}))

const devLogState = vi.hoisted(() => ({
  recordDevEvent: vi.fn(),
}))

vi.mock<unknown>(import('./layoutFollowerBridge'), () => ({
  isLiveAgentUpdate: () => false,
  LayoutFollowerBridge: class {
    constructor() {
      const bridge = new bridgeState.FakeBridge()
      bridgeState.current = bridge
      return bridge
    }
  },
}))

vi.mock<unknown>(import('./docFrameClient'), () => ({
  DocFrameClient: class {
    destroy = clientState.destroy
    sendOps = clientState.sendOps
  },
}))

vi.mock<unknown>(import('./agentCrdtProjection'), () => ({
  AgentCrdtProjection: class {
    bind = projectionState.bind
    unbind = projectionState.unbind
    applyFrame = projectionState.applyFrame
    applyCollected = projectionState.applyCollected
    retryFailed = projectionState.retryFailed
    hasPendingFailure = projectionState.hasPendingFailure
    hasRecordedRepair = vi.fn(() => false)
    hasFailedRepair = projectionState.hasFailedRepair
    revertRejected = projectionState.revertRejected
    replaceOnNextFrame = projectionState.replaceOnNextFrame
    discardPending = projectionState.discardPending
    noteLocalWrites = projectionState.noteLocalWrites
    settleLocalWrites = projectionState.settleLocalWrites
    holdRestoredDeletes = projectionState.holdRestoredDeletes
    liftRestoredDeletes = projectionState.liftRestoredDeletes
    rebuildLiftedDeletes = projectionState.rebuildLiftedDeletes
    destroy = projectionState.destroy
  },
}))

vi.mock(import('./crdtLog'), () => ({
  recordDevEvent: devLogState.recordDevEvent,
}))

const heldState = vi.hoisted(() => ({
  take: vi.fn<(workflowId: string) => unknown[]>(() => []),
  peek: vi.fn<(workflowId: string) => unknown[]>(() => []),
  record: vi.fn(),
  forgetAll: vi.fn(),
}))

vi.mock<unknown>(import('./heldHumanOps'), () => ({
  takeHeldHumanOpsAtLoad: heldState.take,
  peekHeldHumanOpsAtLoad: heldState.peek,
  recordHeldHumanOps: heldState.record,
  forgetHeldHumanOpsRecorder: vi.fn(),
  forgetAllHeldHumanOps: heldState.forgetAll,
}))

vi.mock(import('./admittedLineages'), { spy: true })

vi.mock(import('@/scripts/api'))
vi.mock<unknown>(import('@/scripts/app'), () => ({
  app: { graph: null, canvas: null },
}))

import { api } from '@/scripts/api'

import { createFakeAgentSocket } from './__fixtures__/agentSocket'
import { createAdmittedLineages } from './admittedLineages'
import type { AgentCrdtStatus } from './agentCrdtStatus'
import { RESULT_TIMEOUT_MS } from './opSender'
import { useAgentCrdtFollower } from './useAgentCrdtFollower'

function deleteNode(nodeId: string): GraphOperation {
  return {
    op: 'delete_node',
    node_id: nodeId,
    removed_links: [],
  }
}

function mountFollower(
  initial: string,
  { userId = ref<string | null>(null) }: { userId?: Ref<string | null> } = {},
): {
  unmount: () => void
  workflowId: Ref<string | null>
  enqueue: (operations: GraphOperation[]) => Promise<void>
  status: () => AgentCrdtStatus
  reconnect: () => void
} {
  const agentSocket = createFakeAgentSocket()
  const workflowId = ref<string | null>(initial)
  let enqueue!: (operations: GraphOperation[]) => Promise<void>
  let exposedStatus!: () => AgentCrdtStatus
  const host = defineComponent({
    setup() {
      const { enqueueHumanOperations, status } = useAgentCrdtFollower(
        workflowId,
        {
          transport: agentSocket.transport,
          userId: () => userId.value,
        },
      )
      enqueue = async (operations) => {
        enqueueHumanOperations(operations)
        await Promise.resolve()
      }
      exposedStatus = () => status.value as AgentCrdtStatus
      return () => null
    },
  })
  const { unmount } = render(host)
  onTestFinished(unmount)
  return {
    unmount,
    workflowId,
    enqueue,
    status: exposedStatus,
    reconnect: () => agentSocket.open(),
  }
}

async function switchWorkflow(workflowId: Ref<string | null>, next: string) {
  workflowId.value = next
  await nextTick()
}

function bridge(): InstanceType<(typeof bridgeState)['FakeBridge']> {
  const current = bridgeState.current
  if (!current) throw new Error('no bridge constructed')
  return current
}

function dispatchOpsResult(detail: unknown): void {
  bridge().dispatchEvent(new CustomEvent('doc_ops_result', { detail }))
}

beforeEach(() => {
  useAgentPanelStore().enabled = true
  bridgeState.current = null
  bridgeState.transport.up = true
  clientState.transportUp = true
  clientState.attempts = []
  clientState.sent = []
  clientState.sendOps.mockClear()
  devLogState.recordDevEvent.mockClear()
  heldState.take.mockReset()
  heldState.take.mockReturnValue([])
  heldState.peek.mockReset()
  heldState.peek.mockReturnValue([])
  heldState.record.mockClear()
  heldState.forgetAll.mockClear()
  projectionState.noteLocalWrites.mockClear()
  vi.mocked(createAdmittedLineages).mockClear()
  vi.useFakeTimers()
})

describe('R-73 cross-workflow pending operations', () => {
  it('cancels pending sends and rejects new operations while the product gate is off', async () => {
    const store = useAgentPanelStore()
    const { enqueue, status } = mountFollower('wf-a')
    clientState.transportUp = false
    await enqueue([deleteNode('queued-before-revocation')])
    expect(clientState.attempts).toHaveLength(1)

    store.enabled = false
    clientState.transportUp = true
    await enqueue([deleteNode('attempted-while-disabled')])
    vi.advanceTimersByTime(60_000)
    expect(status().enabled).toBe(false)
    expect(clientState.attempts).toHaveLength(1)
    expect(clientState.sent).toHaveLength(0)

    store.enabled = true
    await enqueue([deleteNode('new-lifetime')])
    expect(clientState.sent).toHaveLength(1)
    expect(clientState.sent[0].ops).toMatchObject([
      { op: 'delete_node', node_id: 'new-lifetime' },
    ])
  })

  it('does not retarget a transport retry after workflow A switches to workflow B', async () => {
    const { workflowId, enqueue } = mountFollower('wf-a')
    bridgeState.transport.up = false
    clientState.transportUp = false

    await enqueue([deleteNode('a-queued')])
    expect(clientState.sent).toHaveLength(0)
    expect(clientState.attempts).toHaveLength(1)
    const operationId = clientState.attempts[0].ops[0].op_id

    await switchWorkflow(workflowId, 'wf-b')
    bridgeState.transport.up = true
    clientState.transportUp = true
    vi.advanceTimersByTime(500)

    expect(bridge().subscribe).toHaveBeenLastCalledWith('wf-b')
    expect(clientState.sent).toHaveLength(0)

    await switchWorkflow(workflowId, 'wf-a')
    expect(clientState.sent).toHaveLength(0)
    ackResubscribe('wf-a')
    expect(clientState.sent).toHaveLength(1)
    expect(clientState.sent[0]).toMatchObject({ workflowId: 'wf-a' })
    expect(clientState.sent[0].ops[0]).toMatchObject({
      op_id: operationId,
      op: 'delete_node',
      node_id: 'a-queued',
    })
  })

  it('does not replay an edit parked before the first acknowledgment into a replacement lineage', async () => {
    const { workflowId, enqueue } = mountFollower('wf-a')
    bridge().currentLineageSeq = null
    bridge().isCatchingUp = true
    await enqueue([deleteNode('a-before-ack')])
    expect(clientState.sent).toHaveLength(0)

    await switchWorkflow(workflowId, 'wf-b')
    vi.advanceTimersByTime(500)
    await switchWorkflow(workflowId, 'wf-a')
    expect(bridge().subscribe).toHaveBeenLastCalledWith('wf-a')

    bridge().currentLineageSeq = 7
    bridge().isCatchingUp = false
    ackResubscribe('wf-a', 7)
    expect(clientState.sent).toHaveLength(0)

    await enqueue([deleteNode('a-after-ack')])
    expect(clientState.sent).toHaveLength(1)
    expect(clientState.sent[0].ops[0]).toMatchObject({
      node_id: 'a-after-ack',
    })
  })

  it('keeps an edit made after returning, before the ack, when an older pre-lineage edit was parked', async () => {
    const { workflowId, enqueue } = mountFollower('wf-a')
    bridge().currentLineageSeq = null
    bridge().isCatchingUp = true
    await enqueue([deleteNode('a-before-ack')])
    await switchWorkflow(workflowId, 'wf-b')
    vi.advanceTimersByTime(500)
    await switchWorkflow(workflowId, 'wf-a')
    bridge().isCatchingUp = false
    await enqueue([deleteNode('a-after-return')])
    expect(clientState.sent).toHaveLength(0)

    bridge().currentLineageSeq = 7
    ackResubscribe('wf-a', 7)

    const settled = devLogState.recordDevEvent.mock.calls
      .filter(([event]) => event === 'human_ops_settled')
      .flatMap(([, d]) => (d as { ops: { node_id: string }[] }).ops)
      .map((op) => op.node_id)
    expect(settled).not.toContain('a-after-return')
    expect(clientState.sent).toHaveLength(1)
    expect(clientState.sent[0]).toMatchObject({ workflowId: 'wf-a' })
    expect(clientState.sent.flatMap((batch) => batch.ops)).toEqual([
      expect.objectContaining({ node_id: 'a-after-return' }),
    ])
  })

  it('rebuilds the canvas when the acknowledgment drops an edit parked before the first lineage', async () => {
    const { workflowId, enqueue } = mountFollower('wf-a')
    bridge().currentLineageSeq = null
    bridge().isCatchingUp = true
    await enqueue([deleteNode('a-before-ack')])
    await switchWorkflow(workflowId, 'wf-b')
    await switchWorkflow(workflowId, 'wf-a')
    projectionState.replaceOnNextFrame.mockClear()

    bridge().currentLineageSeq = 7
    bridge().isCatchingUp = false
    ackResubscribe('wf-a', 7)

    expect(projectionState.replaceOnNextFrame).toHaveBeenCalledWith('wf-a')
  })

  it('resubscribes with the reset lineage after a reset lands while the workflow is held', async () => {
    const { workflowId, enqueue } = mountFollower('wf-a')
    await enqueue([deleteNode('a-inflight')])
    await switchWorkflow(workflowId, 'wf-b')
    await switchWorkflow(workflowId, 'wf-a')
    expect(bridge().subscribe).toHaveBeenLastCalledWith('wf-a', 1)

    bridge().dispatchEvent(
      new CustomEvent('doc_reset', {
        detail: { workflowId: 'wf-a', seq: 0, lineageSeq: 9 },
      }),
    )
    await switchWorkflow(workflowId, 'wf-b')
    await switchWorkflow(workflowId, 'wf-a')

    expect(bridge().subscribe).toHaveBeenLastCalledWith('wf-a', 9)
  })

  it('settles a held workflow that is not revisited within the hold limit', async () => {
    const { workflowId, enqueue } = mountFollower('wf-a')
    await enqueue([deleteNode('a-inflight')])
    expect(clientState.sent).toHaveLength(1)
    await switchWorkflow(workflowId, 'wf-b')
    vi.advanceTimersByTime(5 * 60_000)

    await switchWorkflow(workflowId, 'wf-a')
    expect(bridge().subscribe).toHaveBeenLastCalledWith('wf-a')
    ackResubscribe('wf-a')
    vi.advanceTimersByTime(60_000)
    expect(clientState.sent).toHaveLength(1)
  })

  it('keeps a held workflow parked when it is revisited within the hold limit', async () => {
    const { workflowId, enqueue } = mountFollower('wf-a')
    await enqueue([deleteNode('a-inflight')])
    const operationId = clientState.sent[0].ops[0].op_id
    await switchWorkflow(workflowId, 'wf-b')
    vi.advanceTimersByTime(4 * 60_000)

    await switchWorkflow(workflowId, 'wf-a')
    vi.advanceTimersByTime(2 * 60_000)
    ackResubscribe('wf-a')

    expect(clientState.sent).toHaveLength(2)
    expect(clientState.sent[1]).toMatchObject({ workflowId: 'wf-a' })
    expect(clientState.sent[1].ops[0]).toMatchObject({ op_id: operationId })
  })

  it('guards status from a late workflow A result while workflow B is active', async () => {
    const { workflowId, enqueue, status } = mountFollower('wf-a')

    bridge().lastSequence = 41
    await enqueue([deleteNode('a-inflight')])
    expect(clientState.sent[0].ops[0]).toMatchObject({ base_version: 41 })
    const operationAId = clientState.sent[0].ops[0].op_id
    await switchWorkflow(workflowId, 'wf-b')

    expect(devLogState.recordDevEvent).not.toHaveBeenCalledWith(
      'human_ops_settled',
      expect.anything(),
    )
    await enqueue([deleteNode('b-pending')])
    expect(clientState.sent).toHaveLength(2)
    expect(clientState.sent[1]).toMatchObject({ workflowId: 'wf-b' })
    expect(clientState.sent[1].ops[0]).toMatchObject({ base_version: 0 })
    const operationBId = clientState.sent[1].ops[0].op_id

    dispatchOpsResult({
      workflowId: 'wf-a',
      ok: true,
      applied: [operationAId],
      skipped: [],
    })

    const settlements = devLogState.recordDevEvent.mock.calls.filter(
      ([event]) => event === 'human_ops_settled',
    )
    expect(settlements).toHaveLength(1)
    expect(settlements[0][1]).toMatchObject({
      state: 'acknowledged',
      ops: [expect.objectContaining({ op_id: operationAId })],
    })

    // R-73 regression guard: result frames carry workflowId, and the guard
    // added alongside this test (onOpsResult in useAgentCrdtFollower.ts)
    // drops a result whose workflowId no longer matches the subscribed
    // workflow, so workflow B's status is never updated from workflow A's
    // late frame, and the composable never re-emits that frame as a
    // 'doc_ops_result' dev event.
    expect(status()).toMatchObject({
      workflowId: 'wf-b',
      lastFrameType: null,
    })
    expect(devLogState.recordDevEvent).not.toHaveBeenCalledWith(
      'doc_ops_result',
      {
        workflowId: 'wf-a',
        ok: true,
        applied: [operationAId],
        skipped: [],
      },
    )
    expect(operationBId).not.toBe(operationAId)
  })

  it('does not settle workflow B from an anonymous workflow A result', async () => {
    const { workflowId, enqueue } = mountFollower('wf-a')

    await enqueue([deleteNode('a-inflight')])
    const operationAId = clientState.sent[0].ops[0].op_id
    await switchWorkflow(workflowId, 'wf-b')
    await enqueue([deleteNode('b-pending')])
    const operationBId = clientState.sent[1].ops[0].op_id

    dispatchOpsResult({
      workflowId: 'wf-a',
      ok: true,
      applied: [operationAId],
      skipped: [],
    })

    dispatchOpsResult({
      workflowId: 'wf-a',
      ok: false,
      applied: [],
      skipped: [],
    })

    expect(
      devLogState.recordDevEvent.mock.calls.filter(
        ([event]) => event === 'human_ops_settled',
      ),
    ).toHaveLength(1)

    dispatchOpsResult({
      workflowId: 'wf-b',
      ok: false,
      applied: [],
      skipped: [],
    })

    const settlements = devLogState.recordDevEvent.mock.calls.filter(
      ([event]) => event === 'human_ops_settled',
    )
    expect(settlements).toHaveLength(2)
    expect(settlements[1][1]).toMatchObject({
      state: 'acknowledged',
      ops: [expect.objectContaining({ op_id: operationBId })],
      result: { workflowId: 'wf-b', ok: false, applied: [], skipped: [] },
    })
  })
})

/**
 * The FakeBridge's `resubscribe` is a bare vi.fn, so a test that wants the
 * post-reconnect subscribe ack must play the host's part itself: mark the
 * workflow subscribed again and forward the `doc_subscribed` ok frame the
 * bridge would have re-emitted.
 */
function ackResubscribe(workflowId: string, lineageSeq?: number): void {
  bridge().subscribedWorkflowId = workflowId
  bridge().dispatchEvent(
    new CustomEvent('doc_subscribed', {
      detail: { workflowId, ok: true, seq: 0, lineageSeq },
    }),
  )
}

/**
 * These pins exercise retry identity and acknowledgment within the active
 * retry budget. Post-exhaustion retention and replay belong to the separately
 * reviewed replay-policy change, not this current-behavior pin carrier.
 */
describe('a human edit made while the document connection is down', () => {
  it('does not flush a pending batch on reconnect before the resubscribe ack', async () => {
    const { enqueue, reconnect } = mountFollower('wf-a')
    clientState.transportUp = false

    await enqueue([deleteNode('edited-during-outage')])
    vi.advanceTimersToNextTimer()
    expect(devLogState.recordDevEvent).not.toHaveBeenCalledWith(
      'human_ops_settled',
      expect.objectContaining({ state: 'undeliverable' }),
    )
    expect(clientState.sent).toHaveLength(0)

    clientState.transportUp = true
    reconnect()
    expect(bridge().reconnect).toHaveBeenCalledOnce()
    expect(clientState.sent).toHaveLength(0)
  })

  it('keeps the original op_id when a transport retry succeeds', async () => {
    const { enqueue } = mountFollower('wf-a')
    clientState.transportUp = false

    await enqueue([deleteNode('edited-during-outage')])
    vi.advanceTimersToNextTimer()
    const operationId = clientState.attempts[0].ops[0].op_id

    clientState.transportUp = true
    vi.advanceTimersToNextTimer()

    expect(clientState.sent).toHaveLength(1)
    expect(clientState.sent[0].ops[0]).toMatchObject({
      op_id: operationId,
      op: 'delete_node',
      node_id: 'edited-during-outage',
    })
  })

  it('keeps the minted actor paired with the wire tab when the session id changes before a retry', async () => {
    api.clientId = 'sid-before-reconnect'
    const { enqueue } = mountFollower('wf-a')
    clientState.transportUp = false

    await enqueue([deleteNode('edited-during-outage')])
    vi.advanceTimersToNextTimer()
    const firstTab = clientState.attempts[0].tab

    api.clientId = 'sid-after-reconnect'
    clientState.transportUp = true
    vi.advanceTimersToNextTimer()

    expect(clientState.sent).toHaveLength(1)
    const [retried] = clientState.sent
    expect(retried.tab).toBe(firstTab)
    expect(retried.ops[0].actor).toBe(clientState.attempts[0].ops[0].actor)
    expect(retried.ops[0].actor).toBe(`human:anonymous:${retried.tab}`)
  })

  it('sends a valid wire identity before the first session id arrives', async () => {
    api.clientId = undefined
    const { enqueue } = mountFollower('wf-a')

    await enqueue([deleteNode('edited-before-status')])

    expect(clientState.sent).toHaveLength(1)
    const [sent] = clientState.sent
    expect(sent.tab).not.toBe('')
    expect(sent.ops[0].actor).toBe(`human:anonymous:${sent.tab}`)
  })

  it('does not resend an acknowledged retry on a later reconnect', async () => {
    const { enqueue, reconnect } = mountFollower('wf-a')
    clientState.transportUp = false

    await enqueue([deleteNode('edited-during-outage')])
    vi.advanceTimersToNextTimer()

    clientState.transportUp = true
    vi.advanceTimersToNextTimer()
    expect(clientState.sent).toHaveLength(1)
    const replayedOperationId = clientState.sent[0].ops[0].op_id

    dispatchOpsResult({
      workflowId: 'wf-a',
      ok: true,
      applied: [replayedOperationId],
      skipped: [],
    })
    expect(devLogState.recordDevEvent).toHaveBeenCalledWith(
      'human_ops_settled',
      expect.objectContaining({
        state: 'acknowledged',
        ops: [expect.objectContaining({ op_id: replayedOperationId })],
      }),
    )
    reconnect()
    ackResubscribe('wf-a')

    expect(clientState.sent).toHaveLength(1)
  })
})

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924
describe('a held edit across a reload of the same tab', () => {
  const EARLIER_ACTOR = 'human:anonymous:tab-before-reload'
  const heldDelete = {
    op: 'delete_node',
    path: [],
    node_id: 'held-delete',
    removed_links: [],
    op_id: 'held-delete-op',
    actor: EARLIER_ACTOR,
    base_version: 4,
    stamp: [4, EARLIER_ACTOR],
  }

  it('records the unacknowledged edit and its lineage when the page hides', async () => {
    const { enqueue } = mountFollower('wf-a')
    bridge().subscribedWorkflowId = 'wf-a'
    bridge().currentLineageSeq = 7
    await enqueue([deleteNode('a-held')])
    expect(clientState.sent).toHaveLength(1)

    window.dispatchEvent(new Event('pagehide'))

    const [, held] = heldState.record.mock.lastCall as [
      string,
      Map<string, { lineageSeq: number | null; ops: DocOp[] }[]>,
    ]
    expect(held.get('wf-a')).toEqual([
      {
        lineageSeq: 7,
        ops: [
          expect.objectContaining({
            node_id: 'a-held',
            op_id: clientState.sent[0].ops[0].op_id,
          }),
        ],
      },
    ])
  })

  it("resends the earlier page's edit verbatim once the host confirms its lineage", () => {
    heldState.take.mockReturnValueOnce([{ lineageSeq: 7, ops: [heldDelete] }])
    mountFollower('wf-a')
    ackResubscribe('wf-a', 7)

    expect(heldState.take).toHaveBeenCalledWith('wf-a')
    expect(clientState.sent).toEqual([
      {
        workflowId: 'wf-a',
        tab: 'tab-before-reload',
        ops: [expect.objectContaining(heldDelete)],
      },
    ])
  })

  it.for([
    { stored: 6, acknowledged: 7 },
    { stored: null, acknowledged: 7 },
    { stored: 7, acknowledged: undefined },
  ])(
    "drops the earlier page's edit minted in lineage $stored when the host answers $acknowledged",
    ({ stored, acknowledged }) => {
      heldState.take.mockReturnValueOnce([
        { lineageSeq: stored, ops: [heldDelete] },
      ])
      mountFollower('wf-a')
      ackResubscribe('wf-a', acknowledged)

      expect(heldState.take).toHaveBeenCalledWith('wf-a')
      expect(clientState.sent).toHaveLength(0)
    },
  )

  const recordedOps = (workflowId: string): DocOp[] => {
    const [, held] = heldState.record.mock.lastCall as [
      string,
      Map<string, { ops: DocOp[] }[]>,
    ]
    return held.get(workflowId)?.flatMap((entry) => entry.ops) ?? []
  }

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924#discussion_r5057288711
  it('records the wire snapshot admission measured, not a value changed since', async () => {
    const { enqueue } = mountFollower('wf-a')
    bridge().subscribedWorkflowId = 'wf-a'
    bridge().currentLineageSeq = 7
    const value = { text: 'before' }
    await enqueue([
      { op: 'set_widget', node_id: '3', widget: 'text', value },
    ] as GraphOperation[])
    value.text = 'after'

    window.dispatchEvent(new Event('pagehide'))

    expect(recordedOps('wf-a')).toEqual([
      expect.objectContaining({
        op_id: clientState.sent[0].ops[0].op_id,
        value: { text: 'before' },
      }),
    ])
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924#discussion_r5057288722
  it('keeps an edit admission refused out of the reload hold', async () => {
    const { enqueue } = mountFollower('wf-a')
    bridge().subscribedWorkflowId = 'wf-a'
    bridge().currentLineageSeq = 7
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    await enqueue([
      { op: 'set_widget', node_id: '3', widget: 'text', value: cyclic },
    ] as GraphOperation[])
    await enqueue([deleteNode('a-held')])

    window.dispatchEvent(new Event('pagehide'))

    expect(recordedOps('wf-a')).toEqual([
      expect.objectContaining({ node_id: 'a-held' }),
    ])
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924#discussion_r5057288726
  it('holds a restored widget edit locally before resending it', () => {
    const heldSet = {
      ...heldDelete,
      op: 'set_widget',
      node_id: '3',
      widget: 'text',
      value: 'held',
      op_id: 'held-set-op',
    }
    heldState.take.mockReturnValueOnce([{ lineageSeq: 7, ops: [heldSet] }])
    mountFollower('wf-a')
    ackResubscribe('wf-a', 7)

    expect(projectionState.noteLocalWrites).toHaveBeenCalledWith(
      [heldSet],
      'wf-a',
    )
    expect(
      projectionState.noteLocalWrites.mock.invocationCallOrder[0],
    ).toBeLessThan(clientState.sendOps.mock.invocationCallOrder[0])
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079#discussion_r5059230615
  it("lifts a background workflow's discarded deletion without the active workflow's sequence", async () => {
    const userId = ref<string | null>('user-a')
    const actor = 'human:user-a:tab-before-reload'
    const ownDelete = { ...heldDelete, actor, stamp: [4, actor] }
    heldState.take.mockReturnValueOnce([{ lineageSeq: 7, ops: [ownDelete] }])
    const { workflowId } = mountFollower('wf-a', { userId })
    ackResubscribe('wf-a', 7)
    await switchWorkflow(workflowId, 'wf-b')
    ackResubscribe('wf-b')
    bridge().lastSequence = 40
    projectionState.liftRestoredDeletes.mockClear()

    userId.value = 'user-b'
    await nextTick()

    expect(projectionState.liftRestoredDeletes).toHaveBeenCalledWith(
      'wf-a',
      [expect.objectContaining({ op_id: 'held-delete-op' })],
      0,
    )
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079 (review of 2026-12-29, item 1)
  it("neither holds nor resends another signed-in user's stored deletion", () => {
    const actor = 'human:user-a:tab-before-reload'
    const otherDelete = { ...heldDelete, actor, stamp: [4, actor] }
    heldState.take.mockReturnValueOnce([{ lineageSeq: 7, ops: [otherDelete] }])
    mountFollower('wf-a', { userId: ref<string | null>('user-b') })
    projectionState.holdRestoredDeletes.mockClear()
    ackResubscribe('wf-a', 7)

    expect(projectionState.holdRestoredDeletes).not.toHaveBeenCalled()
    expect(clientState.sent).toHaveLength(0)
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079 (review of 2026-12-29, item 3)
  describe('a frame projected before the subscribe ack', () => {
    const ownDelete = {
      ...heldDelete,
      actor: 'human:anonymous:tab-before-reload',
    }
    const frame = (): void => {
      bridge().dispatchEvent(
        new CustomEvent('doc_update', {
          detail: { workflowId: 'wf-a', seq: 3, catchUp: true },
        }),
      )
    }

    it('finds the stored deletion already held', () => {
      heldState.peek.mockReturnValue([{ lineageSeq: 7, ops: [ownDelete] }])
      mountFollower('wf-a')
      projectionState.holdRestoredDeletes.mockClear()
      frame()

      expect(projectionState.holdRestoredDeletes).toHaveBeenCalledWith(
        [ownDelete],
        'wf-a',
      )
      expect(
        projectionState.holdRestoredDeletes.mock.invocationCallOrder[0],
      ).toBeLessThan(
        projectionState.applyFrame.mock.invocationCallOrder.at(-1)!,
      )
    })

    it('lifts the provisional hold when the ack names another lineage', () => {
      heldState.peek.mockReturnValue([{ lineageSeq: 7, ops: [ownDelete] }])
      heldState.take.mockReturnValueOnce([{ lineageSeq: 7, ops: [ownDelete] }])
      mountFollower('wf-a')
      frame()
      projectionState.liftRestoredDeletes.mockClear()
      ackResubscribe('wf-a', 9)

      expect(projectionState.liftRestoredDeletes).toHaveBeenCalledWith(
        'wf-a',
        [expect.objectContaining({ op_id: 'held-delete-op' })],
        0,
      )
    })

    it('keeps the hold when the ack confirms the stored lineage', () => {
      heldState.peek.mockReturnValue([{ lineageSeq: 7, ops: [ownDelete] }])
      heldState.take.mockReturnValueOnce([{ lineageSeq: 7, ops: [ownDelete] }])
      mountFollower('wf-a')
      frame()
      projectionState.liftRestoredDeletes.mockClear()
      ackResubscribe('wf-a', 7)

      expect(projectionState.liftRestoredDeletes).not.toHaveBeenCalled()
    })
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924#discussion_r5057288734
  it('forgets the holds earlier pages left when the signed-in user changes', async () => {
    const userId = ref<string | null>('user-a')
    mountFollower('wf-a', { userId })
    userId.value = null
    await nextTick()

    expect(heldState.forgetAll).toHaveBeenCalled()
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079#discussion_r5062437838
  describe('keeps each held edit under the lineage it was minted against', () => {
    const recordedEntries = (
      workflowId: string,
    ): { lineageSeq: number | null; ops: DocOp[] }[] => {
      const [, held] = heldState.record.mock.lastCall as [
        string,
        Map<string, unknown>,
      ]
      return [held.get(workflowId) ?? []].flat() as {
        lineageSeq: number | null
        ops: DocOp[]
      }[]
    }
    const replayedUnder = (lineageSeq: number): string[] =>
      recordedEntries('wf-a')
        .filter((entry) => entry.lineageSeq === lineageSeq)
        .flatMap((entry) => entry.ops)
        .map((op) => (op as unknown as { node_id: string }).node_id)

    it('does not record an in-flight edit minted before the lineage was known under a later lineage', async () => {
      const { enqueue } = mountFollower('wf-a')
      bridge().subscribedWorkflowId = 'wf-a'
      bridge().currentLineageSeq = null
      await enqueue([deleteNode('reused-before-lineage')])
      bridge().currentLineageSeq = 7
      await enqueue([deleteNode('after-lineage')])

      window.dispatchEvent(new Event('pagehide'))

      expect(replayedUnder(7)).toEqual(['after-lineage'])
    })

    it('does not record an unanswered edit minted before the lineage was known under a later lineage', async () => {
      const { enqueue } = mountFollower('wf-a')
      bridge().subscribedWorkflowId = 'wf-a'
      bridge().currentLineageSeq = null
      await enqueue([deleteNode('reused-before-lineage')])
      vi.advanceTimersByTime(2 * RESULT_TIMEOUT_MS + 1)
      expect(devLogState.recordDevEvent).toHaveBeenCalledWith(
        'human_ops_settled',
        expect.objectContaining({ state: 'unacknowledged' }),
      )
      bridge().currentLineageSeq = 7
      await enqueue([deleteNode('after-lineage')])

      window.dispatchEvent(new Event('pagehide'))

      expect(replayedUnder(7)).toEqual(['after-lineage'])
    })

    it('does not merge an earlier unanswered edit into a later lineage when the later edit also goes unanswered', async () => {
      const { enqueue } = mountFollower('wf-a')
      bridge().subscribedWorkflowId = 'wf-a'
      bridge().currentLineageSeq = null
      await enqueue([deleteNode('reused-before-lineage')])
      vi.advanceTimersByTime(2 * RESULT_TIMEOUT_MS + 1)
      bridge().currentLineageSeq = 7
      await enqueue([deleteNode('after-lineage')])
      vi.advanceTimersByTime(2 * RESULT_TIMEOUT_MS + 1)

      window.dispatchEvent(new Event('pagehide'))

      expect(replayedUnder(7)).toEqual(['after-lineage'])
    })

    it('does not resend a deletion minted before the lineage was known into the lineage confirmed after reload', async () => {
      const { enqueue } = mountFollower('wf-a')
      bridge().subscribedWorkflowId = 'wf-a'
      bridge().currentLineageSeq = null
      await enqueue([deleteNode('reused-before-lineage')])
      vi.advanceTimersByTime(2 * RESULT_TIMEOUT_MS + 1)
      bridge().currentLineageSeq = 7
      await enqueue([deleteNode('after-lineage')])
      window.dispatchEvent(new Event('pagehide'))
      const recorded = recordedEntries('wf-a')

      // The reloaded page reads what the hidden page recorded; the host
      // confirms lineage 7, whose document has a node reusing the stale id.
      clientState.sent.length = 0
      heldState.take.mockReturnValueOnce(recorded)
      mountFollower('wf-a')
      ackResubscribe('wf-a', 7)

      const resent = clientState.sent
        .flatMap((batch) => batch.ops)
        .map((op) => (op as unknown as { node_id: string }).node_id)
      expect(resent).toContain('after-lineage')
      expect(resent).not.toContain('reused-before-lineage')
    })
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079#discussion_r5063303068
  describe('retires the lineage of an edit that can never be resent', () => {
    const cyclicWrite = (): GraphOperation => {
      const cyclic: Record<string, unknown> = {}
      cyclic.self = cyclic
      return {
        op: 'set_widget',
        node_id: '3',
        widget: 'text',
        value: cyclic,
      }
    }
    const recordedEntries = (
      workflowId: string,
    ): { lineageSeq: number | null; ops: DocOp[] }[] => {
      const [, held] = heldState.record.mock.lastCall as [
        string,
        Map<string, { lineageSeq: number | null; ops: DocOp[] }[]>,
      ]
      return held.get(workflowId) ?? []
    }
    const replayedUnder = (lineageSeq: number): string[] =>
      recordedEntries('wf-a')
        .filter((entry) => entry.lineageSeq === lineageSeq)
        .flatMap((entry) => entry.ops)
        .map((op) => (op as unknown as { node_id: string }).node_id)
    /** Ops whose lineage the follower still keeps. */
    const keptLineages = (): number => {
      const { results } = vi.mocked(createAdmittedLineages).mock
      expect(results).toHaveLength(1)
      assert(results[0].type === 'return', 'no lineage tracker constructed')
      return results[0].value.size
    }

    it('keeps no lineage for repeated edits refused at admission', async () => {
      const { enqueue } = mountFollower('wf-a')
      bridge().subscribedWorkflowId = 'wf-a'
      bridge().currentLineageSeq = 7
      await enqueue([cyclicWrite()])
      await enqueue([cyclicWrite()])
      await enqueue([cyclicWrite()])

      expect(clientState.sent).toHaveLength(0)
      expect(keptLineages()).toBe(0)
    })

    it('keeps the lineage of a pending edit admitted beside a refused one', async () => {
      const { enqueue } = mountFollower('wf-a')
      bridge().subscribedWorkflowId = 'wf-a'
      bridge().currentLineageSeq = 7
      await enqueue([deleteNode('pending-before')])
      await enqueue([cyclicWrite()])
      await enqueue([deleteNode('pending-after')])

      window.dispatchEvent(new Event('pagehide'))

      expect(keptLineages()).toBe(2)
      expect(replayedUnder(7)).toEqual(['pending-before', 'pending-after'])
    })

    it('keeps no lineage for an edit discarded by a document reset, and records a later edit under the new lineage', async () => {
      const { enqueue } = mountFollower('wf-a')
      bridge().subscribedWorkflowId = 'wf-a'
      bridge().currentLineageSeq = 7
      await enqueue([cyclicWrite()])
      await enqueue([deleteNode('discarded-by-reset')])
      expect(clientState.sent).toHaveLength(1)

      bridge().dispatchEvent(
        new CustomEvent('doc_reset', {
          detail: { workflowId: 'wf-a', seq: 0, lineageSeq: 9 },
        }),
      )
      expect(keptLineages()).toBe(0)

      bridge().currentLineageSeq = 9
      await enqueue([deleteNode('after-reset')])
      window.dispatchEvent(new Event('pagehide'))

      expect(keptLineages()).toBe(1)
      expect(recordedEntries('wf-a')).toEqual([
        {
          lineageSeq: 9,
          ops: [expect.objectContaining({ node_id: 'after-reset' })],
        },
      ])
    })

    it('keeps no lineage once a later edit is acknowledged after a refused one', async () => {
      const { enqueue } = mountFollower('wf-a')
      bridge().subscribedWorkflowId = 'wf-a'
      bridge().currentLineageSeq = 7
      await enqueue([cyclicWrite()])
      await enqueue([deleteNode('later-valid')])
      const [sent] = clientState.sent
      expect(sent.ops).toEqual([
        expect.objectContaining({ node_id: 'later-valid' }),
      ])

      dispatchOpsResult({
        workflowId: 'wf-a',
        ok: true,
        applied: [sent.ops[0].op_id],
        skipped: [],
      })

      expect(keptLineages()).toBe(0)
    })
  })
})
