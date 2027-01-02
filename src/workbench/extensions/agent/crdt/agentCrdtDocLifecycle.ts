import { reportError } from '@comfyorg/telemetry/reportError'
import { once } from 'es-toolkit'

import { safeSessionStorage } from '@/base/storage/safeStorage'
import { createUuidv4 } from '@/utils/uuid'

import { recordDevEvent } from './crdtLog'
import type {
  CatalogRefusalDetail,
  PermanentDocSubscribeRefusalCode,
  RetryableDocSubscribeRefusalTelemetryCode,
} from './docFrameCodes'
import {
  invalidatesConfirmedSubscribe,
  isPermanentSubscribeRefusalCode,
  retryableDocSubscribeRefusalTelemetryCode,
} from './docFrameCodes'
import {
  STALE_AFTER_MS,
  SUBSCRIBE_ACK_MAX_TIMEOUTS,
  SUBSCRIBE_ACK_TIMEOUT_MS,
  SUBSCRIBE_CATCHUP_GRACE_MS,
} from './lifecycleTiming'

const DOC_ID_SESSION_KEY = 'Comfy.Agent.CrdtDocId'
const DOC_ID_TTL_MS = 5 * 60 * 1000
const DOC_ID_REFRESH_INTERVAL_MS = DOC_ID_TTL_MS / 2

const SUBSCRIBE_RETRY_BASE_MS = 500
const SUBSCRIBE_RETRY_MAX_ATTEMPTS = 6

const MAX_TAG_VALUE_LENGTH = 200

function catalogRefusalTags(
  catalog: CatalogRefusalDetail | undefined,
): Record<string, string | number | undefined> {
  if (!catalog) return {}
  let joined = ''
  for (const name of catalog.refusedClasses ?? []) {
    const next = joined === '' ? name : `${joined},${name}`
    if (next.length <= MAX_TAG_VALUE_LENGTH) joined = next
  }
  return {
    ...(joined !== '' && { refused_classes: joined }),
    refused_total: catalog.refusedTotal,
  }
}

export type SubscribeGiveUpReason = 'refused' | 'retry_exhausted' | 'timeout'

export interface RecoverableGiveUpReport {
  refusalCode?: RetryableDocSubscribeRefusalTelemetryCode
}

const SILENT_PERMANENT_REFUSAL_CODES: ReadonlySet<PermanentDocSubscribeRefusalCode> =
  new Set(['unsupported'])

function isNotifyingPermanentRefusalCode(
  code: PermanentDocSubscribeRefusalCode,
): boolean {
  return !SILENT_PERMANENT_REFUSAL_CODES.has(code)
}

const pageSessionNonce = once(createUuidv4)

interface PersistedDocIdRecord {
  docId: string
  nonce: string
  expiresAt: number
}

function persistDocId(docId: string): void {
  try {
    const record: PersistedDocIdRecord = {
      docId,
      nonce: pageSessionNonce(),
      expiresAt: Date.now() + DOC_ID_TTL_MS,
    }
    safeSessionStorage.setItem(DOC_ID_SESSION_KEY, JSON.stringify(record))
  } catch {
    return
  }
}

function readPersistedDocId(): string | null {
  try {
    const raw = safeSessionStorage.getItem(DOC_ID_SESSION_KEY)
    if (!raw) return null
    const record = JSON.parse(raw) as Partial<PersistedDocIdRecord>
    if (
      typeof record.docId !== 'string' ||
      record.docId.length === 0 ||
      typeof record.nonce !== 'string' ||
      typeof record.expiresAt !== 'number'
    ) {
      return null
    }
    if (record.nonce !== pageSessionNonce()) return null
    if (Date.now() >= record.expiresAt) return null
    return record.docId
  } catch {
    return null
  }
}

function clearPersistedDocId(): void {
  safeSessionStorage.removeItem(DOC_ID_SESSION_KEY)
}

export class AgentCrdtDocLifecycle {
  private subscribeRetryTimer: ReturnType<typeof setTimeout> | null = null
  private subscribeRetryAttempt = 0
  private staleProbeTimer: ReturnType<typeof setTimeout> | null = null
  private ackTimer: ReturnType<typeof setTimeout> | null = null
  private ackTimeouts = 0
  private gaveUp = false
  private recoverableGiveUpReason: Extract<
    SubscribeGiveUpReason,
    'retry_exhausted' | 'timeout'
  > | null = null
  private lastReportedRecoverableWorkflowId: string | null = null
  private lastNotifiedGiveUpWorkflowId: string | null = null
  private confirmedSinceLastSend = false
  private lastPersistedAt = 0
  private lastRetryableRefusalCode: RetryableDocSubscribeRefusalTelemetryCode | null =
    null
  private lastConfirmedAt: number | null = null
  private usedCatchUpGrace = false
  private socketClosed = false
  private silenceReconnectSpent = false

  constructor(
    private readonly workflowId: () => string | null,
    private readonly resubscribe: () => boolean | void,
    private readonly onGaveUp: (
      reason: SubscribeGiveUpReason,
      report?: RecoverableGiveUpReport,
    ) => void,
    private readonly reconnectTransport?: () => void,
  ) {}

  readPersistedDocId(): string | null {
    return readPersistedDocId()
  }

  clearPersistedDocId(): void {
    clearPersistedDocId()
  }

  onSubscribeConfirmed(): void {
    this.clearAckTimer()
    this.lastConfirmedAt = Date.now()
    this.lastRetryableRefusalCode = null
    this.gaveUp = false
    this.silenceReconnectSpent = false
    this.recoverableGiveUpReason = null
    this.confirmedSinceLastSend = true
    this.resetNotifiedGiveUp()
    this.clearSubscribeRetry()
    if (this.usedCatchUpGrace) {
      this.armStaleProbe()
    } else {
      this.usedCatchUpGrace = true
      this.armStaleProbe(SUBSCRIBE_CATCHUP_GRACE_MS)
    }
    const workflowId = this.workflowId()
    if (workflowId !== null) this.persistConfirmedDocId(workflowId)
  }

  isLateSubscribeRefusal(code: unknown): boolean {
    return this.confirmedSinceLastSend && !invalidatesConfirmedSubscribe(code)
  }

  onSubscribeRefused(code?: string, catalog?: CatalogRefusalDetail): boolean {
    if (this.isLateSubscribeRefusal(code)) return false
    this.confirmedSinceLastSend = false
    if (code !== undefined && isPermanentSubscribeRefusalCode(code)) {
      const supersedesRecoverableGiveUp = this.recoverableGiveUpReason !== null
      this.recoverableGiveUpReason = null
      if (supersedesRecoverableGiveUp) this.gaveUp = false
      this.clearAckTimer()
      this.clearStaleProbe()
      return this.giveUpPermanently(
        code,
        isNotifyingPermanentRefusalCode(code),
        code === 'catalog_mismatch' ? catalog : undefined,
      )
    }
    this.clearAckTimer()
    this.clearStaleProbe()
    this.recordRetryableRefusal(code)
    this.scheduleSubscribeRetry()
    return false
  }

  recordRetryableRefusal(code?: string): void {
    this.lastRetryableRefusalCode =
      retryableDocSubscribeRefusalTelemetryCode(code)
  }

  refusalIsFinal(): boolean {
    return !this.confirmedSinceLastSend && this.subscribeRetryTimer === null
  }

  stopProbing(): void {
    this.clearAckTimer()
    this.clearSubscribeRetry()
    this.clearStaleProbe()
    this.gaveUp = true
    this.recoverableGiveUpReason = null
  }

  awaitReconnect(): void {
    this.clearAckTimer()
    this.clearStaleProbe()
  }

  onSubscribeSent(workflowId: string): void {
    this.clearAckTimer()
    this.confirmedSinceLastSend = false
    if (this.gaveUp) return
    this.ackTimer = setTimeout(() => {
      this.ackTimer = null
      if (this.workflowId() !== workflowId) return
      this.ackTimeouts += 1
      if (
        this.ackTimeouts >= SUBSCRIBE_ACK_MAX_TIMEOUTS ||
        this.subscribeRetryAttempt >= SUBSCRIBE_RETRY_MAX_ATTEMPTS
      ) {
        if (this.reopenSilentSocket(workflowId)) return
        this.giveUp(
          workflowId,
          this.subscribeRetryAttempt >= SUBSCRIBE_RETRY_MAX_ATTEMPTS
            ? 'retry_exhausted'
            : 'timeout',
        )
        return
      }
      this.subscribeRetryAttempt += 1
      recordDevEvent('subscribe_ack_timeout', {
        attempt: this.subscribeRetryAttempt,
        workflowId,
      })
      this.resubscribeOrScheduleRetry()
    }, SUBSCRIBE_ACK_TIMEOUT_MS)
  }

  onReconnected(): void {
    this.resetForNewAttempt()
  }

  onSocketClosed(): void {
    this.clearAckTimer()
    this.clearSubscribeRetry()
    this.clearStaleProbe()
    this.socketClosed = true
  }

  onDocumentUpdate(): void {
    this.usedCatchUpGrace = false
    if (this.staleProbeTimer !== null) this.armStaleProbe()
    this.refreshPersistedDocId()
  }

  onDocumentResult(): void {
    this.usedCatchUpGrace = false
    if (this.staleProbeTimer === null) return
    this.armStaleProbe()
    this.refreshPersistedDocId()
  }

  clearStaleProbe(): void {
    if (this.staleProbeTimer !== null) {
      clearTimeout(this.staleProbeTimer)
      this.staleProbeTimer = null
    }
  }

  private shouldDeferSubscribe(): boolean {
    return this.gaveUp || this.socketClosed || this.subscribeRetryTimer !== null
  }

  clearForRetarget(): void {
    this.resetForActivityChange()
    this.clearForNewDocument()
  }

  resetForActivityChange(): void {
    this.resetForNewAttempt()
    this.silenceReconnectSpent = false
    this.resetNotifiedGiveUp()
  }

  clearForNewDocument(): void {
    this.resetNotifiedGiveUp()
    this.lastRetryableRefusalCode = null
    this.lastConfirmedAt = null
  }

  refresh(): void {
    if (this.shouldDeferSubscribe()) return
    this.resubscribeOrScheduleRetry()
  }

  retry(): boolean {
    const reason = this.recoverableGiveUpReason
    if (reason === null) return false
    this.resetForNewAttempt()
    if (this.resubscribe() === true) return true
    this.gaveUp = true
    this.recoverableGiveUpReason = reason
    return false
  }

  private resetNotifiedGiveUp(): void {
    this.lastNotifiedGiveUpWorkflowId = null
    this.lastReportedRecoverableWorkflowId = null
  }

  destroy(): void {
    this.clearForRetarget()
  }

  private persistConfirmedDocId(docId: string): void {
    persistDocId(docId)
    this.lastPersistedAt = Date.now()
  }

  private refreshPersistedDocId(): void {
    const workflowId = this.workflowId()
    if (workflowId === null) return
    if (Date.now() - this.lastPersistedAt < DOC_ID_REFRESH_INTERVAL_MS) return
    this.persistConfirmedDocId(workflowId)
  }

  private armStaleProbe(delayMs: number = STALE_AFTER_MS): void {
    this.clearStaleProbe()
    const isCatchUpProbe = delayMs !== STALE_AFTER_MS
    this.staleProbeTimer = setTimeout(() => {
      this.staleProbeTimer = null
      if (this.gaveUp) return
      this.armStaleProbe()
      if (this.ackTimer !== null) return
      recordDevEvent(isCatchUpProbe ? 'catchup_probe' : 'stale_probe', {
        workflowId: this.workflowId(),
      })
      this.resubscribeOrScheduleRetry()
    }, delayMs)
  }

  private resetForNewAttempt(): void {
    this.clearAckTimer()
    this.clearSubscribeRetry()
    this.clearStaleProbe()
    this.gaveUp = false
    this.recoverableGiveUpReason = null
    this.usedCatchUpGrace = false
    this.socketClosed = false
  }

  private reopenSilentSocket(workflowId: string): boolean {
    if (this.reconnectTransport === undefined || this.silenceReconnectSpent)
      return false
    if (this.ackTimeouts < SUBSCRIBE_ACK_MAX_TIMEOUTS) return false
    this.silenceReconnectSpent = true
    this.onSocketClosed()
    recordDevEvent('subscribe_ack_reconnect', { workflowId })
    this.reconnectTransport()
    return true
  }

  private clearAckTimer(): void {
    if (this.ackTimer !== null) {
      clearTimeout(this.ackTimer)
      this.ackTimer = null
    }
  }

  private giveUpPermanently(
    code: string,
    notify: boolean,
    catalog?: CatalogRefusalDetail,
  ): boolean {
    if (this.gaveUp) return false
    this.gaveUp = true
    this.clearSubscribeRetry()
    if (!notify) return false
    const workflowId = this.workflowId()
    if (workflowId !== null && workflowId === this.lastNotifiedGiveUpWorkflowId)
      return false
    this.lastNotifiedGiveUpWorkflowId = workflowId
    recordDevEvent(
      'subscribe_refused_permanent',
      { code, terminal: true },
      { level: 'warn' },
    )
    reportError(new Error(`agent doc subscribe permanently refused: ${code}`), {
      surface: 'agent',
      errorType: 'failure_confirming_agent_doc_subscribe',
      level: 'warning',
      tags: {
        feature_area: 'agent',
        operation: 'sync',
        outcome: 'gave_up',
        ...catalogRefusalTags(catalog),
      },
      ...(catalog && {
        context: {
          refused_class_list: catalog.refusedClasses,
        },
      }),
    })
    this.onGaveUp('refused')
    return true
  }

  private giveUp(
    workflowId: string,
    reason: Extract<SubscribeGiveUpReason, 'retry_exhausted' | 'timeout'>,
  ): void {
    this.clearStaleProbe()
    this.gaveUp = true
    this.recoverableGiveUpReason = reason
    recordDevEvent(
      reason === 'timeout' ? 'subscribe_ack_timeout' : 'subscribe_retry',
      { attempt: this.subscribeRetryAttempt, workflowId, terminal: true },
      { level: 'warn' },
    )
    let report: RecoverableGiveUpReport | undefined
    if (workflowId !== this.lastReportedRecoverableWorkflowId) {
      this.lastReportedRecoverableWorkflowId = workflowId
      report = {
        ...(this.lastRetryableRefusalCode !== null && {
          refusalCode: this.lastRetryableRefusalCode,
        }),
      }
      reportError(
        new Error(
          reason === 'timeout'
            ? 'agent doc subscribe was sent but never acknowledged'
            : 'agent doc subscription retries were exhausted',
        ),
        {
          surface: 'agent',
          errorType: 'failure_confirming_agent_doc_subscribe',
          level: 'warning',
          tags: {
            feature_area: 'agent',
            operation: 'sync',
            outcome: 'gave_up',
            ...(this.lastRetryableRefusalCode !== null && {
              refusal_code: this.lastRetryableRefusalCode,
            }),
          },
          ...(this.lastConfirmedAt !== null && {
            context: {
              since_confirm_s: Math.max(
                0,
                Math.round((Date.now() - this.lastConfirmedAt) / 1000),
              ),
            },
          }),
        },
      )
    }
    this.onGaveUp(reason, report)
  }

  private clearSubscribeRetry(): void {
    if (this.subscribeRetryTimer !== null) {
      clearTimeout(this.subscribeRetryTimer)
      this.subscribeRetryTimer = null
    }
    this.subscribeRetryAttempt = 0
    this.ackTimeouts = 0
  }

  private scheduleSubscribeRetry(): void {
    if (this.shouldDeferSubscribe()) return
    const target = this.workflowId()
    if (target === null) return
    if (this.subscribeRetryAttempt >= SUBSCRIBE_RETRY_MAX_ATTEMPTS) {
      this.giveUp(target, 'retry_exhausted')
      return
    }
    const delay = SUBSCRIBE_RETRY_BASE_MS * 2 ** this.subscribeRetryAttempt
    this.subscribeRetryAttempt += 1
    this.subscribeRetryTimer = setTimeout(() => {
      this.subscribeRetryTimer = null
      if (this.workflowId() !== target) return
      recordDevEvent('subscribe_retry', {
        attempt: this.subscribeRetryAttempt,
        workflowId: target,
      })
      this.resubscribeOrScheduleRetry()
    }, delay)
  }

  private resubscribeOrScheduleRetry(): void {
    if (this.resubscribe() !== false) return
    this.clearStaleProbe()
    this.scheduleSubscribeRetry()
  }
}
