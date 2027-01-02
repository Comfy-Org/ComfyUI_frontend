import {
  observedDocCounter,
  SCHEMA_VERSION,
  SchemaVersionError,
} from '@comfyorg/comfy-multi-player'
import type { Op } from '@comfyorg/comfy-multi-player'
import { parseNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import type { AgentGraphProjectionStage } from '@comfyorg/telemetry/types'
import {
  computed,
  effectScope,
  onScopeDispose,
  readonly,
  ref,
  shallowRef,
  watch,
  watchEffect,
} from 'vue'
import type { EffectScope, Ref, ShallowRef } from 'vue'

import { assert } from '@/base/assert'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { reportAgentSocketCredentialRefused } from '@/platform/auth/agentAuth'
import { createUuidv4 } from '@/utils/uuid'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import { createAdmittedLineages } from './admittedLineages'
import { AgentCrdtDocLifecycle } from './agentCrdtDocLifecycle'
import type { SubscribeGiveUpReason } from './agentCrdtDocLifecycle'
import { AgentCrdtProjection } from './agentCrdtProjection'
import type {
  DocNodeDelta,
  FrameOutcome,
  RetryOutcome,
} from './agentCrdtProjection'
import type {
  AgentCanvasStaleCause,
  AgentCrdtOutcomeCounters,
  AgentCrdtTerminalState,
  AgentCrdtStatus,
} from './agentCrdtStatus'
import { createLoggedTransport } from './agentCrdtTransport'
import type { AgentDocFrameTransport } from './agentDocFrameTransport'
import {
  docAddsInteriorThroughHost,
  docFeedsInteriorInputFromIo,
  docRoutesInteriorThroughHost,
  readInteriorInputNames,
  readDocPromotedWidgets,
  readSubgraphDefinitionIds,
} from './agentSubgraphDefinitions'
import type { InteriorNodeRoute } from './agentSubgraphDefinitions'
import { recordDevEvent } from './crdtLog'
import type { CrdtDebugSnapshot } from './crdtSnapshot'
import { readCrdtSnapshot } from './crdtSnapshot'
import { DocFrameClient } from './docFrameClient'
import type {
  CatalogRefusalDetail,
  RetryableDocSubscribeRefusalTelemetryCode,
} from './docFrameCodes'
import {
  RESEED_CONFLICT,
  SOCKET_CREDENTIAL_REFUSED,
  isPermanentSubscribeRefusalCode,
  isRetryableReseedCode,
} from './docFrameCodes'
import type { InteriorNodeAddress, DeferredLinkInput } from './docOpMinter'
import { createFollowerSessionRegistry } from './followerSessionRegistry'
import type {
  FollowerSessionLease,
  FollowerSessionRegistry,
} from './followerSessionRegistry'
import type { GraphOperation } from './graphOperations'
import {
  forgetAllHeldHumanOps,
  forgetHeldHumanOpsRecorder,
  peekHeldHumanOpsAtLoad,
  recordHeldHumanOps,
  takeHeldHumanOpsAtLoad,
} from './heldHumanOps'
import type { HeldHumanOps } from './heldHumanOps'
import type { ClassifiedDocUpdate } from './layoutFollowerBridge'
import { LayoutFollowerBridge, isLiveAgentUpdate } from './layoutFollowerBridge'
import { STALE_AFTER_MS, SUBSCRIBE_CATCHUP_GRACE_MS } from './lifecycleTiming'
import type { LiveGraphApplierDeps } from './liveGraphApplier'
import {
  readDocGrowId,
  readDocLink,
  readDocSlotNames,
  readDocWidgetValue,
  REFUSED_NODE_DELETE,
} from './liveGraphApplier'
import { createOpCoalescer } from './opCoalescer'
import { admittedWire, createOpSender } from './opSender'
import type { OpSender, BatchOutcome, OpsResultView } from './opSender'
import {
  addressedLinkInputs,
  grownInputKey,
  linkInputKey,
} from './rejectedOpChanges'
import type { OwnsLinkInput } from './rejectedOpChanges'
import { createRejectedOpNotifier } from './rejectedOpNotice'
import type { LostEdits } from './rejectedOpNotice'
import { createUnechoedInteriorAdds } from './unechoedInteriorAdds'
import {
  markDocumentCaughtUp,
  markDocumentUnfollowed,
} from './unfollowedDocuments'
import {
  forgetUnsyncedAtLoad,
  hasBlockingUnsyncedHumanOps,
  recordUnsyncedHumanOps,
  releaseUnsyncedHumanOpsRecorder,
} from './unsyncedHumanOps'
import {
  createWaitingEditTracker,
  WAITING_EDIT_THRESHOLD_MS,
} from './waitingEditTracker'

export { STALE_AFTER_MS, SUBSCRIBE_CATCHUP_GRACE_MS }

interface ProjectionFrameId {
  opIds?: readonly string[]
  seq: number
  isLive?: boolean
}

type SyncStaleCause = Exclude<AgentCanvasStaleCause, 'projection_failed' | null>

const NOTHING_APPLIED: FrameOutcome = {
  applied: false,
  nodes: { added: [], removed: [] },
}

function isAgentFrame(actor: string | undefined): boolean {
  return actor === undefined || actor.startsWith('agent:')
}

function projectionAppliedCleanly(outcome: FrameOutcome): boolean {
  return outcome.applied && outcome.failureCount === 0
}

type FailureEntry = [string, number]

function hasFailures([, count]: FailureEntry) {
  return count > 0
}

function compareFailureKinds([a]: FailureEntry, [b]: FailureEntry) {
  return a.localeCompare(b)
}

function formatFailureEntry([kind, count]: FailureEntry) {
  return `${kind}:${count}`
}

function formatFailureKinds(
  kinds: Readonly<Record<string, number>>,
): string | undefined {
  const entries = Object.entries(kinds).filter(hasFailures)
  if (entries.length === 0) return undefined
  return entries.sort(compareFailureKinds).map(formatFailureEntry).join(',')
}

function reportAgentProjection(
  frame: ProjectionFrameId,
  stage: AgentGraphProjectionStage,
  outcome: FrameOutcome,
): void {
  const opIds = frame.opIds?.filter((id) => id.length > 0) ?? []
  const addedCount = outcome.nodes.added.length
  const removedCount = outcome.nodes.removed.length
  let applyFailureCount: number
  let failureKinds: string | undefined
  switch (outcome.applied) {
    case false:
      applyFailureCount = 0
      break
    case true:
      applyFailureCount = outcome.failureCount
      if (!outcome.hadChanges && applyFailureCount === 0) return
      failureKinds = formatFailureKinds(outcome.failureKinds)
      break
  }
  useTelemetry()?.trackAgentGraphProjection({
    op_id: opIds[0] ?? null,
    op_count: opIds.length,
    sequence: frame.seq,
    stage,
    added_count: addedCount,
    removed_count: removedCount,
    apply_failure_count: applyFailureCount,
    ...(failureKinds === undefined
      ? {}
      : { apply_failure_kinds: failureKinds }),
  })
}

function liveAddedNodeIds(
  added: readonly string[],
  graph: LGraph | null,
): NodeId[] {
  if (!graph) return []
  return added.flatMap((id) => {
    const nodeId = parseNodeId(id)
    return nodeId && graph.getNodeById(nodeId) ? [nodeId] : []
  })
}

function emitPendingMaterializations(
  workflowId: string,
  actor: string | undefined,
  available: ReadonlySet<NodeId>,
  pending: Set<NodeId>,
  events: AgentCrdtFollowerEvents,
): void {
  const nodeIds = [...pending].filter((id) => available.has(id))
  for (const nodeId of nodeIds) pending.delete(nodeId)
  if (nodeIds.length === 0) return
  events.onMaterialized?.({ workflowId, actor, nodeIds })
}

interface SubscribeRefusalOutcome {
  shouldNotify: boolean
  message?: string
  code?: string
  catalog?: CatalogRefusalDetail
}

function catalogRefusalOf(
  detail: CatalogRefusalDetail | null,
): CatalogRefusalDetail | undefined {
  const refusedClasses = detail?.refusedClasses
  const refusedTotal = detail?.refusedTotal
  if (refusedClasses === undefined && refusedTotal === undefined)
    return undefined
  return {
    ...(refusedClasses !== undefined && { refusedClasses }),
    ...(refusedTotal !== undefined && { refusedTotal }),
  }
}

// PM-1604 / BE-11437: a subscribe refusal carries a `code` that is either
// retryable (the lifecycle keeps retrying on its own) or one of
// `PERMANENT_SUBSCRIBE_REFUSAL_CODES`, which the lifecycle won't recover
// from by itself — surface those to the person via `onSyncError`, except
// `unsupported`, which the lifecycle already declines to notify (a
// deployment with the doc surface off shouldn't toast every user). The
// caller notifies only after its own held-ops cleanup, matching
// `onDocReset`'s cleanup-before-notify order, so a throw from consumer code
// reaching into the toast store can't strand an in-flight op batch. `code`
// rides along so the presentation layer can pick accurate copy instead of
// collapsing every permanent code to the same message.
function handleSubscribeRefusal(
  detail: ({ code?: unknown; message?: unknown } & CatalogRefusalDetail) | null,
  lifecycle: AgentCrdtDocLifecycle,
): SubscribeRefusalOutcome {
  const code = typeof detail?.code === 'string' ? detail.code : undefined
  const catalog =
    code === 'catalog_mismatch' ? catalogRefusalOf(detail) : undefined
  const shouldNotify = lifecycle.onSubscribeRefused(code, catalog)
  return {
    shouldNotify,
    message: typeof detail?.message === 'string' ? detail.message : undefined,
    code,
    ...(catalog && { catalog }),
  }
}

function notifyAgentMaterialization(
  update: ClassifiedDocUpdate,
  nodes: DocNodeDelta,
  materialized: readonly NodeId[],
  graph: LGraph | null,
  pendingLiveNodeIds: Set<NodeId>,
  events: AgentCrdtFollowerEvents,
): void {
  for (const id of nodes.removed) {
    const nodeId = parseNodeId(id)
    if (nodeId) pendingLiveNodeIds.delete(nodeId)
  }
  const liveAgentUpdate = isLiveAgentUpdate(update)
  if (liveAgentUpdate) {
    for (const nodeId of materialized) pendingLiveNodeIds.add(nodeId)
    for (const id of nodes.added) {
      const nodeId = parseNodeId(id)
      if (nodeId) pendingLiveNodeIds.add(nodeId)
    }
  }
  const available = new Set([
    ...materialized,
    ...liveAddedNodeIds(nodes.added, graph),
  ])
  emitPendingMaterializations(
    update.workflowId,
    liveAgentUpdate ? update.actor : undefined,
    available,
    pendingLiveNodeIds,
    events,
  )
}

function hasNodes(
  canvas: Record<string, unknown> | null,
): canvas is Record<string, unknown> {
  return Array.isArray(canvas?.nodes) && canvas.nodes.length > 0
}

type OpsResultDropReason = 'inactive_target' | 'workflow_mismatch'

function opsResultDropReason(
  active: boolean,
  workflowId: unknown,
  subscribedWorkflowId: string | null,
): OpsResultDropReason | null {
  if (!active) return 'inactive_target'
  return workflowId === subscribedWorkflowId ? null : 'workflow_mismatch'
}

interface AgentCrdtFollowerEvents {
  onAppliedUpdate?: (event: {
    workflowId: string
    opIds: readonly string[]
    isLive: boolean
  }) => void
  onMaterialized?: (event: {
    workflowId: string
    actor: string | undefined
    nodeIds: readonly NodeId[]
  }) => void
  onReset?: (workflowId: string) => void
  onLineageConfirmed?: (event: {
    workflowId: string
    lineageSeq: number
  }) => void
  /**
   * PM-1604 / BE-11437: the doc-host classified a resync refusal as
   * permanent (one of `PERMANENT_SUBSCRIBE_REFUSAL_CODES`) — the lifecycle
   * has already stopped retrying it, so this is the one chance to tell the
   * person their canvas is out of sync instead of leaving them to notice a
   * channel that silently stopped updating. Not fired for `unsupported`
   * (the doc surface is off for this deployment; every user hits it, so it
   * latches silently) or for a refusal that repeats on reconnect for a
   * workflow already notified. `code` is the doc-host's permanent refusal
   * code (e.g. `schema_version_mismatch`, `catalog_mismatch`) so the
   * presentation layer can choose accurate localized copy instead of a
   * single message for every permanent reason.
   */
  onSyncError?: (
    message?: string,
    code?: string,
    catalog?: CatalogRefusalDetail,
  ) => void
  onSyncGaveUp?: (event: {
    reason: Extract<SubscribeGiveUpReason, 'retry_exhausted' | 'timeout'>
    refusalCode?: RetryableDocSubscribeRefusalTelemetryCode
  }) => void
}

function notifyAppliedUpdate(
  update: ClassifiedDocUpdate,
  outcome: FrameOutcome,
  events: AgentCrdtFollowerEvents,
): void {
  if (!outcome.applied || outcome.failureCount > 0) return
  events.onAppliedUpdate?.({
    workflowId: update.workflowId,
    opIds: update.opIds ?? [],
    isLive: !update.catchUp,
  })
}

function notifyLineageConfirmed(
  detail: { workflowId?: string; lineageSeq?: number },
  events: AgentCrdtFollowerEvents,
): void {
  if (detail.workflowId === undefined || detail.lineageSeq === undefined) return
  events.onLineageConfirmed?.({
    workflowId: detail.workflowId,
    lineageSeq: detail.lineageSeq,
  })
}

// Nothing is re-thrown: an error escaping onBeforeUnmount reaches Vue's
// logError, which re-throws in dev/test builds (this app registers no
// app.config.errorHandler) and aborts the rest of unmountComponent - leaving
// this composable's watch alive to rebind against destroyed objects.
function runFollowerTeardown(cleanups: readonly (() => void)[]): void {
  for (const cleanup of cleanups) {
    try {
      cleanup()
    } catch (error) {
      reportError(error, {
        surface: 'agent',
        errorType: 'failure_tearing_down_agent_crdt_follower',
      })
    }
  }
}

type AgentCrdtApplierDeps = Omit<
  LiveGraphApplierDeps,
  'getGraph' | 'holdsLocalWrite'
>

export interface AgentCrdtFollowerOptions {
  transport: AgentDocFrameTransport
  diagnosticsEnabled?: () => boolean
  userId?: () => string | null
  /** Whether the current authenticated actor may mint and send operations. */
  identityReady?: () => boolean
  isTargetActive?: Ref<boolean>
  /**
   * Live graph the document is applied to. Reactive reads inside the getter
   * are tracked, so a `null` → graph flip syncs the graph from the document
   * without waiting for the next remote frame.
   */
  getGraph?: () => LGraph | null
  /** Whether a configured root graph still belongs to the followed workflow. */
  configuredGraphMatchesTarget?: (graph: LGraph) => boolean
  events?: AgentCrdtFollowerEvents
  applierDeps?: AgentCrdtApplierDeps
  canvasFor?: (workflowId: string) => Record<string, unknown> | null
  knownLineageFor?: (workflowId: string) => number | null
}

export type AgentFollowerSession = ReturnType<typeof startAgentCrdtFollower>

type AgentFollowerConsumer = Required<
  Omit<AgentCrdtFollowerOptions, 'isTargetActive'>
> & {
  isTargetActive: Ref<boolean>
  workflowId: Ref<string | null>
}

interface AgentFollowerSessionOwner {
  readonly transport: AgentDocFrameTransport
  readonly consumer: ReturnType<typeof shallowRef<AgentFollowerConsumer | null>>
  readonly documentId: Ref<string | null>
  readonly registry: FollowerSessionRegistry<AgentFollowerSession>
  readonly binding: { boundBy: AgentFollowerConsumer | null }
  pageScope: EffectScope | null
  pageLease: FollowerSessionLease<AgentFollowerSession> | null
  pageLeaseDocumentId: string | null
  readonly pageSession: ShallowRef<AgentFollowerSession | null>
  detachedConsumerSession: AgentFollowerSession | null
}

const NOT_A_DOCUMENT_HOLDER = null
const HELD_WORKFLOW_LIMIT_MS = 5 * 60_000
const NO_WAITING_EDITS: ReadonlySet<string> = new Set()

const owners = new WeakMap<AgentDocFrameTransport, AgentFollowerSessionOwner>()
const liveOwners = new Set<AgentFollowerSessionOwner>()

function createOwner(
  transport: AgentDocFrameTransport,
): AgentFollowerSessionOwner {
  const consumer = shallowRef<AgentFollowerConsumer | null>(null)
  const documentId = ref<string | null>(null)
  const binding: { boundBy: AgentFollowerConsumer | null } = { boundBy: null }
  const registry = createFollowerSessionRegistry<AgentFollowerSession>(() => {
    const creator = consumer.value
    assert(
      creator !== null,
      'minted a follower session with no consumer installed — a session is created on a consumer claim and reads its inputs through the live consumer, see docs/adr/CRDT-FOLLOWER-the-workflow-document-owns-the-follower-session.md Decision 2',
    )
    binding.boundBy = creator
    documentId.value = creator.workflowId.value
    const scope = effectScope(true)
    const session = scope.run(() => {
      watchEffect(
        () => {
          const active = consumer.value
          const next = active?.workflowId.value ?? null
          if (next !== null) {
            binding.boundBy = active
            documentId.value = next
            return
          }
          if (active === binding.boundBy) documentId.value = null
        },
        { flush: 'sync' },
      )
      const inputsCapturedFromTheFirstConsumer = {
        transport,
        applierDeps: creator.applierDeps,
      }
      const inputsReadFromTheLiveConsumer: Omit<
        Required<AgentCrdtFollowerOptions>,
        'transport' | 'applierDeps'
      > = {
        isTargetActive: computed(
          () =>
            (consumer.value?.isTargetActive.value ?? false) &&
            (consumer.value?.identityReady() ?? true),
        ),
        identityReady: () => consumer.value?.identityReady() ?? true,
        userId: () => consumer.value?.userId() ?? null,
        getGraph: () => consumer.value?.getGraph() ?? null,
        configuredGraphMatchesTarget: (graph) =>
          consumer.value?.configuredGraphMatchesTarget(graph) ?? false,
        diagnosticsEnabled: () => consumer.value?.diagnosticsEnabled() ?? false,
        canvasFor: (id) => consumer.value?.canvasFor(id) ?? null,
        knownLineageFor: (id) => consumer.value?.knownLineageFor(id) ?? null,
        events: {
          onAppliedUpdate: (event) =>
            consumer.value?.events.onAppliedUpdate?.(event),
          onMaterialized: (event) =>
            consumer.value?.events.onMaterialized?.(event),
          onReset: (id) => consumer.value?.events.onReset?.(id),
          onLineageConfirmed: (event) =>
            consumer.value?.events.onLineageConfirmed?.(event),
          onSyncError: (...args) =>
            consumer.value?.events.onSyncError?.(...args),
          onSyncGaveUp: (event) => consumer.value?.events.onSyncGaveUp?.(event),
        },
      }
      return startAgentCrdtFollower(documentId, {
        ...inputsCapturedFromTheFirstConsumer,
        ...inputsReadFromTheLiveConsumer,
      })
    })
    assert(
      session !== undefined,
      'the follower session scope was stopped before it built the seam — see docs/adr/CRDT-FOLLOWER-the-workflow-document-owns-the-follower-session.md Stage 1b',
    )
    return { session, dispose: () => scope.stop() }
  })
  return {
    transport,
    consumer,
    documentId,
    registry,
    binding,
    pageScope: null,
    pageLease: null,
    pageLeaseDocumentId: null,
    pageSession: shallowRef<AgentFollowerSession | null>(null),
    detachedConsumerSession: null,
  }
}

function ownerFor(
  transport: AgentDocFrameTransport,
): AgentFollowerSessionOwner {
  const existing = owners.get(transport)
  if (existing !== undefined) return existing
  const owner = createOwner(transport)
  owners.set(transport, owner)
  liveOwners.add(owner)
  return owner
}

function claimCurrentDocumentForPage(owner: AgentFollowerSessionOwner): void {
  const documentId = owner.documentId.value
  if (documentId === null || documentId === owner.pageLeaseDocumentId) return
  const claim = owner.registry.acquire(documentId)
  if (claim === null) return
  const leaseForThePreviousDocument = owner.pageLease
  owner.pageLease = claim
  owner.pageLeaseDocumentId = documentId
  owner.pageSession.value = claim.session
  leaseForThePreviousDocument?.release()
}

function releasePageClaim(owner: AgentFollowerSessionOwner): void {
  const lease = owner.pageLease
  owner.pageSession.value = null
  owner.pageLease = null
  owner.pageLeaseDocumentId = null
  lease?.release()
}

function trackGateEdgeSynchronously(
  owner: AgentFollowerSessionOwner,
  productGate: { readonly enabled: boolean },
): void {
  watch(
    () => productGate.enabled,
    (enabled) => {
      if (!enabled) {
        releasePageClaim(owner)
        return
      }
      claimCurrentDocumentForPage(owner)
    },
    { immediate: true, flush: 'sync' },
  )
}

function trackDocumentEdgeAfterSessionCreationReturns(
  owner: AgentFollowerSessionOwner,
  productGate: { readonly enabled: boolean },
): void {
  watch(owner.documentId, () => {
    if (!productGate.enabled) return
    claimCurrentDocumentForPage(owner)
  })
}

/**
 * Hold the follower session for the page. Never release it on panel teardown.
 */
export function retainAgentFollowerSessionsForPage(
  transport: AgentDocFrameTransport,
): void {
  const owner = ownerFor(transport)
  if (owner.pageScope !== null) return
  const productGate = useAgentPanelStore()
  const scope = effectScope(true)
  owner.pageScope = scope
  scope.run(() => {
    trackGateEdgeSynchronously(owner, productGate)
    trackDocumentEdgeAfterSessionCreationReturns(owner, productGate)
  })
}

/** Drop every page claim and dispose the sessions. Page teardown and tests. */
export function destroyAgentFollowerSessions(): void {
  for (const owner of liveOwners) {
    owner.pageLease = null
    owner.pageLeaseDocumentId = null
    owner.pageSession.value = null
    owner.detachedConsumerSession = null
    owner.pageScope?.stop()
    owner.pageScope = null
    owner.registry.destroy()
    owner.consumer.value = null
    owner.binding.boundBy = null
    owner.documentId.value = null
    owners.delete(owner.transport)
  }
  liveOwners.clear()
}

export function retainedAgentFollowerSessionRef(
  transport: AgentDocFrameTransport,
): Readonly<ShallowRef<AgentFollowerSession | null>> {
  return ownerFor(transport).pageSession
}

interface ReconcileConfiguredGraphOptions {
  graph: LGraph
  restoreHistory: boolean
}

export function reconcileRetainedAgentFollowerGraphs({
  graph,
  restoreHistory,
}: ReconcileConfiguredGraphOptions): void {
  for (const owner of liveOwners)
    owner.pageSession.value?.reconcileGraphAfterConfigure({
      graph,
      restoreHistory,
    })
}

/** Document ids a follower session is currently held for, across owners. */
export function heldAgentFollowerDocumentIds(): readonly string[] {
  return [...liveOwners].flatMap((owner) => [
    ...owner.registry.heldDocumentIds(),
  ])
}

export function useAgentCrdtFollower(
  workflowId: Ref<string | null>,
  {
    transport,
    diagnosticsEnabled,
    userId = () => null,
    identityReady = () => true,
    isTargetActive = ref(true),
    getGraph = () => null,
    configuredGraphMatchesTarget = () => true,
    events = {},
    applierDeps = {},
    canvasFor = () => null,
    knownLineageFor = () => null,
  }: AgentCrdtFollowerOptions,
) {
  const productGate = useAgentPanelStore()
  const { flags } = useFeatureFlags()
  const follower = shallowRef<AgentFollowerSession>()
  const disabledStatus: AgentCrdtStatus = {
    enabled: false,
    connected: false,
    canvasMayBeStale: false,
    canvasStaleCause: null,
    workflowId: null,
    updatesApplied: 0,
    lastFrameType: null,
    terminal: null,
    outcomes: {
      received: 0,
      applied: 0,
      appliedLive: 0,
      skipped: 0,
      errored: 0,
      gap: 0,
      reset: 0,
      dropped: 0,
    },
  }
  const status = computed(() => follower.value?.status.value ?? disabledStatus)
  const waitingEditWorkflowIds = computed<ReadonlySet<string>>(
    () => follower.value?.waitingEditWorkflowIds.value ?? NO_WAITING_EDITS,
  )

  watch(
    () => productGate.enabled,
    (enabled, _previous, onCleanup) => {
      if (!enabled) return
      const owner = ownerFor(transport)
      owner.consumer.value = {
        workflowId,
        transport,
        userId,
        identityReady,
        isTargetActive,
        getGraph,
        configuredGraphMatchesTarget,
        events,
        applierDeps,
        canvasFor,
        knownLineageFor,
        diagnosticsEnabled:
          diagnosticsEnabled ?? (() => flags.agentCrdtDebugEnabled),
      }
      const lease = owner.registry.acquire(NOT_A_DOCUMENT_HOLDER)
      if (lease === null) return
      onCleanup(() => {
        owner.detachedConsumerSession = follower.value ?? null
        follower.value = undefined
        lease.release()
      })
      follower.value = lease.session
      if (owner.detachedConsumerSession === lease.session)
        lease.session.refreshSubscription()
      owner.detachedConsumerSession = null
    },
    { immediate: true, flush: 'sync' },
  )

  return {
    status: readonly(status),
    waitingEditWorkflowIds,
    debugSnapshot: (): CrdtDebugSnapshot =>
      follower.value?.debugSnapshot() ??
      readCrdtSnapshot(null, {
        status: status.value,
        tabId: null,
        lastSeq: null,
        schemaError: null,
      }),
    appliedDocSequence: (target: string): number | null =>
      follower.value?.appliedDocSequence(target) ?? null,
    enqueueHumanOperations: (operations: GraphOperation[]) =>
      follower.value?.enqueueHumanOperations(operations),
    noteUnboundLocalIntent: (target?: string, reason?: 'dropped' | 'held') =>
      follower.value?.noteUnboundLocalIntent(target, reason),
    noteDroppedEdits: (target: string, input: DeferredLinkInput) =>
      follower.value?.noteDroppedEdits(target, input),
    retrySubscription: () => follower.value?.retrySubscription(),
    docInputNames: (nodeId: NodeId) =>
      follower.value?.docInputNames(nodeId) ?? null,
    docWidgetValue: (nodeId: NodeId, widgetName: string) =>
      follower.value?.docWidgetValue(nodeId, widgetName),
    docPromotedWidgets: (nodeId: NodeId) =>
      follower.value?.docPromotedWidgets(nodeId) ?? null,
    mayWritePromotedHost: (nodeId: NodeId) =>
      follower.value?.mayWritePromotedHost(nodeId) ?? false,
    isPreMintBinding: () => follower.value?.isPreMintBinding() ?? false,
    docHasSubgraphDefinition: (definitionId: string) =>
      follower.value?.docHasSubgraphDefinition(definitionId) ?? false,
    docRoutesInteriorThroughHost: (
      hostId: NodeId,
      definitionId: string,
      interiorNodeId: NodeId | string,
      interiorLinkIds?: readonly (NodeId | string)[],
    ) =>
      follower.value?.docRoutesInteriorThroughHost(
        hostId,
        definitionId,
        interiorNodeId,
        interiorLinkIds,
      ) ?? false,
    docAddsInteriorThroughHost: (address: InteriorNodeAddress) =>
      follower.value?.docAddsInteriorThroughHost(address) ?? false,
    docInteriorDeleteId: (
      hostId: NodeId,
      definitionId: string,
      removed: { id: NodeId | string; node?: LGraphNode },
      interiorLinkIds: readonly (NodeId | string)[],
    ) =>
      follower.value?.docInteriorDeleteId(
        hostId,
        definitionId,
        removed,
        interiorLinkIds,
      ),
    unechoedInteriorAdd: (address: InteriorNodeAddress, take?: boolean) =>
      follower.value?.unechoedInteriorAdd(address, take) ?? false,
    boundDoc: () => follower.value?.boundDoc() ?? null,
    docInteriorInputNames: (address: InteriorNodeAddress) =>
      follower.value?.docInteriorInputNames(address) ?? null,
    docFeedsInteriorInputFromIo: (
      address: InteriorNodeAddress,
      targetSlot: number,
    ) =>
      follower.value?.docFeedsInteriorInputFromIo(address, targetSlot) ?? true,
    notifyWidgetWriteRefused: (nodeId: string | number, widgetName: string) =>
      follower.value?.notifyWidgetWriteRefused(nodeId, widgetName),
    replayHeldLinks: (input: DeferredLinkInput) =>
      follower.value?.replayHeldLinks(input),
    subscriptionSent: () => follower.value?.subscriptionSent() ?? false,
    holdsWorkflow: (workflowId: string) =>
      follower.value?.holdsWorkflow(workflowId) ?? false,
    canResumeHeldWorkflow: (workflowId: string) =>
      follower.value?.canResumeHeldWorkflow(workflowId) ?? false,
  }
}

function startAgentCrdtFollower(
  workflowId: Ref<string | null>,
  {
    transport,
    diagnosticsEnabled,
    userId,
    isTargetActive,
    getGraph,
    configuredGraphMatchesTarget,
    events,
    applierDeps,
    canvasFor,
    knownLineageFor,
  }: Required<AgentCrdtFollowerOptions>,
) {
  const connected = ref(false)
  let catchUpAwaitingProjectionFor: string | null = null
  const syncCanvasMayBeStale = ref(false)
  // The document the last confirmed subscribe followed. Survives the
  // `connected` reset a retarget does first, so a rebind still knows the
  // canvas it leaves behind was live on that document.
  let confirmedWorkflowId: string | null = null
  // Whether the followed document's latest frame came from the agent. Only
  // then can the document keep moving after the tab stops following it; a
  // document a person wrote last holds nothing the tab lacks.
  let agentWroteLast = false
  const projectionFailureFor = ref<string | null>(null)
  const syncStaleCause = ref<SyncStaleCause | null>(null)
  const canvasMayBeStale = computed(
    () => syncCanvasMayBeStale.value || projectionFailureFor.value !== null,
  )
  const canvasStaleCause = computed<AgentCanvasStaleCause>(() =>
    syncCanvasMayBeStale.value
      ? syncStaleCause.value
      : projectionFailureFor.value !== null
        ? 'projection_failed'
        : null,
  )
  const terminal = ref<AgentCrdtTerminalState>(null)
  const updatesApplied = ref(0)
  const lastFrameType = ref<string | null>(null)
  const subscribedWorkflowId = ref<string | null>(null)
  const outcomes = ref<AgentCrdtOutcomeCounters>({
    received: 0,
    applied: 0,
    appliedLive: 0,
    skipped: 0,
    errored: 0,
    gap: 0,
    reset: 0,
    dropped: 0,
  })

  const client = new DocFrameClient(
    createLoggedTransport(transport, diagnosticsEnabled),
  )
  const bridge = new LayoutFollowerBridge(client)
  const lifecycle = new AgentCrdtDocLifecycle(
    () => subscribedWorkflowId.value,
    () => bridge.resubscribe(),
    (reason, report) => {
      connected.value = false
      finishRebind()
      terminal.value = reason
      if (report !== undefined && reason !== 'refused')
        events.onSyncGaveUp?.({ reason, ...report })
    },
    () => transport.reconnect(),
  )
  const tabId = createUuidv4()
  const ownActor = (): string => `human:${userId() ?? 'anonymous'}:${tabId}`
  // Doc node ids whose human delete the host has applied but whose effect
  // frame has not yet removed them from the doc. Kept pending for the
  // reconcile so the result-to-effect window cannot resurrect them.
  const confirmedDeletes = new Set<string>()
  const rejectedOpNotifier = createRejectedOpNotifier((nodeId, workflowId) => {
    const bound = subscribedWorkflowId.value
    if (!isTargetActive.value || (workflowId ?? bound) !== bound)
      return undefined
    const id = parseNodeId(nodeId)
    return (id !== null && getGraph()?.getNodeById(id)) || undefined
  })
  const sentAddsByDoc = new WeakMap<typeof bridge.follower.doc, Set<string>>()
  const unechoedInteriorAdds = createUnechoedInteriorAdds()
  const sentAddsToCurrentDoc = (): Set<string> => {
    const doc = bridge.follower.doc
    const sentAdds = sentAddsByDoc.get(doc) ?? new Set<string>()
    sentAddsByDoc.set(doc, sentAdds)
    return sentAdds
  }
  const projection = new AgentCrdtProjection(getGraph, applierDeps)
  const pendingRejected = new Map<string, Op[]>()

  function markCanvasStale(cause: SyncStaleCause): void {
    syncCanvasMayBeStale.value = true
    syncStaleCause.value = cause
    catchUpAwaitingProjectionFor = null
  }

  function markProjectionStale(workflowId: string): void {
    projectionFailureFor.value = workflowId
  }

  function clearProjectionStaleness(workflowId: string): void {
    if (projection.hasFailedRepair(workflowId)) return
    if (projectionFailureFor.value === workflowId)
      projectionFailureFor.value = null
  }

  function clearSyncStaleness(): void {
    syncCanvasMayBeStale.value = false
    syncStaleCause.value = null
    catchUpAwaitingProjectionFor = null
    if (subscribedWorkflowId.value !== null)
      markDocumentCaughtUp(subscribedWorkflowId.value)
  }

  function followerDocIsBehind(): boolean {
    return (
      bridge.isCatchingUp ||
      (syncCanvasMayBeStale.value && catchUpAwaitingProjectionFor === null)
    )
  }

  function clearCanvasStaleness(): void {
    syncCanvasMayBeStale.value = false
    syncStaleCause.value = null
    projectionFailureFor.value = null
    catchUpAwaitingProjectionFor = null
  }

  function settleCaughtUpCanvas(): void {
    clearCanvasStaleness()
    if (subscribedWorkflowId.value !== null)
      markDocumentCaughtUp(subscribedWorkflowId.value)
  }

  const applyRejectedOps = (
    workflowId: string,
    rejected: readonly Op[],
    seq: number = bridge.lastSequence,
  ): boolean => {
    if (
      bridge.isCatchingUp ||
      !(bridge.isSubscribeBaselineIntegrated || bridge.isPreMintBaseline) ||
      getGraph() === null
    )
      return false
    const projectionOutcome = projection.revertRejected(
      workflowId,
      rejected,
      pendingLinkInputs(workflowId),
      pendingOpsOf(workflowId),
    )
    if (!projectionOutcome.applied) return true
    reportMaterialized(workflowId, projectionOutcome.createdNodeIds)
    reportAgentProjection(
      {
        opIds: rejected.map((op) => op.op_id),
        seq,
      },
      'reverted',
      projectionOutcome,
    )
    return true
  }

  const pendingOpsOf = (workflowId: string): Op[] =>
    (senders.get(workflowId)?.pendingOps() ?? [])
      .filter((group) => group.workflowId === workflowId)
      .flatMap((group) => group.ops)

  // The sender drops accepted edits before the document necessarily echoes them.
  const acceptedInputs = new Map<string, Map<string, number>>()
  const matchesInput = (
    inputs: Set<string>,
    nodeId: string,
    slot: number,
  ): boolean => {
    if (!inputs.size) return false
    if (inputs.has(linkInputKey(nodeId, slot))) return true
    const id = readDocGrowId(bridge.follower.doc, nodeId, slot)
    if (id !== undefined && inputs.has(grownInputKey(nodeId, id, 'grow_id')))
      return true
    const name = readDocSlotNames(bridge.follower.doc, nodeId, 'inputs')?.[slot]
    return name !== undefined && inputs.has(grownInputKey(nodeId, name, 'name'))
  }
  const protectedInputs = (workflowId: string): Set<string> => {
    const inputs = addressedLinkInputs(pendingOpsOf(workflowId))
    for (const [key, seq] of acceptedInputs.get(workflowId) ?? []) {
      if (seq > bridge.lastSequence) inputs.add(key)
    }
    return inputs
  }
  const pendingLinkInputs = (workflowId: string): OwnsLinkInput => {
    const inputs = protectedInputs(workflowId)
    return (nodeId, slot) => matchesInput(inputs, nodeId, slot)
  }

  // Rebuilds only onto the workflow on the canvas, once the document has
  // caught up: definition ids are shared by copies of a workflow.
  const drainLiftedDeletes = (workflowId: string): void => {
    if (
      !isCurrentWorkflow(workflowId) ||
      bridge.isCatchingUp ||
      !(bridge.isSubscribeBaselineIntegrated || bridge.isPreMintBaseline)
    )
      return
    const rebuilt = projection.rebuildLiftedDeletes(
      workflowId,
      bridge.lastSequence,
      pendingOpsOf(workflowId),
    )
    if (!rebuilt) return
    reportMaterialized(workflowId, rebuilt.createdNodeIds)
    if (rebuilt.failureCount > 0) markProjectionStale(workflowId)
  }

  const drainRejectedOps = (workflowId: string): void => {
    drainLiftedDeletes(workflowId)
    const rejected = pendingRejected.get(workflowId)
    if (!rejected) return
    if (applyRejectedOps(workflowId, rejected))
      pendingRejected.delete(workflowId)
  }

  const trackAcknowledgedDeletes = (
    outcome: Extract<BatchOutcome, { state: 'acknowledged' }>,
  ) => {
    const applied = new Set(outcome.result.applied)
    for (const op of outcome.ops) {
      if (op.op === 'delete_node' && applied.has(op.op_id))
        confirmedDeletes.add(String(op.node_id))
    }
    rejectedOpNotifier.notify(outcome.ops, outcome.result)
  }

  const revertRejectedOps = (
    workflowId: string,
    rejected: readonly Op[],
    seq: number | undefined,
  ) => {
    if (
      isTargetActive.value &&
      workflowId === subscribedWorkflowId.value &&
      applyRejectedOps(workflowId, rejected, seq)
    )
      return
    pendingRejected.set(workflowId, [
      ...(pendingRejected.get(workflowId) ?? []),
      ...rejected,
    ])
  }

  const classifyLostEdits = ({
    ops,
    result,
    resent,
  }: Extract<BatchOutcome, { state: 'acknowledged' }>): LostEdits => {
    const dropped = new Set(result.lwwDropped)
    const skipped = new Set(resent ? result.skipped : [])
    return {
      overwritten: ops.filter((op) => dropped.has(op.op_id)),
      unconfirmed: ops.filter(
        (op) => skipped.has(op.op_id) && !dropped.has(op.op_id),
      ),
    }
  }

  const refreshCanonicalDocument = (workflowId: string): void => {
    if (!isTargetActive.value || workflowId !== subscribedWorkflowId.value)
      return
    holdSender(workflowId)
    lifecycle.refresh()
  }

  const compensateAcknowledgedOps = (
    outcome: Extract<BatchOutcome, { state: 'acknowledged' }>,
  ) => {
    const { result } = outcome
    const lost = classifyLostEdits(outcome)
    const anyLost = lost.overwritten.length + lost.unconfirmed.length > 0
    if (anyLost) rejectedOpNotifier.notifyLostEdits(result, lost)
    const lostIds = new Set(
      [...lost.overwritten, ...lost.unconfirmed].map((op) => op.op_id),
    )
    const accepted = new Set([...result.applied, ...result.skipped])
    const reverted = result.ok
      ? [...lost.overwritten, ...lost.unconfirmed]
      : outcome.ops.filter(
          (op) => !accepted.has(op.op_id) || lostIds.has(op.op_id),
        )
    const workflowId = result.workflowId ?? bridge.subscribedWorkflowId
    if (workflowId === null || (result.ok && !anyLost)) return
    revertRejectedOps(workflowId, reverted, result.seq)
    if (anyLost) refreshCanonicalDocument(workflowId)
  }

  const workflowsWithUnsyncedOps = new Set<string>()
  // Grown inputs whose link edits were dropped, per workflow. A workflow
  // stays marked until every one of them is resolved: a later link op on the
  // same input is applied, its node is removed, or the document resets.
  const workflowsWithUnsentIntent = new Map<string, Map<string, string>>()
  const droppedInputKey = (nodeId: string, inputName: string): string =>
    JSON.stringify([nodeId, inputName])
  const linkOpInputKey = (op: Op): string | undefined => {
    if (op.op !== 'connect' && op.op !== 'disconnect') return undefined
    const nodeId = String(op.to_node)
    const inputName =
      op.op === 'connect' && op.grow
        ? op.grow.name
        : typeof op.to_slot === 'number'
          ? readDocSlotNames(bridge.follower.doc, nodeId, 'inputs')?.[
              op.to_slot
            ]
          : undefined
    return inputName === undefined
      ? undefined
      : droppedInputKey(nodeId, inputName)
  }
  const resolveAppliedOp = (dropped: Map<string, string>, op: Op): void => {
    if (op.op === 'delete_node' || op.op === 'clear') {
      const removed = new Set(
        op.op === 'clear' ? op.removed_nodes.map(String) : [String(op.node_id)],
      )
      for (const [key, nodeId] of dropped) {
        if (removed.has(nodeId)) dropped.delete(key)
      }
      return
    }
    const key = linkOpInputKey(op)
    if (key !== undefined) dropped.delete(key)
  }
  const resolveDroppedInputs = (
    outcome: Extract<BatchOutcome, { state: 'acknowledged' }>,
    workflowId: string,
  ): void => {
    const dropped = workflowsWithUnsentIntent.get(workflowId)
    if (!dropped) return
    const applied = new Set(outcome.result.applied)
    const overwritten = new Set(outcome.result.lwwDropped)
    for (const op of outcome.ops) {
      if (!applied.has(op.op_id) || overwritten.has(op.op_id)) continue
      resolveAppliedOp(dropped, op)
    }
    if (dropped.size === 0) workflowsWithUnsentIntent.delete(workflowId)
  }
  // Workflows whose edits left the sender without an acknowledgement: lost
  // outright, or sent without a result. Only a reset, an identity change or a
  // canvas replacement retires them; a later acknowledgement does not.
  const unresolvedEdits = new Map<string, 'dropped' | 'uncertain'>()
  const hasUnresolvedEdits = (workflowId: string): boolean =>
    unresolvedEdits.has(workflowId) || workflowsWithUnsentIntent.has(workflowId)
  let rebindingWorkflowId: string | null = null
  const waitingEdits = createWaitingEditTracker()
  const recordUnsynced = (): void => {
    const pendingWorkflowIds = [...senders].flatMap(([workflowId, sender]) =>
      workflowId !== null && sender.pending() > 0 ? [workflowId] : [],
    )
    const pendingBatchWorkflowIds = [...senders].flatMap(
      ([workflowId, sender]) =>
        workflowId === null ? [] : Array(sender.pending()).fill(workflowId),
    )
    const waitingWorkflowIds = pendingWorkflowIds.filter(
      (id) => id !== rebindingWorkflowId,
    )
    waitingEdits.update([
      ...waitingWorkflowIds,
      ...workflowsWithUnsentIntent.keys(),
      ...unresolvedEdits.keys(),
    ])
    recordUnsyncedHumanOps(
      tabId,
      workflowsWithUnsyncedOps,
      pendingBatchWorkflowIds,
    )
  }
  let rebindTimer: ReturnType<typeof setTimeout> | undefined
  function finishRebind() {
    clearTimeout(rebindTimer)
    rebindingWorkflowId = null
    recordUnsynced()
  }
  // Highest sequence the host acknowledged for this tab's own ops, per
  // document. The canvas already holds those edits; until their echo
  // advances `lastSequence` that far, the sequence understates the canvas.
  const acknowledgedSeqs = new Map<string, number>()
  const noteAcknowledgedSeq = (
    workflowId: string | null,
    seq: number | undefined,
  ): void => {
    if (workflowId === null || seq === undefined) return
    acknowledgedSeqs.set(
      workflowId,
      Math.max(acknowledgedSeqs.get(workflowId) ?? 0, seq),
    )
  }
  const hasUnconfirmedLocalEdits = (target: string): boolean =>
    workflowsWithUnsyncedOps.has(target) ||
    (senders.get(target)?.pending() ?? 0) > 0 ||
    bridge.lastSequence < (acknowledgedSeqs.get(target) ?? 0)
  // Ops the host never acknowledged, per document, with the lineage they were
  // minted against, each as the wire snapshot admission measured. A reload of
  // this tab resends them verbatim; only a host judgement, a lineage break, an
  // identity change or a deliberate discard retires them. An op admission
  // refused has no snapshot and is not replayable: it still marks the
  // document unsynced, but it is never handed to the next page.
  const replayableOps = (ops: readonly Op[]): Op[] =>
    ops.flatMap((op) => {
      const wire = admittedWire(op)
      return wire ? [wire as unknown as Op] : []
    })
  const unacknowledgedOps = new Map<string, Op[]>()
  const admittedLineages = createAdmittedLineages()
  const forgetAdmittedLineages = (ops: readonly Op[]): void =>
    admittedLineages.forget(ops)
  const forgetUnacknowledgedOps = (workflowId: string | null): void => {
    if (workflowId === null) {
      unacknowledgedOps.clear()
      admittedLineages.clear()
      return
    }
    forgetAdmittedLineages(unacknowledgedOps.get(workflowId) ?? [])
    unacknowledgedOps.delete(workflowId)
  }
  const trackUnacknowledgedOps = (
    outcome: BatchOutcome,
    workflowId: string,
  ): void => {
    const held = unacknowledgedOps.get(workflowId)
    if (outcome.state === 'acknowledged') {
      forgetAdmittedLineages(outcome.ops)
      if (!held) return
      const judged = new Set(outcome.ops.map((op) => op.op_id))
      const ops = held.filter((op) => !judged.has(op.op_id))
      if (ops.length === 0) unacknowledgedOps.delete(workflowId)
      else unacknowledgedOps.set(workflowId, ops)
      return
    }
    const ops = [...(held ?? []), ...replayableOps(outcome.ops)]
    if (ops.length === 0) return
    unacknowledgedOps.set(workflowId, ops)
  }
  const heldHumanOps = (): Map<string, HeldHumanOps[]> => {
    const held = new Map<string, HeldHumanOps[]>()
    const add = (workflowId: string, ops: readonly Op[]): void => {
      const entries = held.get(workflowId) ?? []
      const known = new Set(entries.flatMap((e) => e.ops.map((op) => op.op_id)))
      for (const op of ops) {
        if (known.has(op.op_id)) continue
        known.add(op.op_id)
        const lineageSeq = admittedLineages.lineageOf(op.op_id)
        const entry = entries.find((e) => e.lineageSeq === lineageSeq)
        if (entry) entry.ops.push(op)
        else entries.push({ lineageSeq, ops: [op] })
      }
      if (entries.length) held.set(workflowId, entries)
    }
    for (const [workflowId, ops] of unacknowledgedOps) add(workflowId, ops)
    for (const sender of senders.values())
      for (const group of sender.pendingOps())
        add(group.workflowId, replayableOps(group.ops))
    return held
  }
  const recordHeldOps = (): void => recordHeldHumanOps(tabId, heldHumanOps())
  const ownUserOps = (ops: readonly Op[]): Op[] => {
    // Another signed-in user's stored ops are never this user's to hold or
    // resend: the sender would refuse them and the hold would never lift.
    const actor = ownActor()
    const user = actor.slice(0, actor.lastIndexOf(':'))
    return ops.filter(
      (op) => op.actor.slice(0, op.actor.lastIndexOf(':')) === user,
    )
  }
  // A frame projected before the subscribe ack must not rebuild what a stored
  // deletion removed, yet the lineage is only confirmed by the ack. Holds
  // placed ahead of it are provisional: the ack keeps those of its lineage
  // and lifts the rest.
  const provisionalHolds = new Map<string, Op[]>()
  const holdStoredDeletesBeforeAck = (workflowId: string): void => {
    if (confirmedWorkflowId === workflowId || provisionalHolds.has(workflowId))
      return
    const ops = ownUserOps(
      peekHeldHumanOpsAtLoad(workflowId).flatMap((entry) => entry.ops),
    )
    if (ops.length === 0) return
    provisionalHolds.set(workflowId, ops)
    projection.holdRestoredDeletes(ops, workflowId)
  }
  const releaseProvisionalHolds = (
    workflowId: string,
    keep: readonly Op[] = [],
  ): void => {
    const held = provisionalHolds.get(workflowId)
    if (!held) return
    provisionalHolds.delete(workflowId)
    const kept = new Set(keep.map((op) => op.op_id))
    const dropped = held.filter((op) => !kept.has(op.op_id))
    if (dropped.length === 0) return
    projection.liftRestoredDeletes(workflowId, dropped, 0)
    drainLiftedDeletes(workflowId)
  }
  const restoreHeldOps = (
    workflowId: string | null,
    acknowledged: { workflowId?: string; lineageSeq?: number },
  ): void => {
    if (workflowId === null || acknowledged.workflowId !== workflowId) return
    const entries = takeHeldHumanOpsAtLoad(workflowId)
    const lineageSeq = acknowledged.lineageSeq
    const ops =
      lineageSeq === undefined
        ? []
        : ownUserOps(
            entries
              .filter((entry) => entry.lineageSeq === lineageSeq)
              .flatMap((entry) => entry.ops),
          )
    releaseProvisionalHolds(workflowId, ops)
    if (ops.length === 0 || lineageSeq === undefined) return
    admittedLineages.note(ops, lineageSeq)
    // Held like any local write until its echo or rejection, so a frame from
    // another actor arriving before the resend does not overwrite it.
    projection.noteLocalWrites(ops, workflowId)
    // The catch-up after this subscribe comes from a host that may never
    // have received these deletions; it must not rebuild what they removed.
    projection.holdRestoredDeletes(ops, workflowId)
    senderFor(workflowId).restore(workflowId, ops)
  }
  const holdAcceptedInputs = (
    outcome: Extract<BatchOutcome, { state: 'acknowledged' }>,
    workflowId: string,
  ): void => {
    const { seq, applied } = outcome.result
    noteAcknowledgedSeq(workflowId, seq)
    if (seq !== undefined) {
      const accepted = new Set(applied)
      const inputs = addressedLinkInputs(
        outcome.ops.filter((op) => accepted.has(op.op_id)),
      )
      const held = acceptedInputs.get(workflowId) ?? new Map<string, number>()
      for (const key of inputs) held.set(key, Math.max(seq, held.get(key) ?? 0))
      if (held.size) acceptedInputs.set(workflowId, held)
      // A document update can arrive before the sender gets its result.
      if (seq <= bridge.lastSequence && isCurrentWorkflow(workflowId))
        retryReload(workflowId, releaseEchoedInputs(workflowId))
    }
  }

  const noteSettledHumanOps = (
    outcome: BatchOutcome,
    workflowId: string | null,
  ): void => {
    if (workflowId === null) return
    trackUnacknowledgedOps(outcome, workflowId)
    if (outcome.state === 'acknowledged') {
      resolveDroppedInputs(outcome, workflowId)
      if (!hasUnresolvedEdits(workflowId)) waitingEdits.acknowledged(workflowId)
    } else {
      workflowsWithUnsyncedOps.add(workflowId)
      if (outcome.state === 'undeliverable')
        unresolvedEdits.set(workflowId, 'dropped')
      else if (!unresolvedEdits.has(workflowId))
        unresolvedEdits.set(workflowId, 'uncertain')
    }
    recordUnsynced()
  }

  // A restored deletion stays held while it is in doubt and kept for the
  // next resend. It lifts once the host judges it, or once it is discarded
  // or cannot be resent; its interior is then built again from the document.
  // Only a host result names a sequence of this workflow's document. The
  // bridge's sequence belongs to whichever workflow it follows now, so an op
  // settled without a result waits for nothing beyond the rebuild's own
  // catch-up and baseline gates.
  const settleRestoredDeletes = (
    outcome: BatchOutcome,
    workflowId: string,
    disposition?: 'discarded',
  ): void => {
    if (outcome.state === 'acknowledged') {
      projection.liftRestoredDeletes(
        workflowId,
        outcome.ops,
        outcome.result.seq ?? 0,
      )
    } else {
      const kept = new Set(
        disposition === 'discarded'
          ? []
          : replayableOps(outcome.ops).map((op) => op.op_id),
      )
      projection.liftRestoredDeletes(
        workflowId,
        outcome.ops.filter((op) => !kept.has(op.op_id)),
        0,
      )
    }
    drainLiftedDeletes(workflowId)
  }

  const settleProjection = (outcome: BatchOutcome, workflowId: string) => {
    const readBack = projection.settleLocalWrites({
      operations: outcome.ops,
      workflowId,
      readBack:
        outcome.state === 'acknowledged' && isCurrentWorkflow(workflowId),
    })
    if (readBack && outcome.state === 'acknowledged')
      reportAgentProjection(
        {
          opIds: outcome.ops.map((op) => op.op_id),
          seq: outcome.result.seq ?? 0,
        },
        'read_back',
        readBack,
      )
    if (readBack && readBack.failureCount > 0) markProjectionStale(workflowId)
  }

  const settleHumanOps = (
    outcome: BatchOutcome,
    workflowId: string | null,
    disposition?: 'discarded',
  ) => {
    unechoedInteriorAdds.settle(bridge.follower.doc, outcome)
    if (outcome.state === 'acknowledged') {
      trackAcknowledgedDeletes(outcome)
      recordDevEvent('human_ops_settled', outcome)
    }
    if (workflowId !== null) {
      settleProjection(outcome, workflowId)
      settleRestoredDeletes(outcome, workflowId, disposition)
    }
    if (outcome.state === 'acknowledged') {
      if (workflowId !== null && disposition !== 'discarded')
        holdAcceptedInputs(outcome, workflowId)
      compensateAcknowledgedOps(outcome)
    }
    if (disposition === 'discarded') {
      // A discarded op is never resent, so nothing reads its lineage again.
      forgetAdmittedLineages(outcome.ops)
      recordUnsynced()
    } else noteSettledHumanOps(outcome, workflowId)
  }

  let counterReadFailureReported = false
  const senders = new Map<string | null, OpSender>()
  const heldSenders = new Map<string, number | null>()
  const resultListeners = new Map<
    string | null,
    (result: OpsResultView) => void
  >()
  const routeSenderResult: EventListener = (event) => {
    if (!(event instanceof CustomEvent)) return
    const result = event.detail as OpsResultView
    resultListeners.get(result.workflowId ?? null)?.(result)
  }
  const senderFor = (workflowId: string | null): OpSender => {
    const existing = senders.get(workflowId)
    if (existing) return existing
    const sender = createOpSender({
      sendOps: (target, tab, ops) =>
        !followerDocIsBehind() && client.sendOps(target, tab, ops),
      onOpsResult(listener) {
        resultListeners.set(workflowId, listener)
        return () => resultListeners.delete(workflowId)
      },
      workflowId: () =>
        bridge.subscribedWorkflowId === workflowId ? workflowId : null,
      get tab() {
        return tabId
      },
      actor: ownActor,
      baseVersion: () => bridge.lastSequence,
      observedCounter: () => {
        try {
          return observedDocCounter(bridge.follower.doc)
        } catch (error) {
          if (
            !counterReadFailureReported &&
            !(error instanceof SchemaVersionError)
          ) {
            counterReadFailureReported = true
            reportError(error, {
              surface: 'agent',
              errorType: 'failure_reading_agent_doc_counter',
              tags: {
                feature_area: 'agent',
                operation: 'sync',
                outcome: 'degraded',
              },
              level: 'warning',
            })
          }
          return undefined
        }
      },
      onBatchSettled: settleHumanOps,
    })
    senders.set(workflowId, sender)
    return sender
  }
  const activeSender = () => senders.get(subscribedWorkflowId.value)
  const unprovenHeldOps = new Map<string, ReadonlySet<string>>()
  const holdSender = (workflowId: string): void => {
    const sender = senders.get(workflowId)
    if (!heldSenders.has(workflowId)) {
      heldSenders.set(workflowId, bridge.currentLineageSeq)
      sender?.suspend()
      if (sender && bridge.currentLineageSeq === null)
        unprovenHeldOps.set(workflowId, sender.sealPendingOpIds())
      return
    }
    sender?.suspend()
  }
  const heldExpiries = new Map<string, ReturnType<typeof setTimeout>>()
  const cancelHeldExpiry = (workflowId: string): void => {
    clearTimeout(heldExpiries.get(workflowId))
    heldExpiries.delete(workflowId)
  }
  const releaseHeldSender = (workflowId: string | null): void => {
    if (workflowId === null) return
    cancelHeldExpiry(workflowId)
    unprovenHeldOps.delete(workflowId)
    if (!heldSenders.delete(workflowId)) return
    senders.get(workflowId)?.resume()
  }
  const confirmSenderSubscription = (
    workflowId: string | null,
    acknowledgedWorkflowId: string | undefined,
  ): void => {
    if (workflowId === null || acknowledgedWorkflowId !== workflowId) return
    const unproven = unprovenHeldOps.get(workflowId)
    if (heldSenders.get(workflowId) === null && unproven) {
      pendingRejected.delete(workflowId)
      if (
        senders.get(workflowId)?.abortOps(unproven, 'doc_reset', 'discarded')
      ) {
        unresolvedEdits.delete(workflowId)
        forgetUnacknowledgedOps(workflowId)
        workflowsWithUnsentIntent.delete(workflowId)
        workflowsWithUnsyncedOps.delete(workflowId)
        recordUnsynced()
        projection.replaceOnNextFrame(workflowId)
      }
    }
    drainRejectedOps(workflowId)
    releaseHeldSender(workflowId)
  }
  const expireHeldSender = (workflowId: string): void => {
    heldExpiries.delete(workflowId)
    if (!heldSenders.has(workflowId)) return
    const sender = senders.get(workflowId)
    sender?.abortOps(sender.sealPendingOpIds(), 'hold_expired')
    releaseHeldSender(workflowId)
  }
  const boundHeldSendersOtherThan = (next: string): void => {
    cancelHeldExpiry(next)
    for (const workflowId of heldSenders.keys()) {
      if (workflowId === next || heldExpiries.has(workflowId)) continue
      heldExpiries.set(
        workflowId,
        setTimeout(() => expireHeldSender(workflowId), HELD_WORKFLOW_LIMIT_MS),
      )
    }
  }
  const abortRefusedSender = (): void => {
    activeSender()?.abortIfUnbound('subscribe_refused')
    releaseHeldSender(subscribedWorkflowId.value)
  }
  watch(
    () => userId(),
    (next, previous) => {
      if (previous === null || next === previous) return
      for (const sender of senders.values()) sender.abortForIdentityChange()
      for (const workflowId of heldSenders.keys()) releaseHeldSender(workflowId)
      unresolvedEdits.clear()
      // Retained restored deletions have left their sender; the previous
      // user's replay state is cleared next, so lift their holds first.
      const retained = [...unacknowledgedOps]
      for (const [workflowId, ops] of retained) {
        projection.liftRestoredDeletes(workflowId, ops, 0)
        drainLiftedDeletes(workflowId)
      }
      for (const workflowId of provisionalHolds.keys())
        releaseProvisionalHolds(workflowId)
      forgetUnacknowledgedOps(null)
      forgetAllHeldHumanOps()
      workflowsWithUnsentIntent.clear()
      workflowsWithUnsyncedOps.clear()
      finishRebind()
    },
    { flush: 'sync' },
  )
  const admittedSenders = new Set<OpSender>()
  const coalescer = createOpCoalescer(
    (operations) => {
      const sender = senderFor(bridge.subscribedWorkflowId)
      admittedSenders.add(sender)
      const admitted = sender.admit(operations)
      // An op refused at admission has already settled and is never resent,
      // so only replayable admissions are given a lineage.
      admittedLineages.note(
        admitted.filter((op) => admittedWire(op) !== undefined),
        bridge.currentLineageSeq,
      )
      unechoedInteriorAdds.noteSent(bridge.follower.doc, admitted)
      recordUnsynced()
    },
    () => {
      const admitted = [...admittedSenders]
      admittedSenders.clear()
      for (const sender of admitted) sender.flush()
    },
  )

  const pendingLiveNodeIds = new Set<NodeId>()
  const pendingProjectionFrames = new Map<string, ProjectionFrameId[]>()
  const reportMaterialized = (
    workflowId: string,
    materialized: readonly NodeId[],
  ): void => {
    emitPendingMaterializations(
      workflowId,
      undefined,
      new Set(materialized),
      pendingLiveNodeIds,
      events,
    )
  }
  const retainPendingFrame = (update: ClassifiedDocUpdate): void => {
    const frames = pendingProjectionFrames.get(update.workflowId)
    const frame = {
      opIds: update.opIds,
      seq: update.seq,
      isLive: !update.catchUp,
    }
    if (frames) frames.push(frame)
    else pendingProjectionFrames.set(update.workflowId, [frame])
  }
  const reportPendingFrames = (
    workflowId: string,
    stage: Extract<AgentGraphProjectionStage, 'applied_deferred' | 'discarded'>,
    outcome: FrameOutcome,
  ): void => {
    const frames = pendingProjectionFrames.get(workflowId)
    pendingProjectionFrames.delete(workflowId)
    for (const frame of frames ?? [])
      reportAgentProjection(frame, stage, outcome)
  }
  const notifyPendingFramesApplied = (
    workflowId: string,
    frames: readonly ProjectionFrameId[],
  ): void => {
    for (const frame of frames) {
      events.onAppliedUpdate?.({
        workflowId,
        opIds: frame.opIds ?? [],
        isLive: frame.isLive ?? true,
      })
    }
  }
  const flushPendingFrames = (
    workflowId: string,
    outcome: FrameOutcome,
  ): void => {
    // retryFailedProjection acknowledges and reports these once it recovers.
    if (projection.hasPendingFailure(workflowId)) return
    if (projectionAppliedCleanly(outcome))
      notifyPendingFramesApplied(
        workflowId,
        pendingProjectionFrames.get(workflowId) ?? [],
      )
    reportPendingFrames(workflowId, 'applied_deferred', outcome)
  }
  const reportFrameProjection = (
    update: ClassifiedDocUpdate,
    outcome: FrameOutcome,
  ): void => {
    const stage = outcome.applied
      ? 'applied'
      : getGraph() === null
        ? 'received_no_graph'
        : 'discarded'
    if (isAgentFrame(update.actor)) {
      const reported = stage === 'discarded' ? NOTHING_APPLIED : outcome
      reportAgentProjection(update, stage, reported)
    }
    if (stage === 'received_no_graph') {
      if (isAgentFrame(update.actor)) retainPendingFrame(update)
      return
    }
    if (stage === 'applied') flushPendingFrames(update.workflowId, outcome)
    else reportPendingFrames(update.workflowId, 'discarded', NOTHING_APPLIED)
  }
  const settleCollectedProjection = (
    workflowId: string,
    outcome: Extract<FrameOutcome, { applied: true }>,
    pendingFrames: readonly ProjectionFrameId[],
  ): boolean => {
    if (outcome.failureCount > 0 || projection.hasPendingFailure(workflowId)) {
      markProjectionStale(workflowId)
      return false
    }
    notifyPendingFramesApplied(workflowId, pendingFrames)
    clearProjectionStaleness(workflowId)
    return true
  }
  const applyCollected = (workflowId: string): void => {
    const pendingFrames = pendingProjectionFrames.get(workflowId) ?? []
    const outcome = projection.applyCollected(workflowId)
    if (!outcome.applied) return
    armRefusedDeleteRetry(outcome)
    const settlesCatchUp = catchUpAwaitingProjectionFor === workflowId
    const settled = settleCollectedProjection(
      workflowId,
      outcome,
      pendingFrames,
    )
    if (settled && settlesCatchUp) clearSyncStaleness()
    reportMaterialized(workflowId, outcome.createdNodeIds)
    if (settled) reportPendingFrames(workflowId, 'applied_deferred', outcome)
  }
  const incrementOutcome = (
    key: 'received' | 'applied' | 'appliedLive' | 'skipped' | 'reset',
  ): void => {
    outcomes.value = { ...outcomes.value, [key]: outcomes.value[key] + 1 }
  }
  const isBoundWorkflow = (id: unknown): id is string =>
    typeof id === 'string' && id === subscribedWorkflowId.value
  const isCurrentWorkflow = (workflowId: unknown): workflowId is string =>
    isTargetActive.value && isBoundWorkflow(workflowId)
  /**
   * A remote delete a view refused stays queued as a failed frame. Closing or
   * moving that view detaches it from the definition, so the next detach on
   * the bound graph replays the queue. Deferred, since a detach fires inside
   * graph mutations.
   */
  let refusedDeleteGraph: LGraph | null = null
  const disarmRefusedDeleteRetry = (): void => {
    refusedDeleteGraph?.events.removeEventListener(
      'canvas:detached',
      onViewDetached,
    )
    refusedDeleteGraph = null
  }
  function onViewDetached(): void {
    const workflowId = subscribedWorkflowId.value
    const graph = refusedDeleteGraph
    queueMicrotask(() => {
      if (
        graph !== refusedDeleteGraph ||
        workflowId !== subscribedWorkflowId.value
      )
        return
      if (workflowId === null || !projection.hasPendingFailure(workflowId)) {
        disarmRefusedDeleteRetry()
        return
      }
      const refusingGraphIsPresented =
        isCurrentWorkflow(workflowId) &&
        getGraph()?.rootGraph === refusedDeleteGraph
      if (!refusingGraphIsPresented) return
      retryFailedProjection(workflowId)
      if (!projection.hasPendingFailure(workflowId)) disarmRefusedDeleteRetry()
    })
  }
  const armRefusedDeleteRetry = (outcome: FrameOutcome): void => {
    if (!outcome.applied || !outcome.failureKinds[REFUSED_NODE_DELETE]) return
    const root = getGraph()?.rootGraph ?? null
    if (root === refusedDeleteGraph) return
    disarmRefusedDeleteRetry()
    root?.events.addEventListener('canvas:detached', onViewDetached)
    refusedDeleteGraph = root
  }
  /**
   * The host echoes this tab's own ops back as a `doc_update`. The graph
   * already holds that edit (the intent was minted from it), so the frame is
   * merged into the doc and never re-applied. Catch-up frames are exempt:
   * they can carry this actor as the last writer while replaying state the
   * graph has not seen.
   */
  const isOwnEcho = (update: ClassifiedDocUpdate): boolean =>
    !update.catchUp && update.actor === ownActor()
  const applyFrame = (update: ClassifiedDocUpdate): FrameOutcome => {
    if (isOwnEcho(update) && getGraph() !== null) {
      const nodes = projection.discardPending(update.workflowId)
      incrementOutcome('skipped')
      return { applied: false, nodes }
    }
    holdStoredDeletesBeforeAck(update.workflowId)
    const outcome = projection.applyFrame(update)
    incrementOutcome(outcome.applied ? 'applied' : 'skipped')
    if (outcome.applied && !update.catchUp) incrementOutcome('appliedLive')
    return outcome
  }

  function tryReseed(): boolean {
    const target = subscribedWorkflowId.value
    if (target === null || !bridge.canReseed(target)) return false
    const canvas = canvasFor(target)
    if (!hasNodes(canvas) || !bridge.reseed(target, canvas)) return false
    recordDevEvent('doc_reseed_sent', { workflowId: target })
    lifecycle.onSubscribeSent(target)
    return true
  }
  const onReseedResult: EventListener = (event) => {
    if (!(event instanceof CustomEvent)) return
    const detail = event.detail as {
      workflowId?: unknown
      ok?: unknown
      code?: unknown
    } | null
    if (!isCurrentWorkflow(detail?.workflowId)) return
    lastFrameType.value = event.type
    recordDevEvent('doc_reseed_result', detail)
    const code = typeof detail.code === 'string' ? detail.code : undefined
    if (detail.ok === true || code === RESEED_CONFLICT) return
    if (isRetryableReseedCode(code)) lifecycle.onSubscribeRefused(code)
    else {
      lifecycle.stopProbing()
      terminal.value = 'refused'
    }
  }

  let credentialReconnectSpent = false
  function reconnectForCredential(code: unknown): boolean {
    if (credentialReconnectSpent || code !== SOCKET_CREDENTIAL_REFUSED)
      return false
    credentialReconnectSpent = true
    lifecycle.recordRetryableRefusal(code)
    lifecycle.awaitReconnect()
    recordDevEvent('subscribe_credential_reconnect', {
      workflowId: subscribedWorkflowId.value,
    })
    reportAgentSocketCredentialRefused()
    transport.reconnect()
    abortRefusedSender()
    return true
  }

  function handleRejectedSubscription(
    detail:
      | ({
          workflowId?: unknown
          ok?: unknown
          code?: unknown
          message?: unknown
        } & CatalogRefusalDetail)
      | null,
  ): void {
    const reseeding = tryReseed()
    const refusal = reseeding
      ? { shouldNotify: false }
      : handleSubscribeRefusal(detail, lifecycle)
    if (
      !reseeding &&
      refusal.code !== undefined &&
      isPermanentSubscribeRefusalCode(refusal.code) &&
      lifecycle.refusalIsFinal()
    )
      terminal.value = 'refused'
    abortRefusedSender()
    if (!refusal.shouldNotify) return
    if (refusal.catalog)
      events.onSyncError?.(refusal.message, refusal.code, refusal.catalog)
    else events.onSyncError?.(refusal.message, refusal.code)
  }

  function answerRefusedSubscription(
    detail: Parameters<typeof handleRejectedSubscription>[0],
  ): void {
    const refused = subscribedWorkflowId.value
    if (refused !== null) releaseProvisionalHolds(refused)
    if (!reconnectForCredential(detail?.code))
      handleRejectedSubscription(detail)
  }

  function subscribeBaselineIsIntegrated(seq: number | undefined): boolean {
    return (seq ?? 0) === 0 || bridge.isSubscribeBaselineIntegrated
  }

  function projectionIsSettled(workflowId: string): boolean {
    const pending =
      projection.hasPendingFailure(workflowId) ||
      projection.hasFailedRepair(workflowId) ||
      (getGraph() === null && projectionFailureFor.value === workflowId)
    if (!pending) clearProjectionStaleness(workflowId)
    return !pending
  }

  function reportRecoveredUpdates(
    workflowId: string,
    outcome: RetryOutcome,
  ): void {
    reportMaterialized(workflowId, outcome.createdNodeIds)
    for (const context of outcome.recovered) {
      if (context.rollback || context.opIds.length === 0) continue
      events.onAppliedUpdate?.({
        workflowId,
        opIds: context.opIds,
        isLive: !context.catchUp,
      })
    }
  }

  function retryFailedProjection(workflowId: string): boolean {
    if (!isCurrentWorkflow(workflowId)) return false
    const outcome = projection.retryFailed(workflowId)
    if (outcome === null) return projectionIsSettled(workflowId)
    reportRecoveredUpdates(workflowId, outcome)
    if (outcome.failureCount === 0) {
      const recovered: FrameOutcome = {
        applied: true,
        hadChanges: true,
        nodes: { added: [], removed: [] },
        createdNodeIds: outcome.createdNodeIds,
        failureCount: 0,
        failureKinds: {},
      }
      notifyPendingFramesApplied(
        workflowId,
        pendingProjectionFrames.get(workflowId) ?? [],
      )
      reportPendingFrames(workflowId, 'applied_deferred', recovered)
      clearProjectionStaleness(workflowId)
      if (catchUpAwaitingProjectionFor === workflowId) clearSyncStaleness()
      return !projection.hasFailedRepair(workflowId)
    }
    markProjectionStale(workflowId)
    return false
  }

  type SubscriptionDetail = {
    ok?: unknown
    code?: unknown
    message?: unknown
    seq?: number
    workflowId?: string
    lineageSeq?: number
  }
  function confirmSubscription(detail: SubscriptionDetail): void {
    const workflowId = subscribedWorkflowId.value
    notifyLineageConfirmed(detail, events)
    if (workflowId !== subscribedWorkflowId.value) return
    confirmedWorkflowId = workflowId
    const projectionIsClean =
      workflowId === null || retryFailedProjection(workflowId)
    if (subscribeBaselineIsIntegrated(detail.seq)) {
      if (projectionIsClean) settleCaughtUpCanvas()
      else {
        clearSyncStaleness()
        markProjectionStale(workflowId)
      }
    }
    terminal.value = null
    credentialReconnectSpent = false
    lifecycle.onSubscribeConfirmed()
    forgetUnsyncedAtLoad(subscribedWorkflowId.value)
    restoreHeldOps(workflowId, detail)
    confirmSenderSubscription(workflowId, detail.workflowId)
    activeSender()?.retryTransport()
  }
  const onSubscribed: EventListener = (event) => {
    if (!(event instanceof CustomEvent)) return
    if (!isTargetActive.value) return
    const detail = event.detail as SubscriptionDetail | null
    if (detail?.workflowId !== undefined && !isBoundWorkflow(detail.workflowId))
      return
    const ok = detail?.ok === true
    if (!ok && lifecycle.isLateSubscribeRefusal(detail?.code)) return
    if (detail?.workflowId === rebindingWorkflowId) finishRebind()
    connected.value = ok
    lastFrameType.value = event.type
    recordDevEvent('doc_subscribed', event.detail ?? null)
    if (ok) {
      confirmSubscription(detail)
    } else {
      answerRefusedSubscription(detail)
    }
    recordUnsynced()
  }
  function settleCatchUpProjection(
    update: ClassifiedDocUpdate,
    outcome: FrameOutcome,
  ): void {
    if (outcome.applied ? outcome.failureCount > 0 : getGraph() === null) {
      markProjectionStale(update.workflowId)
    } else if (
      projectionAppliedCleanly(outcome) &&
      !projection.hasPendingFailure(update.workflowId)
    ) {
      clearProjectionStaleness(update.workflowId)
    }
    if (!update.catchUp) return
    if (outcome.applied) clearSyncStaleness()
    else catchUpAwaitingProjectionFor = update.workflowId
    activeSender()?.retryTransport()
  }
  let deferredReload: { graph: LGraph; inputs: Set<string> } | null = null
  const releaseEchoedInputs = (workflowId: string): Set<string> => {
    const released = new Set<string>()
    const held = acceptedInputs.get(workflowId)
    if (held) {
      for (const [key, seq] of held) {
        if (seq > bridge.lastSequence) continue
        held.delete(key)
        if (deferredReload?.inputs.has(key)) released.add(key)
      }
      if (!held.size) acceptedInputs.delete(workflowId)
    }
    return released
  }

  function retryReload(workflowId: string, released: Set<string>): void {
    if (released.size && deferredReload) {
      const bound = configuredWorkflow(deferredReload.graph, false)
      if (bound === workflowId) {
        const pending = protectedInputs(bound)
        // An earlier batch may echo while a later edit still owns this input.
        for (const key of released) {
          if (!pending.has(key)) deferredReload.inputs.delete(key)
        }
        repairConfiguredLinks(
          bound,
          (node, slot) =>
            !matchesInput(released, node, slot) ||
            matchesInput(pending, node, slot),
        )
      }
      if (!deferredReload.inputs.size) deferredReload = null
    }
  }

  const onUpdate: EventListener = (event) => {
    if (!(event instanceof CustomEvent)) return
    const update = event.detail as ClassifiedDocUpdate
    incrementOutcome('received')
    // What this tab deleted itself it may restore by undo, so the canvas
    // holding it again is a local edit, not a canvas older than the delete.
    if (isOwnEcho(update)) bridge.follower.claimLatestDeletions()
    if (!isCurrentWorkflow(update.workflowId)) {
      incrementOutcome('skipped')
      return
    }
    const released = releaseEchoedInputs(update.workflowId)
    lifecycle.onDocumentUpdate()
    agentWroteLast = isAgentFrame(update.actor)
    updatesApplied.value = bridge.follower.updatesApplied
    lastFrameType.value = event.type
    retryFailedProjection(update.workflowId)
    const outcome = applyFrame(update)
    armRefusedDeleteRetry(outcome)
    drainRejectedOps(update.workflowId)
    settleCatchUpProjection(update, outcome)
    retryReload(update.workflowId, released)
    notifyAppliedUpdate(update, outcome, events)
    const nodes = outcome.nodes
    const created = outcome.applied ? outcome.createdNodeIds : []
    reportFrameProjection(update, outcome)
    recordDevEvent('doc_update', {
      workflowId: update.workflowId,
      seq: update.seq,
      actor: update.actor,
      echo: isOwnEcho(update),
      bytes: update.update instanceof Uint8Array ? update.update.length : null,
    })
    if (nodes.added.length > 0 || nodes.removed.length > 0)
      recordDevEvent('doc_nodes_changed', nodes)
    notifyAgentMaterialization(
      update,
      nodes,
      created,
      getGraph(),
      pendingLiveNodeIds,
      events,
    )
  }
  const onOpsResult: EventListener = (event) => {
    if (!(event instanceof CustomEvent)) return
    const detail = event.detail as { workflowId?: unknown } | null
    const dropReason = opsResultDropReason(
      isTargetActive.value,
      detail?.workflowId,
      subscribedWorkflowId.value,
    )
    if (dropReason !== null) {
      recordDevEvent('doc_ops_result_dropped', {
        reason: dropReason,
        subscribedWorkflowId: subscribedWorkflowId.value,
        frame: event.detail ?? null,
      })
      return
    }
    lifecycle.onDocumentResult()
    lastFrameType.value = event.type
    recordDevEvent('doc_ops_result', event.detail ?? null)
  }
  function retireWorkflowEdits(workflowId: string): void {
    if (workflowId === subscribedWorkflowId.value) deferredReload = null
    acceptedInputs.delete(workflowId)
    const retiredDropped = workflowsWithUnsentIntent.delete(workflowId)
    forgetUnacknowledgedOps(workflowId)
    if (unresolvedEdits.delete(workflowId) || retiredDropped) recordUnsynced()
  }

  const onDocReset: EventListener = (event) => {
    const detail =
      event instanceof CustomEvent
        ? (event.detail as { workflowId?: string; lineageSeq?: number })
        : undefined
    incrementOutcome('reset')
    if (typeof detail?.workflowId !== 'string') return
    retireWorkflowEdits(detail.workflowId)
    if (!isBoundWorkflow(detail.workflowId)) return
    acknowledgedSeqs.delete(detail.workflowId)
    lifecycle.clearForNewDocument()
    if (!isTargetActive.value) return
    projection.replaceOnNextFrame(detail.workflowId)
    reportPendingFrames(detail.workflowId, 'discarded', NOTHING_APPLIED)
    pendingRejected.delete(detail.workflowId)
    senders.get(detail.workflowId)?.abortAll()
    forgetUnacknowledgedOps(detail.workflowId)
    unprovenHeldOps.delete(detail.workflowId)
    if (heldSenders.has(detail.workflowId))
      heldSenders.set(detail.workflowId, detail.lineageSeq ?? null)
    workflowsWithUnsyncedOps.delete(detail.workflowId)
    recordUnsynced()
    events.onReset?.(detail.workflowId)
    connected.value = false
    markCanvasStale('doc_reset')
    updatesApplied.value = 0
    lastFrameType.value = event.type
    lifecycle.clearStaleProbe()
    pendingLiveNodeIds.clear()
    recordDevEvent(
      'doc_reset',
      event instanceof CustomEvent ? (event.detail ?? null) : null,
    )
  }
  const onFollowerReplaced: EventListener = (event) => {
    // Gate on this composable's own INTENT, not the bridge's send REALITY
    // (`bridge.subscribedWorkflowId`): a doc replacement while the socket is
    // down leaves reality null, but the adapter must still be rebound to the
    // new doc — otherwise it keeps observing the destroyed one and goes deaf
    // when the socket recovers and updates land in the replacement.
    if (!(event instanceof CustomEvent)) return
    const detail = event.detail as { workflowId?: unknown } | null
    const workflowId = detail?.workflowId
    if (
      isTargetActive.value &&
      typeof workflowId === 'string' &&
      workflowId === subscribedWorkflowId.value
    ) {
      updatesApplied.value = 0
      projection.discardPending(workflowId)
      reportPendingFrames(workflowId, 'discarded', NOTHING_APPLIED)
      projection.bind(workflowId, bridge.follower)
    }
  }
  const staleClientNotified = new Set<string>()
  const onSchemaError: EventListener = (event) => {
    connected.value = false
    markCanvasStale('schema_error')
    terminal.value = 'schema_error'
    lastFrameType.value = event.type
    lifecycle.clearStaleProbe()
    const detail =
      event instanceof CustomEvent
        ? (event.detail as { workflowId?: string; found?: unknown } | null)
        : null
    if (detail?.workflowId !== undefined) {
      projection.discardPending(detail.workflowId)
      reportPendingFrames(detail.workflowId, 'discarded', NOTHING_APPLIED)
    }
    outcomes.value = { ...outcomes.value, errored: outcomes.value.errored + 1 }
    recordDevEvent(
      'schema_error',
      event instanceof CustomEvent ? (event.detail ?? null) : null,
    )
    notifyStaleClient(detail)
  }
  function notifyStaleClient(
    detail: { workflowId?: string; found?: unknown } | null,
  ): void {
    const found = detail?.found
    const skew = docSchemaSkew(found)
    const workflowId = detail?.workflowId
    if (skew === null || workflowId === undefined) return
    const notificationKey = `${workflowId}:${skew}`
    if (staleClientNotified.has(notificationKey)) return
    staleClientNotified.add(notificationKey)
    if (skew === 'newer') {
      events.onSyncError?.(
        `document schema v${found} is newer than this page reads (v${SCHEMA_VERSION})`,
        'stale_client_schema',
      )
      return
    }
    events.onSyncError?.(
      `document schema v${found} is older than this page reads (v${SCHEMA_VERSION})`,
      'stale_host_schema',
    )
  }
  const onGap: EventListener = (event) => {
    connected.value = false
    markCanvasStale('doc_gap')
    outcomes.value = { ...outcomes.value, gap: outcomes.value.gap + 1 }
    recordDevEvent(
      'doc_gap',
      event instanceof CustomEvent ? (event.detail ?? null) : null,
    )
  }
  const onStale: EventListener = (event) => {
    outcomes.value = { ...outcomes.value, dropped: outcomes.value.dropped + 1 }
    recordDevEvent(
      'doc_stale',
      event instanceof CustomEvent ? (event.detail ?? null) : null,
    )
  }
  const onSubscribeSent: EventListener = (event) => {
    if (!(event instanceof CustomEvent)) return
    const detail = event.detail as { workflowId?: unknown } | null
    if (typeof detail?.workflowId !== 'string') return
    lifecycle.onSubscribeSent(detail.workflowId)
  }
  function onSocketStatus(live: boolean): void {
    if (!live) {
      if (connected.value) markCanvasStale('socket_closed')
      connected.value = false
      finishRebind()
      lifecycle.onSocketClosed()
      return
    }
    connected.value = false
    terminal.value = null
    lifecycle.onReconnected()
    recordDevEvent('reconnected', null)
    bridge.reconnect()
  }

  bridge.addEventListener('doc_subscribed', onSubscribed)
  window.addEventListener('pagehide', recordHeldOps)
  bridge.addEventListener('doc_update', onUpdate)
  bridge.addEventListener('doc_ops_result', onOpsResult)
  bridge.addEventListener('doc_ops_result', routeSenderResult)
  bridge.addEventListener('doc_reset', onDocReset)
  bridge.addEventListener('follower_replaced', onFollowerReplaced)
  bridge.addEventListener('schema_error', onSchemaError)
  bridge.addEventListener('doc_gap', onGap)
  bridge.addEventListener('doc_stale', onStale)
  bridge.addEventListener('doc_subscribe_sent', onSubscribeSent)
  bridge.addEventListener('doc_reseed_result', onReseedResult)
  const stopTransportStatus = transport.onSocketStatus(onSocketStatus)

  // FE-1902 (poc-3): distinguish the mount-time null (in-memory doc id died
  // with the previous mount — rebind from sessionStorage) from a later null
  // (a REAL detach, e.g. new chat — drop the persisted id too).
  let initialBind = true
  // Readiness only. The other ordering -- graph ready first, target activated
  // second -- cannot be caught here: `getGraph` does not change when activity
  // flips, and even if this watcher also took `isTargetActive` as a source it
  // was created before the binding watcher below, so it would run first and
  // still see no subscribed workflow. Activation therefore applies what was
  // collected at the bind site instead, once the binding actually exists.
  const applyReadyGraph = (): void => {
    const bound = subscribedWorkflowId.value
    if (getGraph() && bound !== null && isTargetActive.value) {
      applyCollected(bound)
      drainRejectedOps(bound)
    }
  }
  const configuredWorkflow = (
    graph: LGraph,
    restoreHistory: boolean,
  ): string | null => {
    const bound = subscribedWorkflowId.value
    if (
      restoreHistory ||
      !bridge.isSubscribeBaselineIntegrated ||
      !isCurrentWorkflow(bound)
    )
      return null
    return graph === getGraph() && configuredGraphMatchesTarget(graph)
      ? bound
      : null
  }
  const reconcileGraphAfterConfigure = ({
    graph,
    restoreHistory,
  }: ReconcileConfiguredGraphOptions): void => {
    if (deferredReload?.graph === graph) deferredReload = null
    const bound = configuredWorkflow(graph, restoreHistory)
    if (bound === null) return
    const inputs = protectedInputs(bound)
    deferredReload = inputs.size ? { graph, inputs } : null
    repairConfiguredLinks(bound, (node, slot) =>
      matchesInput(inputs, node, slot),
    )
  }
  function repairConfiguredLinks(bound: string, owns: OwnsLinkInput): void {
    const repairWasHeld = projection.hasRecordedRepair(bound)
    const outcome = projection.reconcileLinks(bound, owns)
    if (
      outcome.applied ||
      repairWasHeld ||
      projection.hasRecordedRepair(bound)
    ) {
      const stale =
        (outcome.applied && outcome.failureCount > 0) ||
        projection.hasFailedRepair(bound) ||
        projection.hasPendingFailure(bound)
      if (stale) markProjectionStale(bound)
      else clearProjectionStaleness(bound)
    }
    drainRejectedOps(bound)
  }
  watch(getGraph, (graph) => {
    if (graph) applyReadyGraph()
  })
  const rebindProjection = (next: string | null): void => {
    const current = subscribedWorkflowId.value
    if (current === next) return
    deferredReload = null
    const leavesLiveCanvas =
      current !== null &&
      (projectionFailureFor.value === current ||
        (agentWroteLast &&
          (current === confirmedWorkflowId || canvasMayBeStale.value)))
    confirmedWorkflowId = null
    agentWroteLast = false
    clearCanvasStaleness()
    if (leavesLiveCanvas) markDocumentUnfollowed(current)
    if (current !== null) {
      projection.unbind(current)
      reportPendingFrames(current, 'discarded', NOTHING_APPLIED)
    }
    if (next !== null) projection.bind(next, bridge.follower)
    subscribedWorkflowId.value = next
  }
  const retarget = (next: string | null): void => {
    clearTimeout(rebindTimer)
    rebindingWorkflowId =
      next !== null && (senders.get(next)?.pending() ?? 0) === 0 ? next : null
    // Allow one waiting interval for catch-up before timing pending edits.
    if (rebindingWorkflowId !== null)
      rebindTimer = setTimeout(finishRebind, WAITING_EDIT_THRESHOLD_MS)
    recordUnsynced()
    if (next === null) bridge.unsubscribe()
    else {
      const knownLineage = heldSenders.get(next) ?? knownLineageFor(next)
      if (knownLineage === null) bridge.subscribe(next)
      else bridge.subscribe(next, knownLineage)
    }
  }

  const pausePreviousSender = (next: string | null): void => {
    const previous = subscribedWorkflowId.value
    if (previous === null) return
    const sender = senders.get(previous)
    sender?.flush()
    if (previous !== next && sender && sender.pending() > 0)
      holdSender(previous)
  }

  const deactivateTarget = (
    next: string | null,
    previousWorkflowId: string | null,
  ): void => {
    if (next !== null) initialBind = false
    const current = subscribedWorkflowId.value
    pausePreviousSender(null)
    const hasWorkAwaitingReturn = (workflowId: string): boolean =>
      heldSenders.has(workflowId) ||
      projection.hasPendingFailure(workflowId) ||
      pendingProjectionFrames.has(workflowId)
    if (
      current !== null &&
      ((next === previousWorkflowId && next === current) ||
        (next === null && hasWorkAwaitingReturn(current)))
    ) {
      if (connected.value || canvasMayBeStale.value) {
        markCanvasStale('tab_inactive')
        if (agentWroteLast) markDocumentUnfollowed(current)
      }
    } else {
      rebindProjection(null)
    }
    connected.value = false
    retarget(null)
  }

  const restorePersistedTarget = (justActivated: boolean): void => {
    const persisted = initialBind ? lifecycle.readPersistedDocId() : null
    initialBind = false
    pausePreviousSender(persisted)
    if (persisted === null) {
      lifecycle.clearPersistedDocId()
      rebindProjection(null)
      retarget(null)
      return
    }
    recordDevEvent('rebind', { workflowId: persisted })
    boundHeldSendersOtherThan(persisted)
    rebindProjection(persisted)
    retarget(persisted)
    if (justActivated) applyCollected(persisted)
  }

  type TargetSnapshot = [string | null | undefined, boolean | undefined]
  const isActivationEdge = (
    active: boolean,
    previous: TargetSnapshot | undefined,
  ): boolean => active && previous?.[1] === false
  const acknowledgesFollowedDoc = (
    next: string | null,
    active: boolean,
    justActivated: boolean,
  ): boolean =>
    active &&
    !justActivated &&
    next !== null &&
    next === subscribedWorkflowId.value

  const activateTarget = (next: string, justActivated: boolean): void => {
    initialBind = false
    pausePreviousSender(next)
    boundHeldSendersOtherThan(next)
    rebindProjection(next)
    retarget(next)
    drainRejectedOps(next)
    if (justActivated) applyCollected(next)
  }

  watch(
    [workflowId, isTargetActive],
    ([next, active], previous: TargetSnapshot | undefined) => {
      const justActivated = isActivationEdge(active, previous)
      if (acknowledgesFollowedDoc(next, active, justActivated)) return
      if (next !== null && next === subscribedWorkflowId.value)
        lifecycle.resetForActivityChange()
      else lifecycle.clearForRetarget()
      terminal.value = null
      pendingLiveNodeIds.clear()
      if (!active) {
        deactivateTarget(next, previous?.[0] ?? null)
        return
      }
      connected.value = false
      if (next === null) {
        restorePersistedTarget(justActivated)
        return
      }
      activateTarget(next, justActivated)
    },
    { immediate: true },
  )

  onScopeDispose(() => {
    // Teardown must be total. Anything that survives would apply every later
    // update twice after a remount.
    runFollowerTeardown([
      () => lifecycle.destroy(),
      () => clearTimeout(rebindTimer),
      () => waitingEdits.destroy(),
      () => stopTransportStatus(),
      () => bridge.removeEventListener('doc_subscribed', onSubscribed),
      () => bridge.removeEventListener('doc_update', onUpdate),
      () => bridge.removeEventListener('doc_ops_result', onOpsResult),
      () => bridge.removeEventListener('doc_ops_result', routeSenderResult),
      () => bridge.removeEventListener('doc_reset', onDocReset),
      () => bridge.removeEventListener('follower_replaced', onFollowerReplaced),
      () => bridge.removeEventListener('schema_error', onSchemaError),
      () => bridge.removeEventListener('doc_gap', onGap),
      () => bridge.removeEventListener('doc_stale', onStale),
      () => bridge.removeEventListener('doc_subscribe_sent', onSubscribeSent),
      () => bridge.removeEventListener('doc_reseed_result', onReseedResult),
      () => disarmRefusedDeleteRetry(),
      () => {
        for (const timer of heldExpiries.values()) clearTimeout(timer)
        heldExpiries.clear()
      },
      ...[...senders.values()].map((sender) => () => sender.detach()),
      () => pendingRejected.clear(),
      () => coalescer.detach(),
      () => {
        for (const workflowId of pendingProjectionFrames.keys())
          reportPendingFrames(workflowId, 'discarded', NOTHING_APPLIED)
        projection.destroy()
      },
      () => bridge.destroy(),
      () => client.destroy(),
    ])
    window.removeEventListener('pagehide', recordHeldOps)
    forgetHeldHumanOpsRecorder(tabId)
    releaseUnsyncedHumanOpsRecorder(tabId)
  })

  const status = computed<AgentCrdtStatus>(() => ({
    enabled: true,
    connected: connected.value,
    canvasMayBeStale: canvasMayBeStale.value,
    canvasStaleCause: canvasStaleCause.value,
    workflowId: subscribedWorkflowId.value,
    terminal: terminal.value,
    updatesApplied: updatesApplied.value,
    lastFrameType: lastFrameType.value,
    outcomes: outcomes.value,
  }))

  const debugSnapshot = (): CrdtDebugSnapshot =>
    readCrdtSnapshot(bridge.follower.doc, {
      status: status.value,
      tabId,
      lastSeq: bridge.lastSequence,
      schemaError: bridge.lastSchemaError?.message ?? null,
    })

  return {
    status: readonly(status),
    waitingEditWorkflowIds: waitingEdits.waiting,
    debugSnapshot,
    /**
     * The document sequence the canvas of `target` reflects, or null when this
     * session cannot vouch for one: not following `target`, its subscribe
     * baseline not yet integrated, or the canvas may be stale. The ack's
     * sequence alone never counts; a canvas older than the ack would be
     * paired with a newer number and defeat the server's stale-draft guard.
     * Local edits not yet echoed back are in the canvas but not in the
     * sequence, so they withhold it too. A canvas that still holds something
     * the document recorded deleting predates that deletion, so it reports
     * one below the integrated sequence: the server then runs the turn on the
     * stored document instead of seeding this canvas over the deletion, even
     * when the canvas also holds a local edit. A canvas holding only
     * entities the document never recorded deleting may hold a local edit
     * that has no op (a group, an interior add with no route); it withholds
     * the sequence so the server seeds it and the Agent sees that edit. A
     * deletion this tab's own ops made counts as such an edit once the
     * canvas holds the entity again: undo cannot always re-send it.
     */
    appliedDocSequence: (target: string): number | null => {
      if (
        !connected.value ||
        canvasMayBeStale.value ||
        bridge.subscribedWorkflowId !== target ||
        !bridge.isSubscribeBaselineIntegrated ||
        bridge.lastSequence < 1 ||
        hasUnconfirmedLocalEdits(target)
      )
        return null
      const absence = projection.canvasAbsenceFromDocument(target)
      if (absence === 'removed') return bridge.lastSequence - 1
      return absence === 'none' ? bridge.lastSequence : null
    },
    retrySubscription: () => {
      if (!lifecycle.retry()) return
      credentialReconnectSpent = false
      connected.value = false
      terminal.value = null
    },
    refreshSubscription: () => {
      if (!isTargetActive.value) return
      lifecycle.refresh()
    },
    reconcileGraphAfterConfigure,
    enqueueHumanOperations: (operations: GraphOperation[]) => {
      const sentAdds = sentAddsToCurrentDoc()
      for (const operation of operations)
        if (operation.op === 'add_node') sentAdds.add(String(operation.node_id))
      const target = bridge.subscribedWorkflowId
      if (target !== null) projection.noteLocalWrites(operations, target)
      coalescer.enqueue(operations)
    },
    noteUnboundLocalIntent: (
      target = workflowId.value,
      reason?: 'dropped' | 'held',
    ) => {
      if (target === null) return
      workflowsWithUnsyncedOps.add(target)
      if (reason === 'dropped') unresolvedEdits.set(target, 'dropped')
      recordUnsynced()
    },
    noteDroppedEdits: (target: string, input: DeferredLinkInput) => {
      workflowsWithUnsyncedOps.add(target)
      const dropped =
        workflowsWithUnsentIntent.get(target) ?? new Map<string, string>()
      dropped.set(droppedInputKey(input.nodeId, input.inputName), input.nodeId)
      workflowsWithUnsentIntent.set(target, dropped)
      recordUnsynced()
    },
    docGrowSlot: (nodeId: NodeId, linkId: string) => {
      const link = readDocLink(bridge.follower.doc, linkId)
      return link?.target === String(nodeId) ? link.targetSlot : undefined
    },
    docInputNames: (nodeId: NodeId) =>
      readDocSlotNames(bridge.follower.doc, String(nodeId), 'inputs'),
    docWidgetValue: (nodeId: NodeId, widgetName: string) =>
      readDocWidgetValue(bridge.follower.doc, String(nodeId), widgetName),
    docPromotedWidgets: (nodeId: NodeId) =>
      readDocPromotedWidgets(bridge.follower.doc, String(nodeId)),
    mayWritePromotedHost: (nodeId: NodeId) =>
      bridge.isSubscribeBaselineIntegrated ||
      (sentAddsToCurrentDoc().has(String(nodeId)) &&
        readDocPromotedWidgets(bridge.follower.doc, String(nodeId)) === null),
    isPreMintBinding: () => bridge.isPreMintBaseline,
    docHasSubgraphDefinition: (definitionId: string) =>
      readSubgraphDefinitionIds(bridge.follower.doc).includes(definitionId),
    docRoutesInteriorThroughHost: (
      hostId: NodeId,
      definitionId: string,
      interiorNodeId: NodeId | string,
      interiorLinkIds: readonly (NodeId | string)[] = [],
    ) =>
      bridge.isSubscribeBaselineIntegrated &&
      docRoutesInteriorThroughHost(
        bridge.follower.doc,
        String(hostId),
        definitionId,
        String(interiorNodeId),
        interiorLinkIds.map(String),
      ),
    docInteriorDeleteId: (
      hostId: NodeId,
      definitionId: string,
      removed: { id: NodeId | string; node?: LGraphNode },
      interiorLinkIds: readonly (NodeId | string)[],
    ) => {
      if (!bridge.isSubscribeBaselineIntegrated) return undefined
      const doc = bridge.follower.doc
      const docId = projection.docInteriorIdOfLive(
        doc,
        definitionId,
        String(removed.id),
        removed.node,
      )
      if (docId === undefined) return undefined
      return docRoutesInteriorThroughHost(
        doc,
        String(hostId),
        definitionId,
        docId,
        interiorLinkIds.map(String),
        { documentId: docId !== String(removed.id) },
      )
        ? docId
        : undefined
    },
    docAddsInteriorThroughHost: (address: InteriorNodeAddress) => {
      if (!bridge.isSubscribeBaselineIntegrated) return false
      const route = interiorRoute(address)
      return (
        docAddsInteriorThroughHost(bridge.follower.doc, route) ||
        unechoedInteriorAdds.readds(bridge.follower.doc, route)
      )
    },
    boundDoc: () =>
      bridge.subscribedWorkflowId === null
        ? null
        : {
            identity: bridge.follower.doc,
            caughtUp:
              bridge.isSubscribeBaselineIntegrated ||
              bridge.isPreMintBaseline ||
              bridge.lastSchemaError !== null,
            integrated: bridge.isSubscribeBaselineIntegrated,
          },
    unechoedInteriorAdd: (address: InteriorNodeAddress, take = false) => {
      if (!bridge.isSubscribeBaselineIntegrated) return false
      const route = interiorRoute(address)
      return take
        ? unechoedInteriorAdds.take(bridge.follower.doc, route)
        : unechoedInteriorAdds.holds(bridge.follower.doc, route)
    },
    docInteriorInputNames: (address: InteriorNodeAddress) =>
      bridge.isSubscribeBaselineIntegrated
        ? readInteriorInputNames(
            bridge.follower.doc,
            address.definitionId,
            String(address.interiorNodeId),
          )
        : null,
    docFeedsInteriorInputFromIo: (
      address: InteriorNodeAddress,
      targetSlot: number,
    ) =>
      !bridge.isSubscribeBaselineIntegrated ||
      docFeedsInteriorInputFromIo(
        bridge.follower.doc,
        address.definitionId,
        String(address.interiorNodeId),
        targetSlot,
      ),
    notifyWidgetWriteRefused: (nodeId: string | number, widgetName: string) =>
      rejectedOpNotifier.notifyWidgetWriteRefused(nodeId, widgetName),
    replayHeldLinks: (input: DeferredLinkInput) => {
      const workflowId = subscribedWorkflowId.value
      if (
        !isCurrentWorkflow(workflowId) ||
        getGraph()?.rootGraph.id !== input.rootGraphId
      )
        return
      const outcome = projection.replayHeldLinks(
        workflowId,
        input,
        pendingLinkInputs(workflowId),
      )
      if (outcome && outcome.failureCount > 0) markProjectionStale(workflowId)
    },
    subscriptionSent: () =>
      bridge.subscribedWorkflowId !== null &&
      bridge.subscribedWorkflowId === subscribedWorkflowId.value,
    holdsWorkflow: (workflowId: string) => heldSenders.has(workflowId),
    canResumeHeldWorkflow: (workflowId: string) =>
      heldSenders.has(workflowId) &&
      !hasBlockingUnsyncedHumanOps(workflowId, tabId),
  }
}

function interiorRoute(address: InteriorNodeAddress): InteriorNodeRoute {
  return {
    hostId: String(address.hostId),
    definitionId: address.definitionId,
    interiorNodeId: String(address.interiorNodeId),
  }
}

function docSchemaSkew(found: unknown): 'newer' | 'older' | null {
  if (typeof found !== 'number' || !Number.isInteger(found) || found <= 0)
    return null
  if (found > SCHEMA_VERSION) return 'newer'
  if (found < SCHEMA_VERSION) return 'older'
  return null
}
