/**
 * The human write leg's sender (plan 3.2/3.3): takes semantic
 * {@link GraphOperation}s from the mint ports, mints wire identity ONCE, and
 * drives `doc_ops` frames through the doc frame client with bounded retries
 * that never re-mint an `op_id` (changed-payload reuse rejects host-side;
 * an unchanged resend converges through the applier's idempotency gate).
 *
 * Batches are strictly serialized: one in-flight batch at a time, FIFO, so
 * op order on the wire matches mint order. `base_version` is read at mint
 * time from the follower's last observed sequence.
 */
import type { Op } from '@comfyorg/comfy-multi-player'
import { reportError } from '@comfyorg/telemetry/reportError'

import type { DocOp, DocOpsResult } from './docFrameClient'
import type { GraphOperation } from './graphOperations'
import {
  chunkWireOps,
  measureWireOp,
  mintWireOps,
  WIRE_MAX_OPS_PER_BATCH,
} from './opEnvelope'
import type { SizedOp } from './opEnvelope'
import { reportLostEdit } from './reportLostEdit'
import type { UnboundAbortReason } from './reportLostEdit'

const SEND_RETRY_LIMIT = 5
const SEND_RETRY_INTERVAL_MS = 500
export const RESULT_TIMEOUT_MS = 10_000
const FAILURE_REPORT_WINDOW_MS = 60_000
const MAX_FAILURE_REPORTS_PER_WINDOW = 3

/**
 * Admits at most {@link MAX_FAILURE_REPORTS_PER_WINDOW} reports per
 * {@link FAILURE_REPORT_WINDOW_MS}; the window re-arms by time, not by success.
 */
export function createReportBudget(): () => boolean {
  let reports = 0
  let windowStartedAt: number | null = null
  return () => {
    const now = performance.now()
    if (
      windowStartedAt === null ||
      now - windowStartedAt >= FAILURE_REPORT_WINDOW_MS
    ) {
      reports = 0
      windowStartedAt = now
    }
    if (reports >= MAX_FAILURE_REPORTS_PER_WINDOW) return false
    reports++
    return true
  }
}

/**
 * The sender's view of a parsed `doc_ops_result`. Derived from the
 * authoritative {@link DocOpsResult} rather than restated, so the fields the
 * sender consumes retain their canonical names and types. `workflowId` is
 * optional only because a sender may be driven without one.
 */
export type OpsResultView = Pick<
  DocOpsResult,
  'ok' | 'seq' | 'applied' | 'skipped' | 'lwwDropped' | 'code' | 'failed'
> &
  Partial<Pick<DocOpsResult, 'workflowId'>>

export interface OpSenderDeps {
  /**
   * `DocFrameClient.sendOps` shape: false = the transport cannot carry it
   * now. Receives the wire objects measured at admission, never the ops.
   */
  sendOps(workflowId: string, tab: string, ops: readonly DocOp[]): boolean
  /** Subscribe to `doc_ops_result` frames; returns unsubscribe. */
  onOpsResult(listener: (result: OpsResultView) => void): () => void
  /**
   * The bound workflow id, or null when no doc is bound. Read at mint time to
   * address the batch and re-read before EVERY send and resend: a batch whose
   * workflow is no longer bound (subscription refused, tab moved to another
   * doc) is never carried or re-addressed and settles at once, 'unconfirmed'
   * if the transport already carried it and 'undeliverable' otherwise.
   */
  workflowId(): string | null
  tab: string
  /** `human:<user>:<tab>` (vocabulary §7). */
  actor(): string
  /** The follower's last observed doc sequence (a floor for `base_version`). */
  baseVersion(): number
  /** The highest Lamport counter in the document the follower holds. */
  observedCounter(): number | undefined
  onBatchSettled(
    outcome: BatchOutcome,
    admissionWorkflowId: string | null,
    disposition?: 'discarded',
  ): void
}

export type BatchOutcome =
  | {
      state: 'acknowledged'
      ops: Op[]
      result: OpsResultView
      /** The batch was sent again, so a skipped op may be a lost first send. */
      resent?: boolean
    }
  | { state: 'unacknowledged'; ops: Op[] }
  | { state: 'unconfirmed'; ops: Op[] }
  | { state: 'undeliverable'; ops: Op[] }

interface AdmissionGroup {
  workflowId: string
  ops: Op[]
}

export interface OpSender {
  enqueue(operations: GraphOperation[]): void
  admit(operations: GraphOperation[]): readonly Op[]
  /** Seal the open admission group into wire batches and start delivery. */
  flush(): void
  /** Unsettled batch count for observability; 0 = drained. */
  pending(): number
  /** Every unsettled batch, in-flight first, each addressed to its mint-time workflow. */
  pendingOps(): ReadonlyArray<AdmissionGroup>
  /**
   * The bound workflow's tab went inactive: the subscription is paused, not
   * lost. Until `resume()`, a batch reaching `transmit()` is parked instead
   * of sent or settled, so it neither reaches an unsubscribed doc nor dies
   * `undeliverable`. A batch already sent keeps its result timer, so a late
   * result still settles it. Idempotent.
   */
  suspend(): void
  /**
   * Re-transmit the parked batch, if any. The transmit-time binding check
   * still runs, so a batch whose workflow is no longer bound settles
   * `undeliverable` exactly as it would have. Idempotent.
   */
  resume(): void
  /** Retries a batch held after transport exhaustion. */
  retryTransport(): void
  /**
   * Re-admit ops an earlier page of this tab minted and never saw
   * acknowledged, ahead of every queued batch. They are carried verbatim
   * (same `op_id`, stamp and actor): the first send may already have reached
   * the host, so they are never re-stamped, and the applier's idempotency
   * gate makes a duplicate a no-op. An op whose actor belongs to another
   * user settles `undeliverable` at transmit, as an identity change would.
   */
  restore(workflowId: string, ops: readonly Op[]): void
  /**
   * Eager abort seam (FE #16637 residual): settle the in-flight batch NOW
   * ('unconfirmed' once transmitted, 'undeliverable' otherwise) if its
   * mint-time workflow no longer matches `deps.workflowId()`, instead of
   * waiting out the 10 s result-silence window before the next transmit
   * re-reads it. A caller with an earlier
   * signal that the subscription is gone (e.g. `doc_subscribed {ok:false}`)
   * should call this immediately; a no-op otherwise (still bound, or the
   * unbind already resolved through the normal transmit-time check).
   *
   * Not for reconnect: `resubscribe()` re-binds the SAME id synchronously on
   * a live socket, so this stays a no-op there by design — the batch rides
   * the result timer to its idempotent resend, which is the right outcome
   * (the ops may well have landed), not `undeliverable`.
   *
   * `reason`, when given, is carried into the lost-edit report so a refused
   * resubscribe and a tab-switch retarget are distinguishable instead of
   * both collapsing into the bare `'unbound'` code.
   */
  abortIfUnbound(reason?: UnboundAbortReason): void
  /** Settle every batch before a new signed-in identity can carry it. */
  abortForIdentityChange(): void
  /**
   * Lineage-break seam: settle the in-flight batch ('unconfirmed' once
   * transmitted, 'undeliverable' otherwise) and every queued batch
   * `undeliverable` NOW, in mint order, although the doc is still bound. A
   * `doc_reset` replaced the document these ops were minted against; the
   * human-authored draft that caused it already carries their effect, so
   * re-addressing them to the new lineage would apply them twice.
   */
  abortAll(): void
  /**
   * Seal the open admission group and return the op ids of every unsettled
   * op. Ops admitted afterwards land in later batches, so `abortOps` with
   * this set settles exactly the work that was pending now.
   */
  sealPendingOpIds(): ReadonlySet<string>
  /**
   * Settle, as `abortAll` would, every unsettled batch carrying one of
   * `opIds`. Later batches stay queued in mint order and the Lamport cursors
   * are kept, because those batches were minted above them. Returns whether
   * any batch was settled. Pass `'discarded'` only when the caller retires
   * the edits deliberately and clears its own markers; without it the
   * settlement reports the edits as unsynced, as a hold expiry must.
   */
  abortOps(
    opIds: ReadonlySet<string>,
    code?: string,
    disposition?: 'discarded',
  ): boolean
  /** Settle outstanding work, unsubscribe, and permanently stop this sender. */
  detach(): void
}

interface WireBatch {
  workflowId: string
  ops: Op[]
  wire: DocOp[]
  /** Minted by an earlier page of this tab; may already have been sent. */
  restored?: true
}

/** `human:<user>:<tab>` minus the tab, so a reloaded tab keeps its user. */
function actorUser(actor: string): string {
  const tabStart = actor.lastIndexOf(':')
  return tabStart < 0 ? actor : actor.slice(0, tabStart)
}

/** The tab half of `human:<user>:<tab>`; the host derives the actor from it. */
function actorTab(actor: string): string {
  return actor.slice(actor.lastIndexOf(':') + 1)
}

/**
 * Whether `batch` may still be sent as `currentActor`. A restored batch keeps
 * the actor of the tab that minted it, so only its user has to match.
 */
function carriesCurrentIdentity(
  batch: WireBatch,
  currentActor: string,
): boolean {
  const user = actorUser(currentActor)
  return batch.ops.every((op) =>
    batch.restored ? actorUser(op.actor) === user : op.actor === currentActor,
  )
}

/** Consecutive runs of one actor, so each frame claims a single writer. */
function runsByActor(ops: readonly SizedOp[]): SizedOp[][] {
  const runs: SizedOp[][] = []
  for (const sized of ops) {
    const run = runs.at(-1)
    if (run && run[0].op.actor === sized.op.actor) run.push(sized)
    else runs.push([sized])
  }
  return runs
}

/**
 * The wire object each admitted op was measured as. Only an admitted op has
 * one: an op refused at admission is never replayable.
 */
const admittedWires = new WeakMap<Op, DocOp>()

/**
 * The JSON-safe wire snapshot `op` was admitted as, with any later counter
 * lift applied, or undefined if admission refused it. A held op is persisted
 * and resent as this snapshot, never re-serialized from the semantic op,
 * whose values may have changed or whose `toJSON` may answer differently.
 */
export function admittedWire(op: Op): DocOp | undefined {
  return admittedWires.get(op)
}

function noteAdmitted(sized: readonly SizedOp[]): void {
  for (const { op, wire } of sized) admittedWires.set(op, wire)
}

function liftCounter(op: Op, shift: number): Op {
  const counter = op.base_version + shift
  return { ...op, base_version: counter, stamp: [counter, op.actor] }
}

function toWireBatch(workflowId: string, chunk: readonly SizedOp[]): WireBatch {
  return {
    workflowId,
    ops: chunk.map((sized) => sized.op),
    wire: chunk.map((sized) => sized.wire),
  }
}

/** One admit() call after measurement, awaiting commitment in mint order. */
interface Admission {
  workflowId: string | null
  minted: Op[]
  admitted: SizedOp[]
  rejected: Op[]
  cause: unknown
  exhausted: boolean
}

interface InFlight extends WireBatch {
  opIds: Set<string>
  sends: number
  reportedThrow: boolean
  resent: boolean
  parked: boolean
  awaitingTransport: boolean
  sendMayHaveLeft: boolean
  timer: ReturnType<typeof setTimeout> | null
}

export function createOpSender(deps: OpSenderDeps): OpSender {
  const queue: WireBatch[] = []
  let queueHead = 0
  let open: {
    workflowId: string
    ops: SizedOp[]
    chunks?: SizedOp[][]
  } | null = null
  let inFlight: InFlight | null = null
  // One Lamport cursor per workflow, cleared only by that doc's reset: the
  // observed sequence reads 0 between a subscribe and its ack, so only the
  // cursor keeps a re-bound workflow's stamps past ones this actor used there.
  const lastMintedVersions = new Map<string, number>()
  const lastSentVersions = new Map<string, number>()
  let detached = false
  let suspended = false
  let pumping = false
  // Late-result credits: every send a batch leaves the client with may still
  // draw a result, including the send whose silence provoked the resend and
  // the sends of a batch that has already settled. As ANONYMOUS failures
  // (empty id lists, no failure op_id) those are indistinguishable from the
  // current batch's, so one is swallowed per credit rather than risk a
  // mis-attributed settle, which poisons everything downstream of this seam.
  // The cost is not one cycle: a credit reserved for a result that never
  // arrives is never drained, so the next batch's own answer pays for it and
  // reserves another on its resend. Once one result is lost, every later
  // anonymous failure costs a RESULT_TIMEOUT_MS resend, until the host can
  // correlate a result to the send it answers.
  let staleAnonymousBudget = 0
  const retiredOpIds = new Set<string>()
  const mayReportLostEdit = createReportBudget()
  const mayReportSettlementFailure = createReportBudget()
  const mayReportSerializationFailure = createReportBudget()
  const mayReportCounterExhaustion = createReportBudget()

  function observedFloor(): number {
    const floor = (deps.observedCounter() ?? -1) + 1
    return Number.isSafeInteger(floor) ? floor : 0
  }

  function mintBaseVersion(workflowId: string | null): number {
    const observed = Math.max(deps.baseVersion(), observedFloor())
    if (workflowId === null) return observed
    const lastMinted = lastMintedVersions.get(workflowId)
    return lastMinted === undefined
      ? observed
      : Math.max(observed, lastMinted + 1)
  }

  function retire(batch: InFlight, answered: number): void {
    const outstanding = batch.sends - answered
    if (outstanding <= 0) return
    staleAnonymousBudget += outstanding
    for (const opId of batch.opIds) retiredOpIds.add(opId)
  }

  function drainStaleCredit(): void {
    if (staleAnonymousBudget === 0) return
    staleAnonymousBudget--
    if (staleAnonymousBudget === 0) retiredOpIds.clear()
  }

  function reportDegraded(cause: unknown, errorType: string): void {
    reportError(cause, {
      errorType,
      surface: 'agent',
      tags: { feature_area: 'agent', operation: 'sync', outcome: 'degraded' },
    })
  }

  function guardedSettlementNotifier(
    errorType: string,
    code: string,
    disposition?: 'discarded',
  ): (
    outcome: BatchOutcome,
    workflowId: string | null,
    reason?: UnboundAbortReason,
  ) => void {
    let reportedFailure = false
    return (outcome, workflowId, reason) => {
      if (outcome.state !== 'acknowledged')
        reportLostEdit(
          outcome.state,
          outcome.ops,
          {
            code,
            workflowId: workflowId ?? undefined,
            reason,
          },
          { shouldReport: mayReportLostEdit() },
        )
      try {
        if (disposition) deps.onBatchSettled(outcome, workflowId, disposition)
        else deps.onBatchSettled(outcome, workflowId)
      } catch (cause) {
        if (reportedFailure || !mayReportSettlementFailure()) return
        reportedFailure = true
        reportDegraded(cause, errorType)
      }
    }
  }

  const notifyDetachSettlement = guardedSettlementNotifier(
    'failure_settling_agent_op_sender_detach',
    'detached',
  )
  function settle(
    outcome: BatchOutcome,
    code: string,
    reason?: UnboundAbortReason,
  ): void {
    const workflowId = inFlight?.workflowId ?? null
    if (inFlight?.timer) clearTimeout(inFlight.timer)
    inFlight = null
    guardedSettlementNotifier('failure_settling_agent_op_sender', code)(
      outcome,
      workflowId,
      reason,
    )
    pump()
  }

  function shouldPark(batch: InFlight): boolean {
    return (
      suspended &&
      (pendingAbortReason?.workflowId !== batch.workflowId ||
        deps.workflowId() === batch.workflowId)
    )
  }

  function transmit(batch: InFlight, attempt: number): void {
    if (detached || inFlight !== batch) return
    if (!carriesCurrentIdentity(batch, deps.actor())) {
      settleUnbound(batch, 'identity_changed')
      return
    }
    if (shouldPark(batch)) {
      batch.parked = true
      return
    }
    if (deps.workflowId() !== batch.workflowId) {
      settleUnbound(
        batch,
        'unbound',
        pendingAbortReason?.workflowId === batch.workflowId
          ? pendingAbortReason.reason
          : undefined,
      )
      return
    }
    if (!trySend(batch)) {
      if (attempt < SEND_RETRY_LIMIT) {
        batch.timer = setTimeout(
          () => transmit(batch, attempt + 1),
          SEND_RETRY_INTERVAL_MS,
        )
      } else {
        batch.awaitingTransport = true
      }
      return
    }
    batch.awaitingTransport = false
    recordSentCounters(batch)
    batch.sends++
    armResultTimeout(batch)
  }

  function stampAboveObserved(batch: InFlight): void {
    if (batch.sends > 0 || batch.sendMayHaveLeft) return
    const counters = batch.ops.map((op) => op.base_version)
    const floor = Math.max(
      observedFloor(),
      (lastSentVersions.get(batch.workflowId) ?? -1) + 1,
    )
    const shift = floor - Math.min(...counters)
    if (shift > 0 && Number.isSafeInteger(Math.max(...counters) + shift)) {
      batch.ops = batch.ops.map((op) => liftCounter(op, shift))
      batch.wire = batch.wire.map((wire, index) => ({
        ...wire,
        base_version: batch.ops[index].base_version,
        stamp: batch.ops[index].stamp,
      }))
      batch.ops.forEach((op, index) => admittedWires.set(op, batch.wire[index]))
    }
  }

  function recordSentCounters(batch: InFlight): void {
    const highest = Math.max(...batch.ops.map((op) => op.base_version))
    const lastSent = lastSentVersions.get(batch.workflowId) ?? -1
    lastSentVersions.set(batch.workflowId, Math.max(lastSent, highest))
    const lastMinted = lastMintedVersions.get(batch.workflowId) ?? -1
    lastMintedVersions.set(batch.workflowId, Math.max(lastMinted, highest))
  }

  function trySend(batch: InFlight): boolean {
    stampAboveObserved(batch)
    try {
      // A restored batch keeps the tab that minted it: the host derives the
      // writer from the frame's tab, and the op's actor must match it.
      const tab = batch.restored ? actorTab(batch.ops[0].actor) : deps.tab
      return deps.sendOps(batch.workflowId, tab, batch.wire)
    } catch (error) {
      batch.sendMayHaveLeft = true
      recordSentCounters(batch)
      if (!batch.reportedThrow) {
        batch.reportedThrow = true
        reportError(error, {
          surface: 'agent',
          errorType: 'failure_sending_agent_human_ops',
          tags: {
            failure_kind: 'caught_unexpected',
            feature_area: 'agent',
            operation: 'sync',
            outcome: 'recovered',
          },
          level: 'error',
        })
      }
      return false
    }
  }

  let pendingAbortReason: {
    workflowId: string
    reason: UnboundAbortReason | undefined
  } | null = null

  function settleUnbound(
    batch: InFlight,
    code: string,
    reason?: UnboundAbortReason,
  ): void {
    if (inFlight !== batch) return
    retire(batch, 0)
    settle(
      {
        state: batch.sends > 0 ? 'unconfirmed' : 'undeliverable',
        ops: batch.ops,
      },
      code,
      reason,
    )
  }

  function armResultTimeout(batch: InFlight): void {
    if (inFlight !== batch) return
    batch.timer = setTimeout(() => {
      if (inFlight !== batch) return
      if (batch.resent) {
        retire(batch, 0)
        settle({ state: 'unacknowledged', ops: batch.ops }, 'result_timeout')
        return
      }
      if (shouldPark(batch)) {
        batch.parked = true
        return
      }
      batch.resent = true
      batch.reportedThrow = false
      transmit(batch, 0)
    }, RESULT_TIMEOUT_MS)
  }

  function drainOutstanding(
    notify: (outcome: BatchOutcome, workflowId: string | null) => void,
  ): void {
    const unsealed = open
    open = null
    const queued = queue.slice(queueHead)
    queue.length = 0
    queueHead = 0
    const active = inFlight
    inFlight = null
    if (active) {
      const batch = active
      if (batch.timer) clearTimeout(batch.timer)
      retire(batch, 0)
      notify(
        {
          state: batch.sends > 0 ? 'unconfirmed' : 'undeliverable',
          ops: batch.ops,
        },
        batch.workflowId,
      )
    }
    for (const batch of queued) {
      notify({ state: 'undeliverable', ops: batch.ops }, batch.workflowId)
    }
    if (unsealed) {
      for (const chunk of chunkWireOps(unsealed.ops)) {
        notify(
          { state: 'undeliverable', ops: chunk.map((sized) => sized.op) },
          unsealed.workflowId,
        )
      }
    }
  }

  function dequeue(): WireBatch | undefined {
    if (queueHead >= queue.length) return
    const queued = queue[queueHead]
    queueHead++
    if (queueHead === queue.length) {
      queue.length = 0
      queueHead = 0
    } else if (queueHead >= 1_024 && queueHead * 2 >= queue.length) {
      queue.splice(0, queueHead)
      queueHead = 0
    }
    return queued
  }

  function pump(): void {
    if (pumping) return
    pumping = true
    try {
      while (!detached && inFlight === null) {
        const queued = dequeue()
        if (!queued) return
        inFlight = {
          ...queued,
          opIds: new Set(queued.ops.map((op) => op.op_id)),
          sends: 0,
          reportedThrow: false,
          resent: false,
          parked: false,
          awaitingTransport: false,
          sendMayHaveLeft: queued.restored === true,
          timer: null,
        }
        transmit(inFlight, 0)
      }
    } finally {
      pumping = false
    }
  }

  function settleUndeliverableInBoundedGroups(
    ops: Op[],
    notify: (outcome: BatchOutcome, workflowId: string | null) => void,
    workflowId: string | null,
  ): void {
    for (let index = 0; index < ops.length; index += WIRE_MAX_OPS_PER_BATCH) {
      notify(
        {
          state: 'undeliverable',
          ops: ops.slice(index, index + WIRE_MAX_OPS_PER_BATCH),
        },
        workflowId,
      )
    }
  }

  function measureMintedOps(minted: Op[]): {
    admitted: SizedOp[]
    rejected: Op[]
    cause: unknown
  } {
    const measured = minted.map(measureWireOp)
    const rejections = measured.filter((result) => !result.admitted)
    const admitted = measured.flatMap((result) =>
      result.admitted ? [result.sized] : [],
    )
    noteAdmitted(admitted)
    return {
      admitted,
      rejected: rejections.map((rejection) => rejection.op),
      cause: rejections[0]?.cause,
    }
  }

  function mintAdmission(
    operations: GraphOperation[],
    workflowId: string | null,
  ): { minted: Op[]; exhausted: boolean } {
    const baseVersion = mintBaseVersion(workflowId)
    const actor = deps.actor()
    const highest = baseVersion + (operations.length - 1)
    if (!Number.isSafeInteger(highest))
      return {
        minted: mintWireOps(operations, {
          actor,
          baseVersion: Number.MAX_SAFE_INTEGER,
        }),
        exhausted: true,
      }
    const minted = operations.flatMap((operation, index) =>
      mintWireOps([operation], { actor, baseVersion: baseVersion + index }),
    )
    if (workflowId !== null) lastMintedVersions.set(workflowId, highest)
    return { minted, exhausted: false }
  }

  function appendToOpenGroup(workflowId: string, admitted: SizedOp[]): void {
    if (open?.workflowId !== workflowId) seal()
    if (admitted.length === 0) return
    if (open) {
      delete open.chunks
      for (const sized of admitted) open.ops.push(sized)
    } else open = { workflowId, ops: admitted }
  }

  // Admissions in mint order. Measurement runs user-controlled toJSON and
  // commitment runs settlement listeners; either may re-enter admit(). A
  // re-entrant admission takes the slot after the one in progress and is
  // committed by the outermost call, so the open group and the queue receive
  // ops in the order their base_versions were minted.
  const admitting: Admission[] = []
  let flushDeferred = false

  function admit(operations: GraphOperation[]): readonly Op[] {
    if (operations.length === 0) return []
    const workflowId = deps.workflowId()
    const { minted, exhausted } = mintAdmission(operations, workflowId)
    const admission: Admission = {
      workflowId,
      minted,
      admitted: [],
      rejected: [],
      cause: undefined,
      exhausted,
    }
    const nested = admitting.length > 0
    admitting.push(admission)
    if (!exhausted) Object.assign(admission, measureMintedOps(minted))
    if (!nested) commitAdmissions()
    return minted
  }

  function commitAdmissions(): void {
    try {
      for (const admission of admitting) commitAdmission(admission)
    } finally {
      admitting.length = 0
    }
    if (!flushDeferred) return
    flushDeferred = false
    flush()
  }

  function commitAdmission({
    workflowId,
    minted,
    admitted,
    rejected,
    cause,
    exhausted,
  }: Admission): void {
    if (detached) {
      settleUndeliverableInBoundedGroups(
        minted,
        notifyDetachSettlement,
        workflowId,
      )
      return
    }
    const notifyFailure = guardedSettlementNotifier(
      'failure_settling_agent_op_sender',
      workflowId === null ? 'unbound' : 'serialization_failed',
    )
    if (workflowId === null) {
      settleUndeliverableInBoundedGroups(minted, notifyFailure, workflowId)
      return
    }
    if (exhausted) {
      if (mayReportCounterExhaustion()) {
        reportDegraded(
          new RangeError(
            'Agent human op counters left the safe integers; the edit was not sent',
          ),
          'failure_minting_agent_op_counter',
        )
      }
      settleUndeliverableInBoundedGroups(
        minted,
        guardedSettlementNotifier(
          'failure_settling_agent_op_sender',
          'counter_exhausted',
        ),
        workflowId,
      )
      return
    }
    appendToOpenGroup(workflowId, admitted)
    if (rejected.length === 0) return
    if (mayReportSerializationFailure()) {
      reportDegraded(cause, 'failure_serializing_agent_op_sender')
    }
    settleUndeliverableInBoundedGroups(rejected, notifyFailure, workflowId)
  }

  function seal(): void {
    if (!open) return
    const { workflowId, ops, chunks } = open
    open = null
    for (const chunk of chunks ?? chunkWireOps(ops)) {
      queue.push(toWireBatch(workflowId, chunk))
    }
  }

  function flush(): void {
    if (admitting.length > 0) {
      flushDeferred = true
      return
    }
    seal()
    pump()
  }

  function resultBatch(result: OpsResultView): InFlight | null {
    if (inFlight === null) return null
    if (result.workflowId && result.workflowId !== inFlight.workflowId)
      return null
    return inFlight
  }

  function resultOpIds(result: OpsResultView): string[] {
    return [
      ...result.applied,
      ...result.skipped,
      ...(result.failed?.op_id ? [result.failed.op_id] : []),
    ]
  }

  function settleResult(batch: InFlight, result: OpsResultView): void {
    retire(batch, 1)
    // An earlier page may already have sent a restored batch, so its first
    // send here is a resend too: a skipped op may be that page's lost send.
    const resent = batch.sends > 1 || batch.restored === true
    settle(
      {
        state: 'acknowledged',
        ops: batch.ops,
        result,
        ...(resent && { resent: true }),
      },
      'host_result',
    )
  }

  function settleIdentifiedResult(
    batch: InFlight | null,
    result: OpsResultView,
    opIds: readonly string[],
  ): void {
    if (batch && opIds.some((opId) => batch.opIds.has(opId))) {
      settleResult(batch, result)
      return
    }
    if (opIds.some((opId) => retiredOpIds.has(opId))) drainStaleCredit()
  }

  function handleOpsResult(result: OpsResultView): void {
    if (detached) return
    if (inFlight === null && staleAnonymousBudget === 0) return
    const opIds = resultOpIds(result)
    const batch = resultBatch(result)
    if (opIds.length > 0) return settleIdentifiedResult(batch, result, opIds)
    if (batch === null || staleAnonymousBudget > 0) {
      drainStaleCredit()
      return
    }
    if (batch.sends === 0) return
    settleResult(batch, result)
  }

  const unsubscribe = deps.onOpsResult(handleOpsResult)

  return {
    enqueue(operations) {
      seal()
      admit(operations)
      flush()
    },
    admit,
    flush,
    pending() {
      // Export records admission times before flush. Count the same batches
      // seal() will send, without transmitting or settling any of them.
      if (open) open.chunks ??= chunkWireOps(open.ops)
      return (
        queue.length -
        queueHead +
        (inFlight ? 1 : 0) +
        (open?.chunks?.length ?? 0)
      )
    },
    pendingOps() {
      const batches = inFlight
        ? [{ workflowId: inFlight.workflowId, ops: inFlight.ops }]
        : []
      const unsealed = open
        ? [{ workflowId: open.workflowId, ops: open.ops.map((s) => s.op) }]
        : []
      const queued = queue
        .slice(queueHead)
        .map(({ workflowId, ops }) => ({ workflowId, ops }))
      return [...batches, ...queued, ...unsealed]
    },
    suspend() {
      suspended = true
    },
    resume() {
      suspended = false
      if (inFlight?.parked) {
        inFlight.parked = false
        inFlight.resent = inFlight.sends > 0
        transmit(inFlight, 0)
      }
    },
    restore(workflowId, ops) {
      if (detached || ops.length === 0) return
      const sized = ops.flatMap((op) => {
        const measured = measureWireOp(op)
        return measured.admitted ? [measured.sized] : []
      })
      noteAdmitted(sized)
      const batches = runsByActor(sized).flatMap((run) =>
        chunkWireOps(run).map((chunk): WireBatch => ({
          ...toWireBatch(workflowId, chunk),
          restored: true,
        })),
      )
      if (batches.length === 0) return
      const highest = Math.max(...sized.map(({ op }) => op.base_version))
      for (const versions of [lastMintedVersions, lastSentVersions])
        versions.set(
          workflowId,
          Math.max(versions.get(workflowId) ?? -1, highest),
        )
      queue.splice(queueHead, 0, ...batches)
      pump()
    },
    retryTransport() {
      if (!inFlight?.awaitingTransport) return
      inFlight.awaitingTransport = false
      transmit(inFlight, 0)
    },
    abortIfUnbound(reason) {
      if (inFlight && deps.workflowId() !== inFlight.workflowId) {
        const previousAbortReason = pendingAbortReason
        pendingAbortReason = { workflowId: inFlight.workflowId, reason }
        try {
          settleUnbound(inFlight, 'unbound', reason)
        } finally {
          pendingAbortReason = previousAbortReason
        }
      }
    },
    abortForIdentityChange() {
      drainOutstanding(
        guardedSettlementNotifier(
          'failure_settling_agent_op_sender_identity_change',
          'identity_changed',
          'discarded',
        ),
      )
    },
    abortAll() {
      const resetWorkflowId = deps.workflowId()
      if (resetWorkflowId !== null) {
        lastMintedVersions.delete(resetWorkflowId)
        lastSentVersions.delete(resetWorkflowId)
      }
      drainOutstanding(
        guardedSettlementNotifier(
          'failure_settling_agent_op_sender_abort',
          'doc_reset',
          'discarded',
        ),
      )
    },
    sealPendingOpIds() {
      seal()
      pump()
      const ids = new Set<string>()
      if (inFlight) for (const opId of inFlight.opIds) ids.add(opId)
      for (const batch of queue.slice(queueHead))
        for (const op of batch.ops) ids.add(op.op_id)
      return ids
    },
    abortOps(opIds, code = 'doc_reset', disposition) {
      if (opIds.size === 0) return false
      const carries = (ops: readonly Op[]) =>
        ops.some((op) => opIds.has(op.op_id))
      const notify = guardedSettlementNotifier(
        'failure_settling_agent_op_sender_abort',
        code,
        disposition,
      )
      let settled = false
      const queued = queue.slice(queueHead)
      queue.length = 0
      queueHead = 0
      for (const batch of queued) if (!carries(batch.ops)) queue.push(batch)
      const active = inFlight
      if (active && carries(active.ops)) {
        if (active.timer) clearTimeout(active.timer)
        inFlight = null
        retire(active, 0)
        settled = true
        notify(
          {
            state: active.sends > 0 ? 'unconfirmed' : 'undeliverable',
            ops: active.ops,
          },
          active.workflowId,
        )
      }
      for (const batch of queued) {
        if (!carries(batch.ops)) continue
        settled = true
        notify({ state: 'undeliverable', ops: batch.ops }, batch.workflowId)
      }
      pump()
      return settled
    },
    detach() {
      if (detached) return
      detached = true
      try {
        drainOutstanding(notifyDetachSettlement)
        // The listener is inert once detached. Release late-result bookkeeping
        // even if an injected unsubscribe implementation fails below.
        staleAnonymousBudget = 0
        retiredOpIds.clear()
      } finally {
        try {
          unsubscribe()
        } catch (cause) {
          reportDegraded(cause, 'failure_unsubscribing_agent_op_sender')
        }
      }
    },
  }
}
