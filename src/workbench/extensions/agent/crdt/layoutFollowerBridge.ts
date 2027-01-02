import { reportError } from '@comfyorg/telemetry/reportError'

import { assert } from '@/base/assert'

import { wireLog } from './crdtLog'
import type {
  DocFrameClient,
  DocOp,
  DocReseedResult,
  DocReset,
  DocSubscribed,
  DocUpdate,
} from './docFrameClient'
import {
  RESEED_CONFLICT,
  STALE_SCHEMA_RESEED_REQUIRED,
  invalidatesConfirmedSubscribe,
} from './docFrameCodes'
import { FollowerDoc } from './followerDoc'
import { FollowerSchemaError, assertReadableSchema } from './schemaGuard'

export interface ClassifiedDocUpdate extends DocUpdate {
  catchUp: boolean
  beforeSubscribeAck?: boolean
}

export function isLiveAgentUpdate(
  update: Pick<DocUpdate, 'actor'> &
    Partial<Pick<ClassifiedDocUpdate, 'catchUp'>>,
): boolean {
  return update.catchUp === false && update.actor?.startsWith('agent:') === true
}

function trySend(send: () => boolean): boolean {
  try {
    return send()
  } catch (error) {
    reportError(error, {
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
    wireLog.warn('frame_send_failed', 'outbound doc frame dropped', error)
    return false
  }
}

export class LayoutFollowerBridge extends EventTarget {
  private followerDoc = new FollowerDoc()
  private lineageWorkflowId: string | null = null
  private lineageSeq: number | null = null
  private desiredWorkflowId: string | null = null
  private sentWorkflowId: string | null = null
  private schemaError: FollowerSchemaError | null = null
  private lastSeq: number | null = null
  private attemptFirstSeq: number | null = null
  private attemptLastSeq: number | null = null
  private integratedSeq: number | null = null
  private ackSeq: number | null = null
  private catchUpPending = false
  private pendingReseedWorkflowId: string | null = null
  private reseedToken: { workflowId: string; expectedSeq: number } | null = null
  private reseedBlockedUntilConfirmedWorkflowId: string | null = null

  constructor(private readonly client: DocFrameClient) {
    super()
    client.addEventListener('doc_update', this.onDocUpdate)
    client.addEventListener('doc_reset', this.onDocReset)
    client.addEventListener('doc_subscribed', this.onDocSubscribed)
    client.addEventListener('doc_ops_result', this.forwardFrame)
    client.addEventListener('doc_reseed_result', this.onDocReseedResult)
  }

  get follower(): FollowerDoc {
    return this.followerDoc
  }

  get subscribedWorkflowId(): string | null {
    return this.sentWorkflowId
  }

  get currentLineageSeq(): number | null {
    return this.lineageSeq
  }

  get lastSequence(): number {
    return Math.max(this.lastSeq ?? 0, this.ackSeq ?? 0)
  }

  get isCatchingUp(): boolean {
    return (
      this.sentWorkflowId !== null &&
      (this.ackSeq === null || this.catchUpPending)
    )
  }

  get isSubscribeBaselineIntegrated(): boolean {
    return (
      this.ackSeq !== null &&
      this.integratedSeq !== null &&
      this.integratedSeq >= this.ackSeq &&
      this.schemaError === null
    )
  }

  get isPreMintBaseline(): boolean {
    return (
      this.ackSeq === 0 &&
      this.lastSeq === null &&
      this.integratedSeq === null &&
      this.schemaError === null
    )
  }

  get lastSchemaError(): FollowerSchemaError | null {
    return this.schemaError
  }

  get hasPendingSubscribe(): boolean {
    return (
      this.desiredWorkflowId !== null &&
      this.sentWorkflowId !== this.desiredWorkflowId
    )
  }

  subscribe(workflowId: string, knownLineageSeq: number | null = null): void {
    const lineage = this.lineageWorkflowId
    if (this.desiredWorkflowId !== workflowId) {
      this.reseedBlockedUntilConfirmedWorkflowId = null
      this.reseedToken = null
    }
    this.lineageWorkflowId = workflowId
    this.desiredWorkflowId = workflowId
    if (lineage !== null && lineage !== workflowId) {
      this.dropDocForNewLineage()
      this.lineageSeq = knownLineageSeq
      this.dispatchEvent(
        new CustomEvent('follower_replaced', { detail: { workflowId } }),
      )
      this.reconcile()
      return
    }
    this.lineageSeq ??= knownLineageSeq
    this.reconcile()
  }

  reconcile(): boolean {
    const desired = this.desiredWorkflowId
    if (this.sentWorkflowId !== null && this.sentWorkflowId !== desired) {
      const sent = this.sentWorkflowId
      this.sentWorkflowId = null
      trySend(() => this.client.unsubscribe(sent))
    }
    if (desired === null || this.sentWorkflowId === desired) return false
    if (
      trySend(() =>
        this.client.subscribe(
          desired,
          this.follower.stateVector(),
          this.lineageSeq ?? 0,
        ),
      )
    ) {
      this.sentWorkflowId = desired
      this.attemptFirstSeq = null
      this.attemptLastSeq = null
      this.ackSeq = null
      this.catchUpPending = false
      this.dispatchEvent(
        new CustomEvent('doc_subscribe_sent', {
          detail: { workflowId: desired },
        }),
      )
      return true
    }
    return false
  }

  resubscribe(): boolean {
    this.sentWorkflowId = null
    return this.reconcile()
  }

  reconnect(): void {
    this.reseedBlockedUntilConfirmedWorkflowId = null
    this.reseedToken = null
    this.resubscribe()
  }

  unsubscribe(): void {
    this.desiredWorkflowId = null
    this.reconcile()
  }

  reseed(workflowId: string, workflow: Record<string, unknown>): boolean {
    const expectedSeq = this.reseedSequenceFor(workflowId)
    if (expectedSeq === null) {
      assert(
        false,
        'followers send a whole canvas only to answer a current stale-schema refusal — see ADR-CRDT-FOLLOWER-in-app-agent-crdt-follower-and-distribution-resolved-boundaries',
        { workflowId },
      )
      return false
    }
    this.reseedToken = null
    if (!trySend(() => this.client.reseed(workflowId, expectedSeq, workflow)))
      return false
    this.pendingReseedWorkflowId = workflowId
    return true
  }

  canReseed(workflowId: string): boolean {
    return this.reseedSequenceFor(workflowId) !== null
  }

  private reseedSequenceFor(workflowId: string): number | null {
    const token = this.reseedToken
    return token?.workflowId === workflowId &&
      workflowId === this.desiredWorkflowId &&
      workflowId !== this.reseedBlockedUntilConfirmedWorkflowId
      ? token.expectedSeq
      : null
  }

  sendHumanOps(tab: string, ops: DocOp[]): void {
    const workflowId = this.sentWorkflowId
    if (workflowId === null || ops.length === 0) return
    trySend(() => this.client.sendOps(workflowId, tab, ops))
  }

  destroy(): void {
    try {
      this.unsubscribe()
    } finally {
      this.client.removeEventListener('doc_update', this.onDocUpdate)
      this.client.removeEventListener('doc_reset', this.onDocReset)
      this.client.removeEventListener('doc_subscribed', this.onDocSubscribed)
      this.client.removeEventListener('doc_ops_result', this.forwardFrame)
      this.client.removeEventListener(
        'doc_reseed_result',
        this.onDocReseedResult,
      )
      this.desiredWorkflowId = null
      this.sentWorkflowId = null
      this.followerDoc.destroy()
    }
  }

  private readonly onDocUpdate: EventListener = (event) => {
    if (!(event instanceof CustomEvent)) return
    const update = event.detail as DocUpdate
    if (update.workflowId !== this.sentWorkflowId) return
    if (this.rejectForeignLineageUpdate(update)) return

    const isCatchUp = this.catchUpPending && update.seq === this.ackSeq
    if (this.rejectStaleUpdate(update, isCatchUp)) return

    if (this.rejectSequenceGap(update)) return
    this.recordAppliedSequence(update.seq)
    this.follower.applyRemoteUpdate(update.update)
    this.recordIntegratedSequence(update.seq, isCatchUp)

    if (!this.isReadableUpdate(update)) return

    const classifiedUpdate: ClassifiedDocUpdate = {
      ...update,
      beforeSubscribeAck: this.ackSeq === null,
      catchUp: isCatchUp,
    }
    this.dispatchEvent(
      new CustomEvent('doc_update', {
        detail: classifiedUpdate,
      }),
    )
  }

  private rejectForeignLineageUpdate(update: DocUpdate): boolean {
    if (
      update.lineageSeq !== undefined &&
      this.lineageSeq !== null &&
      update.lineageSeq !== this.lineageSeq
    ) {
      const reset: DocReset = {
        workflowId: update.workflowId,
        seq: update.seq,
        lineageSeq: update.lineageSeq,
        actor: update.actor,
      }
      this.dispatchEvent(new CustomEvent('doc_reset', { detail: reset }))
      this.dropDocForNewLineage()
      this.lineageSeq = update.lineageSeq
      this.resubscribe()
      this.dispatchEvent(
        new CustomEvent('follower_replaced', { detail: reset }),
      )
      return true
    }
    this.lineageSeq ??= update.lineageSeq ?? null
    return false
  }

  private rejectStaleUpdate(update: DocUpdate, isCatchUp: boolean): boolean {
    if (isCatchUp || this.lastSeq === null || update.seq > this.lastSeq)
      return false
    this.dispatchEvent(
      new CustomEvent('doc_stale', {
        detail: { workflowId: update.workflowId, seq: update.seq },
      }),
    )
    return true
  }

  private recordAppliedSequence(seq: number): void {
    this.lastSeq = Math.max(this.lastSeq ?? seq, seq)
    this.attemptFirstSeq ??= seq
    this.attemptLastSeq = Math.max(this.attemptLastSeq ?? seq, seq)
  }

  private rejectSequenceGap(update: DocUpdate): boolean {
    const baseline =
      this.ackSeq === null
        ? this.attemptLastSeq
        : Math.max(this.attemptLastSeq ?? 0, this.ackSeq)
    if (baseline === null || update.seq <= baseline + 1) return false
    this.reportGap(update.workflowId, baseline + 1, update.seq)
    return true
  }

  private rejectPreAckGap(workflowId: string): void {
    if (
      this.ackSeq === null ||
      this.attemptFirstSeq === null ||
      this.attemptFirstSeq <= this.ackSeq + 1
    )
      return
    this.reportGap(workflowId, this.ackSeq + 1, this.attemptFirstSeq)
  }

  private reportGap(workflowId: string, expected: number, received: number) {
    this.dispatchEvent(
      new CustomEvent('doc_gap', {
        detail: { workflowId, expected, received },
      }),
    )
    this.resubscribe()
  }

  private isReadableUpdate(update: DocUpdate): boolean {
    try {
      assertReadableSchema(this.follower.doc)
      this.schemaError = null
      return true
    } catch (error) {
      if (!(error instanceof FollowerSchemaError)) throw error
      this.schemaError = error
      this.dispatchEvent(
        new CustomEvent('schema_error', {
          detail: { workflowId: update.workflowId, found: error.found },
        }),
      )
      return false
    }
  }

  private readonly onDocReset: EventListener = (event) => {
    if (!(event instanceof CustomEvent)) return
    const reset = event.detail as DocReset
    if (reset.workflowId !== this.sentWorkflowId) return
    this.dispatchEvent(new CustomEvent('doc_reset', { detail: reset }))
    this.dropDocForNewLineage()
    this.lineageSeq = reset.lineageSeq
    this.resubscribe()
    this.dispatchEvent(new CustomEvent('follower_replaced', { detail: reset }))
  }

  private dropDocForNewLineage(): void {
    this.followerDoc.destroy()
    this.followerDoc = new FollowerDoc()
    this.schemaError = null
    this.lastSeq = null
    this.attemptFirstSeq = null
    this.attemptLastSeq = null
    this.integratedSeq = null
    this.ackSeq = null
    this.catchUpPending = false
  }

  private readonly onDocSubscribed: EventListener = (event) => {
    if (!(event instanceof CustomEvent)) return
    const subscribed = event.detail as DocSubscribed
    if (subscribed.workflowId !== this.sentWorkflowId) return
    if (
      !subscribed.ok &&
      this.ackSeq !== null &&
      !invalidatesConfirmedSubscribe(subscribed.code)
    )
      return
    this.reseedToken =
      subscribed.workflowId !== this.reseedBlockedUntilConfirmedWorkflowId &&
      !subscribed.ok &&
      subscribed.code === STALE_SCHEMA_RESEED_REQUIRED &&
      subscribed.expectedSeq
        ? {
            workflowId: subscribed.workflowId,
            expectedSeq: subscribed.expectedSeq,
          }
        : null
    if (!subscribed.ok) {
      this.ackSeq = null
      this.catchUpPending = false
      this.sentWorkflowId = null
      this.dispatchEvent(new CustomEvent(event.type, { detail: event.detail }))
      return
    }
    this.adoptSubscribedLineage(subscribed)
    this.reseedBlockedUntilConfirmedWorkflowId = null
    this.ackSeq = subscribed.seq ?? 0
    this.catchUpPending = this.ackSeq > 0
    this.dispatchEvent(new CustomEvent(event.type, { detail: event.detail }))
    this.rejectPreAckGap(subscribed.workflowId)
  }

  private adoptSubscribedLineage(subscribed: DocSubscribed): void {
    const lineageSeq = subscribed.lineageSeq
    if (
      lineageSeq !== undefined &&
      this.lineageSeq !== null &&
      lineageSeq !== this.lineageSeq
    ) {
      const reset: DocReset = {
        workflowId: subscribed.workflowId,
        seq: subscribed.seq ?? 0,
        lineageSeq,
      }
      this.dispatchEvent(new CustomEvent('doc_reset', { detail: reset }))
      this.dropDocForNewLineage()
      this.dispatchEvent(
        new CustomEvent('follower_replaced', { detail: reset }),
      )
    }
    this.lineageSeq = lineageSeq ?? this.lineageSeq
  }

  private recordIntegratedSequence(seq: number, isCatchUp: boolean): void {
    if (isCatchUp) {
      this.catchUpPending = false
      this.integratedSeq = Math.max(
        this.integratedSeq ?? 0,
        this.lastSeq ?? seq,
      )
    } else if (
      (this.integratedSeq !== null && seq === this.integratedSeq + 1) ||
      (this.ackSeq === 0 && seq === 1)
    ) {
      this.integratedSeq = seq
    }
  }

  private readonly onDocReseedResult: EventListener = (event) => {
    if (!(event instanceof CustomEvent)) return
    const result = event.detail as DocReseedResult
    if (result.workflowId !== this.pendingReseedWorkflowId) return
    this.pendingReseedWorkflowId = null
    this.dispatchEvent(new CustomEvent(event.type, { detail: result }))
    if (result.workflowId !== this.desiredWorkflowId) return
    if (!result.ok && result.code !== RESEED_CONFLICT) return
    this.reseedBlockedUntilConfirmedWorkflowId = result.workflowId
    const reset: DocReset = {
      workflowId: result.workflowId,
      seq: result.seq ?? 0,
      lineageSeq: result.seq ?? 0,
      actor: 'system:client-seed',
    }
    this.dispatchEvent(new CustomEvent('doc_reset', { detail: reset }))
    this.dropDocForNewLineage()
    this.lineageSeq = reset.lineageSeq
    this.resubscribe()
    this.dispatchEvent(new CustomEvent('follower_replaced', { detail: reset }))
  }

  private readonly forwardFrame: EventListener = (event) => {
    if (!(event instanceof CustomEvent)) return
    this.dispatchEvent(new CustomEvent(event.type, { detail: event.detail }))
  }
}
