import { mint, SCHEMA_VERSION } from '@comfyorg/comfy-multi-player'
import type { Op } from '@comfyorg/comfy-multi-player'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { useTelemetry } from '@comfyorg/telemetry'
import type { reportError as reportErrorFn } from '@comfyorg/telemetry/reportError'
import { render } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
/**
 * Composable-owned behavior only (plan 3.5's subscribe-robustness probes):
 * the bridge/client mechanics have their own suites
 * (followerSubscription.test.ts, docFrameClient.test.ts), so both are
 * module-mocked here and every assertion targets what the COMPOSABLE adds -
 * the FE-1901 bounded subscribe retry, the FE-1902 sessionStorage rebind,
 * the frame-handler status surface, and total teardown.
 */
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { defineComponent, nextTick, ref, shallowRef } from 'vue'
import type { Ref } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import { createFakeAgentSocket } from './__fixtures__/agentSocket'
import type {
  DocNodeDelta,
  FrameOutcome,
  RetryOutcome,
} from './agentCrdtProjection'
import type { DocFrameTransport, DocOpsResult } from './docFrameClient'
import type { DeferredLinkInput } from './docOpMinter'
import type { GraphOperation } from './graphOperations'
import { LayoutFollowerBridge } from './layoutFollowerBridge'
import type { DocumentAbsence, RemoteApplyContext } from './liveGraphApplier'
import type { BatchOutcome, OpSenderDeps } from './opSender'
import {
  documentMayHaveMissedFrames,
  markDocumentCaughtUp,
} from './unfollowedDocuments'
import { hasUnsyncedHumanOps, recordUnsyncedHumanOps } from './unsyncedHumanOps'

const bridgeState = (() => {
  const liveSubscriptions = new Map<object, Set<string>>()
  let maxLiveSubscriptions = 0
  const countLiveSubscriptions = () =>
    [...liveSubscriptions.values()].reduce(
      (count, workflows) => count + workflows.size,
      0,
    )

  class FakeBridge extends EventTarget {
    subscribe = vi.fn((workflowId: string) => {
      // A bridge retargets its single subscription; concurrency is measured
      // across bridge instances, not across its historical workflow ids.
      liveSubscriptions.set(this, new Set([workflowId]))
      maxLiveSubscriptions = Math.max(
        maxLiveSubscriptions,
        countLiveSubscriptions(),
      )
    })
    unsubscribe = vi.fn(() => {
      liveSubscriptions.delete(this)
    })
    resubscribe = vi.fn(() => true)
    reconnect = vi.fn()
    reconcile = vi.fn()
    destroy = vi.fn(() => {
      liveSubscriptions.delete(this)
    })
    sendHumanOps = vi.fn()
    reseed = vi.fn(() => true)
    canReseed = vi.fn(() => false)
    currentLineageSeq: number | null = 1
    subscribedWorkflowId: string | null = 'wf-1'
    lastSequence = 41
    isSubscribeBaselineIntegrated = false
    isCatchingUp = false
    follower = {
      updatesApplied: 0,
      claimLatestDeletions: vi.fn(),
      doc: {
        share: new Map(),
        getMap: (): { toJSON: () => object; get: (id: string) => unknown } => ({
          toJSON: () => ({}),
          get: () => undefined,
        }),
      },
    }
  }
  return {
    FakeBridge,
    current: null as InstanceType<typeof FakeBridge> | null,
    get maxLiveSubscriptions() {
      return maxLiveSubscriptions
    },
    resetLiveSubscriptions() {
      liveSubscriptions.clear()
      maxLiveSubscriptions = 0
    },
  }
})()

const clientState = vi.hoisted(() => ({
  destroy: vi.fn(),
  sendOps: vi.fn<OpSenderDeps['sendOps']>(() => true),
  transport: null as DocFrameTransport | null,
}))

const fakeGraph = fromPartial<LGraph>({ getNodeById: () => null })

function getFakeGraph() {
  return fakeGraph
}

const projectionState = vi.hoisted(() => {
  const NO_NODES: DocNodeDelta = { added: [], removed: [] }
  const notApplied = (nodes: DocNodeDelta = NO_NODES): FrameOutcome => ({
    applied: false,
    nodes,
  })
  const applied = (
    createdNodeIds: NodeId[] = [],
    nodes: DocNodeDelta = NO_NODES,
    failureCount = 0,
    hadChanges = createdNodeIds.length > 0 ||
      nodes.added.length > 0 ||
      nodes.removed.length > 0,
  ): Extract<FrameOutcome, { applied: true }> => ({
    applied: true,
    hadChanges,
    nodes,
    createdNodeIds,
    failureCount,
    failureKinds: {},
  })
  const retried = (
    failureCount = 0,
    recovered: readonly RemoteApplyContext[] = [],
  ): RetryOutcome => ({
    applied: true,
    createdNodeIds: [],
    failureCount,
    recovered,
  })
  return {
    NO_NODES,
    notApplied,
    applied,
    retried,
    bind: vi.fn(),
    unbind: vi.fn(),
    applyFrame: vi.fn((_update: unknown): FrameOutcome => applied()),
    applyCollected: vi.fn((_workflowId: string): FrameOutcome => applied()),
    reconcileLinks: vi.fn(
      (
        _workflowId: string,
        _ownsInput?: (nodeId: string, slot: number) => boolean,
      ): FrameOutcome => applied(),
    ),
    retryFailed: vi.fn((_workflowId: string): RetryOutcome | null => null),
    hasPendingFailure: vi.fn((_workflowId: string) => false),
    hasRecordedRepair: vi.fn((_workflowId: string) => false),
    hasFailedRepair: vi.fn((_workflowId: string) => false),
    canvasAbsenceFromDocument: vi.fn(
      (_workflowId: string): DocumentAbsence => 'none',
    ),
    revertRejected: vi.fn(
      (
        _workflowId: string,
        _ops: readonly Op[],
        _ownsInput?: (nodeId: string, slot: number) => boolean,
      ): FrameOutcome => applied([], NO_NODES, 0, true),
    ),
    replaceOnNextFrame: vi.fn(),
    discardPending: vi.fn((_workflowId: string): DocNodeDelta => NO_NODES),
    noteLocalWrites: vi.fn(),
    settleLocalWrites: vi.fn(),
    destroy: vi.fn(),
  }
})

const telemetryState = vi.hoisted(() => ({
  reportError: vi.fn<typeof reportErrorFn>(),
}))

vi.mock(import('./layoutFollowerBridge'), { spy: true })

vi.mock<unknown>(import('./docFrameClient'), () => ({
  DocFrameClient: class {
    destroy = clientState.destroy
    sendOps = clientState.sendOps
    constructor(transport: DocFrameTransport) {
      clientState.transport = transport
    }
  },
}))

vi.mock<unknown>(import('./agentCrdtProjection'), () => ({
  AgentCrdtProjection: class {
    bind = projectionState.bind
    unbind = projectionState.unbind
    applyFrame = projectionState.applyFrame
    applyCollected = projectionState.applyCollected
    reconcileLinks = projectionState.reconcileLinks
    retryFailed = projectionState.retryFailed
    hasPendingFailure = projectionState.hasPendingFailure
    hasRecordedRepair = projectionState.hasRecordedRepair
    hasFailedRepair = projectionState.hasFailedRepair
    canvasAbsenceFromDocument = projectionState.canvasAbsenceFromDocument
    revertRejected = projectionState.revertRejected
    replaceOnNextFrame = projectionState.replaceOnNextFrame
    discardPending = projectionState.discardPending
    noteLocalWrites = projectionState.noteLocalWrites
    settleLocalWrites = projectionState.settleLocalWrites
    destroy = projectionState.destroy
  },
}))

vi.mock(import('./crdtLog'), { spy: true })
vi.mock(import('@/platform/auth/agentAuth'))

vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: telemetryState.reportError,
}))
vi.mock(import('@comfyorg/telemetry'))

vi.mock<unknown>(import('@/scripts/app'), () => ({
  app: { graph: null, canvas: null },
}))

import { reportAgentSocketCredentialRefused } from '@/platform/auth/agentAuth'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'

import type { AgentCrdtStatus } from './agentCrdtStatus'
import { clearDevEvents, devEvents } from './crdtLog'
import { SUBSCRIBE_ACK_TIMEOUT_MS } from './lifecycleTiming'
import {
  STALE_AFTER_MS,
  SUBSCRIBE_CATCHUP_GRACE_MS,
  destroyAgentFollowerSessions,
  reconcileRetainedAgentFollowerGraphs,
  retainAgentFollowerSessionsForPage,
  useAgentCrdtFollower,
} from './useAgentCrdtFollower'
import type { AgentCrdtFollowerOptions } from './useAgentCrdtFollower'
import { WAITING_EDIT_THRESHOLD_MS } from './waitingEditTracker'

const DOC_ID_KEY = 'Comfy.Agent.CrdtDocId'
const TEARDOWN_ERROR_TYPE = 'failure_tearing_down_agent_crdt_follower'

function persistedRecord(): {
  docId: string
  nonce: string
  expiresAt: number
} | null {
  const raw = sessionStorage.getItem(DOC_ID_KEY)
  return raw ? JSON.parse(raw) : null
}

function writeRawRecord(overrides: {
  docId: string
  nonce?: string
  expiresAt?: number
}): void {
  const base = persistedRecord()
  sessionStorage.setItem(
    DOC_ID_KEY,
    JSON.stringify({
      docId: overrides.docId,
      nonce: overrides.nonce ?? base?.nonce ?? 'foreign-nonce',
      expiresAt: overrides.expiresAt ?? Date.now() + 60_000,
    }),
  )
}

function mountFollower(
  initial: string | null = null,
  initiallyActive = true,
  getGraph: () => LGraph | null = () => null,
  events: AgentCrdtFollowerOptions['events'] = {},
  {
    transport = agentSocket.transport,
    canvasFor,
  }: Pick<AgentCrdtFollowerOptions, 'canvasFor'> & {
    transport?: AgentCrdtFollowerOptions['transport']
  } = {},
): {
  unmount: () => void
  workflowId: Ref<string | null>
  isTargetActive: Ref<boolean>
  status: () => AgentCrdtStatus
  enqueue: (operations: GraphOperation[]) => void
  retry: () => void
  appliedDocSequence: (target: string) => number | null
} {
  const workflowId = ref<string | null>(initial)
  const isTargetActive = ref(initiallyActive)
  let exposedStatus!: () => AgentCrdtStatus
  let enqueue!: (operations: GraphOperation[]) => void
  let retry!: () => void
  let appliedDocSequence!: (target: string) => number | null
  const host = defineComponent({
    setup() {
      const {
        status,
        enqueueHumanOperations,
        retrySubscription,
        appliedDocSequence: sequenceFor,
      } = useAgentCrdtFollower(workflowId, {
        transport,
        isTargetActive,
        getGraph,
        events,
        canvasFor,
      })
      exposedStatus = () => status.value as AgentCrdtStatus
      enqueue = enqueueHumanOperations
      retry = retrySubscription
      appliedDocSequence = sequenceFor
      return () => null
    },
  })
  const { unmount } = render(host)
  return {
    unmount,
    workflowId,
    isTargetActive,
    status: exposedStatus,
    enqueue,
    retry,
    appliedDocSequence: (target) => appliedDocSequence(target),
  }
}

function bridge(): InstanceType<(typeof bridgeState)['FakeBridge']> {
  const current = bridgeState.current
  if (!current) throw new Error('no bridge constructed')
  return current
}

function reportedTeardownErrors(): unknown[] {
  return telemetryState.reportError.mock.calls
    .filter(([, options]) => options.errorType === TEARDOWN_ERROR_TYPE)
    .map(([cause]) => cause)
}

let agentSocket = createFakeAgentSocket()

function dispatchFrame(type: string, detail: unknown): void {
  bridge().dispatchEvent(new CustomEvent(type, { detail }))
}

describe('useAgentCrdtFollower', () => {
  beforeEach(() => {
    agentSocket = createFakeAgentSocket()
    useAgentPanelStore().enabled = true
    useRemoteConfigStore().acceptConfig(
      { 'Comfy.Agent.CrdtDebug': true },
      false,
    )
    sessionStorage.clear()
    bridgeState.current = null
    bridgeState.resetLiveSubscriptions()
    vi.mocked(LayoutFollowerBridge).mockImplementation(function () {
      const bridge = new bridgeState.FakeBridge()
      bridgeState.current = bridge
      return fromPartial<LayoutFollowerBridge>(bridge)
    })
    clientState.transport = null
    projectionState.applyFrame
      .mockReset()
      .mockReturnValue(projectionState.applied())
    projectionState.applyCollected
      .mockReset()
      .mockReturnValue(projectionState.applied())
    projectionState.revertRejected
      .mockReset()
      .mockReturnValue(
        projectionState.applied([], projectionState.NO_NODES, 0, true),
      )
    projectionState.hasPendingFailure.mockReset().mockReturnValue(false)
    projectionState.hasRecordedRepair.mockReset().mockReturnValue(false)
    projectionState.hasFailedRepair.mockReset().mockReturnValue(false)
    projectionState.noteLocalWrites.mockReset()
    projectionState.settleLocalWrites.mockReset()
    projectionState.canvasAbsenceFromDocument
      .mockReset()
      .mockReturnValue('none')
  })

  it('records only the length of an outbound frame that is not a JSON object', async () => {
    clearDevEvents()
    const { unmount } = mountFollower('wf-1')
    const transport = clientState.transport
    assert.exists(transport, 'Expected the client transport')

    expect(transport.send('not json')).toBe(true)
    expect(transport.send('[1,2]')).toBe(true)
    expect(transport.send('null')).toBe(true)
    expect(transport.send('42')).toBe(true)
    expect(transport.send('{"type":"doc_subscribe"}')).toBe(true)

    const outbound = devEvents.value
      .filter((event) => event.kind === 'ws_out')
      .map((event) => event.detail)
    expect(outbound).toEqual([
      { delivered: true, frame: null, unparsed_chars: 8 },
      { delivered: true, frame: null, unparsed_chars: 5 },
      { delivered: true, frame: null, unparsed_chars: 4 },
      { delivered: true, frame: null, unparsed_chars: 2 },
      { delivered: true, frame: { type: 'doc_subscribe' } },
    ])
    expect(JSON.stringify(outbound)).not.toContain('not json')
    unmount()
  })

  it('does not construct a follower when the product gate is disabled', () => {
    useAgentPanelStore().enabled = false
    const { status, unmount } = mountFollower('wf-1')

    expect(status()).toMatchObject({
      enabled: false,
      connected: false,
      canvasMayBeStale: false,
      canvasStaleCause: null,
      workflowId: null,
      updatesApplied: 0,
    })
    expect(bridgeState.current).toBeNull()
    expect(projectionState.bind).not.toHaveBeenCalled()
    unmount()
  })

  it('starts on flag delivery and stops synchronously on revocation', async () => {
    const store = useAgentPanelStore()
    store.enabled = false
    const { status, workflowId, unmount } = mountFollower('wf-1')
    expect(bridgeState.current).toBeNull()

    store.enabled = true
    const first = bridge()
    expect(first.subscribe).toHaveBeenCalledExactlyOnceWith('wf-1')
    first.dispatchEvent(
      new CustomEvent('doc_subscribed', { detail: { ok: true } }),
    )
    expect(status().connected).toBe(true)

    store.enabled = false
    expect(first.destroy).toHaveBeenCalledOnce()
    expect(clientState.destroy).toHaveBeenCalledOnce()
    expect(projectionState.destroy).toHaveBeenCalledOnce()
    expect(status()).toMatchObject({
      enabled: false,
      connected: false,
      canvasMayBeStale: false,
      canvasStaleCause: null,
      workflowId: null,
    })

    const applies = projectionState.applyFrame.mock.calls.length
    first.dispatchEvent(
      new CustomEvent('doc_update', {
        detail: { workflowId: 'wf-1', seq: 42 },
      }),
    )
    agentSocket.open()
    vi.advanceTimersByTime(STALE_AFTER_MS * 2)
    workflowId.value = 'wf-2'
    await nextTick()
    expect(first.subscribe).toHaveBeenCalledTimes(1)
    expect(first.resubscribe).not.toHaveBeenCalled()
    expect(projectionState.applyFrame).toHaveBeenCalledTimes(applies)

    store.enabled = true
    expect(bridge()).not.toBe(first)
    expect(bridge().subscribe).toHaveBeenCalledExactlyOnceWith('wf-2')
    unmount()
    expect(first.destroy).toHaveBeenCalledOnce()
    expect(bridge().destroy).toHaveBeenCalledOnce()
  })

  it('cannot enable transport through diagnostic, legacy URL, storage or build controls', async () => {
    vi.stubEnv('DEV', false)
    vi.stubEnv('VITE_AGENT_CRDT_FOLLOWER', 'true')
    window.history.replaceState({}, '', '/?crdtDebug=1&agentCrdtFollower=1')
    localStorage.setItem('Comfy.Agent.CrdtFollower', 'true')
    useRemoteConfigStore().acceptConfig(
      { 'Comfy.Agent.CrdtDebug': true },
      false,
    )
    expect(useFeatureFlags().flags.agentCrdtDebugEnabled).toBe(true)

    useAgentPanelStore().enabled = false
    const { status, unmount } = mountFollower('wf-1')
    expect(status().enabled).toBe(false)
    expect(bridgeState.current).toBeNull()
    expect('__agentCrdtPoc' in window).toBe(false)
    unmount()
  })

  it('keeps product transport enabled when diagnostics and legacy controls are off', async () => {
    vi.stubEnv('DEV', false)
    vi.stubEnv('VITE_AGENT_CRDT_FOLLOWER', 'false')
    window.history.replaceState({}, '', '/?crdtDebug=0&agentCrdtFollower=0')
    useRemoteConfigStore().acceptConfig(
      { 'Comfy.Agent.CrdtDebug': false },
      false,
    )
    expect(useFeatureFlags().flags.agentCrdtDebugEnabled).toBe(false)

    const { status, unmount } = mountFollower('wf-1')
    expect(status().enabled).toBe(true)
    expect(bridge().subscribe).toHaveBeenCalledExactlyOnceWith('wf-1')
    expect('__agentCrdtPoc' in window).toBe(false)
    unmount()
  })

  it('ignores a late subscription confirmation for a replaced workflow', () => {
    const { unmount } = mountFollower('wf-2')
    projectionState.retryFailed.mockClear()
    dispatchFrame('doc_subscribed', { ok: true, workflowId: 'wf-1' })
    expect(projectionState.retryFailed).not.toHaveBeenCalled()
    dispatchFrame('doc_subscribed', { ok: true, workflowId: 'wf-2' })
    expect(projectionState.retryFailed).toHaveBeenCalledWith('wf-2')
    unmount()
  })

  it('subscribes immediately to a bound workflow and reports it in status', () => {
    const { unmount, status } = mountFollower('wf-1')

    expect(bridge().subscribe).toHaveBeenCalledWith('wf-1')
    expect(status().workflowId).toBe('wf-1')
    expect(status().enabled).toBe(true)
    unmount()
  })

  it('BE-29908: reports an applied sequence only once the baseline is integrated', () => {
    const { unmount, appliedDocSequence } = mountFollower('wf-1')
    dispatchFrame('doc_subscribed', { ok: true, workflow_id: 'wf-1', seq: 41 })

    // Acked at 41, catch-up not integrated: the canvas may be older than 41.
    expect(appliedDocSequence('wf-1')).toBeNull()

    bridge().isSubscribeBaselineIntegrated = true
    expect(appliedDocSequence('wf-1')).toBe(41)
    expect(appliedDocSequence('wf-other')).toBeNull()
    unmount()
  })

  it('BE-29908: withholds the applied sequence while local edits are unconfirmed', () => {
    const { unmount, appliedDocSequence, enqueue } = mountFollower('wf-1')
    dispatchFrame('doc_subscribed', { ok: true, workflow_id: 'wf-1', seq: 41 })
    bridge().isSubscribeBaselineIntegrated = true
    expect(appliedDocSequence('wf-1')).toBe(41)

    // The canvas holds this edit; the host sequence does not reflect it yet.
    enqueue([{ op: 'set_widget', node_id: '2', widget: 'steps', value: 3 }])

    expect(appliedDocSequence('wf-1')).toBeNull()
    unmount()
  })

  it('BE-29908: withholds the applied sequence once the follower is no longer connected', () => {
    const { unmount, appliedDocSequence, status } = mountFollower('wf-1')
    dispatchFrame('doc_subscribed', { ok: true, workflow_id: 'wf-1', seq: 41 })
    bridge().isSubscribeBaselineIntegrated = true
    expect(appliedDocSequence('wf-1')).toBe(41)

    // A socket (re)open drops `connected` until the resubscribe is confirmed,
    // without marking the canvas stale.
    agentSocket.open()

    expect(status().connected).toBe(false)
    expect(status().canvasMayBeStale).toBe(false)
    expect(appliedDocSequence('wf-1')).toBeNull()
    unmount()
  })

  it('BE-29908: withholds the applied sequence while the canvas may be stale', () => {
    const { unmount, appliedDocSequence, status } = mountFollower('wf-1')
    dispatchFrame('doc_subscribed', { ok: true, workflow_id: 'wf-1', seq: 41 })
    bridge().isSubscribeBaselineIntegrated = true
    expect(appliedDocSequence('wf-1')).toBe(41)
    projectionState.applyFrame.mockReturnValueOnce(
      projectionState.applied([], projectionState.NO_NODES, 1),
    )

    dispatchFrame('doc_update', { workflowId: 'wf-1', seq: 41, catchUp: false })

    expect(status().connected).toBe(true)
    expect(status().canvasMayBeStale).toBe(true)
    expect(appliedDocSequence('wf-1')).toBeNull()
    unmount()
  })

  it('BE-29908: reports a sequence below the document while the canvas holds an entity the document deleted', () => {
    const { unmount, appliedDocSequence } = mountFollower('wf-1')
    dispatchFrame('doc_subscribed', { ok: true, workflow_id: 'wf-1', seq: 41 })
    bridge().isSubscribeBaselineIntegrated = true
    projectionState.canvasAbsenceFromDocument.mockReturnValue('removed')

    expect(appliedDocSequence('wf-1')).toBe(40)
    expect(projectionState.canvasAbsenceFromDocument).toHaveBeenCalledWith(
      'wf-1',
    )
    unmount()
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25996#discussion_r5043062704
  it('BE-29908: withholds the sequence while the canvas holds an entity the document never deleted', () => {
    const { unmount, appliedDocSequence } = mountFollower('wf-1')
    dispatchFrame('doc_subscribed', { ok: true, workflow_id: 'wf-1', seq: 41 })
    bridge().isSubscribeBaselineIntegrated = true
    projectionState.canvasAbsenceFromDocument.mockReturnValue('unconfirmed')

    expect(appliedDocSequence('wf-1')).toBeNull()
    unmount()
  })

  async function reloadAcceptedConnect({
    pending = false,
    grow = false,
    reconnect = false,
  } = {}) {
    const graph = fromPartial<LGraph>({})
    let current = graph
    const { unmount, enqueue, appliedDocSequence } = mountFollower(
      'wf-1',
      true,
      () => current,
    )
    retainAgentFollowerSessionsForPage(agentSocket.transport)
    onTestFinished(destroyAgentFollowerSessions)
    dispatchFrame('doc_subscribed', {
      ok: true,
      workflow_id: 'wf-1',
      seq: 41,
    })
    bridge().isSubscribeBaselineIntegrated = true
    await nextTick()
    if (reconnect)
      enqueue([{ op: 'disconnect', link_id: 1, to_node: 2, to_slot: 0 }])
    else
      enqueue([
        {
          op: 'connect',
          from_node: 3,
          from_slot: 0,
          link_type: 'IMAGE',
          link_id: 1,
          to_node: 2,
          ...(grow
            ? { to_slot: null, grow: { name: 'image_2', type: 'IMAGE' } }
            : { to_slot: 0 }),
        },
      ])
    await Promise.resolve()
    const [, , ops] = clientState.sendOps.mock.lastCall!
    const acknowledge = () =>
      dispatchFrame('doc_ops_result', {
        workflowId: 'wf-1',
        ok: true,
        seq: 42,
        applied: [ops[0].op_id],
        skipped: [],
      })

    if (reconnect) {
      enqueue([
        {
          op: 'connect',
          from_node: 4,
          from_slot: 0,
          link_type: 'IMAGE',
          link_id: 2,
          to_node: 2,
          to_slot: 0,
        },
      ])
      await Promise.resolve()
    }
    if (!pending) acknowledge()
    reconcileRetainedAgentFollowerGraphs({ graph, restoreHistory: false })

    expect(projectionState.reconcileLinks.mock.lastCall?.[1]?.('2', 0)).toBe(
      !grow,
    )
    onTestFinished(unmount)
    return {
      acknowledge,
      appliedDocSequence,
      graph,
      enqueue,
      switchGraph() {
        current = fromPartial<LGraph>({})
      },
      echo() {
        projectionState.reconcileLinks.mockClear()
        if (grow)
          bridge().follower.doc.getMap = () => ({
            toJSON: () => ({}),
            get: (id) =>
              id === '2'
                ? new Map([
                    [
                      'inputs',
                      [
                        { name: 'image_1' },
                        { name: 'image_2', grow_id: 9 },
                        { name: 'image_3', grow_id: 1 },
                      ],
                    ],
                  ])
                : undefined,
          })
        bridge().lastSequence = 42
        dispatchFrame('doc_update', {
          workflowId: 'wf-1',
          seq: 42,
          actor: ops[0].actor,
          catchUp: false,
        })
      },
    }
  }

  it('retries a pre-ack reload when the echo follows acknowledgement', async () => {
    const { acknowledge, echo } = await reloadAcceptedConnect({ pending: true })
    acknowledge()
    echo()
    expect(projectionState.reconcileLinks).toHaveBeenCalledTimes(1)
    expect(projectionState.reconcileLinks.mock.lastCall?.[1]?.('2', 0)).toBe(
      false,
    )
  })
  it('retries a pre-ack reload when acknowledgement follows the echo', async () => {
    const { acknowledge, echo } = await reloadAcceptedConnect({ pending: true })
    echo()
    expect(projectionState.reconcileLinks).not.toHaveBeenCalled()
    acknowledge()
    expect(projectionState.reconcileLinks).toHaveBeenCalledTimes(1)
    expect(projectionState.reconcileLinks.mock.lastCall?.[1]?.('2', 0)).toBe(
      false,
    )
  })
  it('resolves concurrent grows by link identity after renaming', async () => {
    const { echo, appliedDocSequence } = await reloadAcceptedConnect({
      grow: true,
    })
    echo()
    expect(appliedDocSequence('wf-1')).toBe(42)
    const owns = projectionState.reconcileLinks.mock.lastCall?.[1]
    expect(owns?.('2', 2)).toBe(false)
    expect(owns?.('2', 1)).toBe(true)
    expect(owns?.('2', 0)).toBe(true)
    expect(owns?.('3', 1)).toBe(true)
  })
  it('retries only the reloaded input on its own connect echo', async () => {
    const { echo } = await reloadAcceptedConnect()
    echo()
    expect(projectionState.reconcileLinks).toHaveBeenCalledTimes(1)
    const owns = projectionState.reconcileLinks.mock.lastCall?.[1]
    expect(owns?.('2', 0)).toBe(false)
    expect(owns?.('2', 1)).toBe(true)
  })
  it('preserves a newer disconnect when the earlier connect echoes', async () => {
    const { echo, enqueue } = await reloadAcceptedConnect()
    enqueue([{ op: 'disconnect', link_id: 1, to_node: 2, to_slot: 0 }])
    echo()
    expect(projectionState.reconcileLinks.mock.lastCall?.[1]?.('2', 0)).toBe(
      true,
    )
  })
  it('retries after the last pending batch on the same input settles', async () => {
    const { echo, acknowledge, appliedDocSequence } =
      await reloadAcceptedConnect({
        pending: true,
        reconnect: true,
      })
    acknowledge()
    await Promise.resolve()
    const [, , ops] = clientState.sendOps.mock.lastCall!
    echo()
    projectionState.reconcileLinks.mockClear()
    dispatchFrame('doc_ops_result', {
      workflowId: 'wf-1',
      ok: true,
      seq: 43,
      applied: [ops[0].op_id],
      skipped: [],
    })
    bridge().lastSequence = 43
    dispatchFrame('doc_update', {
      workflowId: 'wf-1',
      seq: 43,
      actor: ops[0].actor,
      catchUp: false,
    })
    expect(appliedDocSequence('wf-1')).toBe(43)
    expect(projectionState.reconcileLinks.mock.lastCall?.[1]?.('2', 0)).toBe(
      false,
    )
  })
  it('cancels deferred repair on undo or redo', async () => {
    const { graph, echo } = await reloadAcceptedConnect()
    reconcileRetainedAgentFollowerGraphs({ graph, restoreHistory: true })
    echo()
    expect(projectionState.reconcileLinks).not.toHaveBeenCalled()
  })
  it('does not retry a reload on a different graph', async () => {
    const { switchGraph, echo } = await reloadAcceptedConnect()
    switchGraph()
    echo()
    expect(projectionState.reconcileLinks).not.toHaveBeenCalled()
  })

  it('protects a disconnected input on reload until its acknowledged edit is integrated', async () => {
    const graph = fromPartial<LGraph>({})
    const { unmount, enqueue } = mountFollower('wf-1', true, () => graph)
    retainAgentFollowerSessionsForPage(agentSocket.transport)
    onTestFinished(destroyAgentFollowerSessions)
    dispatchFrame('doc_subscribed', { ok: true, workflow_id: 'wf-1', seq: 41 })
    bridge().isSubscribeBaselineIntegrated = true
    await nextTick()
    enqueue([{ op: 'disconnect', link_id: 1, to_node: 2, to_slot: 0 }])
    await Promise.resolve()
    const [, , ops] = clientState.sendOps.mock.lastCall!
    dispatchFrame('doc_ops_result', {
      workflowId: 'wf-1',
      ok: true,
      seq: 42,
      applied: [ops[0].op_id],
      skipped: [],
    })

    reconcileRetainedAgentFollowerGraphs({ graph, restoreHistory: false })
    const owns = projectionState.reconcileLinks.mock.lastCall?.[1]
    expect(owns?.('2', 0)).toBe(true)
    expect(owns?.('2', 1)).toBe(false)

    bridge().lastSequence = 42
    dispatchFrame('doc_update', { workflowId: 'wf-1', seq: 42 })
    reconcileRetainedAgentFollowerGraphs({ graph, restoreHistory: false })
    expect(projectionState.reconcileLinks.mock.lastCall?.[1]?.('2', 0)).toBe(
      false,
    )
    unmount()
  })

  it('BE-29908: withholds the applied sequence until it reaches the acknowledged sequence', async () => {
    const { unmount, appliedDocSequence, enqueue } = mountFollower('wf-1')
    dispatchFrame('doc_subscribed', { ok: true, workflow_id: 'wf-1', seq: 41 })
    bridge().isSubscribeBaselineIntegrated = true
    enqueue([{ op: 'set_widget', node_id: '2', widget: 'steps', value: 3 }])
    await Promise.resolve()
    const [, , ops] = clientState.sendOps.mock.lastCall!

    const result: DocOpsResult = {
      workflowId: 'wf-1',
      ok: true,
      seq: 42,
      applied: [ops[0].op_id],
      skipped: [],
    }
    dispatchFrame('doc_ops_result', result)

    // Acked at 42, echo not yet applied: the canvas is ahead of 41.
    expect(appliedDocSequence('wf-1')).toBeNull()

    bridge().lastSequence = 42
    expect(appliedDocSequence('wf-1')).toBe(42)
    unmount()
  })

  it('FE-1901: retries a refused subscribe with bounded exponential backoff', () => {
    vi.useFakeTimers()
    const { unmount } = mountFollower('wf-1')

    dispatchFrame('doc_subscribed', { ok: false })
    expect(bridge().resubscribe).not.toHaveBeenCalled()

    vi.advanceTimersByTime(500)
    expect(bridge().resubscribe).toHaveBeenCalledTimes(1)

    dispatchFrame('doc_subscribed', { ok: false })
    vi.advanceTimersByTime(999)
    expect(bridge().resubscribe).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(bridge().resubscribe).toHaveBeenCalledTimes(2)

    // Six attempts is the budget: refusals beyond it schedule nothing.
    dispatchFrame('doc_subscribed', { ok: false })
    vi.advanceTimersByTime(2000)
    dispatchFrame('doc_subscribed', { ok: false })
    vi.advanceTimersByTime(4000)
    dispatchFrame('doc_subscribed', { ok: false })
    vi.advanceTimersByTime(8000)
    dispatchFrame('doc_subscribed', { ok: false })
    vi.advanceTimersByTime(16_000)
    expect(bridge().resubscribe).toHaveBeenCalledTimes(6)
    dispatchFrame('doc_subscribed', { ok: false })
    vi.advanceTimersByTime(60_000)
    expect(bridge().resubscribe).toHaveBeenCalledTimes(6)
    unmount()
  })

  it('FE-1901: a confirmed subscribe clears the retry timer', () => {
    vi.useFakeTimers()
    const { unmount, status } = mountFollower('wf-1')

    dispatchFrame('doc_subscribed', { ok: false })
    dispatchFrame('doc_subscribed', { ok: true })
    // Below the retry backoff's own delay: anything firing here would be
    // FE-1901's refused-subscribe retry, not the PM-1405 catch-up probe.
    vi.advanceTimersByTime(499)

    expect(bridge().resubscribe).not.toHaveBeenCalled()
    expect(status().connected).toBe(true)
    unmount()
  })

  it('PM-1405: a confirmed subscribe with no catch-up actively resubscribes well before the stale budget', () => {
    vi.useFakeTimers()
    const { unmount, status } = mountFollower('wf-1')

    dispatchFrame('doc_subscribed', { ok: true })
    expect(status().connected).toBe(true)

    // No catch-up doc_update ever arrives: the missing-catch-up probe should
    // fire, not the full STALE_AFTER_MS heartbeat.
    vi.advanceTimersByTime(SUBSCRIBE_CATCHUP_GRACE_MS - 1)
    expect(bridge().resubscribe).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(bridge().resubscribe).toHaveBeenCalledTimes(1)
    unmount()
  })

  it('PM-1405: a catch-up that lands before the probe cancels it', () => {
    vi.useFakeTimers()
    const { unmount } = mountFollower('wf-1')

    dispatchFrame('doc_subscribed', { ok: true })
    vi.advanceTimersByTime(SUBSCRIBE_CATCHUP_GRACE_MS - 1)
    dispatchFrame('doc_update', {
      workflowId: 'wf-1',
      seq: 1,
      actor: 'agent',
      update: new Uint8Array(),
    })

    // The catch-up landed just in time: the probe is disarmed and the
    // channel now follows the full recency budget, not the short grace one.
    vi.advanceTimersByTime(STALE_AFTER_MS - 2)
    expect(bridge().resubscribe).not.toHaveBeenCalled()
    vi.advanceTimersByTime(2)
    expect(bridge().resubscribe).toHaveBeenCalledTimes(1)
    unmount()
  })

  it('FE-1901: a workflow switch cancels the pending retry', () => {
    vi.useFakeTimers()
    const { unmount, workflowId } = mountFollower('wf-1')

    dispatchFrame('doc_subscribed', { ok: false })
    workflowId.value = 'wf-2'
    return Promise.resolve().then(async () => {
      await Promise.resolve()
      vi.advanceTimersByTime(60_000)
      expect(bridge().resubscribe).not.toHaveBeenCalled()
      expect(bridge().subscribe).toHaveBeenLastCalledWith('wf-2')
      unmount()
    })
  })

  describe('terminal follower state', () => {
    function refuse(code?: string): void {
      dispatchFrame('doc_subscribed', { ok: false, workflow_id: 'wf-1', code })
    }

    function refuseForGood(): void {
      dispatchFrame('doc_subscribed', {
        ok: false,
        workflow_id: 'wf-1',
        code: 'schema_version_mismatch',
      })
    }

    function spendRetryBudget(code?: string): void {
      for (const delay of [500, 1_000, 2_000, 4_000, 8_000, 16_000]) {
        refuse(code)
        vi.advanceTimersByTime(delay)
      }
    }

    function exhaustRetryBudget(code?: string): void {
      spendRetryBudget(code)
      refuse(code)
    }

    it('stays non-terminal while a refused subscribe still has a retry behind it', () => {
      const { unmount, status } = mountFollower('wf-1')

      refuse()

      expect(status().connected).toBe(false)
      expect(status().terminal).toBeNull()
      unmount()
    })

    it('reports a permanent refusal as terminal, and clears it on the next confirmed subscribe', () => {
      const { unmount, status } = mountFollower('wf-1')

      refuseForGood()

      expect(status().terminal).toBe('refused')
      expect(status().connected).toBe(false)
      expect(status().workflowId).toBe('wf-1')

      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })

      expect(status().terminal).toBeNull()
      expect(status().connected).toBe(true)
      unmount()
    })

    it('reports a schema error as terminal, cleared by the next confirmed subscribe', () => {
      const { unmount, status } = mountFollower('wf-1')
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })

      dispatchFrame('schema_error', { workflowId: 'wf-1', code: 'unreadable' })
      expect(status().terminal).toBe('schema_error')
      expect(status().workflowId).toBe('wf-1')

      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 2,
      })
      expect(status().terminal).toBeNull()
      unmount()
    })

    it('a retarget clears the terminal state', async () => {
      const { unmount, status, workflowId } = mountFollower('wf-1')
      refuseForGood()
      expect(status().terminal).toBe('refused')

      workflowId.value = 'wf-2'
      await nextTick()

      expect(status().terminal).toBeNull()
      expect(status().workflowId).toBe('wf-2')
      unmount()
    })

    it('an ordinary reconnect drops connected without becoming terminal', () => {
      const { unmount, status } = mountFollower('wf-1')
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })
      expect(status().connected).toBe(true)

      agentSocket.drop()

      expect(status().connected).toBe(false)
      expect(status().canvasMayBeStale).toBe(true)
      expect(status().terminal).toBeNull()
      unmount()
    })

    it('names the socket drop that made the canvas stale', () => {
      const { unmount, status } = mountFollower('wf-1')
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })
      expect(status().canvasStaleCause).toBeNull()

      agentSocket.drop()

      expect(status().canvasMayBeStale).toBe(true)
      expect(status().canvasStaleCause).toBe('socket_closed')
      unmount()
    })

    it('names a sequence gap rather than the socket', () => {
      const { unmount, status } = mountFollower('wf-1')
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })

      dispatchFrame('doc_gap', {
        workflowId: 'wf-1',
        expected: 3,
        received: 5,
      })

      expect(status().canvasStaleCause).toBe('doc_gap')
      unmount()
    })

    it('names a lineage reset rather than the socket', () => {
      const { unmount, status } = mountFollower('wf-1')
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })

      dispatchFrame('doc_reset', { workflowId: 'wf-1', seq: 43 })

      expect(status().canvasStaleCause).toBe('doc_reset')
      unmount()
    })

    it('names the schema read-gate failure rather than the socket', () => {
      const { unmount, status } = mountFollower('wf-1')
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })

      dispatchFrame('schema_error', { workflowId: 'wf-1', code: 'unreadable' })

      expect(status().canvasStaleCause).toBe('schema_error')
      unmount()
    })

    it('drops the cause when the catch-up clears the staleness', () => {
      const { unmount, status } = mountFollower('wf-1')
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })
      agentSocket.drop()
      agentSocket.open()
      expect(status().canvasStaleCause).toBe('socket_closed')

      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 0,
      })

      expect(status().canvasMayBeStale).toBe(false)
      expect(status().canvasStaleCause).toBeNull()
      unmount()
    })

    it('names the tab switch when it is the latest edge, even after a socket drop', async () => {
      const { unmount, status, isTargetActive } = mountFollower('wf-1')
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })
      agentSocket.drop()
      expect(status().canvasStaleCause).toBe('socket_closed')

      isTargetActive.value = false
      await nextTick()

      expect(status().canvasMayBeStale).toBe(true)
      expect(status().canvasStaleCause).toBe('tab_inactive')
      unmount()
    })

    it('keeps a stale canvas when a reconnect is permanently refused', () => {
      const { unmount, status } = mountFollower('wf-1')
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })
      agentSocket.drop()
      agentSocket.open()
      dispatchFrame('doc_subscribe_sent', { workflowId: 'wf-1' })

      refuseForGood()

      expect(status().terminal).toBe('refused')
      expect(status().canvasMayBeStale).toBe(true)
      unmount()
    })

    it('clears a stale canvas only after reconnect catch-up projects without failures', () => {
      const { unmount, status } = mountFollower('wf-1')
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })

      agentSocket.drop()
      agentSocket.open()
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 2,
      })

      expect(status().connected).toBe(true)
      expect(status().canvasMayBeStale).toBe(true)

      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.applied([], projectionState.NO_NODES, 1),
      )
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 2,
        catchUp: true,
      })

      expect(status().canvasMayBeStale).toBe(true)

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 3,
        catchUp: true,
      })

      expect(status().canvasMayBeStale).toBe(false)
      unmount()
    })

    it('releases a failed catch-up after a live frame retries its projection', () => {
      const { unmount, status } = mountFollower('wf-1')
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })
      agentSocket.drop()
      agentSocket.open()
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 2,
      })
      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.applied([], projectionState.NO_NODES, 1),
      )

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 2,
        catchUp: true,
      })

      expect(status().canvasMayBeStale).toBe(true)

      projectionState.retryFailed.mockReturnValueOnce(projectionState.retried())
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 3,
        catchUp: false,
      })

      expect(status().canvasMayBeStale).toBe(false)
      unmount()
    })

    it('keeps a stale canvas through deferred catch-up until projection applies', async () => {
      const graph = shallowRef<LGraph | null>(null)
      const { unmount, status } = mountFollower('wf-1', true, () => graph.value)
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })
      agentSocket.drop()
      agentSocket.open()
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 2,
      })
      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.notApplied(),
      )

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 2,
        catchUp: true,
      })

      expect(status().canvasMayBeStale).toBe(true)

      projectionState.applyCollected.mockReturnValueOnce(
        projectionState.applied([], projectionState.NO_NODES, 1),
      )
      graph.value = fromPartial<LGraph>({})
      await nextTick()

      expect(projectionState.applyCollected).toHaveBeenCalledWith('wf-1')
      expect(status().canvasMayBeStale).toBe(true)

      graph.value = null
      await nextTick()
      graph.value = fromPartial<LGraph>({})
      await nextTick()

      expect(status().canvasMayBeStale).toBe(false)
      unmount()
    })

    it('settles a deferred catch-up when a live frame retries its failed projection', async () => {
      const graph = shallowRef<LGraph | null>(null)
      const { unmount, status } = mountFollower('wf-1', true, () => graph.value)
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })
      agentSocket.drop()
      agentSocket.open()
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 2,
      })
      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.notApplied(),
      )
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 2,
        catchUp: true,
      })
      projectionState.applyCollected.mockReturnValueOnce(
        projectionState.applied([], projectionState.NO_NODES, 1),
      )
      projectionState.hasPendingFailure.mockReturnValue(true)
      graph.value = fromPartial<LGraph>({})
      await nextTick()

      expect(status().canvasMayBeStale).toBe(true)

      projectionState.retryFailed.mockReturnValueOnce(
        projectionState.retried(1),
      )
      dispatchFrame('doc_update', { workflowId: 'wf-1', seq: 3 })

      expect(status().canvasMayBeStale).toBe(true)

      projectionState.hasPendingFailure.mockReturnValue(false)
      projectionState.retryFailed.mockReturnValueOnce(projectionState.retried())
      dispatchFrame('doc_update', { workflowId: 'wf-1', seq: 4 })

      expect(status().canvasMayBeStale).toBe(false)
      expect(status().canvasStaleCause).toBeNull()
      unmount()
    })

    it.for([
      { state: 'reconnected', outcome: projectionState.applied() },
      { state: 'already present', outcome: projectionState.notApplied() },
    ])(
      'clears a failed configure repair when the link is $state',
      async ({ outcome }) => {
        const graph = fromPartial<LGraph>({})
        const { unmount, status } = mountFollower('wf-1', true, () => graph)
        retainAgentFollowerSessionsForPage(agentSocket.transport)
        onTestFinished(destroyAgentFollowerSessions)
        dispatchFrame('doc_subscribed', {
          ok: true,
          workflow_id: 'wf-1',
          seq: 0,
        })
        bridge().isSubscribeBaselineIntegrated = true
        await nextTick()
        expect(status().canvasMayBeStale).toBe(false)

        projectionState.reconcileLinks.mockReturnValueOnce(
          projectionState.applied([], projectionState.NO_NODES, 1),
        )
        projectionState.hasFailedRepair.mockReturnValue(true)
        reconcileRetainedAgentFollowerGraphs({ graph, restoreHistory: false })

        expect(status().canvasMayBeStale).toBe(true)

        dispatchFrame('doc_update', { workflowId: 'wf-1', seq: 1 })

        expect(status().canvasMayBeStale).toBe(true)
        expect(status().canvasStaleCause).toBe('projection_failed')

        projectionState.hasRecordedRepair.mockReturnValueOnce(true)
        projectionState.hasFailedRepair.mockReturnValue(false)
        projectionState.reconcileLinks.mockReturnValueOnce(outcome)
        reconcileRetainedAgentFollowerGraphs({ graph, restoreHistory: false })

        expect(status().canvasMayBeStale).toBe(false)
        unmount()
      },
    )

    it('keeps a stale canvas through a deferred live frame until projection applies', async () => {
      const graph = shallowRef<LGraph | null>(null)
      const { unmount, status } = mountFollower('wf-1', true, () => graph.value)
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 0,
      })
      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.notApplied(),
      )

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 1,
        catchUp: false,
      })

      expect(status().canvasMayBeStale).toBe(true)

      graph.value = fromPartial<LGraph>({})
      await nextTick()

      expect(status().canvasMayBeStale).toBe(false)
      unmount()
    })

    it('keeps a deferred live frame stale through a resubscribe while the graph is missing', async () => {
      const graph = shallowRef<LGraph | null>(null)
      const { unmount, status } = mountFollower('wf-1', true, () => graph.value)
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 0,
      })
      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.notApplied(),
      )
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 1,
        catchUp: false,
      })
      expect(status().canvasMayBeStale).toBe(true)

      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 0,
      })

      expect(status().canvasMayBeStale).toBe(true)

      graph.value = fromPartial<LGraph>({})
      await nextTick()

      expect(status().canvasMayBeStale).toBe(false)
      unmount()
    })

    it('keeps a deferred catch-up frame stale through a drop and an integrated ack', async () => {
      const graph = shallowRef<LGraph | null>(null)
      const { unmount, status } = mountFollower('wf-1', true, () => graph.value)
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 0,
      })
      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.notApplied(),
      )
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 1,
        catchUp: true,
      })
      expect(status().canvasMayBeStale).toBe(true)

      agentSocket.drop()
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 0,
      })

      expect(status().canvasMayBeStale).toBe(true)
      unmount()
    })

    it('keeps a subscribed canvas stale across a tab detour until catch-up applies', async () => {
      const { unmount, status, isTargetActive } = mountFollower('wf-1')
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })

      isTargetActive.value = false
      await nextTick()
      expect(status().canvasMayBeStale).toBe(true)

      isTargetActive.value = true
      await nextTick()
      expect(status().canvasMayBeStale).toBe(true)

      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 2,
      })
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 2,
        catchUp: true,
      })

      expect(status().canvasMayBeStale).toBe(false)
      unmount()
    })

    it('remembers a document it stopped following on a binding change until its catch-up applies', async () => {
      // PM-2041: the binding moved to another chat while wf-1 was followed;
      // the tab still shows wf-1's canvas, which can fall behind the document.
      const { unmount, workflowId } = mountFollower('wf-1')
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 2,
        actor: 'agent:turn-1',
      })
      expect(documentMayHaveMissedFrames('wf-1')).toBe(false)

      workflowId.value = 'wf-2'
      await nextTick()
      expect(documentMayHaveMissedFrames('wf-1')).toBe(true)

      workflowId.value = 'wf-1'
      await nextTick()
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 3,
      })
      expect(documentMayHaveMissedFrames('wf-1')).toBe(true)

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 3,
        catchUp: true,
      })
      expect(documentMayHaveMissedFrames('wf-1')).toBe(false)
      unmount()
    })

    it('remembers a document left behind by a tab switch until its catch-up applies', async () => {
      const { unmount, isTargetActive } = mountFollower('wf-1')
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 2,
        actor: 'agent:turn-1',
      })

      isTargetActive.value = false
      await nextTick()
      expect(documentMayHaveMissedFrames('wf-1')).toBe(true)

      isTargetActive.value = true
      await nextTick()
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 2,
      })
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 2,
        catchUp: true,
      })
      expect(documentMayHaveMissedFrames('wf-1')).toBe(false)
      unmount()
    })

    it('keeps the mark across a second detour that leaves before the catch-up', async () => {
      const { unmount, workflowId } = mountFollower('wf-1')
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 2,
        actor: 'agent:turn-1',
      })
      workflowId.value = 'wf-2'
      await nextTick()

      workflowId.value = 'wf-1'
      await nextTick()
      workflowId.value = 'wf-2'
      await nextTick()

      expect(documentMayHaveMissedFrames('wf-1')).toBe(true)
      workflowId.value = 'wf-1'
      await nextTick()
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 0,
      })
      expect(documentMayHaveMissedFrames('wf-1')).toBe(false)
      unmount()
    })

    it('does not remember a document a person wrote last', async () => {
      // A cleared canvas whose deletes reached the document holds nothing
      // the document lacks; its next draft must still be sent.
      const { unmount, workflowId } = mountFollower('wf-1')
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 2,
        actor: 'human:someone:other-tab',
      })

      workflowId.value = null
      await nextTick()

      expect(documentMayHaveMissedFrames('wf-1')).toBe(false)
      unmount()
    })

    it('remembers a document left with an unresolved projection failure, whoever wrote last', async () => {
      const { unmount, workflowId } = mountFollower('wf-1')
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })
      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.applied([], projectionState.NO_NODES, 1),
      )
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 2,
        actor: 'human:someone:other-tab',
      })

      workflowId.value = 'wf-2'
      await nextTick()

      expect(documentMayHaveMissedFrames('wf-1')).toBe(true)
      markDocumentCaughtUp('wf-1')
      unmount()
    })

    it('clears a stale canvas when the workflow binding changes', async () => {
      const { unmount, status, workflowId } = mountFollower('wf-1')
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })
      agentSocket.drop()
      expect(status().canvasMayBeStale).toBe(true)

      workflowId.value = 'wf-2'
      await nextTick()

      expect(status().canvasMayBeStale).toBe(false)
      unmount()
    })

    it.for([
      { name: 'confirms', baseline: { seq: 0 } },
      { name: 'omits', baseline: {} },
    ])(
      'clears a stale canvas when reconnect $name the empty document sequence',
      ({ baseline }) => {
        const { unmount, status } = mountFollower('wf-1')
        dispatchFrame('doc_subscribed', {
          ok: true,
          workflow_id: 'wf-1',
          seq: 1,
        })

        agentSocket.drop()
        agentSocket.open()
        dispatchFrame('doc_subscribed', {
          ok: true,
          workflow_id: 'wf-1',
          ...baseline,
        })

        expect(status().connected).toBe(true)
        expect(status().canvasMayBeStale).toBe(false)
        unmount()
      },
    )

    it('clears a stale canvas when reconnect confirms the integrated sequence', () => {
      const { unmount, status } = mountFollower('wf-1')
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 1,
        catchUp: true,
      })

      agentSocket.drop()
      agentSocket.open()
      bridge().isSubscribeBaselineIntegrated = true
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })

      expect(status().connected).toBe(true)
      expect(status().canvasMayBeStale).toBe(false)
      unmount()
    })

    it('retries a failed projection before an integrated reconnect clears staleness', () => {
      const { unmount, status } = mountFollower('wf-1')
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })
      agentSocket.drop()
      agentSocket.open()
      bridge().isSubscribeBaselineIntegrated = true
      projectionState.retryFailed.mockReturnValueOnce(
        projectionState.retried(1),
      )

      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })

      expect(projectionState.retryFailed).toHaveBeenLastCalledWith('wf-1')
      expect(status().canvasMayBeStale).toBe(true)
      expect(status().canvasStaleCause).toBe('projection_failed')

      agentSocket.drop()
      expect(status().canvasStaleCause).toBe('socket_closed')
      agentSocket.open()
      projectionState.retryFailed.mockReturnValueOnce(projectionState.retried())
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })

      expect(status().canvasMayBeStale).toBe(false)
      unmount()
    })

    it('keeps an integrated reconnect stale while a failed projection cannot retry', () => {
      const { unmount, status } = mountFollower('wf-1')
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })
      agentSocket.drop()
      agentSocket.open()
      bridge().isSubscribeBaselineIntegrated = true
      projectionState.hasPendingFailure.mockReturnValue(true)

      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })

      expect(projectionState.retryFailed).toHaveBeenLastCalledWith('wf-1')
      expect(status().canvasMayBeStale).toBe(true)
      unmount()
    })

    it('withholds the canvas after a live projection failure until a later frame retries it', () => {
      const { unmount, status } = mountFollower('wf-1')
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 0,
      })
      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.applied([], projectionState.NO_NODES, 1),
      )

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 1,
        catchUp: false,
      })

      expect(status().canvasMayBeStale).toBe(true)

      projectionState.retryFailed.mockReturnValueOnce(projectionState.retried())
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 2,
        catchUp: false,
      })

      expect(status().canvasMayBeStale).toBe(false)
      unmount()
    })

    function spendSilentBudget(): void {
      dispatchFrame('doc_subscribe_sent', { workflowId: 'wf-1' })
      vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)
      dispatchFrame('doc_subscribe_sent', { workflowId: 'wf-1' })
      vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)
      dispatchFrame('doc_subscribe_sent', { workflowId: 'wf-1' })
      vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)
    }

    it('reopens the events socket before calling a silent subscribe terminal', () => {
      const { unmount, status } = mountFollower('wf-1')

      spendSilentBudget()

      expect(agentSocket.reconnect).toHaveBeenCalledOnce()
      expect(status().terminal).toBeNull()
      unmount()
    })

    it('does not spend the retry budget while the events socket is down', () => {
      const { unmount, status } = mountFollower('wf-1')
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })
      agentSocket.drop()
      bridge().resubscribe.mockReturnValue(false)

      vi.advanceTimersByTime(5 * 60_000)

      expect(bridge().resubscribe).not.toHaveBeenCalled()
      expect(status().terminal).toBeNull()
      expect(telemetryState.reportError).not.toHaveBeenCalled()
      unmount()
    })

    it('reports a terminal timeout once the reopened socket is silent too', () => {
      const onSyncGaveUp = vi.fn()
      const { unmount, status } = mountFollower('wf-1', true, () => null, {
        onSyncGaveUp,
      })
      spendSilentBudget()
      agentSocket.drop()
      agentSocket.open()
      dispatchFrame('doc_subscribe_sent', { workflowId: 'wf-1' })
      vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)
      dispatchFrame('doc_subscribe_sent', { workflowId: 'wf-1' })
      vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)
      dispatchFrame('doc_subscribe_sent', { workflowId: 'wf-1' })
      expect(status().terminal).toBeNull()

      vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)

      expect(agentSocket.reconnect).toHaveBeenCalledOnce()
      expect(status().terminal).toBe('timeout')
      expect(status().workflowId).toBe('wf-1')
      expect(onSyncGaveUp).toHaveBeenCalledExactlyOnceWith({
        reason: 'timeout',
      })
      unmount()
    })

    it('a reconnect clears a terminal refusal while the new subscribe is in flight', () => {
      const { unmount, status } = mountFollower('wf-1')
      dispatchFrame('doc_subscribed', {
        ok: false,
        workflow_id: 'wf-1',
        code: 'schema_version_mismatch',
      })
      expect(status().terminal).toBe('refused')

      agentSocket.open()

      expect(status().terminal).toBeNull()
      expect(status().connected).toBe(false)
      expect(status().workflowId).toBe('wf-1')
      unmount()
    })

    it('marks the same permanent refusal terminal again after a reconnect', () => {
      const { unmount, status } = mountFollower('wf-1')
      refuseForGood()
      agentSocket.open()

      refuseForGood()

      expect(status().terminal).toBe('refused')
      unmount()
    })

    it('reports exhausted retries as recoverable and retries on request', () => {
      const { unmount, status, retry } = mountFollower('wf-1')
      spendRetryBudget()
      expect(bridge().resubscribe).toHaveBeenCalledTimes(6)
      expect(status().terminal).toBeNull()

      refuse()

      expect(status().terminal).toBe('retry_exhausted')

      bridge().resubscribe.mockReturnValueOnce(false)
      retry()

      expect(status().terminal).toBe('retry_exhausted')

      retry()

      expect(status().terminal).toBeNull()
      expect(bridge().resubscribe).toHaveBeenCalledTimes(8)
      unmount()
    })

    it('tells the consumer once when retries run out, with the last refusal code', () => {
      const onSyncGaveUp = vi.fn()
      const { unmount, retry } = mountFollower('wf-1', true, () => null, {
        onSyncGaveUp,
      })
      exhaustRetryBudget('too_large')

      expect(onSyncGaveUp).toHaveBeenCalledExactlyOnceWith({
        reason: 'retry_exhausted',
        refusalCode: 'too_large',
      })

      retry()
      exhaustRetryBudget()

      expect(onSyncGaveUp).toHaveBeenCalledOnce()
      unmount()
    })

    it('does not retry a permanent refusal that supersedes exhaustion', () => {
      const { unmount, status, retry } = mountFollower('wf-1')
      exhaustRetryBudget()
      expect(status().terminal).toBe('retry_exhausted')

      refuseForGood()
      expect(status().terminal).toBe('refused')
      const attempts = bridge().resubscribe.mock.calls.length

      retry()

      expect(status().terminal).toBe('refused')
      expect(bridge().resubscribe).toHaveBeenCalledTimes(attempts)
      unmount()
    })

    it.for([
      { code: 'overloaded', connected: true, retries: 0, terminal: null },
      { code: 'resubscribe', connected: false, retries: 1, terminal: null },
      {
        code: 'unsupported',
        connected: false,
        retries: 0,
        terminal: 'refused',
      },
    ])(
      'handles $code after a confirmed subscription',
      ({ code, connected, retries, terminal }) => {
        vi.useFakeTimers()
        const { unmount, status } = mountFollower('wf-1')
        dispatchFrame('doc_subscribed', { ok: true, workflow_id: 'wf-1' })
        expect(status().connected).toBe(true)
        bridge().resubscribe.mockClear()

        dispatchFrame('doc_subscribed', {
          ok: false,
          workflow_id: 'wf-1',
          code,
        })
        vi.advanceTimersByTime(500)

        expect(status().connected).toBe(connected)
        expect(status().terminal).toBe(terminal)
        expect(bridge().resubscribe).toHaveBeenCalledTimes(retries)
        unmount()
      },
    )

    describe('a subscribe refused for the socket credential', () => {
      beforeEach(() => {
        vi.useFakeTimers()
      })

      function refuseCredential(): void {
        dispatchFrame('doc_subscribed', {
          ok: false,
          workflow_id: 'wf-1',
          code: 'unauthorized',
        })
      }

      function confirmSubscribe(): void {
        dispatchFrame('doc_subscribed', {
          ok: true,
          workflow_id: 'wf-1',
          seq: 3,
        })
      }

      function refuseEverySubscribeUntilReconnected(): void {
        bridge().resubscribe.mockImplementation(() => {
          refuseCredential()
          return true
        })
        bridge().reconnect.mockImplementation(confirmSubscribe)
        agentSocket.reconnect.mockImplementation(() => {
          agentSocket.drop()
          agentSocket.open()
        })
      }

      function reconnectThenExhaustRetries(): void {
        refuseCredential()
        agentSocket.drop()
        agentSocket.open()
        for (const delay of [500, 1_000, 2_000, 4_000, 8_000, 16_000]) {
          refuseCredential()
          vi.advanceTimersByTime(delay)
        }
        refuseCredential()
      }

      it('does not end in "This workflow can\'t sync" when the socket credential expired', () => {
        const { unmount, status } = mountFollower('wf-1')
        agentSocket.open()
        refuseEverySubscribeUntilReconnected()

        refuseCredential()
        vi.advanceTimersByTime(60_000)

        expect(status().terminal).toBeNull()
        expect(status().connected).toBe(true)
        unmount()
      })

      it('reconnects the socket for a fresh credential instead of exhausting the retry budget', () => {
        const { unmount, status } = mountFollower('wf-1')
        agentSocket.open()
        const attempts = bridge().resubscribe.mock.calls.length

        refuseCredential()
        vi.advanceTimersByTime(60_000)

        expect(status().terminal).toBeNull()
        expect(agentSocket.reconnect).toHaveBeenCalledOnce()
        expect(bridge().resubscribe).toHaveBeenCalledTimes(attempts)
        unmount()
      })

      it('reports the refused credential before reconnecting, so Desktop replaces it', () => {
        const { unmount } = mountFollower('wf-1')
        agentSocket.open()
        vi.mocked(reportAgentSocketCredentialRefused).mockClear()

        refuseCredential()

        expect(reportAgentSocketCredentialRefused).toHaveBeenCalledOnce()
        expect(
          vi.mocked(reportAgentSocketCredentialRefused).mock
            .invocationCallOrder[0],
        ).toBeLessThan(agentSocket.reconnect.mock.invocationCallOrder[0])
        unmount()
      })

      it('follows again once the reconnected socket confirms the subscribe', () => {
        const { unmount, status } = mountFollower('wf-1')
        agentSocket.open()

        refuseCredential()
        agentSocket.drop()
        agentSocket.open()
        confirmSubscribe()

        expect(bridge().reconnect).toHaveBeenCalled()
        expect(status().terminal).toBeNull()
        expect(status().connected).toBe(true)
        unmount()
      })

      it('keeps the credential refusal when the replacement socket stays silent', () => {
        const { unmount, status } = mountFollower('wf-1')
        agentSocket.open()
        confirmSubscribe()
        vi.advanceTimersByTime(1_000)
        dispatchFrame('doc_subscribe_sent', { workflowId: 'wf-1' })

        refuseCredential()
        agentSocket.drop()
        agentSocket.open()
        dispatchFrame('doc_subscribe_sent', { workflowId: 'wf-1' })
        vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)
        dispatchFrame('doc_subscribe_sent', { workflowId: 'wf-1' })
        vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)
        dispatchFrame('doc_subscribe_sent', { workflowId: 'wf-1' })
        vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)

        agentSocket.drop()
        agentSocket.open()
        dispatchFrame('doc_subscribe_sent', { workflowId: 'wf-1' })
        vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)
        dispatchFrame('doc_subscribe_sent', { workflowId: 'wf-1' })
        vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)
        dispatchFrame('doc_subscribe_sent', { workflowId: 'wf-1' })
        vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)

        expect(status().terminal).toBe('timeout')
        expect(telemetryState.reportError).toHaveBeenCalledExactlyOnceWith(
          expect.any(Error),
          {
            surface: 'agent',
            errorType: 'failure_confirming_agent_doc_subscribe',
            level: 'warning',
            tags: {
              feature_area: 'agent',
              operation: 'sync',
              outcome: 'gave_up',
              refusal_code: 'unauthorized',
            },
            context: { since_confirm_s: expect.any(Number) },
          },
        )
        unmount()
      })

      it('falls back to the bounded retry when the fresh credential is refused too', () => {
        const { unmount, status } = mountFollower('wf-1')
        agentSocket.open()

        reconnectThenExhaustRetries()

        expect(agentSocket.reconnect).toHaveBeenCalledOnce()
        expect(status().terminal).toBe('retry_exhausted')
        unmount()
      })

      it('lets Retry reconnect for a fresh credential again', () => {
        const { unmount, status, retry } = mountFollower('wf-1')
        agentSocket.open()
        reconnectThenExhaustRetries()
        expect(status().terminal).toBe('retry_exhausted')

        retry()
        refuseCredential()

        expect(agentSocket.reconnect).toHaveBeenCalledTimes(2)
        expect(status().terminal).toBeNull()
        unmount()
      })

      it('may reconnect again after a confirmed subscribe', () => {
        const { unmount } = mountFollower('wf-1')
        agentSocket.open()

        refuseCredential()
        agentSocket.drop()
        agentSocket.open()
        confirmSubscribe()
        dispatchFrame('doc_subscribe_sent', { workflowId: 'wf-1' })
        refuseCredential()

        expect(agentSocket.reconnect).toHaveBeenCalledTimes(2)
        unmount()
      })
    })
  })

  it('FE-2158: one follower retargets across a tab switch and releases across remount', async () => {
    // AgentPanelRoot.vue creates a SINGLE follower and drives it with the
    // reactive boundWorkflowId / isBoundWorkflowActive. Exercising the switch
    // as two mounted followers would leave a broken direct A-to-B retarget
    // green, because no one follower would ever change workflow.
    const { unmount, workflowId, isTargetActive, status } =
      mountFollower('wf-a')
    expect(bridge().subscribe).toHaveBeenLastCalledWith('wf-a')

    isTargetActive.value = false
    await nextTick()

    workflowId.value = 'wf-b'
    isTargetActive.value = true
    await nextTick()
    expect(bridge().subscribe).toHaveBeenLastCalledWith('wf-b')

    // A frame for the workflow this follower just left must be counted and
    // dropped, never applied to the newly bound graph.
    dispatchFrame('doc_update', { workflowId: 'wf-a', seq: 99 })
    expect(status().outcomes.applied).toBe(0)
    expect(status().outcomes.skipped).toBeGreaterThan(0)
    expect(projectionState.applyFrame).not.toHaveBeenCalled()

    // Control: the retarget really did bind B, so the filter above
    // discriminated on workflow id rather than having gone silent.
    dispatchFrame('doc_update', { workflowId: 'wf-b', seq: 1 })
    expect(status().outcomes.applied).toBe(1)
    expect(projectionState.applyFrame).toHaveBeenCalledTimes(1)

    const staleBridge = bridge()
    unmount()
    await nextTick()
    expect(staleBridge.unsubscribe).toHaveBeenCalled()

    staleBridge.dispatchEvent(
      new CustomEvent('doc_update', {
        detail: { workflowId: 'wf-b', seq: 2 },
      }),
    )
    expect(projectionState.applyFrame).toHaveBeenCalledTimes(1)

    const remounted = mountFollower('wf-b')
    expect(bridge()).not.toBe(staleBridge)
    expect(bridge().subscribe).toHaveBeenCalledExactlyOnceWith('wf-b')

    dispatchFrame('doc_update', { workflowId: 'wf-b', seq: 2 })
    expect(projectionState.applyFrame).toHaveBeenCalledTimes(2)
    remounted.unmount()
    expect(bridgeState.maxLiveSubscriptions).toBeLessThanOrEqual(1)
  })

  it('FE-1902: persists a binding only once the server confirms it', () => {
    const { unmount } = mountFollower('wf-1')
    expect(persistedRecord()).toBeNull()

    dispatchFrame('doc_subscribed', { ok: true })

    expect(persistedRecord()?.docId).toBe('wf-1')
    unmount()
  })

  it('FE-1902: a remount with no in-memory binding rebinds from sessionStorage', () => {
    const setup = mountFollower('wf-1')
    dispatchFrame('doc_subscribed', { ok: true })
    setup.unmount()
    bridgeState.current = null

    const { unmount, status } = mountFollower(null)

    expect(bridge().subscribe).toHaveBeenCalledWith('wf-1')
    expect(status().workflowId).toBe('wf-1')
    unmount()
  })

  it('FE-1969: naming the rebound workflow keeps its confirmed subscription', async () => {
    const setup = mountFollower('wf-1')
    dispatchFrame('doc_subscribed', { ok: true })
    setup.unmount()
    bridgeState.current = null
    const { unmount, workflowId, status } = mountFollower(null)
    dispatchFrame('doc_subscribed', { ok: true })

    workflowId.value = 'wf-1'
    await nextTick()

    expect(status().connected).toBe(true)
    expect(bridge().subscribe).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(SUBSCRIBE_CATCHUP_GRACE_MS)
    expect(bridge().resubscribe).toHaveBeenCalledOnce()
    unmount()
  })

  it('FE-1902: a real detach clears the persisted binding and unsubscribes', async () => {
    const { unmount, workflowId } = mountFollower('wf-1')
    dispatchFrame('doc_subscribed', { ok: true })
    expect(persistedRecord()?.docId).toBe('wf-1')

    workflowId.value = null
    await Promise.resolve()
    await Promise.resolve()

    expect(persistedRecord()).toBeNull()
    expect(bridge().unsubscribe).toHaveBeenCalled()
    unmount()
  })

  it('FEC-5: refuses a record from a different page session (e.g. a duplicated tab)', () => {
    const setup = mountFollower('wf-1')
    dispatchFrame('doc_subscribed', { ok: true })
    setup.unmount()
    bridgeState.current = null
    // Simulate sessionStorage cloned into a fresh tab: same docId, foreign nonce.
    writeRawRecord({ docId: 'wf-1', nonce: 'a-different-page-session' })

    const { unmount, status } = mountFollower(null)

    expect(bridge().subscribe).not.toHaveBeenCalled()
    expect(status().workflowId).toBeNull()
    unmount()
  })

  it('FEC-5: refuses an expired record', () => {
    const setup = mountFollower('wf-1')
    dispatchFrame('doc_subscribed', { ok: true })
    setup.unmount()
    bridgeState.current = null
    const record = persistedRecord()
    writeRawRecord({
      docId: 'wf-1',
      nonce: record?.nonce,
      expiresAt: Date.now() - 1,
    })

    const { unmount, status } = mountFollower(null)

    expect(bridge().subscribe).not.toHaveBeenCalled()
    expect(status().workflowId).toBeNull()
    unmount()
  })

  it('FEC-5: refuses an empty doc id rather than subscribing to it', () => {
    const setup = mountFollower('wf-1')
    dispatchFrame('doc_subscribed', { ok: true })
    setup.unmount()
    bridgeState.current = null
    writeRawRecord({ docId: '', nonce: persistedRecord()?.nonce })

    const { unmount, status } = mountFollower(null)

    expect(bridge().subscribe).not.toHaveBeenCalled()
    expect(status().workflowId).toBeNull()
    unmount()
  })

  it('FEC-5: refuses a legacy bare-string record', () => {
    sessionStorage.setItem(DOC_ID_KEY, 'wf-legacy')

    const { unmount, status } = mountFollower(null)

    expect(bridge().subscribe).not.toHaveBeenCalled()
    expect(status().workflowId).toBeNull()
    unmount()
  })

  it('FEC-5: a refused legacy record is dropped by the first unbound mount', () => {
    sessionStorage.setItem(DOC_ID_KEY, 'wf-legacy')

    const { unmount } = mountFollower(null)

    expect(sessionStorage.getItem(DOC_ID_KEY)).toBeNull()
    unmount()
  })

  function sendSteadyUpdates(count: number) {
    for (let seq = 1; seq <= count; seq++) {
      vi.advanceTimersByTime(20_000)
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq,
        actor: 'agent',
        update: new Uint8Array(),
      })
    }
  }

  it('FEC-5: live doc traffic slides the persisted expiry', () => {
    vi.useFakeTimers()
    const setup = mountFollower('wf-1')
    dispatchFrame('doc_subscribed', { ok: true })
    // The catch-up: clears the PM-1405 grace probe before it can fire, same
    // as a healthy subscribe would in production.
    dispatchFrame('doc_update', {
      workflowId: 'wf-1',
      seq: 0,
      actor: 'agent',
      update: new Uint8Array(),
    })
    const stampedAt = persistedRecord()?.expiresAt
    expect(stampedAt).toBeTypeOf('number')

    // Six minutes of steady updates: past the 5-minute TTL, but the channel is
    // healthy so the stale probe never fires and nothing resubscribes.
    sendSteadyUpdates(18)
    expect(bridge().resubscribe).not.toHaveBeenCalled()
    expect(persistedRecord()?.expiresAt).toBeGreaterThan(stampedAt ?? 0)
    setup.unmount()
    bridgeState.current = null

    const { unmount, status } = mountFollower(null)

    expect(bridge().subscribe).toHaveBeenCalledWith('wf-1')
    expect(status().workflowId).toBe('wf-1')
    unmount()
  })

  it('FEC-5: only active-workflow op results slide the persisted expiry', () => {
    vi.useFakeTimers()
    const { isTargetActive, unmount } = mountFollower('wf-1')
    dispatchFrame('doc_subscribed', { ok: true })
    const stampedAt = persistedRecord()?.expiresAt
    expect(stampedAt).toBeTypeOf('number')

    vi.advanceTimersByTime(3 * 60 * 1000)
    dispatchFrame('doc_ops_result', { workflowId: 'wf-2', ok: true })
    expect(persistedRecord()?.expiresAt).toBe(stampedAt)

    isTargetActive.value = false
    dispatchFrame('doc_ops_result', { workflowId: 'wf-1', ok: true })
    expect(persistedRecord()?.expiresAt).toBe(stampedAt)

    isTargetActive.value = true
    dispatchFrame('doc_ops_result', { workflowId: 'wf-1', ok: true })
    expect(persistedRecord()?.expiresAt).toBeGreaterThan(stampedAt ?? 0)
    unmount()
  })

  it('logs each dropped op result with its reason, subscribed target, and frame', async () => {
    clearDevEvents()
    const { workflowId, isTargetActive, unmount } = mountFollower('wf-1')
    dispatchFrame('doc_subscribed', { ok: true })
    const staleFailure = {
      workflowId: 'wf-2',
      ok: false,
      skipped: ['op-2'],
      failed: { op_id: 'op-2', code: 'unknown_node' },
    }

    dispatchFrame('doc_ops_result', staleFailure)
    workflowId.value = 'wf-2'
    await nextTick()
    dispatchFrame('doc_ops_result', { workflowId: 'wf-1', ok: true })
    isTargetActive.value = false
    await nextTick()
    dispatchFrame('doc_ops_result', { workflowId: 'wf-2', ok: true })

    expect(
      devEvents.value
        .filter((event) => event.kind === 'doc_ops_result_dropped')
        .map((event) => event.detail),
    ).toEqual([
      {
        reason: 'workflow_mismatch',
        subscribedWorkflowId: 'wf-1',
        frame: staleFailure,
      },
      {
        reason: 'workflow_mismatch',
        subscribedWorkflowId: 'wf-2',
        frame: { workflowId: 'wf-1', ok: true },
      },
      {
        reason: 'inactive_target',
        subscribedWorkflowId: 'wf-2',
        frame: { workflowId: 'wf-2', ok: true },
      },
    ])
    unmount()
  })

  it('FEC-5: an idle doc still expires', () => {
    vi.useFakeTimers()
    const setup = mountFollower('wf-1')
    dispatchFrame('doc_subscribed', { ok: true })
    setup.unmount()
    bridgeState.current = null

    vi.advanceTimersByTime(5 * 60 * 1000)
    const { unmount, status } = mountFollower(null)

    expect(bridge().subscribe).not.toHaveBeenCalled()
    expect(status().workflowId).toBeNull()
    unmount()
  })

  it('retains the follower and reconnects the bridge on a socket reconnect', () => {
    const { unmount, status } = mountFollower('wf-1')
    dispatchFrame('doc_subscribed', { ok: true })
    expect(status().connected).toBe(true)

    agentSocket.open()

    expect(status().connected).toBe(false)
    expect(bridge().reconnect).toHaveBeenCalledOnce()
    expect(projectionState.replaceOnNextFrame).not.toHaveBeenCalled()
    unmount()
  })

  it('arms a lineage replacement only for an explicit reset and rebinds after replacement', () => {
    const { unmount, status } = mountFollower('wf-1')
    expect(projectionState.bind).toHaveBeenCalledTimes(1)

    dispatchFrame('doc_reset', {
      workflowId: 'wf-1',
      actor: 'agent:turn',
      seq: 43,
    })
    expect(projectionState.replaceOnNextFrame).toHaveBeenCalledWith('wf-1')

    bridge().follower.updatesApplied = 3
    dispatchFrame('doc_update', { workflowId: 'wf-1', seq: 44 })
    expect(status().updatesApplied).toBe(3)

    dispatchFrame('follower_replaced', { workflowId: 'wf-2' })
    expect(status().updatesApplied).toBe(3)
    expect(projectionState.bind).toHaveBeenCalledTimes(1)

    dispatchFrame('follower_replaced', { workflowId: 'wf-1' })
    expect(status().updatesApplied).toBe(0)
    expect(projectionState.replaceOnNextFrame).toHaveBeenCalledTimes(1)
    expect(projectionState.discardPending).toHaveBeenLastCalledWith('wf-1')
    expect(projectionState.bind).toHaveBeenCalledTimes(2)
    expect(projectionState.bind).toHaveBeenLastCalledWith(
      'wf-1',
      bridge().follower,
    )
    unmount()
  })

  it('a workflow switch follower_replaced rebinds the replacement follower and clears applied state', async () => {
    const { unmount, status, workflowId } = mountFollower('wf-1')
    expect(projectionState.bind).toHaveBeenCalledTimes(1)

    bridge().follower.updatesApplied = 3
    dispatchFrame('doc_update', { workflowId: 'wf-1', seq: 44 })
    expect(status().updatesApplied).toBe(3)

    // A workflow switch binds the new workflow before subscribe replaces the
    // follower. The ensuing follower_replaced must rebind to that replacement
    // and clear applied state without arming a lineage replacement.
    const replacementFollower = {
      updatesApplied: 7,
      claimLatestDeletions: vi.fn(),
      doc: {
        share: new Map(),
        getMap: () => ({ toJSON: () => ({}), get: () => undefined }),
      },
    }
    const initialFollower = bridge().follower
    bridge().subscribe.mockImplementationOnce((nextWorkflowId: string) => {
      bridge().follower = replacementFollower
      dispatchFrame('follower_replaced', { workflowId: nextWorkflowId })
      bridge().subscribedWorkflowId = nextWorkflowId
    })
    workflowId.value = 'wf-2'
    await nextTick()
    expect(projectionState.unbind).toHaveBeenCalledExactlyOnceWith('wf-1')
    expect(projectionState.bind.mock.calls[1]?.[0]).toBe('wf-2')
    expect(projectionState.bind.mock.calls[1]?.[1]).toBe(initialFollower)
    expect(
      projectionState.unbind.mock.invocationCallOrder.at(-1)!,
    ).toBeLessThan(projectionState.bind.mock.invocationCallOrder[1])
    expect(projectionState.bind.mock.invocationCallOrder[1]).toBeLessThan(
      bridge().subscribe.mock.invocationCallOrder.at(-1)!,
    )

    expect(status().updatesApplied).toBe(0)
    expect(projectionState.discardPending).toHaveBeenCalledExactlyOnceWith(
      'wf-2',
    )
    expect(projectionState.bind).toHaveBeenCalledTimes(3)
    expect(projectionState.bind.mock.lastCall?.[0]).toBe('wf-2')
    expect(projectionState.bind.mock.lastCall?.[1]).toBe(replacementFollower)
    expect(
      projectionState.discardPending.mock.invocationCallOrder.at(-1)!,
    ).toBeLessThan(projectionState.bind.mock.invocationCallOrder.at(-1)!)
    expect(projectionState.replaceOnNextFrame).not.toHaveBeenCalled()
    unmount()
  })

  it('PM-1604 / BE-11437: retries a retryable refusal code with backoff', () => {
    vi.useFakeTimers()
    const { unmount } = mountFollower('wf-1')
    dispatchFrame('doc_subscribed', { ok: false, code: 'not_found' })

    vi.advanceTimersByTime(500)
    expect(bridge().resubscribe).toHaveBeenCalledTimes(1)
    unmount()
  })

  it('PM-1604 / BE-11437: does not retry schema_version_mismatch and surfaces it', () => {
    vi.useFakeTimers()
    const onSyncError = vi.fn()
    const { unmount } = mountFollower('wf-1', true, () => null, {
      onSyncError,
    })

    dispatchFrame('doc_subscribed', {
      ok: false,
      code: 'schema_version_mismatch',
      message: 'Expected schema 2, found 1',
    })

    vi.advanceTimersByTime(60_000)

    expect(bridge().resubscribe).not.toHaveBeenCalled()
    expect(bridge().reconcile).not.toHaveBeenCalled()
    expect(onSyncError).toHaveBeenCalledExactlyOnceWith(
      'Expected schema 2, found 1',
      'schema_version_mismatch',
    )
    unmount()
  })

  it('PM-1604 / BE-11437: does not retry catalog_mismatch and surfaces it', () => {
    vi.useFakeTimers()
    const onSyncError = vi.fn()
    const { unmount } = mountFollower('wf-1', true, () => null, {
      onSyncError,
    })

    dispatchFrame('doc_subscribed', {
      ok: false,
      code: 'catalog_mismatch',
      message: 'catalog v3 required',
    })

    vi.advanceTimersByTime(60_000)

    expect(bridge().resubscribe).not.toHaveBeenCalled()
    expect(bridge().reconcile).not.toHaveBeenCalled()
    expect(onSyncError).toHaveBeenCalledExactlyOnceWith(
      'catalog v3 required',
      'catalog_mismatch',
    )
    unmount()
  })

  it('passes catalog_mismatch refused classes to onSyncError', () => {
    const onSyncError = vi.fn()
    const { unmount } = mountFollower('wf-1', true, () => null, {
      onSyncError,
    })

    dispatchFrame('doc_subscribed', {
      ok: false,
      code: 'catalog_mismatch',
      message: 'catalog v3 required',
      refusedClasses: ['KSampler'],
      refusedTotal: 3,
    })

    expect(onSyncError).toHaveBeenCalledExactlyOnceWith(
      'catalog v3 required',
      'catalog_mismatch',
      { refusedClasses: ['KSampler'], refusedTotal: 3 },
    )
    unmount()
  })

  it('PM-1604 / BE-11437: does not retry unsupported and never surfaces it', () => {
    vi.useFakeTimers()
    const onSyncError = vi.fn()
    const { unmount } = mountFollower('wf-1', true, () => null, {
      onSyncError,
    })

    dispatchFrame('doc_subscribed', {
      ok: false,
      code: 'unsupported',
      message: 'doc surface disabled',
    })

    vi.advanceTimersByTime(60_000)

    expect(bridge().resubscribe).not.toHaveBeenCalled()
    expect(bridge().reconcile).not.toHaveBeenCalled()
    expect(onSyncError).not.toHaveBeenCalled()
    unmount()
  })

  it('asks for a reload once when the document is newer than this build reads', () => {
    const onSyncError = vi.fn()
    const { unmount } = mountFollower('wf-1', true, () => null, {
      onSyncError,
    })
    dispatchFrame('doc_subscribed', { ok: true })

    const found = SCHEMA_VERSION + 1
    dispatchFrame('schema_error', { workflowId: 'wf-1', found })
    dispatchFrame('schema_error', { workflowId: 'wf-1', found })

    expect(onSyncError).toHaveBeenCalledExactlyOnceWith(
      `document schema v${found} is newer than this page reads (v${SCHEMA_VERSION})`,
      'stale_client_schema',
    )
    unmount()
  })

  it('tells the person once that this page is ahead of the service when the document is older', () => {
    const onSyncError = vi.fn()
    const { unmount } = mountFollower('wf-1', true, () => null, {
      onSyncError,
    })
    dispatchFrame('doc_subscribed', { ok: true })

    const found = SCHEMA_VERSION - 1
    dispatchFrame('schema_error', { workflowId: 'wf-1', found })
    dispatchFrame('schema_error', { workflowId: 'wf-1', found })

    expect(onSyncError).toHaveBeenCalledExactlyOnceWith(
      `document schema v${found} is older than this page reads (v${SCHEMA_VERSION})`,
      'stale_host_schema',
    )
    unmount()
  })

  it('still asks for a reload when an older document is later replaced by a newer one', () => {
    const onSyncError = vi.fn()
    const { unmount } = mountFollower('wf-1', true, () => null, {
      onSyncError,
    })
    dispatchFrame('doc_subscribed', { ok: true })

    dispatchFrame('schema_error', {
      workflowId: 'wf-1',
      found: SCHEMA_VERSION - 1,
    })
    dispatchFrame('schema_error', {
      workflowId: 'wf-1',
      found: SCHEMA_VERSION + 1,
    })

    expect(onSyncError).toHaveBeenNthCalledWith(
      2,
      `document schema v${SCHEMA_VERSION + 1} is newer than this page reads (v${SCHEMA_VERSION})`,
      'stale_client_schema',
    )
    unmount()
  })

  it.for([
    { label: 'the current version', found: SCHEMA_VERSION },
    { label: 'zero', found: 0 },
    { label: 'a non-number', found: '1' },
    { label: 'negative', found: -1 },
    { label: 'fractional', found: SCHEMA_VERSION + 0.5 },
    { label: 'infinite', found: Number.POSITIVE_INFINITY },
    { label: 'NaN', found: Number.NaN },
  ])('stays silent when the document schema is $label', ({ found }) => {
    const onSyncError = vi.fn()
    const { unmount } = mountFollower('wf-1', true, () => null, {
      onSyncError,
    })
    dispatchFrame('doc_subscribed', { ok: true })

    dispatchFrame('schema_error', { workflowId: 'wf-1', found })

    expect(onSyncError).not.toHaveBeenCalled()
    unmount()
  })

  it('drops to disconnected on a schema error without touching the binding', () => {
    const { unmount, status } = mountFollower('wf-1')
    dispatchFrame('doc_subscribed', { ok: true })

    dispatchFrame('schema_error', { workflowId: 'wf-1', code: 'unreadable' })

    expect(status().connected).toBe(false)
    expect(status().canvasMayBeStale).toBe(true)
    expect(status().workflowId).toBe('wf-1')
    expect(projectionState.discardPending).toHaveBeenCalledWith('wf-1')
    unmount()
  })

  it('surfaces applied updates and the last frame type in status', () => {
    const { unmount, status } = mountFollower('wf-1')
    bridge().follower.updatesApplied = 3

    const update = { workflowId: 'wf-1', seq: 7 }
    dispatchFrame('doc_update', update)

    expect(status().updatesApplied).toBe(3)
    expect(status().lastFrameType).toBe('doc_update')
    expect(projectionState.applyFrame).toHaveBeenCalledWith(update)
    unmount()
  })

  it('reports exact workflow/op evidence after live and catch-up frames apply', () => {
    const onAppliedUpdate = vi.fn()
    const { unmount } = mountFollower('wf-1', true, () => null, {
      onAppliedUpdate,
    })

    dispatchFrame('doc_update', {
      workflowId: 'wf-1',
      seq: 7,
      opIds: ['op-1', 'op-2'],
    })
    dispatchFrame('doc_update', {
      workflowId: 'wf-1',
      seq: 8,
      opIds: ['op-catch-up'],
      catchUp: true,
    })

    expect(onAppliedUpdate).toHaveBeenNthCalledWith(1, {
      workflowId: 'wf-1',
      opIds: ['op-1', 'op-2'],
      isLive: true,
    })
    expect(onAppliedUpdate).toHaveBeenNthCalledWith(2, {
      workflowId: 'wf-1',
      opIds: ['op-catch-up'],
      isLive: false,
    })
    unmount()
  })

  it('reports a failed frame applied once, when a later retry recovers it', () => {
    const onAppliedUpdate = vi.fn()
    const { unmount } = mountFollower('wf-1', true, () => null, {
      onAppliedUpdate,
    })
    projectionState.applyFrame.mockReturnValueOnce(
      projectionState.applied([], projectionState.NO_NODES, 1),
    )
    dispatchFrame('doc_update', {
      workflowId: 'wf-1',
      seq: 7,
      opIds: ['op-delete'],
    })
    expect(onAppliedUpdate).not.toHaveBeenCalled()

    projectionState.retryFailed.mockReturnValueOnce(
      projectionState.retried(0, [
        { actor: 'agent:revert', opIds: ['op-rejected'], rollback: true },
        { actor: 'agent:comfy:host', opIds: ['op-delete'], catchUp: false },
      ]),
    )
    dispatchFrame('doc_update', { workflowId: 'wf-1', seq: 8, opIds: [] })

    expect(onAppliedUpdate.mock.calls).toEqual([
      [{ workflowId: 'wf-1', opIds: ['op-delete'], isLive: true }],
      [{ workflowId: 'wf-1', opIds: [], isLive: true }],
    ])
    unmount()
  })

  describe('s5-metrics-1: per-outcome counters', () => {
    it('counts received and applied for a frame that passes the filter', () => {
      const { unmount, status } = mountFollower('wf-1')

      dispatchFrame('doc_update', { workflowId: 'wf-1', seq: 7 })

      expect(status().outcomes).toEqual({
        received: 1,
        applied: 1,
        appliedLive: 1,
        skipped: 0,
        errored: 0,
        gap: 0,
        reset: 0,
        dropped: 0,
      })
      unmount()
    })

    it('counts received and skipped for a frame from an unsubscribed workflow, without applying it', () => {
      const { unmount, status } = mountFollower('wf-1')

      dispatchFrame('doc_update', { workflowId: 'wf-other', seq: 7 })

      expect(status().outcomes.received).toBe(1)
      expect(status().outcomes.skipped).toBe(1)
      expect(status().outcomes.applied).toBe(0)
      expect(projectionState.applyFrame).not.toHaveBeenCalled()
      unmount()
    })

    it('counts skipped, not applied, while the target is inactive', () => {
      const { unmount, status } = mountFollower('wf-a', false)

      dispatchFrame('doc_update', { workflowId: 'wf-a', seq: 7 })

      expect(status().outcomes.received).toBe(1)
      expect(status().outcomes.skipped).toBe(1)
      expect(status().outcomes.applied).toBe(0)
      unmount()
    })

    it('counts skipped, not applied, when the adapter has no bound session for the frame', () => {
      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.notApplied(),
      )
      const { unmount, status } = mountFollower('wf-1')

      dispatchFrame('doc_update', { workflowId: 'wf-1', seq: 7 })

      expect(projectionState.applyFrame).toHaveBeenCalledTimes(1)
      expect(status().outcomes.received).toBe(1)
      expect(status().outcomes.skipped).toBe(1)
      expect(status().outcomes.applied).toBe(0)
      unmount()
    })

    it('counts errored on a schema_error and does not touch applied/received', () => {
      const { unmount, status } = mountFollower('wf-1')

      dispatchFrame('schema_error', { workflowId: 'wf-1', code: 'unreadable' })

      expect(status().outcomes.errored).toBe(1)
      expect(status().outcomes.received).toBe(0)
      unmount()
    })

    it('counts gap on the bridge doc_gap signal, which never becomes a doc_update', () => {
      const { unmount, status } = mountFollower('wf-1')

      dispatchFrame('doc_subscribed', { ok: true })

      dispatchFrame('doc_gap', {
        workflowId: 'wf-1',
        expected: 3,
        received: 5,
      })

      expect(status().connected).toBe(false)
      expect(status().canvasMayBeStale).toBe(true)
      expect(status().outcomes.gap).toBe(1)
      expect(status().outcomes.received).toBe(0)
      expect(status().outcomes.applied).toBe(0)
      unmount()
    })

    it('counts dropped on the bridge doc_stale signal, which never becomes a doc_update', () => {
      const { unmount, status } = mountFollower('wf-1')

      dispatchFrame('doc_stale', { workflowId: 'wf-1', seq: 2 })

      expect(status().outcomes.dropped).toBe(1)
      expect(status().outcomes.received).toBe(0)
      unmount()
    })

    it('counts reset on an explicit doc_reset for the bound workflow', () => {
      const { unmount, status } = mountFollower('wf-1')

      dispatchFrame('doc_reset', {
        workflowId: 'wf-1',
        actor: 'agent:turn',
        seq: 43,
      })

      expect(status()).toMatchObject({
        canvasMayBeStale: true,
        outcomes: { reset: 1 },
      })
      unmount()
    })

    it('counts reset while the target is inactive, since the bridge replaced its doc regardless', () => {
      const { unmount, status } = mountFollower('wf-a', false)

      dispatchFrame('doc_reset', {
        workflowId: 'wf-a',
        actor: 'agent:turn',
        seq: 43,
      })

      expect(status().outcomes.reset).toBe(1)
      expect(projectionState.replaceOnNextFrame).not.toHaveBeenCalled()
      unmount()
    })

    it('does not double-count reset on the follower_replaced that follows a doc_reset', () => {
      const { unmount, status } = mountFollower('wf-1')

      dispatchFrame('doc_reset', {
        workflowId: 'wf-1',
        actor: 'agent:turn',
        seq: 43,
      })
      dispatchFrame('follower_replaced', { workflowId: 'wf-1' })

      expect(status().outcomes.reset).toBe(1)
      unmount()
    })

    it('counts appliedLive for a live update but not for a subscribe catch-up frame', () => {
      const { unmount, status } = mountFollower('wf-1')

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 4,
        catchUp: true,
      })
      expect(status().outcomes.applied).toBe(1)
      expect(status().outcomes.appliedLive).toBe(0)

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 5,
        catchUp: false,
      })
      expect(status().outcomes.applied).toBe(2)
      expect(status().outcomes.appliedLive).toBe(1)
      unmount()
    })

    it('accumulates received/applied/skipped across mixed frames without resetting on unrelated activity', () => {
      const { unmount, status } = mountFollower('wf-1')

      dispatchFrame('doc_update', { workflowId: 'wf-1', seq: 1 })
      dispatchFrame('doc_update', { workflowId: 'wf-other', seq: 2 })
      dispatchFrame('doc_gap', {
        workflowId: 'wf-1',
        expected: 2,
        received: 4,
      })
      dispatchFrame('doc_stale', { workflowId: 'wf-1', seq: 1 })
      dispatchFrame('schema_error', { workflowId: 'wf-1', code: 'unreadable' })
      dispatchFrame('doc_update', { workflowId: 'wf-1', seq: 4 })

      expect(status().outcomes).toEqual({
        received: 3,
        applied: 2,
        appliedLive: 2,
        skipped: 1,
        errored: 1,
        gap: 1,
        reset: 0,
        dropped: 1,
      })
      unmount()
    })
  })

  describe('live-graph sync', () => {
    it('applies every frame for the followed workflow through the projection', () => {
      const { unmount, status } = mountFollower('wf-1', true, getFakeGraph)

      const update = { workflowId: 'wf-1', seq: 9 }
      dispatchFrame('doc_update', update)

      expect(projectionState.applyFrame).toHaveBeenCalledExactlyOnceWith(update)
      expect(projectionState.applyCollected).not.toHaveBeenCalled()
      expect(status().outcomes.applied).toBe(1)
      unmount()
    })

    it('reports bounded projection stages for an agent frame', () => {
      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.applied([], { added: [], removed: ['node-private'] }),
      )
      const { unmount } = mountFollower('wf-1', true, getFakeGraph)

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 9,
        actor: 'agent:private-thread:private-turn',
        opIds: ['op-join', 'op-other'],
      })

      expect(
        useTelemetry()?.trackAgentGraphProjection,
      ).toHaveBeenCalledExactlyOnceWith({
        op_id: 'op-join',
        op_count: 2,
        sequence: 9,
        stage: 'applied',
        added_count: 0,
        removed_count: 1,
        apply_failure_count: 0,
      })
      unmount()
    })

    it('does not report an applied frame that changed nothing and did not fail', () => {
      const { unmount } = mountFollower('wf-1', true, getFakeGraph)

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 9,
        actor: 'agent:private-thread:private-turn',
        opIds: ['op-join'],
      })

      expect(useTelemetry()?.trackAgentGraphProjection).not.toHaveBeenCalled()
      unmount()
    })

    it('does not report an empty reconnect catch-up frame', () => {
      const { unmount } = mountFollower('wf-1', true, getFakeGraph)

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 9,
        actor: 'agent:private-thread:private-turn',
        catchUp: true,
        opIds: ['op-join'],
      })

      expect(useTelemetry()?.trackAgentGraphProjection).not.toHaveBeenCalled()
      unmount()
    })

    it('reports an actorless frame with a non-node graph change', () => {
      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.applied([], { added: [], removed: [] }, 0, true),
      )
      const { unmount } = mountFollower('wf-1', true, getFakeGraph)

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 9,
        opIds: ['op-join'],
      })

      expect(
        useTelemetry()?.trackAgentGraphProjection,
      ).toHaveBeenCalledExactlyOnceWith({
        op_id: 'op-join',
        op_count: 1,
        sequence: 9,
        stage: 'applied',
        added_count: 0,
        removed_count: 0,
        apply_failure_count: 0,
      })
      unmount()
    })

    it('reports an apply failure even when no nodes changed', () => {
      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.applied([], { added: [], removed: [] }, 1),
      )
      const { unmount } = mountFollower('wf-1', true, getFakeGraph)

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 9,
        actor: 'agent:private-thread:private-turn',
        opIds: ['op-join'],
      })

      expect(
        useTelemetry()?.trackAgentGraphProjection,
      ).toHaveBeenCalledExactlyOnceWith({
        op_id: 'op-join',
        op_count: 1,
        sequence: 9,
        stage: 'applied',
        added_count: 0,
        removed_count: 0,
        apply_failure_count: 1,
      })
      unmount()
    })

    it('reports apply failures by kind', () => {
      projectionState.applyFrame.mockReturnValueOnce({
        ...projectionState.applied([], { added: [], removed: [] }, 3),
        failureKinds: {
          agent_graph_widget_missing: 2,
          agent_graph_apply_failed: 1,
        },
      })
      const { unmount } = mountFollower('wf-1', true, getFakeGraph)

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 9,
        actor: 'agent:private-thread:private-turn',
        opIds: ['op-join'],
      })

      expect(
        useTelemetry()?.trackAgentGraphProjection,
      ).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          apply_failure_count: 3,
          apply_failure_kinds:
            'agent_graph_apply_failed:1,agent_graph_widget_missing:2',
        }),
      )
      unmount()
    })

    it('counts a frame the projection had no binding for as skipped', () => {
      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.notApplied(),
      )
      const { unmount, status } = mountFollower('wf-1', true, getFakeGraph)

      dispatchFrame('doc_update', { workflowId: 'wf-1', seq: 9 })

      expect(status().outcomes.skipped).toBe(1)
      expect(status().outcomes.applied).toBe(0)
      unmount()
    })

    it('applies the collected changes once the graph appears, without waiting for another frame', async () => {
      const graph = shallowRef<LGraph | null>(null)
      const { unmount } = mountFollower('wf-1', true, () => graph.value)

      dispatchFrame('doc_update', { workflowId: 'wf-1', seq: 9 })
      expect(projectionState.applyCollected).not.toHaveBeenCalled()

      graph.value = fakeGraph
      await nextTick()

      expect(projectionState.applyCollected).toHaveBeenCalledExactlyOnceWith(
        'wf-1',
      )
      unmount()
    })

    it('reports a pending live arrival when graph readiness materializes it', async () => {
      const graph = shallowRef<LGraph | null>(null)
      const onMaterialized = vi.fn()
      const { unmount } = mountFollower('wf-1', true, () => graph.value, {
        onMaterialized,
      })
      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.notApplied({ added: ['3'], removed: [] }),
      )

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 9,
        actor: 'agent:thread:turn',
        catchUp: false,
      })
      expect(onMaterialized).not.toHaveBeenCalled()
      expect(
        useTelemetry()?.trackAgentGraphProjection,
      ).toHaveBeenCalledExactlyOnceWith({
        op_id: null,
        op_count: 0,
        sequence: 9,
        stage: 'received_no_graph',
        added_count: 1,
        removed_count: 0,
        apply_failure_count: 0,
      })

      projectionState.applyCollected.mockReturnValue(
        projectionState.applied(
          [toNodeId(3)],
          {
            added: ['3'],
            removed: [],
          },
          1,
        ),
      )
      graph.value = fakeGraph
      await nextTick()

      expect(onMaterialized).toHaveBeenCalledExactlyOnceWith({
        workflowId: 'wf-1',
        actor: undefined,
        nodeIds: [toNodeId(3)],
      })
      expect(
        useTelemetry()?.trackAgentGraphProjection,
      ).not.toHaveBeenCalledWith(
        expect.objectContaining({ stage: 'applied_deferred' }),
      )
      unmount()
    })

    it('does not acknowledge a later deferred frame while an older projection still fails', async () => {
      const graph = shallowRef<LGraph | null>(null)
      const onAppliedUpdate = vi.fn()
      const { unmount } = mountFollower('wf-1', true, () => graph.value, {
        onAppliedUpdate,
      })
      projectionState.applyFrame.mockReturnValue(
        projectionState.notApplied({ added: ['3'], removed: [] }),
      )
      projectionState.applyCollected
        .mockReturnValueOnce(
          projectionState.applied([], { added: ['3'], removed: [] }, 1),
        )
        .mockReturnValueOnce(
          projectionState.applied([], { added: ['4'], removed: [] }),
        )

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 9,
        actor: 'agent:thread:turn-a',
        opIds: ['op-a'],
      })
      graph.value = fakeGraph
      await nextTick()

      graph.value = null
      await nextTick()
      projectionState.hasPendingFailure.mockReturnValue(true)
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 10,
        actor: 'agent:thread:turn-b',
        opIds: ['op-b'],
      })
      graph.value = fakeGraph
      await nextTick()

      expect(onAppliedUpdate).not.toHaveBeenCalled()

      projectionState.hasPendingFailure.mockReturnValue(false)
      projectionState.retryFailed.mockReturnValueOnce(projectionState.retried())
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 11,
        actor: 'human:someone:tab-7',
      })

      expect(onAppliedUpdate.mock.calls.flat()).toEqual([
        { workflowId: 'wf-1', opIds: ['op-a'], isLive: true },
        { workflowId: 'wf-1', opIds: ['op-b'], isLive: true },
      ])
      unmount()
    })

    it('does not acknowledge deferred frames on a clean live frame while an older projection still fails', async () => {
      // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25931#discussion_r5057734934
      const graph = shallowRef<LGraph | null>(null)
      const onAppliedUpdate = vi.fn()
      const deferredAcks = () =>
        onAppliedUpdate.mock.calls
          .flat()
          .filter((ack: { opIds: string[] }) => ack.opIds.length > 0)
      const { unmount } = mountFollower('wf-1', true, () => graph.value, {
        onAppliedUpdate,
      })
      projectionState.applyFrame.mockReturnValue(
        projectionState.notApplied({ added: ['3'], removed: [] }),
      )
      projectionState.applyCollected.mockReturnValueOnce(
        projectionState.applied([], { added: ['3'], removed: [] }, 1),
      )

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 9,
        actor: 'agent:thread:turn-a',
        opIds: ['op-a'],
      })
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 10,
        actor: 'agent:thread:turn-b',
        opIds: ['op-b'],
      })
      projectionState.hasPendingFailure.mockReturnValue(true)
      graph.value = fakeGraph
      await nextTick()

      projectionState.retryFailed.mockReturnValueOnce(
        projectionState.retried(1),
      )
      projectionState.applyFrame.mockReturnValueOnce(projectionState.applied())
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 11,
        actor: 'human:someone:tab-7',
      })

      expect(deferredAcks()).toEqual([])

      projectionState.hasPendingFailure.mockReturnValue(false)
      projectionState.retryFailed.mockReturnValueOnce(projectionState.retried())
      projectionState.applyFrame.mockReturnValueOnce(projectionState.applied())
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 12,
        actor: 'human:someone:tab-7',
      })

      expect(deferredAcks()).toEqual([
        { workflowId: 'wf-1', opIds: ['op-a'], isLive: true },
        { workflowId: 'wf-1', opIds: ['op-b'], isLive: true },
      ])
      unmount()
    })

    it('does not report a deferred batch that changed nothing and did not fail', async () => {
      const graph = shallowRef<LGraph | null>(null)
      const { unmount } = mountFollower('wf-1', true, () => graph.value)

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 9,
        actor: 'agent:thread:turn',
        opIds: ['op-a'],
      })
      projectionState.applyCollected.mockReturnValue(projectionState.applied())
      vi.mocked(useTelemetry()!.trackAgentGraphProjection).mockClear()

      graph.value = fakeGraph
      await nextTick()

      expect(useTelemetry()?.trackAgentGraphProjection).not.toHaveBeenCalled()
      unmount()
    })

    it('keeps every deferred agent frame joinable when the collected batch flushes', async () => {
      const graph = shallowRef<LGraph | null>(null)
      const { unmount } = mountFollower('wf-1', true, () => graph.value)
      projectionState.applyFrame
        .mockReturnValueOnce(
          projectionState.notApplied({ added: ['3'], removed: [] }),
        )
        .mockReturnValueOnce(
          projectionState.notApplied({ added: ['4'], removed: [] }),
        )

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 9,
        actor: 'agent:thread:turn-a',
        opIds: ['op-a'],
      })
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 10,
        actor: 'agent:thread:turn-b',
        opIds: ['op-b'],
      })
      projectionState.applyCollected.mockReturnValue(
        projectionState.applied([], { added: ['3', '4'], removed: ['9'] }),
      )
      vi.mocked(useTelemetry()!.trackAgentGraphProjection).mockClear()

      graph.value = fakeGraph
      await nextTick()

      expect(
        vi.mocked(useTelemetry()!.trackAgentGraphProjection).mock.calls.flat(),
      ).toEqual([
        {
          op_id: 'op-a',
          op_count: 1,
          sequence: 9,
          stage: 'applied_deferred',
          added_count: 2,
          removed_count: 1,
          apply_failure_count: 0,
        },
        {
          op_id: 'op-b',
          op_count: 1,
          sequence: 10,
          stage: 'applied_deferred',
          added_count: 2,
          removed_count: 1,
          apply_failure_count: 0,
        },
      ])
      unmount()
    })

    it('keeps deferred frames joinable when a later live frame flushes the batch', async () => {
      const graph = shallowRef<LGraph | null>(null)
      const { unmount } = mountFollower('wf-1', true, () => graph.value)
      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.notApplied({ added: ['3'], removed: [] }),
      )

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 9,
        actor: 'agent:thread:turn-a',
        opIds: ['op-a'],
      })
      vi.mocked(useTelemetry()!.trackAgentGraphProjection).mockClear()

      // The graph arrives and the next frame lands in the same tick, so the
      // frame flushes the collector before the readiness watcher can.
      graph.value = fakeGraph
      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.applied([], { added: ['3'], removed: [] }, 2),
      )
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 10,
        actor: 'agent:thread:turn-b',
        opIds: ['op-b'],
      })

      expect(
        vi.mocked(useTelemetry()!.trackAgentGraphProjection).mock.calls.flat(),
      ).toEqual([
        {
          op_id: 'op-b',
          op_count: 1,
          sequence: 10,
          stage: 'applied',
          added_count: 1,
          removed_count: 0,
          apply_failure_count: 2,
        },
        {
          op_id: 'op-a',
          op_count: 1,
          sequence: 9,
          stage: 'applied_deferred',
          added_count: 1,
          removed_count: 0,
          apply_failure_count: 2,
        },
      ])
      unmount()
    })

    it.for([
      {
        name: 'reports deferred op evidence once a later live frame applies it cleanly',
        failureCount: 0,
        expected: [
          { workflowId: 'wf-1', opIds: ['op-b'], isLive: true },
          { workflowId: 'wf-1', opIds: ['op-a'], isLive: true },
        ],
      },
      {
        name: 'withholds deferred op evidence when the later live frame fails to apply',
        failureCount: 1,
        expected: [],
      },
    ])('$name', ({ failureCount, expected }) => {
      const graph = shallowRef<LGraph | null>(null)
      const onAppliedUpdate = vi.fn()
      const { unmount } = mountFollower('wf-1', true, () => graph.value, {
        onAppliedUpdate,
      })
      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.notApplied({ added: ['3'], removed: [] }),
      )
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 9,
        actor: 'agent:thread:turn-a',
        opIds: ['op-a'],
      })

      graph.value = fakeGraph
      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.applied(
          [],
          { added: ['3'], removed: [] },
          failureCount,
        ),
      )
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 10,
        actor: 'agent:thread:turn-b',
        opIds: ['op-b'],
      })

      expect(onAppliedUpdate.mock.calls.flat()).toEqual(expected)
      unmount()
    })

    it('does not let a trailing non-agent frame erase the deferred agent outcome', async () => {
      const graph = shallowRef<LGraph | null>(null)
      const { unmount } = mountFollower('wf-1', true, () => graph.value)
      projectionState.applyFrame
        .mockReturnValueOnce(
          projectionState.notApplied({ added: ['3'], removed: [] }),
        )
        .mockReturnValueOnce(
          projectionState.notApplied({ added: ['4'], removed: [] }),
        )

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 9,
        actor: 'agent:thread:turn-a',
        opIds: ['op-a'],
      })
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 10,
        actor: 'human:someone:tab-7',
        opIds: ['op-human'],
      })
      projectionState.applyCollected.mockReturnValue(
        projectionState.applied([], { added: ['3', '4'], removed: [] }),
      )
      vi.mocked(useTelemetry()!.trackAgentGraphProjection).mockClear()

      graph.value = fakeGraph
      await nextTick()

      expect(
        vi.mocked(useTelemetry()!.trackAgentGraphProjection).mock.calls.flat(),
      ).toEqual([
        {
          op_id: 'op-a',
          op_count: 1,
          sequence: 9,
          stage: 'applied_deferred',
          added_count: 2,
          removed_count: 0,
          apply_failure_count: 0,
        },
      ])
      unmount()
    })

    it.for(['doc_reset', 'follower_replaced'])(
      'terminates a pending frame as discarded, not applied, after %s drops it',
      async (discardEvent) => {
        const graph = shallowRef<LGraph | null>(null)
        const { unmount } = mountFollower('wf-1', true, () => graph.value)
        projectionState.applyFrame.mockReturnValueOnce(
          projectionState.notApplied({ added: ['3'], removed: [] }),
        )

        dispatchFrame('doc_update', {
          workflowId: 'wf-1',
          seq: 9,
          actor: 'agent:thread:turn',
          opIds: ['op-a'],
        })
        vi.mocked(useTelemetry()!.trackAgentGraphProjection).mockClear()

        dispatchFrame(discardEvent, { workflowId: 'wf-1' })
        projectionState.applyCollected.mockReturnValue(
          projectionState.applied([], { added: ['3'], removed: [] }),
        )
        graph.value = fakeGraph
        await nextTick()

        expect(projectionState.applyCollected).toHaveBeenCalledWith('wf-1')
        expect(
          useTelemetry()?.trackAgentGraphProjection,
        ).toHaveBeenCalledExactlyOnceWith({
          op_id: 'op-a',
          op_count: 1,
          sequence: 9,
          stage: 'discarded',
          added_count: 0,
          removed_count: 0,
          apply_failure_count: 0,
        })
        unmount()
      },
    )

    it('terminates a pending frame as discarded when a schema error tears down its projection', () => {
      const { unmount } = mountFollower('wf-1')
      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.notApplied({ added: ['3'], removed: [] }),
      )

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 9,
        actor: 'agent:thread:turn',
        opIds: ['op-a'],
      })
      vi.mocked(useTelemetry()!.trackAgentGraphProjection).mockClear()

      dispatchFrame('schema_error', { workflowId: 'wf-1' })

      expect(
        useTelemetry()?.trackAgentGraphProjection,
      ).toHaveBeenCalledExactlyOnceWith({
        op_id: 'op-a',
        op_count: 1,
        sequence: 9,
        stage: 'discarded',
        added_count: 0,
        removed_count: 0,
        apply_failure_count: 0,
      })
      unmount()
    })

    it('terminates a pending frame as discarded when unmounting tears down its projection', () => {
      const { unmount } = mountFollower('wf-1')
      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.notApplied({ added: ['3'], removed: [] }),
      )

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 9,
        actor: 'agent:thread:turn',
        opIds: ['op-a'],
      })
      vi.mocked(useTelemetry()!.trackAgentGraphProjection).mockClear()

      unmount()

      expect(
        useTelemetry()?.trackAgentGraphProjection,
      ).toHaveBeenCalledExactlyOnceWith({
        op_id: 'op-a',
        op_count: 1,
        sequence: 9,
        stage: 'discarded',
        added_count: 0,
        removed_count: 0,
        apply_failure_count: 0,
      })
    })

    it('keeps the projection while collected agent changes await the graph and the target goes unbound', async () => {
      const { unmount, workflowId, isTargetActive } = mountFollower(
        'wf-1',
        true,
        () => null,
      )
      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.notApplied({ added: ['3'], removed: [] }),
      )
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 9,
        actor: 'agent:thread:turn',
        opIds: ['op-a'],
      })
      projectionState.unbind.mockClear()

      workflowId.value = null
      isTargetActive.value = false
      await nextTick()

      expect(projectionState.unbind).not.toHaveBeenCalled()
      unmount()
    })

    it('terminates a pending frame as discarded before rebinding', async () => {
      const { unmount, workflowId } = mountFollower('wf-1')
      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.notApplied({ added: ['3'], removed: [] }),
      )
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 9,
        actor: 'agent:thread:turn',
        opIds: ['op-a'],
      })
      vi.mocked(useTelemetry()!.trackAgentGraphProjection).mockClear()

      workflowId.value = 'wf-2'
      await nextTick()

      expect(
        useTelemetry()?.trackAgentGraphProjection,
      ).toHaveBeenCalledExactlyOnceWith({
        op_id: 'op-a',
        op_count: 1,
        sequence: 9,
        stage: 'discarded',
        added_count: 0,
        removed_count: 0,
        apply_failure_count: 0,
      })
      unmount()
    })

    it('terminates a pending frame as discarded when an own echo drops the collected changes', async () => {
      const graph = shallowRef<LGraph | null>(null)
      const { unmount, enqueue } = mountFollower(
        'wf-1',
        true,
        () => graph.value,
      )
      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.notApplied({ added: ['3'], removed: [] }),
      )

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 9,
        actor: 'agent:thread:turn',
        opIds: ['op-a'],
      })
      enqueue([{ op: 'delete_node', node_id: '1', removed_links: [] }])
      await Promise.resolve()
      const [, , ops] = clientState.sendOps.mock.calls[0]
      vi.mocked(useTelemetry()!.trackAgentGraphProjection).mockClear()

      graph.value = fakeGraph
      projectionState.discardPending.mockReturnValueOnce({
        added: ['3'],
        removed: ['9'],
      })
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 10,
        actor: ops[0].actor,
        catchUp: false,
      })

      expect(projectionState.discardPending).toHaveBeenCalledWith('wf-1')
      expect(
        useTelemetry()?.trackAgentGraphProjection,
      ).toHaveBeenCalledExactlyOnceWith({
        op_id: 'op-a',
        op_count: 1,
        sequence: 9,
        stage: 'discarded',
        added_count: 0,
        removed_count: 0,
        apply_failure_count: 0,
      })
      unmount()
    })

    it('does not apply for a graph that appears while the target is inactive', async () => {
      const graph = shallowRef<LGraph | null>(null)
      const { unmount } = mountFollower('wf-1', false, () => graph.value)

      graph.value = fakeGraph
      await nextTick()

      expect(projectionState.applyCollected).not.toHaveBeenCalled()
      unmount()
    })

    it('applies the collected changes when the target is activated after the graph became ready', async () => {
      // The other readiness ordering: the graph arrives while inactive, so the
      // `getGraph` watcher correctly skips it. Activation does not change the
      // graph identity, so nothing re-triggers that watcher -- the apply has to
      // happen where the active binding is established.
      const graph = shallowRef<LGraph | null>(null)
      const { unmount, isTargetActive } = mountFollower(
        'wf-1',
        false,
        () => graph.value,
      )

      graph.value = fakeGraph
      await nextTick()
      expect(projectionState.applyCollected).not.toHaveBeenCalled()

      isTargetActive.value = true
      await nextTick()

      expect(projectionState.applyCollected).toHaveBeenCalledWith('wf-1')
      unmount()
    })

    it('arms a lineage replacement on a doc_reset and rebinds the replacement document', () => {
      const { unmount } = mountFollower('wf-1', true, getFakeGraph)
      const replacementDoc = {
        share: new Map(),
        getMap: () => ({ toJSON: () => ({}), get: () => undefined }),
      }

      dispatchFrame('doc_reset', {
        workflowId: 'wf-1',
        actor: 'agent:turn',
        seq: 43,
      })
      bridge().follower = {
        updatesApplied: 0,
        claimLatestDeletions: vi.fn(),
        doc: replacementDoc,
      }
      dispatchFrame('follower_replaced', { workflowId: 'wf-1' })

      expect(
        projectionState.replaceOnNextFrame,
      ).toHaveBeenCalledExactlyOnceWith('wf-1')
      expect(projectionState.bind).toHaveBeenLastCalledWith(
        'wf-1',
        bridge().follower,
      )
      unmount()
    })

    it('reports only live agent materializations, not reconnect catch-up', () => {
      const onMaterialized = vi.fn()
      projectionState.applyFrame.mockReturnValue(
        projectionState.applied([toNodeId(1)]),
      )
      const { unmount } = mountFollower('wf-1', true, () => fakeGraph, {
        onMaterialized,
      })

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 9,
        actor: 'agent:thread:turn',
        catchUp: true,
      })
      expect(onMaterialized).not.toHaveBeenCalled()

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 10,
        actor: 'human:user:tab',
        catchUp: false,
      })
      expect(onMaterialized).not.toHaveBeenCalled()

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 11,
        actor: 'agent:thread:turn',
        catchUp: false,
      })
      expect(onMaterialized).toHaveBeenCalledExactlyOnceWith({
        workflowId: 'wf-1',
        actor: 'agent:thread:turn',
        nodeIds: [toNodeId(1)],
      })
      unmount()
    })

    it('retains a live add until a dependency makes the node visible', () => {
      const onMaterialized = vi.fn()
      const liveNodeIds = new Set<NodeId>()
      const graph = fromPartial<LGraph>({
        getNodeById: (id: NodeId) => (liveNodeIds.has(id) ? {} : null),
      })
      const { unmount } = mountFollower('wf-1', true, () => graph, {
        onMaterialized,
      })

      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.applied([], { added: ['3'], removed: [] }),
      )
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 5,
        actor: 'agent:thread:turn',
        catchUp: false,
      })
      expect(onMaterialized).not.toHaveBeenCalled()

      liveNodeIds.add(toNodeId(3))
      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.applied([toNodeId(3)]),
      )
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 4,
        actor: 'host:catch-up',
        catchUp: true,
      })

      expect(onMaterialized).toHaveBeenCalledExactlyOnceWith({
        workflowId: 'wf-1',
        actor: undefined,
        nodeIds: [toNodeId(3)],
      })
      unmount()
    })

    it('PM-1874: does not attribute a prior turn’s late-materializing node to a later unrelated turn', () => {
      // Turn A adds node 99, which does not resolve via graph.getNodeById
      // while turn A is live, so it stays in the pending set. Turn B starts
      // and adds its own 3 nodes. Node 99 only becomes resolvable once turn
      // B's own frame lands (a plausible race: a deferred render, or node 99
      // sharing a tick with turn B's materialization). The toast for turn B
      // must report exactly its own 3 nodes, not node 99 plus 3 — node 99
      // belongs to turn A and should have been flushed when turn A ended.
      const onMaterialized = vi.fn()
      const liveNodeIds = new Set<NodeId>()
      const graph = fromPartial<LGraph>({
        getNodeById: (id: NodeId) => (liveNodeIds.has(id) ? {} : null),
      })
      const { unmount } = mountFollower('wf-1', true, () => graph, {
        onMaterialized,
      })

      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.applied([], { added: ['99'], removed: [] }),
      )
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 1,
        actor: 'agent:thread:turnA',
        catchUp: false,
      })
      expect(onMaterialized).not.toHaveBeenCalled()

      // Node 99 becomes resolvable late — at the same moment turn B's own
      // nodes do, which is exactly the race that lets a stale id ride along.
      liveNodeIds.add(toNodeId(99))
      liveNodeIds.add(toNodeId(1))
      liveNodeIds.add(toNodeId(2))
      liveNodeIds.add(toNodeId(3))
      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.applied([], { added: ['1', '2', '3'], removed: [] }),
      )
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 2,
        actor: 'agent:thread:turnB',
        catchUp: false,
      })

      expect(onMaterialized).toHaveBeenCalledExactlyOnceWith({
        workflowId: 'wf-1',
        actor: 'agent:thread:turnB',
        nodeIds: [toNodeId(1), toNodeId(2), toNodeId(3)],
      })
      unmount()
    })

    it('does not attribute a human recreation after a pending node was deleted', () => {
      const onMaterialized = vi.fn()
      const graph = shallowRef<LGraph | null>(null)
      const readyGraph = fromPartial<LGraph>({
        getNodeById: (id: NodeId) => (id === toNodeId(3) ? {} : null),
      })
      const { unmount } = mountFollower('wf-1', true, () => graph.value, {
        onMaterialized,
      })

      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.notApplied({ added: ['3'], removed: [] }),
      )
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 9,
        actor: 'agent:thread:turn',
        catchUp: false,
      })
      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.notApplied({ added: [], removed: ['3'] }),
      )
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 10,
        actor: 'human:user:tab',
        catchUp: false,
      })

      graph.value = readyGraph
      projectionState.applyFrame.mockReturnValueOnce(
        projectionState.applied([toNodeId(3)], { added: ['3'], removed: [] }),
      )
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 11,
        actor: 'human:user:tab',
        catchUp: false,
      })

      expect(onMaterialized).not.toHaveBeenCalled()
      unmount()
    })
  })

  it('suspends a background target and catches up only after it becomes active', async () => {
    const { unmount, isTargetActive } = mountFollower('wf-a', false)

    expect(bridge().subscribe).not.toHaveBeenCalled()
    dispatchFrame('doc_update', { workflowId: 'wf-a', seq: 7 })
    expect(projectionState.applyFrame).not.toHaveBeenCalled()

    isTargetActive.value = true
    await nextTick()
    expect(bridge().subscribe).toHaveBeenCalledWith('wf-a')

    const catchUp = { workflowId: 'wf-a', seq: 8 }
    dispatchFrame('doc_update', catchUp)
    expect(projectionState.applyFrame).toHaveBeenCalledWith(catchUp)
    unmount()
  })

  it('sends minted human operations through the doc client', async () => {
    const workflowId = ref<string | null>('wf-1')
    let enqueue!: ReturnType<
      typeof useAgentCrdtFollower
    >['enqueueHumanOperations']
    const host = defineComponent({
      setup() {
        const { enqueueHumanOperations } = useAgentCrdtFollower(workflowId, {
          transport: agentSocket.transport,
        })
        enqueue = enqueueHumanOperations
        return () => null
      },
    })
    const { unmount } = render(host)

    enqueue([
      {
        op: 'delete_node',
        node_id: '1',
        removed_links: [],
      },
    ])
    await Promise.resolve()

    expect(clientState.sendOps).toHaveBeenCalledWith(
      'wf-1',
      expect.any(String),
      [expect.objectContaining({ op: 'delete_node', node_id: '1' })],
    )
    unmount()
  })

  it('protects an accepted disconnect while reverting a rejected replacement', async () => {
    const graph = fromPartial<LGraph>({})
    const { unmount, enqueue } = mountFollower('wf-1', true, () => graph)
    bridge().isSubscribeBaselineIntegrated = true
    enqueue([
      { op: 'disconnect', link_id: 1, to_node: 2, to_slot: 0 },
      {
        op: 'connect',
        link_id: 2,
        from_node: 3,
        from_slot: 0,
        to_node: 2,
        to_slot: 0,
        link_type: 'IMAGE',
      },
    ])
    await Promise.resolve()
    const [, , ops] = clientState.sendOps.mock.calls[0]
    const result: DocOpsResult = {
      workflowId: 'wf-1',
      ok: false,
      seq: 42,
      applied: [ops[0].op_id],
      skipped: [],
      failed: {
        index: 1,
        op_id: ops[1].op_id,
        code: 'unknown_node',
        message: 'Unknown node',
      },
    }
    dispatchFrame('doc_ops_result', result)
    const owns = projectionState.revertRejected.mock.lastCall?.[2]
    expect(owns?.('2', 0)).toBe(true)
    expect(owns?.('2', 1)).toBe(false)
    unmount()
  })

  it('keeps ops the host skipped when it refuses another op in the batch', async () => {
    const readyGraph = fromPartial<LGraph>({})
    const { unmount, enqueue } = mountFollower('wf-1', true, () => readyGraph)
    bridge().isSubscribeBaselineIntegrated = true
    enqueue([
      { op: 'set_widget', node_id: '2', widget: 'steps', value: 3 },
      { op: 'set_widget', node_id: '2', widget: 'cfg', value: 7 },
      { op: 'delete_node', node_id: '1', removed_links: [] },
    ])
    await Promise.resolve()
    const [, , ops] = clientState.sendOps.mock.calls[0]

    const result: DocOpsResult = {
      workflowId: 'wf-1',
      ok: false,
      seq: 10,
      applied: [ops[0].op_id],
      skipped: [ops[1].op_id],
      failed: {
        index: 2,
        op_id: ops[2].op_id,
        code: 'unknown_node',
        message: 'Unknown node',
      },
    }
    dispatchFrame('doc_ops_result', result)

    expect(projectionState.revertRejected).toHaveBeenCalledExactlyOnceWith(
      'wf-1',
      [ops[2]],
      expect.any(Function),
      [],
    )
    unmount()
  })

  it('reverts only the ops the host rejected from a human batch', async () => {
    const readyGraph = fromPartial<LGraph>({})
    const { unmount, enqueue } = mountFollower('wf-1', true, () => readyGraph)
    bridge().isSubscribeBaselineIntegrated = true
    enqueue([
      { op: 'set_widget', node_id: '2', widget: 'steps', value: 3 },
      { op: 'delete_node', node_id: '1', removed_links: [] },
    ])
    await Promise.resolve()
    const [, , ops] = clientState.sendOps.mock.calls[0]

    dispatchFrame('doc_ops_result', {
      workflowId: 'wf-1',
      ok: false,
      seq: 10,
      applied: [ops[0].op_id],
      skipped: [],
      failed: { index: 1, op_id: ops[1].op_id, code: 'unknown_node' },
    })

    expect(projectionState.revertRejected).toHaveBeenCalledExactlyOnceWith(
      'wf-1',
      [ops[1]],
      expect.any(Function),
      [],
    )
    expect(projectionState.applyCollected).not.toHaveBeenCalled()
    expect(useTelemetry()?.trackAgentGraphProjection).toHaveBeenLastCalledWith({
      op_id: ops[1].op_id,
      op_count: 1,
      sequence: 10,
      stage: 'reverted',
      added_count: 0,
      removed_count: 0,
      apply_failure_count: 0,
    })
    expect(telemetryState.reportError).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
      expect.objectContaining({
        errorType: 'error_applying_agent_graph_edit',
        fingerprint: ['error_applying_agent_graph_edit'],
        context: expect.objectContaining({
          opId: ops[1].op_id,
          code: 'unknown_node',
        }),
      }),
    )
    unmount()
  })

  it.for([
    {
      name: 'rejected',
      result: (opId: string) => ({
        ok: false,
        applied: [],
        skipped: [],
        failed: { index: 0, op_id: opId, code: 'unknown_node' },
      }),
    },
    {
      name: 'overwritten',
      result: (opId: string) => ({
        ok: true,
        applied: [],
        skipped: [opId],
        lwwDropped: [opId],
      }),
    },
  ])(
    'defers $name-op reverts until the active workflow has caught up',
    async ({ result }) => {
      const readyGraph = fromPartial<LGraph>({})
      const { unmount, enqueue, isTargetActive } = mountFollower(
        'wf-1',
        true,
        () => readyGraph,
      )
      bridge().isSubscribeBaselineIntegrated = true
      enqueue([{ op: 'delete_node', node_id: '1', removed_links: [] }])
      await Promise.resolve()
      const [, , ops] = clientState.sendOps.mock.calls[0]

      isTargetActive.value = false
      await nextTick()
      bridge().resubscribe.mockClear()
      dispatchFrame('doc_ops_result', {
        workflowId: 'wf-1',
        ...result(ops[0].op_id),
      })

      expect(projectionState.revertRejected).not.toHaveBeenCalled()
      expect(bridge().resubscribe).not.toHaveBeenCalled()

      bridge().isSubscribeBaselineIntegrated = false
      bridge().isCatchingUp = true
      isTargetActive.value = true
      await nextTick()
      expect(projectionState.revertRejected).not.toHaveBeenCalled()

      bridge().isCatchingUp = false
      bridge().isSubscribeBaselineIntegrated = true
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 44,
        catchUp: true,
      })

      expect(projectionState.revertRejected).toHaveBeenCalledExactlyOnceWith(
        'wf-1',
        [ops[0]],
        expect.any(Function),
        [],
      )
      unmount()
    },
  )

  it('reverts a batch that was both overwritten and rejected once', async () => {
    const readyGraph = fromPartial<LGraph>({})
    const { unmount, enqueue } = mountFollower('wf-1', true, () => readyGraph)
    bridge().isSubscribeBaselineIntegrated = true
    enqueue([
      { op: 'delete_node', node_id: '1', removed_links: [] },
      { op: 'delete_node', node_id: '2', removed_links: [] },
    ])
    await Promise.resolve()
    const [, , ops] = clientState.sendOps.mock.calls[0]

    dispatchFrame('doc_ops_result', {
      workflowId: 'wf-1',
      ok: false,
      applied: [],
      skipped: [ops[0].op_id],
      lwwDropped: [ops[0].op_id],
      failed: { index: 1, op_id: ops[1].op_id, code: 'unknown_node' },
    })

    expect(projectionState.revertRejected).toHaveBeenCalledExactlyOnceWith(
      'wf-1',
      [ops[0], ops[1]],
      expect.any(Function),
      [],
    )
    unmount()
  })

  it('retains a rejected revert until the active graph becomes ready', async () => {
    const graph = shallowRef<LGraph | null>(null)
    const readyGraph = fromPartial<LGraph>({})
    const { unmount, enqueue, isTargetActive } = mountFollower(
      'wf-1',
      false,
      () => graph.value,
    )
    bridge().isSubscribeBaselineIntegrated = true
    enqueue([{ op: 'delete_node', node_id: '1', removed_links: [] }])
    await Promise.resolve()
    const [, , ops] = clientState.sendOps.mock.calls[0]

    dispatchFrame('doc_ops_result', {
      workflowId: 'wf-1',
      ok: false,
      applied: [],
      skipped: [],
      failed: { index: 0, op_id: ops[0].op_id, code: 'unknown_node' },
    })
    expect(projectionState.revertRejected).not.toHaveBeenCalled()

    isTargetActive.value = true
    await nextTick()
    expect(projectionState.revertRejected).not.toHaveBeenCalled()

    graph.value = readyGraph
    await nextTick()

    expect(projectionState.revertRejected).toHaveBeenCalledExactlyOnceWith(
      'wf-1',
      [ops[0]],
      expect.any(Function),
      [],
    )
    unmount()
  })

  describe('own-actor echo', () => {
    const liveGraph = fromPartial<LGraph>({ getNodeById: () => null })

    async function mountAndSendOneOp(): Promise<{
      unmount: () => void
      status: () => AgentCrdtStatus
      ownActor: string
    }> {
      const { unmount, status, enqueue } = mountFollower(
        'wf-1',
        true,
        () => liveGraph,
      )
      enqueue([{ op: 'delete_node', node_id: '1', removed_links: [] }])
      await Promise.resolve()
      const [, , ops] = clientState.sendOps.mock.calls[0]
      return { unmount, status, ownActor: ops[0].actor }
    }

    it('merges the echo of this tab’s own ops without applying it to the graph', async () => {
      const { unmount, status, ownActor } = await mountAndSendOneOp()
      expect(ownActor).toMatch(/^human:anonymous:/)

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 42,
        actor: ownActor,
        catchUp: false,
      })

      expect(projectionState.applyFrame).not.toHaveBeenCalled()
      expect(projectionState.discardPending).toHaveBeenCalledExactlyOnceWith(
        'wf-1',
      )
      expect(bridge().follower.claimLatestDeletions).toHaveBeenCalledOnce()
      expect(status().outcomes).toMatchObject({
        received: 1,
        applied: 0,
        skipped: 1,
      })

      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 43,
        actor: 'human:someone-else:tab',
        catchUp: false,
      })
      expect(bridge().follower.claimLatestDeletions).toHaveBeenCalledOnce()
      unmount()
    })

    it('keeps collected remote changes when an own echo arrives before the graph', async () => {
      const graph = shallowRef<LGraph | null>(null)
      const { unmount, enqueue } = mountFollower(
        'wf-1',
        true,
        () => graph.value,
      )
      enqueue([{ op: 'delete_node', node_id: '1', removed_links: [] }])
      await Promise.resolve()
      const [, , ops] = clientState.sendOps.mock.calls[0]
      const ownActor = ops[0].actor
      const remoteUpdate = {
        workflowId: 'wf-1',
        seq: 41,
        actor: 'agent:thread:turn',
        catchUp: false,
      }
      const ownEcho = {
        workflowId: 'wf-1',
        seq: 42,
        actor: ownActor,
        catchUp: false,
      }

      dispatchFrame('doc_update', remoteUpdate)
      dispatchFrame('doc_update', ownEcho)

      expect(projectionState.applyFrame).toHaveBeenNthCalledWith(
        1,
        remoteUpdate,
      )
      expect(projectionState.applyFrame).toHaveBeenNthCalledWith(2, ownEcho)
      expect(projectionState.discardPending).not.toHaveBeenCalled()

      graph.value = liveGraph
      await nextTick()

      expect(projectionState.applyCollected).toHaveBeenCalledExactlyOnceWith(
        'wf-1',
      )
      unmount()
    })

    it.for([
      {
        name: 'another tab of the same user',
        frame: () => ({ actor: 'human:anonymous:other-tab', catchUp: false }),
      },
      {
        name: 'a catch-up frame last written by this tab',
        frame: (ownActor: string) => ({ actor: ownActor, catchUp: true }),
      },
    ])('still applies $name', async ({ frame }) => {
      const { unmount, ownActor } = await mountAndSendOneOp()
      const update = { workflowId: 'wf-1', seq: 42, ...frame(ownActor) }

      dispatchFrame('doc_update', update)

      expect(projectionState.applyFrame).toHaveBeenCalledExactlyOnceWith(update)
      expect(projectionState.discardPending).not.toHaveBeenCalled()
      unmount()
    })
  })

  it('a refused subscription settles the transmitted in-flight batch unconfirmed at the resend instead of reaching the client', async () => {
    vi.useFakeTimers()
    const { recordDevEvent } = await import('./crdtLog')
    const workflowId = ref<string | null>('wf-1')
    let enqueue!: ReturnType<
      typeof useAgentCrdtFollower
    >['enqueueHumanOperations']
    const host = defineComponent({
      setup() {
        const { enqueueHumanOperations } = useAgentCrdtFollower(workflowId, {
          transport: agentSocket.transport,
        })
        enqueue = enqueueHumanOperations
        return () => null
      },
    })
    const { unmount } = render(host)

    enqueue([{ op: 'delete_node', node_id: '1', removed_links: [] }])
    await Promise.resolve()
    expect(clientState.sendOps).toHaveBeenCalledTimes(1)

    // The real bridge clears its send reality on doc_subscribed{ok:false}
    // (LayoutFollowerBridge.onDocSubscribed); FakeBridge does not, so mirror
    // that effect by hand. The sender gates on this value alone.
    bridge().subscribedWorkflowId = null
    vi.advanceTimersByTime(10_000)

    expect(clientState.sendOps).toHaveBeenCalledTimes(1)
    const settledStates = vi
      .mocked(recordDevEvent)
      .mock.calls.filter(([event]) => event === 'human_ops_settled')
      .map(([, detail]) => (detail as BatchOutcome).state)
    expect(settledStates).toEqual(['unconfirmed'])
    unmount()
  })

  it('holds a widget edit made while the socket is down and resends it on the reconnect ack (PM-2392)', async () => {
    vi.useFakeTimers()
    const { recordDevEvent } = await import('./crdtLog')
    const edit: GraphOperation = {
      op: 'set_widget',
      node_id: '1',
      widget: 'image',
      value: 'human-choice.png',
    }
    const { enqueue, unmount } = mountFollower('wf-1')
    clientState.sendOps.mockClear()
    clientState.sendOps.mockReturnValue(false)

    enqueue([edit])
    await Promise.resolve()
    vi.advanceTimersByTime(10_000)

    expect(clientState.sendOps).toHaveBeenCalledTimes(6)
    expect(projectionState.noteLocalWrites).toHaveBeenCalledWith([edit], 'wf-1')
    expect(projectionState.settleLocalWrites).not.toHaveBeenCalled()
    expect(
      vi
        .mocked(recordDevEvent)
        .mock.calls.filter(([event]) => event === 'human_ops_settled'),
    ).toEqual([])

    clientState.sendOps.mockReturnValue(true)
    agentSocket.open()
    dispatchFrame('doc_subscribed', { ok: true, workflowId: 'wf-1', seq: 0 })

    expect(clientState.sendOps).toHaveBeenCalledTimes(7)
    const [, , refused] = clientState.sendOps.mock.calls[0]
    const [, , resent] = clientState.sendOps.mock.calls[6]
    expect(resent).toHaveLength(1)
    expect(resent[0]).toMatchObject({ op: 'set_widget', node_id: '1' })
    expect(resent[0].op_id).toBe(refused[0].op_id)
    expect(resent[0].base_version).toBe(refused[0].base_version)
    unmount()
  })

  it.for([
    {
      name: 'applied',
      outcome: projectionState.applied(),
      canvasMayBeStale: false,
    },
    {
      name: 'deferred',
      outcome: projectionState.notApplied(),
      canvasMayBeStale: true,
    },
  ])(
    'holds a human edit until the reconnect catch-up integrates with $name projection',
    async ({ outcome, canvasMayBeStale }) => {
      vi.useFakeTimers()
      const edit: GraphOperation = {
        op: 'set_widget',
        node_id: '1',
        widget: 'cfg',
        value: 4.5,
      }
      const { enqueue, status, unmount } = mountFollower('wf-1')
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })
      agentSocket.drop()

      enqueue([edit])
      await Promise.resolve()
      agentSocket.open()
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 44,
      })
      vi.advanceTimersByTime(10_000)

      expect(clientState.sendOps).not.toHaveBeenCalled()

      projectionState.applyFrame.mockReturnValueOnce(outcome)
      dispatchFrame('doc_update', {
        workflowId: 'wf-1',
        seq: 44,
        catchUp: true,
      })

      expect(status().canvasMayBeStale).toBe(canvasMayBeStale)
      expect(clientState.sendOps).toHaveBeenCalledOnce()
      expect(clientState.sendOps.mock.calls[0][2][0]).toMatchObject({
        op: 'set_widget',
        widget: 'cfg',
      })
      unmount()
    },
  )

  it('holds a human edit made before a fresh subscribe has caught up', async () => {
    vi.useFakeTimers()
    const { enqueue, unmount } = mountFollower('wf-1')
    bridge().isCatchingUp = true

    enqueue([{ op: 'set_widget', node_id: '1', widget: 'cfg', value: 4.5 }])
    await Promise.resolve()
    vi.advanceTimersByTime(10_000)
    expect(clientState.sendOps).not.toHaveBeenCalled()

    bridge().isCatchingUp = false
    dispatchFrame('doc_update', {
      workflowId: 'wf-1',
      seq: 44,
      catchUp: true,
    })

    expect(clientState.sendOps).toHaveBeenCalledOnce()
    unmount()
  })

  it('marks the workflow unsynced when counter exhaustion refuses an edit during admission', async () => {
    const workflowId = 'wf-counter-exhausted'
    const { enqueue, unmount } = mountFollower(workflowId)
    bridge().subscribedWorkflowId = workflowId
    bridge().lastSequence = Number.MAX_SAFE_INTEGER
    const doc = mint({ nodes: [], links: [] }, { types: {} })
    onTestFinished(() => doc.destroy())
    doc
      .getMap('__stamps')
      .set('node:1', [Number.MAX_SAFE_INTEGER - 1, 'agent:turn', 'op-1'])
    bridge().follower = {
      updatesApplied: 1,
      claimLatestDeletions: vi.fn(),
      doc,
    }

    enqueue([
      { op: 'set_widget', node_id: '1', widget: 'cfg', value: 4.5 },
      { op: 'set_widget', node_id: '2', widget: 'cfg', value: 5.5 },
    ])
    await Promise.resolve()

    expect(clientState.sendOps).not.toHaveBeenCalled()
    unmount()
    expect(hasUnsyncedHumanOps(workflowId)).toBe(true)
  })

  it('a refused subscription settles the transmitted in-flight batch unconfirmed immediately, without waiting the resend (residual of #16637)', async () => {
    vi.useFakeTimers()
    const { recordDevEvent } = await import('./crdtLog')
    const workflowId = ref<string | null>('wf-1')
    let enqueue!: ReturnType<
      typeof useAgentCrdtFollower
    >['enqueueHumanOperations']
    const host = defineComponent({
      setup() {
        const { enqueueHumanOperations } = useAgentCrdtFollower(workflowId, {
          transport: agentSocket.transport,
        })
        enqueue = enqueueHumanOperations
        return () => null
      },
    })
    const { unmount } = render(host)

    enqueue([{ op: 'delete_node', node_id: '1', removed_links: [] }])
    await Promise.resolve()
    expect(clientState.sendOps).toHaveBeenCalledTimes(1)

    // Mirror the real bridge's onDocSubscribed: it clears send reality
    // BEFORE dispatching the event (layoutFollowerBridge.ts), so the
    // composable's onSubscribed handler observes the clear synchronously.
    bridge().subscribedWorkflowId = null
    dispatchFrame('doc_subscribed', { ok: false, workflowId: 'wf-1' })

    // No timer advance: the refusal itself is the abort signal.
    expect(clientState.sendOps).toHaveBeenCalledTimes(1)
    const settledStates = vi
      .mocked(recordDevEvent)
      .mock.calls.filter(([event]) => event === 'human_ops_settled')
      .map(([, detail]) => (detail as BatchOutcome).state)
    expect(settledStates).toEqual(['unconfirmed'])
    unmount()
  })

  it('settles a stranded in-flight batch before notifying onSyncError of a permanent refusal', async () => {
    vi.useFakeTimers()
    const { recordDevEvent } = await import('./crdtLog')
    const workflowId = ref<string | null>('wf-1')
    const onSyncError = vi.fn()
    let enqueue!: ReturnType<
      typeof useAgentCrdtFollower
    >['enqueueHumanOperations']
    const host = defineComponent({
      setup() {
        const { enqueueHumanOperations } = useAgentCrdtFollower(workflowId, {
          transport: agentSocket.transport,
          events: { onSyncError },
        })
        enqueue = enqueueHumanOperations
        return () => null
      },
    })
    const { unmount } = render(host)

    enqueue([{ op: 'delete_node', node_id: '1', removed_links: [] }])
    await Promise.resolve()
    expect(clientState.sendOps).toHaveBeenCalledTimes(1)

    bridge().subscribedWorkflowId = null
    dispatchFrame('doc_subscribed', {
      ok: false,
      workflowId: 'wf-1',
      code: 'schema_version_mismatch',
    })

    expect(onSyncError).toHaveBeenCalledTimes(1)
    const settleCallIndex = vi
      .mocked(recordDevEvent)
      .mock.calls.findIndex(([event]) => event === 'human_ops_settled')
    expect(settleCallIndex).toBeGreaterThanOrEqual(0)
    const settleOrder =
      vi.mocked(recordDevEvent).mock.invocationCallOrder[settleCallIndex]
    // onDocReset's precedent: cleanup that could strand held/in-flight ops
    // runs before notifying consumer code (the toast store) that could throw.
    expect(settleOrder).toBeLessThan(onSyncError.mock.invocationCallOrder[0])
    unmount()
  })

  it('a doc switch parks the transmitted batch until its original workflow subscribes again', async () => {
    vi.useFakeTimers()
    const { recordDevEvent } = await import('./crdtLog')
    const workflowId = ref<string | null>('wf-1')
    let enqueue!: ReturnType<
      typeof useAgentCrdtFollower
    >['enqueueHumanOperations']
    const host = defineComponent({
      setup() {
        const { enqueueHumanOperations } = useAgentCrdtFollower(workflowId, {
          transport: agentSocket.transport,
        })
        enqueue = enqueueHumanOperations
        return () => null
      },
    })
    const { unmount } = render(host)
    // Mirror the real bridge's reconcile(): a changed desired doc clears send
    // reality synchronously inside subscribe()/unsubscribe().
    bridge().subscribe.mockImplementation((next: string) => {
      bridge().subscribedWorkflowId = next === 'wf-1' ? 'wf-1' : null
    })

    enqueue([{ op: 'delete_node', node_id: '1', removed_links: [] }])
    await Promise.resolve()
    expect(clientState.sendOps).toHaveBeenCalledTimes(1)

    workflowId.value = 'wf-2'
    await nextTick()

    expect(clientState.sendOps).toHaveBeenCalledTimes(1)
    const settledStates = vi
      .mocked(recordDevEvent)
      .mock.calls.filter(([event]) => event === 'human_ops_settled')
      .map(([, detail]) => (detail as BatchOutcome).state)
    expect(settledStates).toEqual([])
    unmount()
  })

  it('pins a same-tick human edit to the workflow active at admission', async () => {
    const { enqueue, workflowId, unmount } = mountWithHumanOps()
    bridge().subscribe.mockImplementation((next: string) => {
      bridge().subscribedWorkflowId = next
    })

    enqueue([{ op: 'delete_node', node_id: '1', removed_links: [] }])
    workflowId.value = 'wf-2'
    await nextTick()

    expect(clientState.sendOps).toHaveBeenCalledTimes(1)
    expect(clientState.sendOps).toHaveBeenCalledWith(
      'wf-1',
      expect.any(String),
      [expect.objectContaining({ op: 'delete_node', node_id: '1' })],
    )
    unmount()
  })

  function mountWithHumanOps(): {
    enqueue: ReturnType<typeof useAgentCrdtFollower>['enqueueHumanOperations']
    workflowId: Ref<string | null>
    unmount: () => void
  } {
    const workflowId = ref<string | null>('wf-1')
    let enqueue!: ReturnType<
      typeof useAgentCrdtFollower
    >['enqueueHumanOperations']
    const host = defineComponent({
      setup() {
        const { enqueueHumanOperations } = useAgentCrdtFollower(workflowId, {
          transport: agentSocket.transport,
        })
        enqueue = enqueueHumanOperations
        return () => null
      },
    })
    const { unmount } = render(host)
    return { enqueue, workflowId, unmount }
  }

  async function settledHumanOpStates(): Promise<string[]> {
    const { recordDevEvent } = await import('./crdtLog')
    return vi
      .mocked(recordDevEvent)
      .mock.calls.filter(([event]) => event === 'human_ops_settled')
      .map(([, detail]) => (detail as BatchOutcome).state)
  }

  it('sends eight same-tick human deletes as one doc_ops batch in node order', async () => {
    const { enqueue, unmount } = mountWithHumanOps()

    const deleteNode = (id: string) =>
      enqueue([{ op: 'delete_node', node_id: id, removed_links: [] }])
    deleteNode('1')
    deleteNode('2')
    deleteNode('3')
    deleteNode('4')
    deleteNode('5')
    deleteNode('6')
    deleteNode('7')
    deleteNode('8')
    await Promise.resolve()

    expect(clientState.sendOps).toHaveBeenCalledTimes(1)
    const [, , ops] = clientState.sendOps.mock.calls[0]
    expect(ops.map((op) => ('node_id' in op ? op.node_id : undefined))).toEqual(
      ['1', '2', '3', '4', '5', '6', '7', '8'],
    )
    unmount()
  })

  it('a doc_reset settles sent and queued human batches without another send', async () => {
    vi.useFakeTimers()
    const { enqueue, unmount } = mountWithHumanOps()

    enqueue([{ op: 'delete_node', node_id: '1', removed_links: [] }])
    await Promise.resolve()
    enqueue([{ op: 'delete_node', node_id: '2', removed_links: [] }])
    await Promise.resolve()
    expect(clientState.sendOps).toHaveBeenCalledTimes(1)

    dispatchFrame('doc_reset', {
      workflowId: 'wf-1',
      seq: 9,
      actor: 'agent:x',
    })

    expect(clientState.sendOps).toHaveBeenCalledTimes(1)
    expect(await settledHumanOpStates()).toEqual([
      'unconfirmed',
      'undeliverable',
    ])
    unmount()
  })

  it('a doc_reset cancels an admitted human edit before its deferred flush', async () => {
    const { enqueue, unmount } = mountWithHumanOps()

    enqueue([{ op: 'delete_node', node_id: '1', removed_links: [] }])
    dispatchFrame('doc_reset', {
      workflowId: 'wf-1',
      seq: 9,
      actor: 'agent:x',
    })
    await Promise.resolve()

    expect(clientState.sendOps).not.toHaveBeenCalled()
    expect(await settledHumanOpStates()).toEqual(['undeliverable'])
    unmount()
  })

  it('unbinding parks queued human batches until teardown', async () => {
    vi.useFakeTimers()
    const { enqueue, workflowId, unmount } = mountWithHumanOps()
    bridge().unsubscribe.mockImplementation(() => {
      bridge().subscribedWorkflowId = null
    })

    enqueue([{ op: 'delete_node', node_id: '1', removed_links: [] }])
    await Promise.resolve()
    enqueue([{ op: 'delete_node', node_id: '2', removed_links: [] }])
    await Promise.resolve()
    enqueue([{ op: 'delete_node', node_id: '3', removed_links: [] }])
    await Promise.resolve()

    workflowId.value = null
    await nextTick()

    expect(clientState.sendOps).toHaveBeenCalledTimes(1)
    expect(await settledHumanOpStates()).toEqual([])
    unmount()
    expect(await settledHumanOpStates()).toEqual([
      'unconfirmed',
      'undeliverable',
      'undeliverable',
    ])
  })

  describe('tab suspension of the human write leg', () => {
    type Enqueue = ReturnType<
      typeof useAgentCrdtFollower
    >['enqueueHumanOperations']

    function mountWriter(initial: string): {
      user: Ref<string>
      unmount: () => void
      workflowId: Ref<string | null>
      isTargetActive: Ref<boolean>
      enqueue: Enqueue
      holdsWorkflow: (workflowId: string) => boolean
      canResumeHeldWorkflow: (workflowId: string) => boolean
      noteUnboundLocalIntent: (
        target?: string,
        reason?: 'dropped' | 'held',
      ) => void
      noteDroppedEdits: (target: string, input: DeferredLinkInput) => void
      waitingEditWorkflowIds: Readonly<Ref<ReadonlySet<string>>>
    } {
      const user = ref('first')
      const workflowId = ref<string | null>(initial)
      const isTargetActive = ref(true)
      let enqueue!: Enqueue
      let holdsWorkflow!: (workflowId: string) => boolean
      let canResumeHeldWorkflow!: (workflowId: string) => boolean
      let noteUnboundLocalIntent!: (
        target?: string,
        reason?: 'dropped' | 'held',
      ) => void
      let noteDroppedEdits!: (target: string, input: DeferredLinkInput) => void
      let waitingEditWorkflowIds!: Readonly<Ref<ReadonlySet<string>>>
      const host = defineComponent({
        setup() {
          const follower = useAgentCrdtFollower(workflowId, {
            transport: agentSocket.transport,
            isTargetActive,
            userId: () => user.value,
          })
          enqueue = follower.enqueueHumanOperations
          holdsWorkflow = follower.holdsWorkflow
          canResumeHeldWorkflow = follower.canResumeHeldWorkflow
          noteUnboundLocalIntent = follower.noteUnboundLocalIntent
          noteDroppedEdits = follower.noteDroppedEdits
          waitingEditWorkflowIds = follower.waitingEditWorkflowIds
          return () => null
        },
      })
      const { unmount } = render(host)
      // Mirror the real bridge: reconcile() sets send reality synchronously
      // when a subscribe leaves the transport and clears it on unsubscribe.
      bridge().subscribe.mockImplementation((next: string) => {
        bridge().subscribedWorkflowId = next
      })
      bridge().unsubscribe.mockImplementation(() => {
        bridge().subscribedWorkflowId = null
      })
      bridge().subscribedWorkflowId = initial
      return {
        user,
        unmount,
        workflowId,
        isTargetActive,
        enqueue,
        holdsWorkflow,
        canResumeHeldWorkflow,
        noteUnboundLocalIntent,
        noteDroppedEdits,
        get waitingEditWorkflowIds() {
          return waitingEditWorkflowIds
        },
      }
    }

    function deleteNode(nodeId: string) {
      return { op: 'delete_node' as const, node_id: nodeId, removed_links: [] }
    }

    async function settledStates(): Promise<string[]> {
      const { recordDevEvent } = await import('./crdtLog')
      return vi
        .mocked(recordDevEvent)
        .mock.calls.filter(([event]) => event === 'human_ops_settled')
        .map(([, detail]) => (detail as BatchOutcome).state)
    }

    function ackSent(index: number): void {
      const [workflowId, , ops] = clientState.sendOps.mock.calls[index]
      dispatchFrame('doc_ops_result', {
        workflowId,
        ok: true,
        applied: ops.map((op) => op.op_id),
        skipped: [],
      })
    }

    beforeEach(async () => {
      vi.useFakeTimers()
      clientState.sendOps.mockClear()
      const { recordDevEvent } = await import('./crdtLog')
      vi.mocked(recordDevEvent).mockClear()
    })

    it('holds the queued batch when the bound workflow tab goes inactive instead of settling it undeliverable', async () => {
      const { unmount, isTargetActive, enqueue } = mountWriter('wf-1')
      enqueue([deleteNode('1')])
      await Promise.resolve()
      enqueue([deleteNode('2')])
      expect(clientState.sendOps).toHaveBeenCalledTimes(1)

      isTargetActive.value = false
      await nextTick()
      ackSent(0)

      expect(bridge().unsubscribe).toHaveBeenCalled()
      expect(clientState.sendOps).toHaveBeenCalledTimes(1)
      expect(await settledStates()).toEqual(['acknowledged'])
      unmount()
    })

    it('sends the held batch to the same workflow when its tab becomes active again', async () => {
      const { unmount, isTargetActive, enqueue } = mountWriter('wf-1')
      enqueue([deleteNode('1')])
      await Promise.resolve()
      enqueue([deleteNode('2')])
      isTargetActive.value = false
      await nextTick()
      ackSent(0)

      isTargetActive.value = true
      await nextTick()

      expect(clientState.sendOps).toHaveBeenCalledTimes(1)
      dispatchFrame('doc_subscribed', { ok: true, workflowId: 'wf-1' })
      expect(clientState.sendOps).toHaveBeenCalledTimes(2)
      expect(clientState.sendOps).toHaveBeenLastCalledWith(
        'wf-1',
        expect.any(String),
        [expect.objectContaining({ op: 'delete_node', node_id: '2' })],
      )
      expect(await settledStates()).toEqual(['acknowledged'])
      unmount()
    })

    it('a rebind to another workflow while its tab is not active keeps the original batch parked', async () => {
      const { unmount, workflowId, isTargetActive, enqueue } =
        mountWriter('wf-1')
      enqueue([deleteNode('1')])
      await Promise.resolve()
      enqueue([deleteNode('2')])
      isTargetActive.value = false
      await nextTick()
      ackSent(0)

      workflowId.value = 'wf-2'
      await nextTick()

      expect(clientState.sendOps).toHaveBeenCalledTimes(1)
      expect(await settledStates()).toEqual(['acknowledged'])
      expect(hasUnsyncedHumanOps('wf-1')).toBe(true)
      unmount()
    })

    it('a rebind to another workflow fired together with the inactive edge keeps the original pending batches', async () => {
      const { unmount, workflowId, isTargetActive, enqueue } =
        mountWriter('wf-1')
      enqueue([deleteNode('1')])
      await Promise.resolve()
      enqueue([deleteNode('2')])

      workflowId.value = 'wf-2'
      isTargetActive.value = false
      await nextTick()

      expect(clientState.sendOps).toHaveBeenCalledTimes(1)
      expect(await settledStates()).toEqual([])
      unmount()
    })

    describe('the follow takes the panel off a workflow whose edits are unconfirmed', () => {
      function lostEditReports(): unknown[] {
        return telemetryState.reportError.mock.calls
          .filter(([, options]) =>
            options.errorType.startsWith('failure_syncing_agent_edit'),
          )
          .map(([cause]) => cause)
      }

      async function startUnconfirmed(workflow: string) {
        const writer = mountWriter(workflow)
        telemetryState.reportError.mockClear()
        projectionState.unbind.mockClear()
        writer.enqueue([deleteNode('1')])
        await Promise.resolve()
        writer.enqueue([deleteNode('2')])
        expect(clientState.sendOps).toHaveBeenCalledTimes(1)
        return writer
      }

      async function followToBlankTab(writer: ReturnType<typeof mountWriter>) {
        writer.isTargetActive.value = false
        await nextTick()
        writer.workflowId.value = null
        await nextTick()
      }

      async function returnToTab(
        writer: ReturnType<typeof mountWriter>,
        workflow: string,
      ) {
        writer.workflowId.value = workflow
        writer.isTargetActive.value = true
        await nextTick()
      }

      it('HC-01: keeps the sent batch and the queued one when the panel loses the workflow after its tab went inactive', async () => {
        const writer = await startUnconfirmed('wf-hc-01')

        await followToBlankTab(writer)

        expect(clientState.sendOps).toHaveBeenCalledTimes(1)
        expect(await settledStates()).toEqual([])
        expect(lostEditReports()).toEqual([])
        expect(projectionState.unbind).not.toHaveBeenCalled()
        expect(bridge().unsubscribe).toHaveBeenCalled()
        expect(hasUnsyncedHumanOps('wf-hc-01')).toBe(true)
        writer.unmount()
      })

      it('HC-02: keeps them when the panel loses the workflow in the update that makes its tab inactive', async () => {
        const writer = await startUnconfirmed('wf-hc-02')

        writer.workflowId.value = null
        writer.isTargetActive.value = false
        await nextTick()

        expect(clientState.sendOps).toHaveBeenCalledTimes(1)
        expect(await settledStates()).toEqual([])
        expect(lostEditReports()).toEqual([])
        expect(projectionState.unbind).not.toHaveBeenCalled()
        expect(hasUnsyncedHumanOps('wf-hc-02')).toBe(true)
        writer.unmount()
      })

      it('HC-03: sends the parked batch to the workflow once the panel is back on it', async () => {
        const writer = await startUnconfirmed('wf-hc-03a')
        await followToBlankTab(writer)
        ackSent(0)

        await returnToTab(writer, 'wf-hc-03a')
        dispatchFrame('doc_subscribed', { ok: true, workflowId: 'wf-hc-03a' })

        expect(bridge().subscribe.mock.lastCall?.[0]).toBe('wf-hc-03a')
        expect(clientState.sendOps).toHaveBeenCalledTimes(2)
        expect(clientState.sendOps).toHaveBeenLastCalledWith(
          'wf-hc-03a',
          expect.any(String),
          [expect.objectContaining({ op: 'delete_node', node_id: '2' })],
        )
        ackSent(1)
        expect(await settledStates()).toEqual(['acknowledged', 'acknowledged'])
        expect(lostEditReports()).toEqual([])
        expect(hasUnsyncedHumanOps('wf-hc-03a')).toBe(false)
        writer.unmount()
      })

      it('HC-03: lets the late result of the sent batch settle it after the return, then sends the queued one', async () => {
        const writer = await startUnconfirmed('wf-hc-03b')
        await followToBlankTab(writer)

        await returnToTab(writer, 'wf-hc-03b')
        dispatchFrame('doc_subscribed', { ok: true, workflowId: 'wf-hc-03b' })
        expect(clientState.sendOps).toHaveBeenCalledTimes(1)
        ackSent(0)

        expect(clientState.sendOps).toHaveBeenCalledTimes(2)
        expect(clientState.sendOps).toHaveBeenLastCalledWith(
          'wf-hc-03b',
          expect.any(String),
          [expect.objectContaining({ op: 'delete_node', node_id: '2' })],
        )
        ackSent(1)
        expect(await settledStates()).toEqual(['acknowledged', 'acknowledged'])
        expect(lostEditReports()).toEqual([])
        expect(hasUnsyncedHumanOps('wf-hc-03b')).toBe(false)
        writer.unmount()
      })

      it('HC-04: releases the workflow as before when nothing is unsettled', async () => {
        const writer = mountWriter('wf-hc-04')
        projectionState.unbind.mockClear()

        await followToBlankTab(writer)

        expect(projectionState.unbind).toHaveBeenCalledWith('wf-hc-04')
        expect(bridge().unsubscribe).toHaveBeenCalled()
        expect(writer.holdsWorkflow('wf-hc-04')).toBe(false)
        writer.unmount()
      })

      it('HC-05: keeps both batches parked when another workflow is bound', async () => {
        const writer = await startUnconfirmed('wf-hc-05')
        await followToBlankTab(writer)

        await returnToTab(writer, 'wf-hc-05-other')

        expect(clientState.sendOps).toHaveBeenCalledTimes(1)
        expect(await settledStates()).toEqual([])
        expect(lostEditReports()).toEqual([])
        expect(writer.holdsWorkflow('wf-hc-05')).toBe(true)
        writer.unmount()
      })

      it('HC-07: still settles the parked batch undeliverable when the resubscribe on return is refused', async () => {
        const writer = await startUnconfirmed('wf-hc-07')
        await followToBlankTab(writer)
        ackSent(0)

        bridge().subscribe.mockImplementation(() => {})
        await returnToTab(writer, 'wf-hc-07')
        dispatchFrame('doc_subscribed', { ok: false, workflowId: 'wf-hc-07' })

        expect(clientState.sendOps).toHaveBeenCalledTimes(1)
        expect(await settledStates()).toEqual(['acknowledged', 'undeliverable'])
        expect(telemetryState.reportError).toHaveBeenCalledWith(
          expect.any(Error),
          expect.objectContaining({
            tags: expect.objectContaining({ reason: 'subscribe_refused' }),
          }),
        )
        writer.unmount()
      })

      it('HC-09: settles the held batches as any teardown does and leaves the workflow recorded as unsynced for the next panel', async () => {
        const writer = await startUnconfirmed('wf-hc-09')
        await followToBlankTab(writer)

        writer.unmount()

        expect(await settledStates()).toEqual(['unconfirmed', 'undeliverable'])
        expect(lostEditReports()).toHaveLength(2)
        expect(hasUnsyncedHumanOps('wf-hc-09')).toBe(true)
        expect(clientState.sendOps).toHaveBeenCalledTimes(1)
      })

      it('HC-10: reports only the held workflow, from the hold until it resumes or ends', async () => {
        const writer = await startUnconfirmed('wf-hc-10')
        expect(writer.holdsWorkflow('wf-hc-10')).toBe(false)

        await followToBlankTab(writer)
        expect(writer.holdsWorkflow('wf-hc-10')).toBe(true)
        expect(writer.holdsWorkflow('wf-hc-10-other')).toBe(false)

        ackSent(0)
        await returnToTab(writer, 'wf-hc-10')
        dispatchFrame('doc_subscribed', { ok: true, workflowId: 'wf-hc-10' })
        expect(clientState.sendOps).toHaveBeenCalledTimes(2)
        expect(writer.holdsWorkflow('wf-hc-10')).toBe(false)
        writer.unmount()
      })

      it('HC-12: shows a held edit as waiting after the threshold and clears it once the batch is acknowledged', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
        try {
          const writer = await startUnconfirmed('wf-hc-12')
          await followToBlankTab(writer)
          expect(writer.waitingEditWorkflowIds.value.has('wf-hc-12')).toBe(
            false,
          )

          vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS)
          expect([...writer.waitingEditWorkflowIds.value]).toEqual(['wf-hc-12'])

          ackSent(0)
          await returnToTab(writer, 'wf-hc-12')
          dispatchFrame('doc_subscribed', { ok: true, workflowId: 'wf-hc-12' })
          expect(writer.waitingEditWorkflowIds.value.size).toBe(0)
          vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS - 1)
          expect(writer.waitingEditWorkflowIds.value.size).toBe(0)
          vi.advanceTimersByTime(1)
          expect([...writer.waitingEditWorkflowIds.value]).toEqual(['wf-hc-12'])
          ackSent(1)
          expect(await settledStates()).toEqual([
            'acknowledged',
            'acknowledged',
          ])
          expect(writer.waitingEditWorkflowIds.value.size).toBe(0)
          writer.unmount()
        } finally {
          vi.useRealTimers()
        }
      })

      it('bounds grace for a first edit despite an unrelated subscribe answer', async () => {
        const writer = mountWriter('previous')
        await nextTick()
        await followToBlankTab(writer)
        await returnToTab(writer, 'current')
        clientState.sendOps.mockReturnValue(false)
        try {
          writer.enqueue([deleteNode('1')])
          await Promise.resolve()
          dispatchFrame('doc_subscribed', { ok: true, workflowId: 'previous' })
          vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS)
          expect(writer.waitingEditWorkflowIds.value.size).toBe(0)
          vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS)
          expect([...writer.waitingEditWorkflowIds.value]).toEqual(['current'])
        } finally {
          clientState.sendOps.mockReturnValue(true)
          writer.unmount()
        }
      })

      it('protects a canvas seed on reload without reporting a dropped edit', () => {
        vi.useFakeTimers()
        try {
          const writer = mountWriter('seed')
          writer.noteUnboundLocalIntent('seed')
          vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS)
          expect(hasUnsyncedHumanOps('seed')).toBe(true)
          expect(writer.waitingEditWorkflowIds.value.size).toBe(0)
          writer.unmount()
        } finally {
          vi.useRealTimers()
        }
      })

      it.for([
        {
          state: 'unconfirmed',
          settle: () => {
            bridge().subscribedWorkflowId = null
            dispatchFrame('doc_subscribed', {
              ok: false,
              workflowId: 'unconfirmed',
            })
          },
        },
        {
          state: 'unacknowledged',
          settle: () => vi.advanceTimersByTime(20000),
        },
      ])(
        'keeps $state delivery visible and reload protected',
        async ({ state, settle }) => {
          vi.useFakeTimers()
          try {
            const writer = mountWriter(state)
            writer.enqueue([deleteNode('1')])
            await Promise.resolve()
            settle()
            expect(await settledStates()).toEqual([state])
            vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS)
            expect(writer.waitingEditWorkflowIds.value.has(state)).toBe(true)
            expect(hasUnsyncedHumanOps(state)).toBe(true)
            writer.unmount()
          } finally {
            vi.useRealTimers()
          }
        },
      )

      it.for([
        {
          action: 'identity',
          discard: (writer: ReturnType<typeof mountWriter>) => {
            writer.user.value = 'second'
          },
        },
        {
          action: 'replacement',
          discard: async (writer: ReturnType<typeof mountWriter>) => {
            await returnToTab(writer, 'replacement')
            dispatchFrame('doc_subscribed', {
              ok: true,
              workflowId: 'replacement',
            })
            expect(projectionState.replaceOnNextFrame).toHaveBeenCalledWith(
              'replacement',
            )
          },
        },
      ])(
        'does not report deliberate $action as delivery failure',
        async ({ action, discard }) => {
          vi.useFakeTimers()
          try {
            const writer = await startUnconfirmed(action)
            bridge().currentLineageSeq = null
            await followToBlankTab(writer)
            vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS)
            expect(writer.waitingEditWorkflowIds.value.has(action)).toBe(true)
            await discard(writer)
            vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS)
            expect(writer.waitingEditWorkflowIds.value.size).toBe(0)
            expect(hasUnsyncedHumanOps(action)).toBe(false)
            writer.unmount()
          } finally {
            vi.useRealTimers()
          }
        },
      )

      // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25898#discussion_r5046220298
      it('keeps an edit that expired while held visible after a later successful edit', async () => {
        vi.useFakeTimers()
        try {
          const writer = await startUnconfirmed('expiry')
          bridge().currentLineageSeq = null
          await followToBlankTab(writer)
          await returnToTab(writer, 'other')
          vi.advanceTimersByTime(300000)
          expect(await settledStates()).toEqual([
            'unconfirmed',
            'undeliverable',
          ])
          vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS)
          expect(writer.waitingEditWorkflowIds.value.has('expiry')).toBe(true)
          expect(hasUnsyncedHumanOps('expiry')).toBe(true)

          await returnToTab(writer, 'expiry')
          dispatchFrame('doc_subscribed', { ok: true, workflowId: 'expiry' })
          const sent = clientState.sendOps.mock.calls.length
          writer.enqueue([deleteNode('3')])
          await Promise.resolve()
          expect(clientState.sendOps).toHaveBeenCalledTimes(sent + 1)
          ackSent(sent)
          vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS)
          expect(writer.waitingEditWorkflowIds.value.has('expiry')).toBe(true)
          expect(hasUnsyncedHumanOps('expiry')).toBe(true)
          writer.unmount()
        } finally {
          vi.useRealTimers()
        }
      })

      it('shows an unminted dropped edit until document reset', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
        try {
          const writer = mountWriter('wf-unminted')
          await nextTick()
          dispatchFrame('doc_subscribed', {
            ok: true,
            workflowId: 'wf-unminted',
          })
          writer.noteUnboundLocalIntent('wf-unminted', 'dropped')
          vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS)
          expect([...writer.waitingEditWorkflowIds.value]).toEqual([
            'wf-unminted',
          ])
          dispatchFrame('doc_reset', { workflowId: 'wf-unminted', seq: 2 })
          vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS)
          expect(writer.waitingEditWorkflowIds.value.size).toBe(0)
          writer.unmount()
        } finally {
          vi.useRealTimers()
        }
      })

      it('HC-13: shows a dropped edit as waiting after the threshold until the document resets', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
        try {
          const writer = mountWriter('wf-hc-13')
          await nextTick()
          dispatchFrame('doc_subscribed', { ok: true, workflowId: 'wf-hc-13' })
          writer.noteDroppedEdits(
            'wf-hc-13',
            grownInput('wf-hc-13', 'images.image1'),
          )
          expect(writer.waitingEditWorkflowIds.value.size).toBe(0)

          vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS)
          expect([...writer.waitingEditWorkflowIds.value]).toEqual(['wf-hc-13'])

          dispatchFrame('doc_reset', { workflowId: 'wf-hc-13', seq: 2 })
          expect(writer.waitingEditWorkflowIds.value.size).toBe(0)
          vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS)
          expect(writer.waitingEditWorkflowIds.value.size).toBe(0)
          writer.unmount()
        } finally {
          vi.useRealTimers()
        }
      })

      function grownInput(
        rootGraphId: string,
        inputName: string,
      ): DeferredLinkInput {
        return { rootGraphId, nodeId: '5', inputName }
      }

      // The document holds node 5 with its grown inputs, as it does once the
      // host has caught up with the grow.
      function seedGrownInputs(...names: string[]): void {
        const node = new Map([['inputs', names.map((name) => ({ name }))]])
        bridge().follower.doc.getMap = () => ({
          toJSON: () => ({}),
          get: (id: string) => (id === '5' ? node : undefined),
        })
      }

      function connectTo(slot: number, linkId = 70 + slot) {
        return {
          op: 'connect' as const,
          link_id: linkId,
          from_node: '1',
          from_slot: 0,
          to_node: '5',
          to_slot: slot,
          link_type: 'IMAGE',
        }
      }

      function settleSent(index: number, ok: boolean): void {
        const [workflowId, , ops] = clientState.sendOps.mock.calls[index]
        dispatchFrame('doc_ops_result', {
          workflowId,
          ok,
          applied: ok ? ops.map((op) => op.op_id) : [],
          skipped: [],
          ...(ok ? {} : { code: 'rejected' }),
        })
      }

      it('HC-13d: keeps the dropped-edit mark through a failed redo and an unrelated ack, and clears it once the redo is acknowledged', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
        try {
          const writer = mountWriter('wf-hc-13d')
          await nextTick()
          dispatchFrame('doc_subscribed', { ok: true, workflowId: 'wf-hc-13d' })
          seedGrownInputs('images.image0', 'images.image1')
          writer.noteDroppedEdits(
            'wf-hc-13d',
            grownInput('wf-hc-13d', 'images.image1'),
          )
          vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS)
          expect([...writer.waitingEditWorkflowIds.value]).toEqual([
            'wf-hc-13d',
          ])

          writer.enqueue([connectTo(1)])
          await Promise.resolve()
          settleSent(0, false)
          vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS)
          expect([...writer.waitingEditWorkflowIds.value]).toEqual([
            'wf-hc-13d',
          ])

          writer.enqueue([connectTo(0)])
          await Promise.resolve()
          settleSent(1, true)
          expect([...writer.waitingEditWorkflowIds.value]).toEqual([
            'wf-hc-13d',
          ])

          writer.enqueue([connectTo(1, 90)])
          await Promise.resolve()
          settleSent(2, true)
          expect(writer.waitingEditWorkflowIds.value.size).toBe(0)
          vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS * 6)
          expect(writer.waitingEditWorkflowIds.value.size).toBe(0)
          writer.unmount()
        } finally {
          vi.useRealTimers()
        }
      })

      it('HC-13e: redoing one dropped input leaves the workflow marked while another dropped input is still unsent', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
        try {
          const writer = mountWriter('wf-hc-13e')
          await nextTick()
          dispatchFrame('doc_subscribed', { ok: true, workflowId: 'wf-hc-13e' })
          seedGrownInputs('images.image0', 'images.image1', 'images.image2')
          writer.noteDroppedEdits(
            'wf-hc-13e',
            grownInput('wf-hc-13e', 'images.image1'),
          )
          writer.noteDroppedEdits(
            'wf-hc-13e',
            grownInput('wf-hc-13e', 'images.image2'),
          )
          vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS)

          writer.enqueue([connectTo(1)])
          await Promise.resolve()
          settleSent(0, true)
          vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS)
          expect([...writer.waitingEditWorkflowIds.value]).toEqual([
            'wf-hc-13e',
          ])

          writer.enqueue([connectTo(2)])
          await Promise.resolve()
          settleSent(1, true)
          expect(writer.waitingEditWorkflowIds.value.size).toBe(0)
          writer.unmount()
        } finally {
          vi.useRealTimers()
        }
      })

      it.for([deleteNode('5'), { op: 'clear' as const, removed_nodes: [5] }])(
        'HC-13f: applied $op resolves only the removed nodes’ dropped inputs',
        async (operation) => {
          vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
          try {
            const workflowId = 'wf-hc-13f'
            const writer = mountWriter(workflowId)
            await nextTick()
            dispatchFrame('doc_subscribed', { ok: true, workflowId })
            writer.noteDroppedEdits(
              workflowId,
              grownInput(workflowId, 'images.image1'),
            )
            writer.noteDroppedEdits(
              workflowId,
              grownInput(workflowId, 'images.image2'),
            )
            vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS + 1)
            expect(writer.waitingEditWorkflowIds.value.has(workflowId)).toBe(
              true,
            )

            writer.enqueue([deleteNode('5')])
            await Promise.resolve()
            settleSent(0, false)
            vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS + 1)
            expect(writer.waitingEditWorkflowIds.value.has(workflowId)).toBe(
              true,
            )

            writer.noteDroppedEdits(workflowId, {
              ...grownInput(workflowId, 'images.image1'),
              nodeId: '6',
            })
            writer.enqueue([operation])
            await Promise.resolve()
            settleSent(1, true)
            vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS + 1)
            expect(writer.waitingEditWorkflowIds.value.has(workflowId)).toBe(
              true,
            )

            writer.enqueue([deleteNode('6')])
            await Promise.resolve()
            settleSent(2, true)
            expect(writer.waitingEditWorkflowIds.value.size).toBe(0)
            writer.unmount()
          } finally {
            vi.useRealTimers()
          }
        },
      )

      it('HC-13b: unbound local intent that is not a drop never shows the waiting mark', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
        try {
          const writer = mountWriter('wf-hc-13b')
          await nextTick()
          dispatchFrame('doc_subscribed', {
            ok: true,
            workflowId: 'wf-hc-13b',
          })
          writer.noteUnboundLocalIntent('wf-hc-13b')
          vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS * 2)
          expect(writer.waitingEditWorkflowIds.value.size).toBe(0)
          writer.unmount()
        } finally {
          vi.useRealTimers()
        }
      })

      it('HC-13c: a reset for a workflow this follower is not subscribed to clears its dropped-edit mark', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
        try {
          const writer = mountWriter('wf-hc-13c')
          await nextTick()
          dispatchFrame('doc_subscribed', {
            ok: true,
            workflowId: 'wf-hc-13c',
          })
          writer.noteDroppedEdits(
            'wf-hc-13c-other',
            grownInput('wf-hc-13c-other', 'images.image1'),
          )
          vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS)
          expect([...writer.waitingEditWorkflowIds.value]).toEqual([
            'wf-hc-13c-other',
          ])
          dispatchFrame('doc_reset', { workflowId: 'wf-hc-13c-other', seq: 2 })
          expect(writer.waitingEditWorkflowIds.value.size).toBe(0)
          writer.unmount()
        } finally {
          vi.useRealTimers()
        }
      })

      it('HC-11: keeps the parked batch through a detach while its tab is inactive, and after another workflow is bound', async () => {
        const writer = mountWriter('wf-hc-11')
        writer.enqueue([deleteNode('1')])
        await Promise.resolve()
        writer.enqueue([deleteNode('2')])
        writer.isTargetActive.value = false
        await nextTick()
        ackSent(0)

        writer.workflowId.value = null
        await nextTick()
        expect(await settledStates()).toEqual(['acknowledged'])

        await returnToTab(writer, 'wf-hc-11-other')
        expect(await settledStates()).toEqual(['acknowledged'])
        expect(writer.holdsWorkflow('wf-hc-11')).toBe(true)
        writer.unmount()
      })

      it('T1-25: canResumeHeldWorkflow turns false once unbound local intent is recorded for the held workflow', async () => {
        const writer = await startUnconfirmed('wf-t1-25-unbound')
        expect(writer.canResumeHeldWorkflow('wf-t1-25-unbound')).toBe(false)

        await followToBlankTab(writer)
        expect(writer.holdsWorkflow('wf-t1-25-unbound')).toBe(true)
        expect(writer.canResumeHeldWorkflow('wf-t1-25-unbound')).toBe(true)

        writer.noteUnboundLocalIntent('wf-t1-25-unbound')
        expect(writer.holdsWorkflow('wf-t1-25-unbound')).toBe(true)
        expect(writer.canResumeHeldWorkflow('wf-t1-25-unbound')).toBe(false)
        writer.unmount()
      })

      it('T1-25: canResumeHeldWorkflow is false when a terminally lost edit is also recorded for the held workflow', async () => {
        const writer = await startUnconfirmed('wf-t1-25-lost')
        writer.workflowId.value = 'wf-t1-25-other'
        await nextTick()
        await returnToTab(writer, 'wf-t1-25-lost')
        bridge().subscribedWorkflowId = null
        dispatchFrame('doc_subscribed', {
          ok: false,
          workflowId: 'wf-t1-25-lost',
        })
        expect(await settledStates()).toEqual(['unconfirmed', 'undeliverable'])

        bridge().subscribedWorkflowId = 'wf-t1-25-lost'
        dispatchFrame('doc_subscribed', {
          ok: true,
          workflowId: 'wf-t1-25-lost',
        })
        writer.enqueue([deleteNode('3')])
        await Promise.resolve()
        await followToBlankTab(writer)

        expect(writer.holdsWorkflow('wf-t1-25-lost')).toBe(true)
        expect(writer.canResumeHeldWorkflow('wf-t1-25-lost')).toBe(false)
        writer.unmount()
      })

      it('T1-25: canResumeHeldWorkflow is false when another source recorded unsynced ops for the held workflow', async () => {
        const writer = await startUnconfirmed('wf-t1-25-external')
        await followToBlankTab(writer)
        expect(writer.canResumeHeldWorkflow('wf-t1-25-external')).toBe(true)

        recordUnsyncedHumanOps('previous-panel', ['wf-t1-25-external'])
        try {
          expect(writer.holdsWorkflow('wf-t1-25-external')).toBe(true)
          expect(writer.canResumeHeldWorkflow('wf-t1-25-external')).toBe(false)
        } finally {
          recordUnsyncedHumanOps('previous-panel', [])
          writer.unmount()
        }
      })
    })

    it('returning while the socket is down keeps the held batch and sends it once the subscribe is acknowledged', async () => {
      const { unmount, isTargetActive, enqueue } = mountWriter('wf-1')
      enqueue([deleteNode('1')])
      await Promise.resolve()
      enqueue([deleteNode('2')])
      isTargetActive.value = false
      await nextTick()
      ackSent(0)

      bridge().subscribe.mockImplementation(() => {})
      isTargetActive.value = true
      await nextTick()
      expect(clientState.sendOps).toHaveBeenCalledTimes(1)
      expect(await settledStates()).toEqual(['acknowledged'])

      bridge().subscribedWorkflowId = 'wf-1'
      dispatchFrame('doc_subscribed', { ok: true, workflowId: 'wf-1' })

      expect(clientState.sendOps).toHaveBeenCalledTimes(2)
      expect(clientState.sendOps).toHaveBeenLastCalledWith(
        'wf-1',
        expect.any(String),
        [expect.objectContaining({ op: 'delete_node', node_id: '2' })],
      )
      unmount()
    })

    it('a refused resubscribe on return still settles the held batch undeliverable', async () => {
      const { unmount, isTargetActive, enqueue } = mountWriter('wf-1')
      enqueue([deleteNode('1')])
      await Promise.resolve()
      enqueue([deleteNode('2')])
      isTargetActive.value = false
      await nextTick()
      ackSent(0)

      bridge().subscribe.mockImplementation(() => {})
      isTargetActive.value = true
      await nextTick()
      dispatchFrame('doc_subscribed', { ok: false, workflowId: 'wf-1' })

      expect(clientState.sendOps).toHaveBeenCalledTimes(1)
      expect(await settledStates()).toEqual(['acknowledged', 'undeliverable'])
      expect(telemetryState.reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          tags: expect.objectContaining({ reason: 'subscribe_refused' }),
          context: expect.objectContaining({ reason: 'subscribe_refused' }),
        }),
      )
      unmount()
    })
  })

  it('probes a quiet bound channel once per budget and re-arms (BE-9740)', () => {
    vi.useFakeTimers()
    const { unmount } = mountFollower('wf-1')
    dispatchFrame('doc_subscribed', { ok: true })
    // The catch-up: past the PM-1405 grace window, this suite is about the
    // full-budget cadence on an already-current channel that then goes quiet.
    dispatchFrame('doc_update', { workflowId: 'wf-1', seq: 1 })

    vi.advanceTimersByTime(STALE_AFTER_MS - 1)
    expect(bridge().resubscribe).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(bridge().resubscribe).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(STALE_AFTER_MS)
    expect(bridge().resubscribe).toHaveBeenCalledTimes(2)
    unmount()
  })

  it('any doc-scoped frame slides the staleness window forward', () => {
    vi.useFakeTimers()
    const { unmount } = mountFollower('wf-1')
    dispatchFrame('doc_subscribed', { ok: true })
    // The catch-up: clears the PM-1405 grace probe so what follows exercises
    // the full-budget sliding window, not the shorter grace one.
    dispatchFrame('doc_update', { workflowId: 'wf-1', seq: 1 })

    vi.advanceTimersByTime(STALE_AFTER_MS - 1000)
    dispatchFrame('doc_update', { workflowId: 'wf-1', seq: 2 })
    vi.advanceTimersByTime(STALE_AFTER_MS - 1000)
    expect(bridge().resubscribe).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1000)
    expect(bridge().resubscribe).toHaveBeenCalledTimes(1)
    unmount()
  })

  it('never probes an unconfirmed binding (refused subscribe, switch, reconnect)', async () => {
    vi.useFakeTimers()
    const { unmount, workflowId } = mountFollower('wf-1')

    // Never confirmed: no probe however long the silence.
    vi.advanceTimersByTime(STALE_AFTER_MS * 3)
    expect(bridge().resubscribe).not.toHaveBeenCalled()

    // Confirmed then switched: the switch cancels the armed probe.
    dispatchFrame('doc_subscribed', { ok: true })
    workflowId.value = 'wf-2'
    await Promise.resolve()
    await Promise.resolve()
    vi.advanceTimersByTime(STALE_AFTER_MS * 2)
    expect(bridge().resubscribe).not.toHaveBeenCalled()

    // Confirmed then reconnected: the reconnect's own resubscribe path owns
    // recovery; the heartbeat stays disarmed until the next confirm.
    dispatchFrame('doc_subscribed', { ok: true })
    bridge().resubscribe.mockClear()
    agentSocket.open()
    const reconnectResubscribes = bridge().resubscribe.mock.calls.length
    vi.advanceTimersByTime(STALE_AFTER_MS * 2)
    expect(bridge().resubscribe.mock.calls.length).toBe(reconnectResubscribes)
    unmount()
  })

  it('retries a subscribe the bridge sent but nobody acknowledged', () => {
    vi.useFakeTimers()
    const { unmount } = mountFollower('wf-1')
    dispatchFrame('doc_subscribe_sent', { workflowId: 'wf-1' })

    vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS - 1)
    expect(bridge().resubscribe).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(bridge().resubscribe).toHaveBeenCalledTimes(1)
    unmount()
  })

  it('unmounting before the ack timeout leaves the retry unsent', () => {
    vi.useFakeTimers()
    const { unmount } = mountFollower('wf-1')
    dispatchFrame('doc_subscribe_sent', { workflowId: 'wf-1' })

    unmount()
    vi.advanceTimersByTime(3 * SUBSCRIBE_ACK_TIMEOUT_MS)

    expect(bridge().resubscribe).not.toHaveBeenCalled()
  })

  it('a reconnect mid-budget gives the silent subscribe a fresh budget', () => {
    vi.useFakeTimers()
    const { unmount } = mountFollower('wf-1')
    dispatchFrame('doc_subscribe_sent', { workflowId: 'wf-1' })
    vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)
    dispatchFrame('doc_subscribe_sent', { workflowId: 'wf-1' })
    vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)
    expect(bridge().resubscribe).toHaveBeenCalledTimes(2)

    agentSocket.open()
    expect(bridge().reconnect).toHaveBeenCalledOnce()
    dispatchFrame('doc_subscribe_sent', { workflowId: 'wf-1' })
    vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)

    expect(bridge().resubscribe).toHaveBeenCalledTimes(3)
    unmount()
  })

  it('surfaces a new permanent refusal after the same target reactivates', async () => {
    const onSyncError = vi.fn()
    const { unmount, status, isTargetActive } = mountFollower(
      'wf-1',
      true,
      () => null,
      { onSyncError },
    )
    const refuse = () => {
      dispatchFrame('doc_subscribe_sent', { workflowId: 'wf-1' })
      dispatchFrame('doc_subscribed', {
        ok: false,
        code: 'schema_version_mismatch',
      })
    }

    refuse()
    expect(status().terminal).toBe('refused')
    expect(onSyncError).toHaveBeenCalledTimes(1)
    isTargetActive.value = false
    await nextTick()
    isTargetActive.value = true
    await nextTick()

    refuse()
    expect(status().terminal).toBe('refused')
    expect(onSyncError).toHaveBeenCalledTimes(2)
    unmount()
  })

  it('ignores a retryable refusal after a newer subscribe confirmed', () => {
    vi.useFakeTimers()
    const { unmount, status } = mountFollower('wf-1')
    dispatchFrame('doc_subscribed', { ok: true })
    dispatchFrame('doc_subscribed', { ok: false, code: 'overloaded' })

    expect(status().connected).toBe(true)
    vi.advanceTimersByTime(500)
    expect(bridge().resubscribe).not.toHaveBeenCalled()
    unmount()
  })

  it.for([
    {
      lineage: 'unchanged',
      whileInactive: () => {},
      expectedDetails: { context: { since_confirm_s: expect.any(Number) } },
    },
    {
      lineage: 'reset',
      whileInactive: () =>
        dispatchFrame('doc_reset', { workflowId: 'wf-1', seq: 43 }),
      expectedDetails: {},
    },
  ])(
    'reports prior confirmation after reactivation only for the same lineage ($lineage)',
    async ({ whileInactive, expectedDetails }) => {
      vi.useFakeTimers()
      const { unmount, status, isTargetActive } = mountFollower('wf-1')
      dispatchFrame('doc_subscribed', { ok: true })
      vi.advanceTimersByTime(1000)
      isTargetActive.value = false
      await nextTick()
      whileInactive()
      isTargetActive.value = true
      await nextTick()
      const spendSilentBudget = (): void => {
        dispatchFrame('doc_subscribe_sent', { workflowId: 'wf-1' })
        vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)
        dispatchFrame('doc_subscribe_sent', { workflowId: 'wf-1' })
        vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)
        dispatchFrame('doc_subscribe_sent', { workflowId: 'wf-1' })
      }
      spendSilentBudget()
      vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)
      expect(agentSocket.reconnect).toHaveBeenCalledOnce()
      agentSocket.open()
      bridge().reconnect.mockClear()
      bridge().resubscribe.mockClear()
      spendSilentBudget()
      expect(status().connected).toBe(false)
      expect(telemetryState.reportError).not.toHaveBeenCalled()

      vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)

      expect(status().connected).toBe(false)
      expect(bridge().resubscribe).toHaveBeenCalledTimes(2)
      expect(telemetryState.reportError).toHaveBeenCalledExactlyOnceWith(
        expect.any(Error),
        {
          surface: 'agent',
          errorType: 'failure_confirming_agent_doc_subscribe',
          level: 'warning',
          tags: {
            feature_area: 'agent',
            operation: 'sync',
            outcome: 'gave_up',
          },
          ...expectedDetails,
        },
      )
      bridge().reconcile.mockClear()
      dispatchFrame('doc_subscribed', { ok: false })
      vi.advanceTimersByTime(30_000)
      expect(bridge().resubscribe).toHaveBeenCalledTimes(2)
      agentSocket.open()
      expect(bridge().reconnect).toHaveBeenCalledOnce()
      dispatchFrame('doc_subscribe_sent', { workflowId: 'wf-1' })
      vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS)
      expect(bridge().resubscribe).toHaveBeenCalledTimes(3)
      unmount()
    },
  )

  function transportFailingToStop(
    failure: unknown,
  ): AgentCrdtFollowerOptions['transport'] {
    return {
      ...agentSocket.transport,
      onSocketStatus: () => () => {
        throw failure
      },
    }
  }

  it('tears down totally on unmount, reporting every cleanup failure instead of throwing', () => {
    const hookErrors: unknown[] = []
    const listenerFailure = new Error('listener removal failed')
    const clientFailure = new Error('client destroy failed')
    const transport = transportFailingToStop(listenerFailure)
    const workflowId = ref<string | null>('wf-1')
    const host = defineComponent({
      setup() {
        useAgentCrdtFollower(workflowId, { transport })
        return () => null
      },
    })
    const { unmount } = render(host, {
      global: {
        config: {
          errorHandler: (error: unknown) => {
            hookErrors.push(error)
          },
        },
      },
    })
    clientState.destroy.mockImplementation(() => {
      throw clientFailure
    })

    unmount()

    expect(hookErrors).toEqual([])
    expect(reportedTeardownErrors()).toStrictEqual([
      listenerFailure,
      clientFailure,
    ])
    expect(projectionState.destroy).toHaveBeenCalled()
    expect(bridge().destroy).toHaveBeenCalled()
    expect(clientState.destroy).toHaveBeenCalled()
  })

  it('reports cleanup failures that throw a nullish value', () => {
    const { unmount } = mountFollower(
      'wf-1',
      true,
      () => null,
      {},
      {
        transport: transportFailingToStop(null),
      },
    )
    clientState.destroy.mockImplementation(() => {
      throw undefined
    })

    unmount()

    expect(reportedTeardownErrors()).toStrictEqual([null, undefined])
    expect(clientState.destroy).toHaveBeenCalled()
  })

  describe('stale-schema reseed on subscribe', () => {
    const canvas = {
      last_node_id: 1,
      nodes: [{ id: 1, type: 'CheckpointLoaderSimple' }],
      links: [],
    }
    const staleRefusal = {
      workflowId: 'wf-1',
      ok: false,
      code: 'stale_schema_reseed_required',
      expectedSeq: 7,
    }

    function mountWithCanvas(
      canvasFor: (workflowId: string) => Record<string, unknown> | null = () =>
        canvas,
    ) {
      return mountFollower('wf-1', true, () => null, {}, { canvasFor })
    }

    function refuseAsStale(frame: Record<string, unknown> = staleRefusal) {
      bridge().canReseed.mockReturnValue(true)
      dispatchFrame('doc_subscribed', frame)
    }

    it('answers the refusal once with the canvas the tab shows, under the subscribe ack timeout', () => {
      vi.useFakeTimers()
      const { unmount } = mountWithCanvas((id) =>
        id === 'wf-1' ? canvas : null,
      )

      refuseAsStale()

      expect(bridge().reseed).toHaveBeenCalledExactlyOnceWith('wf-1', canvas)
      vi.advanceTimersByTime(SUBSCRIBE_ACK_TIMEOUT_MS - 1)
      expect(bridge().resubscribe).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(bridge().resubscribe).toHaveBeenCalledTimes(1)
      unmount()
    })

    it.for<
      [
        string,
        {
          canReseed: boolean
          canvas: Record<string, unknown> | null
          reseedLeaves: boolean
        },
      ]
    >([
      [
        'there is no refusal token',
        { canReseed: false, canvas, reseedLeaves: true },
      ],
      [
        'there is no canvas',
        { canReseed: true, canvas: null, reseedLeaves: true },
      ],
      [
        'the canvas is empty',
        {
          canReseed: true,
          canvas: { nodes: [], links: [] },
          reseedLeaves: true,
        },
      ],
      [
        'the reseed cannot leave the socket',
        { canReseed: true, canvas, reseedLeaves: false },
      ],
    ])('falls back to the refused-subscribe backoff when %s', ([, row]) => {
      vi.useFakeTimers()
      const { unmount } = mountWithCanvas(() => row.canvas)
      bridge().canReseed.mockReturnValue(row.canReseed)
      bridge().reseed.mockReturnValue(row.reseedLeaves)

      dispatchFrame('doc_subscribed', staleRefusal)

      vi.advanceTimersByTime(500)
      expect(bridge().resubscribe).toHaveBeenCalledTimes(1)
      unmount()
    })

    it('does not reseed for a non-stale refusal', () => {
      const { unmount } = mountWithCanvas()

      dispatchFrame('doc_subscribed', {
        workflowId: 'wf-1',
        ok: false,
        code: 'schema_version_mismatch',
      })

      expect(bridge().reseed).not.toHaveBeenCalled()
      unmount()
    })

    it('stops probing a document whose reseed was refused, quietly', () => {
      vi.useFakeTimers()
      telemetryState.reportError.mockClear()
      const { unmount } = mountWithCanvas()

      refuseAsStale()
      dispatchFrame('doc_reseed_result', {
        workflowId: 'wf-1',
        ok: false,
        code: 'stale_schema_reseed_refused',
      })
      vi.advanceTimersByTime(10 * 60_000)

      expect(bridge().resubscribe).not.toHaveBeenCalled()
      expect(bridge().reconcile).not.toHaveBeenCalled()
      expect(telemetryState.reportError).not.toHaveBeenCalled()
      unmount()
    })

    it('backs off and resubscribes after a transient reseed failure', () => {
      vi.useFakeTimers()
      const { unmount } = mountWithCanvas()

      refuseAsStale()
      dispatchFrame('doc_reseed_result', {
        workflowId: 'wf-1',
        ok: false,
        code: 'unavailable',
      })
      vi.advanceTimersByTime(500)

      expect(bridge().resubscribe).toHaveBeenCalledTimes(1)
      unmount()
    })

    it('keeps the draft seed withheld while a reseed is in flight, and releases it once the reseed is refused for good', () => {
      vi.useFakeTimers()
      const { unmount, status } = mountWithCanvas()

      refuseAsStale()
      expect(status().terminal).toBeNull()

      dispatchFrame('doc_reseed_result', {
        workflowId: 'wf-1',
        ok: false,
        code: 'stale_schema_reseed_refused',
      })
      expect(status().terminal).toBe('refused')
      unmount()
    })

    it('keeps a stale canvas withheld while a reseed is in flight', () => {
      const { unmount, status } = mountWithCanvas()
      dispatchFrame('doc_subscribed', {
        ok: true,
        workflow_id: 'wf-1',
        seq: 1,
      })
      agentSocket.drop()
      agentSocket.open()

      refuseAsStale()

      expect(status().canvasMayBeStale).toBe(true)
      unmount()
    })

    it('a reconnect on the agent socket clears a refused reseed and lets the new session reseed once', () => {
      vi.useFakeTimers()
      const { unmount, status } = mountWithCanvas()
      refuseAsStale()
      dispatchFrame('doc_reseed_result', {
        workflowId: 'wf-1',
        ok: false,
        code: 'stale_schema_reseed_refused',
      })
      expect(status().terminal).toBe('refused')

      agentSocket.open()

      expect(bridge().reconnect).toHaveBeenCalledOnce()
      expect(status().terminal).toBeNull()
      refuseAsStale()
      expect(bridge().reseed).toHaveBeenCalledTimes(2)
      expect(status().terminal).toBeNull()
      unmount()
    })

    it('a retarget allows one reseed for the new binding', () => {
      vi.useFakeTimers()
      const { unmount, workflowId } = mountWithCanvas()

      refuseAsStale()
      workflowId.value = 'wf-2'
      return nextTick().then(() => {
        refuseAsStale({ ...staleRefusal, workflowId: 'wf-2' })
        expect(bridge().reseed).toHaveBeenCalledTimes(2)
        expect(bridge().reseed).toHaveBeenLastCalledWith('wf-2', canvas)
        unmount()
      })
    })
  })
})
