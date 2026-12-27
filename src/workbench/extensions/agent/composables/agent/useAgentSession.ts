import { throwIfAborted } from '@comfyorg/api-client/abortSignal'
import { parseNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import type { AgentAnswerRequest } from '@comfyorg/ingest-types'
import { zAgentAskConflict } from '@comfyorg/ingest-types/zod'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import type {
  AgentChatOpenFailureReason,
  AgentErrorClass,
  AgentErrorMetadata,
  AgentRunApprovalRecoveryOutcome,
  AgentSessionRefusalReason,
  AgentStopClickedMetadata,
  AgentStopMethod,
  AgentSyncRefusalCode,
  AgentThreadStartSource,
  AgentWorkflowBindSource,
  AgentWorkflowSyncErrorCode,
} from '@comfyorg/telemetry/types'
import { useIntervalFn } from '@vueuse/core'
import { delay, xor } from 'es-toolkit'
import { computed, ref, shallowReactive, watch } from 'vue'
import { ZodError } from 'zod'
import type { infer as ZodInfer } from 'zod'

import { safeLocalStorage } from '@/base/storage/safeStorage'
import { i18n } from '@/i18n'
import { isCloud } from '@/platform/distribution/types'
import { useSkillPacksStore } from '@/platform/skills/stores/skillPacksStore'
import { clearLegacyAgentStorage } from '@/platform/workflow/persistence/base/storageIO'
import {
  getAccountStorageScope,
  StorageKeys,
} from '@/platform/workflow/persistence/base/storageKeys'
import { findLast } from '@/utils/arrayUtil'
import { createUuidv4 } from '@/utils/uuid'
import { agentClientSessionId } from '@/workbench/extensions/agent/agentClientSession'
import type { SelectedNode } from '@/workbench/extensions/agent/composables/agent/useCanvasSelection'
import type {
  AgentActiveTabData,
  AgentAnswerReceipt,
  AgentMessages,
  AgentTurnReceipt,
  AgentWsEvent,
  TurnId,
} from '@/workbench/extensions/agent/schemas/agentApiSchema'
import {
  isAgentEvent,
  parseAgentWsEvent,
  toTurnId,
  zAgentErrorCode,
  zAttachmentRejection,
  zDisownedWorkflowError,
  zTurnInProgressError,
} from '@/workbench/extensions/agent/schemas/agentApiSchema'
import type { AgentModelSelection } from '@/workbench/extensions/agent/schemas/agentModelFeaturesSchema'
import {
  parseAdmissionError,
  paymentRefusalReporting,
} from '@/workbench/extensions/agent/services/agent/agentAdmissionError'
import type { CanvasSyncEvidence } from '@/workbench/extensions/agent/services/agent/agentEventTransport'
import { latestWorkflowIdOf } from '@/workbench/extensions/agent/services/agent/agentKnownChat'
import type {
  AskUserResolution,
  AssistantMessage,
} from '@/workbench/extensions/agent/services/agent/agentMessageParts'
import { toAskResolution } from '@/workbench/extensions/agent/services/agent/agentMessageParts'
import {
  agentRequestFailureFingerprint,
  describeAgentRequestFailure,
} from '@/workbench/extensions/agent/services/agent/agentRequestFailure'
import type { AgentRequestFailureDiagnostics } from '@/workbench/extensions/agent/services/agent/agentRequestFailure'
import {
  AgentApiError,
  AgentResponseUnreadableError,
  isModelUnavailableRefusal,
} from '@/workbench/extensions/agent/services/agent/agentRestClient'
import type {
  AgentRestClient,
  DraftSnapshot,
  OpenTabsSnapshot,
  PostMessageInput,
} from '@/workbench/extensions/agent/services/agent/agentRestClient'
import {
  isAttachmentKind,
  normalizeAgentTranscript,
} from '@/workbench/extensions/agent/services/agent/agentTranscript'
import type { TranscriptRead } from '@/workbench/extensions/agent/services/agent/agentTranscriptCache'
import { createTranscriptCache } from '@/workbench/extensions/agent/services/agent/agentTranscriptCache'
import { TURN_RECOVERY_DELAYS_MS } from '@/workbench/extensions/agent/services/agent/turnRecoverySchedule'
import type {
  InterruptedTurn,
  LiveTurn,
  PendingSendFailure,
  PendingSendOrigin,
  TurnTab,
  UserAttachment,
} from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentSendGateStore } from '@/workbench/extensions/agent/stores/agent/agentSendGateStore'
import { useAgentWorkflowTabBindingStore } from '@/workbench/extensions/agent/stores/agent/agentWorkflowTabBindingStore'
import type { ComposerAttachment } from '@/workbench/extensions/agent/types/composerAttachment'
import type { WorkflowReference } from '@/workbench/extensions/agent/types/workflowReference'
import { serializeWorkflowReferences } from '@/workbench/extensions/agent/utils/workflowReferenceText'

export interface AgentEventSource {
  subscribe(listener: (raw: unknown) => void): () => void
  /**
   * Receive every frame while some subscriber holds the socket open, without
   * holding it open.
   */
  observe?(observer: (raw: unknown) => void): () => void
  onStatus?(listener: (live: boolean) => void): () => void
}

/** Event sources whose frames already release interrupted turns. */
const releasingInterruptedTurns = new WeakSet<AgentEventSource>()

/**
 * How an interrupted-turn cancel settled. A failure carries the notice text
 * so whichever panel is waiting shows it, since the panel that sent the
 * cancel may have been torn down before it settled.
 */
type InterruptedTurnCancelOutcome =
  | { confirm: true }
  | { confirm: false; notice: string }

/**
 * Cancels in flight for interrupted-turn records, page-wide, each resolving
 * whether it left the record for a confirming read. The record outlives the
 * panel, so a remounted session must find its predecessor's cancel here
 * rather than send a second one for the same turn.
 */
const interruptedTurnCancels = new WeakMap<
  InterruptedTurn,
  Promise<InterruptedTurnCancelOutcome>
>()

/**
 * An interrupted-turn record outlives the panel, so the done frame that
 * releases it must be heard while the panel is closed. The page's socket
 * stays open then whenever another subscriber holds it, and this observer
 * lives as long as the source does.
 */
function releaseInterruptedTurnsOnDone(
  events: AgentEventSource,
  conversationStore: ReturnType<typeof useAgentConversationStore>,
): void {
  if (!events.observe || releasingInterruptedTurns.has(events)) return
  releasingInterruptedTurns.add(events)
  events.observe((raw) => {
    if (typeof raw !== 'object' || raw === null) return
    if ((raw as { type?: unknown }).type !== 'agent_message_done') return
    const parsed = parseAgentWsEvent(raw)
    if (!parsed.success || parsed.data.type !== 'agent_message_done') return
    conversationStore.forgetInterruptedTurn(parsed.data.data.thread_id, {
      turnId: toTurnId(parsed.data.data.message_id),
    })
  })
}

interface SessionNotice {
  level: 'error'
  text: string
}

type SentAttachment = Pick<
  ComposerAttachment,
  'ref' | 'name' | 'previewUrl' | 'mediaUrl' | 'mediaKind'
>

type SentTag = Pick<SelectedNode, 'id' | 'locatorId' | 'address' | 'title'>

function selectionNodeIds({ id, locatorId, address }: SentTag): string[] {
  if (address !== undefined) return [address]
  return locatorId && parseNodeLocatorId(locatorId)?.subgraphUuid ? [] : [id]
}

export interface WorkflowTurnContext {
  id?: string
  tabPath: string
  tabInstanceId?: string
  boundIdAtSend?: string
  canMint?: boolean
}

/** Workflow lookup context pinned at send start, or `null` when absent. */
export type TurnOrigin = { tabPath: string; tabInstanceId?: string } | null

type PromptEditState =
  | { phase: 'idle' }
  | { phase: 'stopping'; turnId: TurnId }
  | { phase: 'ready'; turnId: TurnId }

/**
 * Thread starts the session attributes through its pending source;
 * `history_select` is reported where the history picker resolves, and
 * `workflow_tab_follow` where a tab switch opens its workflow's chat.
 */
export type AgentSessionThreadStartSource = Exclude<
  AgentThreadStartSource,
  'history_select' | 'workflow_tab_follow'
>

export interface OffscreenBlankSendFailure {
  clientMessageId: string
  blankChatId: string
}

export interface AgentSessionDeps {
  rest: AgentRestClient
  events: AgentEventSource
  onThreadStarted?: (source: AgentSessionThreadStartSource) => void
  onBlankSendAccepted?: (blankChatId: string, threadId: string) => void
  onBackgroundTurnAccepted?: (
    ack: AgentTurnReceipt,
    text: string,
    workflowId: string | undefined,
    sendId: string,
  ) => void
  onBlankTurnAccepted?: (ack: AgentTurnReceipt, blankChatId: string) => void
  onOffscreenBlankSendFailed?: (failure: OffscreenBlankSendFailure) => void
  /** Fired right before a turn POST is sent, with the exact workflow id and draft on that request. */
  onTurnDispatched?: (
    clientMessageId: string | undefined,
    workflowId: string | null,
    draft: DraftSnapshot | undefined,
  ) => void
  isDeletedThread?: (threadId: string) => boolean
  onAgentEvent?: (event: AgentWsEvent) => void
  onThreadActivated?: (threadId: string | null) => void
  onAskResolved?: (askId: string) => void
  onBackgroundTranscriptSettled?: (threadId: string) => void
  modelSelection?: (threadId: string | null) => AgentModelSelection | undefined
  onModelUnavailable?: (context: {
    threadId: string | null
    workspaceId: string | null
    modelSelection: AgentModelSelection | undefined
  }) => Promise<void> | void
  /**
   * Re-send the user's credential on an interval while a turn runs, so a long
   * local turn never outlives its token. Off in the cloud, where fetchApi
   * authenticates every request.
   */
  refreshCredentialDuringTurns?: boolean
  workspaceId?: () => string | null
  /**
   * The signed-in account and workspace the panel is serving, or null while a
   * workspace switch is in progress. A transcript read releases an
   * interrupted-turn hold only when this is non-null and unchanged since the
   * read was sent, so a late answer cannot release a queue across a switch.
   */
  accountScope?: () => string | null
  workflow?: {
    /** Resolve fresh versus restored startup before asynchronous hydration. */
    initialize?(hasThread: boolean): void
    // origin, when given, pins resolution to the tab that initiated the send
    // instead of the target selected when this is called - it is read
    // after prepare() so cloud ids it resolves are fresh, but must still
    // describe the pre-await originating tab, not a later switch. See
    // TurnOrigin for why "no origin tab" is a value rather than an omission.
    current(origin?: TurnOrigin): WorkflowTurnContext | undefined
    ambiguousTarget?(origin?: TurnOrigin): boolean
    /**
     * The server accepted a turn on workflowId. turnId is the accepted turn
     * when it is still running, so a result workflow the originating tab does
     * not show (an attached workflow imported as its own draft) can open as
     * that turn's tab. Omitted for a turn stopped on acceptance.
     */
    adopted(
      workflowId: string,
      sent: WorkflowTurnContext | undefined,
      previousWorkflowId: string | null,
      threadId?: string,
      turnId?: TurnId,
    ): void
    /** Where the send's originating tab lives now, if it is still open. */
    liveTabPath?(sent: WorkflowTurnContext): string | undefined
    restored?(
      workflowId: string | undefined,
      isCurrent: () => boolean,
    ): Promise<boolean> | boolean
    prepare?(
      clientMessageId?: string,
      origin?: TurnOrigin,
    ): Promise<boolean | void>
    /** The server refused this workflow id; forget every cached trace of it. */
    disowned?(workflowId: string): void
    /** Whether another saved workflow already owns this id. */
    ownsWorkflowId?(workflowId: string): boolean
    tabs?(origin?: TurnOrigin): OpenTabsSnapshot | undefined
    activeTab?(data: AgentActiveTabData): void
    draft?(origin?: TurnOrigin): DraftSnapshot | undefined
    turnTab?(origin?: TurnOrigin, workflowId?: string): TurnTab
    /** Node ids selected on the target canvas, outside node selection mode. */
    canvasSelection?(origin?: TurnOrigin): string[]
    hasTab?(origin?: TurnOrigin): boolean
  }
}

const PREPARE_TIMEOUT_MS = 3000
const MAX_CANVAS_SELECTION_IDS = 20
const RECONCILE_TIMEOUT_MS = 5000
/** Re-reads per confirmation of a turn interrupted by panel teardown. */
const INTERRUPTED_TURN_CONFIRM_ATTEMPTS = 3
const INTERRUPTED_TURN_CONFIRM_BACKOFF_MS = 1000
/**
 * Bounds an interrupted-turn cancel end to end. `fetchApi`'s own deadline
 * stops at the response headers, so a body that never completes would
 * otherwise keep the cancel in flight, and every later Stop waiting on it.
 */
const INTERRUPTED_TURN_CANCEL_TIMEOUT_MS = 15_000

interface BufferedHydrationEvent {
  event: AgentWsEvent
  liveDeliveryGeneration?: number
}

interface HydrationBuffer {
  threadId: string
  events: BufferedHydrationEvent[]
  /**
   * Whether this buffer's own GET is still in flight. Both mailbox bounds
   * respect it: a queue whose hydrate has not come back is the one case where
   * discarding it strands a turn outright, because the transcript that lands
   * afterwards still says `streaming` and nothing is left to settle it.
   *
   * So the bounds are suspended, not merely delayed, for as long as a hydrate
   * is outstanding: such a buffer has no TTL and cannot be evicted, and
   * concurrent hung GETs can hold the map above `MAX_HYDRATION_MAILBOXES`.
   * What stays bounded meanwhile is each queue, at `MAX_HYDRATION_EVENTS`
   * frames. Settling is what restores the rest -- `drainHydration` runs from
   * the hydrate's `finally`, so an error path reaches it too, and it
   * unregisters the buffer and re-applies the cap even on a stopped session.
   */
  pending: boolean
  loadOwnerGeneration?: number
  loadOrigin?: HydrationBuffer
  retirement?: ReturnType<typeof setTimeout>
  mailboxRetirement?: ReturnType<typeof setTimeout>
}

// Hydration outlives the panel that initiated it. Keep frames at page scope so
// a remounted session can claim them before installing the restored transport.
const hydrationBuffers = new Map<string, HydrationBuffer>()
const hydrationMailboxes = new Map<string, HydrationBuffer>()
const HYDRATION_HANDOFF_MS = 30_000
const HYDRATION_MAILBOX_MS = 5 * 60_000
const MAX_HYDRATION_EVENTS = 256
const MAX_HYDRATION_MAILBOXES = 32

/** Upper bound on one recovery job, including any history fetch still in flight. */
const TURN_RECOVERY_DEADLINE_MS = 60_000
const LATE_ASK_FRAME_GRACE_MS = 2000

const LOCAL_SEND_RECONNECT_DEADLINE_MS = 60_000

type RecoveryCause = 'reconnect' | 'hydrate'

type PendingAsk = NonNullable<AgentMessages[number]['pending_ask']>

type TurnOutcome =
  | {
      kind: 'terminal'
      parts: AssistantMessage['parts'] | undefined
      ending: 'completed' | 'failed'
      history: AgentMessages
      outdated: boolean
    }
  | { kind: 'thread-missing' }
  | { kind: 'turn-missing' }
  | { kind: 'streaming'; pendingAsk: PendingAsk | undefined }
  | { kind: 'error'; cause: unknown }

function streamingPendingAskId(outcome: TurnOutcome): string | undefined {
  return outcome.kind === 'streaming' ? outcome.pendingAsk?.ask_id : undefined
}

function isTransientMissingTurn(
  outcome: TurnOutcome,
  consecutiveThreadMissing: number,
): boolean {
  return outcome.kind === 'thread-missing' && consecutiveThreadMissing < 2
}

function isTerminalTurnStatus(
  status: AgentMessages[number]['status'],
): boolean {
  switch (status) {
    case 'complete':
    case 'error':
    case 'interrupted':
      return true
    case 'streaming':
      return false
  }
}

/** Whether `history` shows the turn anchored at `turnId` ended. */
function historyShowsTurnEnded(
  history: AgentMessages,
  turnId: string,
): boolean {
  const anchor = history.find(
    (entry) => entry.role === 'assistant' && entry.id === turnId,
  )
  if (!anchor) return false
  const latest = history
    .filter(
      (entry) => entry.role === 'assistant' && entry.turn_id === anchor.turn_id,
    )
    .sort((a, b) => a.seq - b.seq)
    .at(-1)
  return latest !== undefined && isTerminalTurnStatus(latest.status)
}

function pendingApprovalFromStreamingRows(
  rows: AgentMessages,
): PendingAsk | undefined {
  const row = findLast(
    rows,
    (row) => isTerminalTurnStatus(row.status) || row.pending_ask !== undefined,
  )
  return row?.status === 'streaming' ? row.pending_ask : undefined
}

function mergeAdjacentTextParts(
  parts: AssistantMessage['parts'],
): AssistantMessage['parts'] {
  const merged: AssistantMessage['parts'] = []
  for (const part of parts) {
    const previous = merged.at(-1)
    if (part.type === 'text' && previous?.type === 'text') {
      previous.text += part.text
      continue
    }
    merged.push(part)
  }
  return merged
}

function terminalRecoveryParts(
  rows: AgentMessages,
): AssistantMessage['parts'] | undefined {
  const parts = mergeAdjacentTextParts(
    normalizeAgentTranscript(rows).messages[0]?.parts ?? [],
  )
  if (parts.length > 0) return parts
  if (rows.every((row) => row.status !== 'error')) return undefined
  return [
    {
      type: 'notice',
      level: 'error',
      text: i18n.global.t('agent.recoveredTurnFailed'),
    },
  ]
}

/**
 * The status source reports its current state synchronously on subscribe
 * (see agentEventSource.onStatus), so the first callback is a snapshot, not a
 * transition. An initial `false` (still connecting) is therefore not a drop.
 */
type SocketConnection = 'initial' | 'live' | 'dropped'

function recoveryKey(turn: LiveTurn): string {
  return JSON.stringify([turn.threadId, turn.messageId])
}

function recoveryKeyThreadId(key: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(key)
    return Array.isArray(parsed) && typeof parsed[0] === 'string'
      ? parsed[0]
      : undefined
  } catch {
    return undefined
  }
}

function turnOutcomeFromError(error: unknown): TurnOutcome {
  if (error instanceof AgentApiError && error.status === 404)
    return { kind: 'thread-missing' }
  return { kind: 'error', cause: error }
}

const NON_RETRYABLE_REQUEST_STATUSES = new Set([
  400, 401, 403, 404, 405, 409, 410, 422,
])

/**
 * Proxy/gateway statuses where the upstream POST may have already persisted the
 * turn. Application HTTP 500 from `post_thread_message` is excluded: both cloud
 * and local handlers only return 500 at or before transactional `StartTurn`
 * persistence, after which follow-up work is best-effort and the route responds
 * 202.
 */
const ALWAYS_UNCERTAIN_SEND_STATUSES = new Set([502, 504])

function isUncertainGatewaySendStatus(error: unknown): boolean {
  return (
    error instanceof AgentApiError &&
    (ALWAYS_UNCERTAIN_SEND_STATUSES.has(error.status) ||
      (error.status === 503 && error.retryAfterSeconds === undefined))
  )
}

export function isRetryableRequestFailure(
  error: unknown,
  accepted: boolean,
): boolean {
  if (accepted) return false
  if (
    error instanceof ZodError ||
    error instanceof AgentResponseUnreadableError ||
    (error instanceof DOMException && error.name === 'TimeoutError')
  )
    return false
  if (error instanceof AgentApiError) {
    return !NON_RETRYABLE_REQUEST_STATUSES.has(error.status)
  }
  return true
}

function isUnreadableAckFailure(error: unknown): boolean {
  return (
    error instanceof ZodError || error instanceof AgentResponseUnreadableError
  )
}

export function trackAgentError(
  errorClass: AgentErrorClass,
  stage: AgentErrorMetadata['failure_stage'],
  uiTreatment: AgentErrorMetadata['ui_treatment'],
  overrides: {
    retryable?: boolean
    turnAccepted?: boolean
    /**
     * FE-3200. Spread straight through, so a call site that has already built
     * the diagnosis for `reportError` passes the same record to both sinks
     * rather than deriving it twice and risking them disagreeing.
     */
    diagnostics?: AgentRequestFailureDiagnostics
    syncErrorCode?: AgentWorkflowSyncErrorCode
    syncRefusalCode?: AgentSyncRefusalCode
    refusedClasses?: string[]
    refusedTotal?: number
    chatOpenFailureReason?: AgentChatOpenFailureReason
  } = {},
): void {
  useTelemetry()?.trackAgentError({
    ...overrides.diagnostics,
    ...(overrides.syncErrorCode !== undefined && {
      sync_error_code: overrides.syncErrorCode,
    }),
    ...(overrides.syncRefusalCode !== undefined && {
      sync_refusal_code: overrides.syncRefusalCode,
    }),
    ...(overrides.refusedClasses !== undefined && {
      refused_classes: overrides.refusedClasses,
    }),
    ...(overrides.refusedTotal !== undefined && {
      refused_total: overrides.refusedTotal,
    }),
    ...(overrides.chatOpenFailureReason !== undefined && {
      chat_open_failure_reason: overrides.chatOpenFailureReason,
    }),
    error_class: errorClass,
    failure_stage: stage,
    retryable: overrides.retryable ?? stage === 'pre_acceptance',
    turn_accepted: overrides.turnAccepted ?? stage === 'post_acceptance',
    ui_treatment: uiTreatment,
  })
}

const REFUSED_ANSWER_STATUSES = new Set([403, 404, 501])

type AnswerFailure = 'rejected' | 'refused' | 'unconfirmed'

const ANSWER_FAILURE_ERROR_TYPES: Record<AnswerFailure, string> = {
  rejected: 'agent_ask_answer_rejected',
  refused: 'agent_ask_answer_refused',
  unconfirmed: 'agent_ask_answer_failed',
}

const FRAMES_THAT_LEAVE_TRANSCRIPTS_ALONE: ReadonlySet<string> = new Set([
  'agent_active_tab',
])

function classifyAnswerFailure(error: unknown): AnswerFailure {
  if (!(error instanceof AgentApiError)) return 'unconfirmed'
  if (error.status === 422) return 'rejected'
  return REFUSED_ANSWER_STATUSES.has(error.status) ? 'refused' : 'unconfirmed'
}

/**
 * PM-1658: backoff before re-driving an ask answer. The server documents
 * 5xx here as retryable and re-drives the STORED selection, so resending the
 * same answer is always safe and is the only recovery that cannot turn into a
 * contradictory second choice. One retry only: the card is disabled for the
 * whole sequence, which with ANSWER_ASK_TIMEOUT_MS keeps the worst case under
 * the shared 60s request deadline it replaces.
 */
const ANSWER_RETRY_BACKOFF_MS = [300]
const MAX_DELIVERED_ASKS = 128

/**
 * A rejected fetch never reached the server, and 5xx is the status the server
 * documents as retryable. Everything else either answered (a schema failure
 * means a 202 body we could not read — replaying it is a wasted request) or
 * refuses permanently, as 501 does on deployments with no durable turn to
 * wake.
 */
function isRetryableAnswerFailure(error: unknown): boolean {
  if (error instanceof AgentApiError)
    return error.status >= 500 && error.status !== 501
  return error instanceof TypeError || error instanceof DOMException
}

type CommittedAnswerSource = Parameters<typeof toAskResolution>[0]
type AnswerReceiptSource =
  | AgentAnswerReceipt
  | ZodInfer<typeof zAgentAskConflict>

type AskNoticeSink = (owner: string, key: string, notice: string) => boolean

let activeAskNoticeSink: AskNoticeSink | undefined
const pendingAskNotices = new Map<
  string,
  Map<string, { text: string; queuedAt: number }>
>()
let askNoticeSequence = 0
interface InFlightAskAnswer {
  owner: string
  resumeRecovery?: () => void
}

const inFlightAskAnswers = new Map<string, InFlightAskAnswer>()

function inFlightAskAnswerKey(owner: string, askId: string): string {
  return `${owner}\u0000${askId}`
}

function namesCommittedAnswer(
  { selected, other_text }: CommittedAnswerSource,
  minSelections?: number,
  submitted?: AgentAnswerRequest,
): boolean {
  if (other_text) return true
  if (!Array.isArray(selected)) return false
  return (
    selected.length > 0 ||
    (minSelections === 0 &&
      submitted?.selected.length === 0 &&
      !submitted.other_text)
  )
}

function diffAnswers(
  submitted: AgentAnswerRequest,
  committed: Extract<AskUserResolution, { status: 'answered' }>,
  selectionKnown: boolean,
) {
  return {
    selection_changed:
      selectionKnown && xor(submitted.selected, committed.selected).length > 0,
    other_text_changed:
      (submitted.other_text || undefined) !== committed.otherText,
  }
}

function isSupersededAnswer(
  submitted: AgentAnswerRequest,
  committed: Extract<AskUserResolution, { status: 'answered' }>,
  selectionKnown: boolean,
): boolean {
  const changes = diffAnswers(submitted, committed, selectionKnown)
  return changes.selection_changed || changes.other_text_changed
}

let sessionGeneration = 0

/**
 * Page-lifetime binding memory: the workflow a resumed turn belongs to must
 * survive a panel remount. Module-level like `sessionGeneration`;
 * newChat/loadThread clear it.
 */
let rememberedWorkflowId: string | null = null
const turnStartedAt = new Map<TurnId, number>()

const CREDENTIAL_REFRESH_INTERVAL_MS = 4 * 60 * 1000

function isAttachmentTypeRejection(error: unknown): boolean {
  return (
    error instanceof AgentApiError &&
    error.status === 422 &&
    zAttachmentRejection.safeParse(error.body).success
  )
}

/**
 * Response codes a failed send reports as they are; any other code is `other`.
 * The backend text is uncontrolled and can carry identifiers, and an open value
 * space would make the tag unbounded in cardinality.
 */
const KNOWN_SEND_RESPONSE_CODES = [
  'model_unavailable',
  'model_selection_disabled',
  'credential_not_owner',
  'agent_loopback_only',
  'origin_not_allowed',
  'schema_version_mismatch',
  'catalog_mismatch',
  'UNAUTHORIZED',
  'FORBIDDEN',
] as const

function responseCodeOf(
  error: AgentApiError,
): (typeof KNOWN_SEND_RESPONSE_CODES)[number] | 'other' | undefined {
  const code = zAgentErrorCode.safeParse(error.body).data?.code
  if (code === undefined) return undefined
  return KNOWN_SEND_RESPONSE_CODES.find((known) => known === code) ?? 'other'
}

function reportSendFailure(error: unknown, reattached?: boolean): void {
  if (isAttachmentTypeRejection(error)) return
  // Tags only, never the fingerprint: grouping of existing issues stays put.
  const diagnostics = describeAgentRequestFailure(error)
  const diagnosticTags =
    Object.keys(diagnostics).length > 0 ? diagnostics : undefined
  if (error instanceof AgentResponseUnreadableError && error.htmlBody) {
    reportError(error, {
      surface: 'agent',
      errorType: 'agent_send_html_response',
      level: 'warning',
      fingerprint: ['agent_send_html_response'],
      ...(diagnosticTags && { tags: diagnosticTags }),
    })
    return
  }
  const paymentRefusal = paymentRefusalReporting(error, { reattached })
  if (paymentRefusal) {
    reportError(error, paymentRefusal)
    return
  }
  reportError(error, {
    surface: 'agent',
    errorType: 'agent_send_message_failed',
    tags:
      error instanceof AgentApiError
        ? {
            ...diagnosticTags,
            status: error.status,
            response_code: responseCodeOf(error),
            operation: error.operation,
            retryAfterSeconds: error.retryAfterSeconds,
            reattached,
          }
        : diagnosticTags,
  })
}

function disownsWorkflow(error: unknown): boolean {
  return (
    error instanceof AgentApiError &&
    error.status === 403 &&
    zDisownedWorkflowError.safeParse(error.body).success
  )
}

function parseTurnInProgress(error: unknown) {
  if (!(error instanceof AgentApiError) || error.status !== 409)
    return undefined
  const parsed = zTurnInProgressError.safeParse(error.body)
  return parsed.success ? parsed.data : undefined
}

export function useAgentSession(deps: AgentSessionDeps) {
  const {
    rest,
    events,
    onThreadStarted,
    onBlankSendAccepted,
    onBackgroundTurnAccepted,
    onBlankTurnAccepted,
    onOffscreenBlankSendFailed,
    onTurnDispatched,
    isDeletedThread,
    onAgentEvent,
    onThreadActivated,
    onAskResolved,
    onBackgroundTranscriptSettled,
    modelSelection,
    onModelUnavailable,
    refreshCredentialDuringTurns = false,
    workspaceId,
    accountScope = () => '',
    workflow,
  } = deps

  /** Whether `scope`, captured when a read was sent, still owns the panel. */
  function isScopeCurrent(scope: string | null): boolean {
    return scope !== null && accountScope() === scope
  }
  const threadStorageKey = (): string =>
    StorageKeys.agentThread(getAccountStorageScope())
  clearLegacyAgentStorage()

  const conversationStore = useAgentConversationStore()
  const sendGateStore = useAgentSendGateStore()
  const skillPacks = useSkillPacksStore()
  const deletedThreads = new Set<string>()
  const threadDiscardVersion = new Map<string, number>()
  const skillTurnUsage = new Map<string, { scope: string; used: boolean }>()
  watch(
    () => skillPacks.scope,
    () => {
      for (const usage of skillTurnUsage.values()) {
        usage.used = false
        usage.scope = ''
      }
    },
    { flush: 'sync' },
  )

  function pruneSkillTurns(): void {
    const liveKeys = new Set(conversationStore.liveTurns().map(recoveryKey))
    for (const key of skillTurnUsage.keys()) {
      if (!liveKeys.has(key)) skillTurnUsage.delete(key)
    }
  }

  function observeSkillTurn(turn: LiveTurn, scope = skillPacks.scope): void {
    if (
      !conversationStore
        .liveTurns()
        .some((live) => recoveryKey(live) === recoveryKey(turn))
    )
      return
    const key = recoveryKey(turn)
    const usage = skillTurnUsage.get(key) ?? { scope, used: false }
    usage.used ||= conversationStore.turnUsesSkill(turn)
    skillTurnUsage.set(key, usage)
  }

  function finishSkillTurn(turn: LiveTurn): void {
    observeSkillTurn(turn)
    const key = recoveryKey(turn)
    const usage = skillTurnUsage.get(key)
    skillTurnUsage.delete(key)
    if (usage?.used && skillPacks.isCurrentScope(usage.scope)) {
      void skillPacks.refreshPacksInBackground()
    }
  }

  const bindingStore = useAgentWorkflowTabBindingStore()
  /**
   * The workflow the session is bound to (set on turn ack or an active-tab
   * switch, cleared by newChat/loadThread) - the CRDT follower's subscribe
   * target.
   */
  const boundWorkflowId = ref<string | null>(rememberedWorkflowId)

  const unadoptedMintBinding = new Map<string, string | null>()

  /**
   * H8 reporting state, kept beside the binding it describes: the workflow
   * last reported for the current thread (suppresses the ack's re-report of a
   * transition already committed by a selection), and a target selection
   * committed before its thread exists, consumed by the ack that binds it.
   */
  let reportedWorkflowBind: { threadId: string; workflowId: string } | null =
    null
  let pendingWorkflowBind: {
    workflowId: string
    previousWorkflowId: string | null
    source: 'restored'
  } | null = null

  function resolveLastReportedWorkflow(
    currentThreadId: string,
    pending: typeof pendingWorkflowBind,
    previousWorkflowId: string | null,
  ): string | null {
    if (reportedWorkflowBind?.threadId === currentThreadId)
      return reportedWorkflowBind.workflowId
    return pending?.previousWorkflowId ?? previousWorkflowId
  }

  function reportWorkflowBound(
    workflowId: string,
    previousWorkflowId: string | null,
    source: AgentWorkflowBindSource,
    targetThreadId?: string,
  ): void {
    const currentThreadId = targetThreadId ?? conversationStore.threadId
    if (currentThreadId === null) {
      if (source === 'restored')
        pendingWorkflowBind = { workflowId, previousWorkflowId, source }
      return
    }
    const isForeground = currentThreadId === conversationStore.threadId
    const pending =
      isForeground && pendingWorkflowBind?.workflowId === workflowId
        ? pendingWorkflowBind
        : null
    if (isForeground) pendingWorkflowBind = null
    const lastReported = resolveLastReportedWorkflow(
      currentThreadId,
      pending,
      previousWorkflowId,
    )
    if (workflowId === lastReported) return
    if (isForeground)
      reportedWorkflowBind = { threadId: currentThreadId, workflowId }
    useTelemetry()?.trackAgentWorkflowBound({
      thread_id: currentThreadId,
      workflow_id: workflowId,
      prev_workflow_id: lastReported,
      bind_source: pending?.source ?? source,
    })
  }

  const notices = ref<SessionNotice[]>([])
  const readyThreadId = ref<string | null>(null)
  const pendingHydrations = shallowReactive(
    new Map<string, Set<() => boolean>>(),
  )
  const hydrationRevision = ref(0)
  const promptEditState = ref<PromptEditState>({ phase: 'idle' })
  const answeringAskIds = computed(() => conversationStore.answeringAskIds)
  const pendingThreadSources = new Map<string, AgentSessionThreadStartSource>([
    [conversationStore.activeBlankChatId, 'first_open'],
  ])

  useIntervalFn(() => {
    if (!refreshCredentialDuringTurns) return
    if (conversationStore.liveTurns().length === 0) return
    rest.refreshCredential().catch((error: unknown) =>
      reportError(error, {
        surface: 'agent',
        errorType: 'failure_refreshing_agent_credential',
        level: 'warning',
      }),
    )
  }, CREDENTIAL_REFRESH_INTERVAL_MS)

  interface InFlightSendState {
    origin: PendingSendOrigin
    missedCause: RecoveryCause | null
  }
  const inFlightSends = new Map<string, InFlightSendState>()
  const pendingSendEvents: AgentWsEvent[] = []
  let unsubscribe: (() => void) | null = null
  let unsubscribeStatus: (() => void) | null = null
  let unsubscribeSnapshotSettled: (() => void) | null = null
  let stopDeferredApprovalWatch: (() => void) | null = null
  let ownedGeneration = 0
  let connection: SocketConnection = 'initial'
  const reconnectWaiters = new Set<(back: boolean) => void>()
  const restartSendControllers = new Set<AbortController>()
  let receivedStatusSnapshot = false
  let socketWasLive = false
  let resolutionChannelEpoch = 0
  interface RunningRecovery {
    threadId: string
    controller: AbortController
    cause: RecoveryCause
    rerun: boolean
    rerunCause: RecoveryCause
    automaticRerun: boolean
  }
  interface MissingThreadObservation {
    count: number
    observedAt: number
  }
  const recoveringTurns = new Map<string, RunningRecovery>()
  const recoveryWaitingForAnswerGrace = new Map<
    string,
    { turn: LiveTurn; askId: string }
  >()
  interface PendingAskObservation {
    pendingAskId: string | undefined
    deliveredAskIds: Set<string>
    observedAt: number
  }
  const recoveryPendingAskObservations = new Map<
    string,
    PendingAskObservation
  >()
  const recoveryThreadMissingCounts = new Map<
    string,
    MissingThreadObservation
  >()
  const deliveredAsks = new Set<string>()
  const observedDeliveredAsks = new Set<string>()
  const supersededAnswerReports = new Set<string>()
  const acceptedUnconfirmedReports = new Set<string>()
  const conflictUnconfirmedReports = new Set<string>()
  const approvalRecoveryAttempts = new Map<
    string,
    { turnId: string; cause: RecoveryCause; settled: boolean }
  >()
  const approvalRecoverySkips = new Set<string>()
  const lateAskReports = new Map<
    string,
    {
      threadId: string
      askId: string
      messageId: string
      trackRunApproval: boolean
      timer: ReturnType<typeof setTimeout>
    }
  >()

  function recordDeliveredAsk(askId: string): void {
    observedDeliveredAsks.delete(askId)
    observedDeliveredAsks.add(askId)
    deliveredAsks.delete(askId)
    deliveredAsks.add(askId)
    for (const ledger of [deliveredAsks, observedDeliveredAsks]) {
      if (ledger.size <= MAX_DELIVERED_ASKS) continue
      const oldest = ledger.values().next().value
      if (oldest !== undefined) ledger.delete(oldest)
    }
  }

  function recordAnswerReport(reports: Set<string>, askId: string): boolean {
    if (reports.has(askId)) return false
    reports.add(askId)
    if (reports.size > MAX_DELIVERED_ASKS) {
      const oldest = reports.values().next().value
      if (oldest !== undefined) reports.delete(oldest)
    }
    return true
  }

  function showOrQueueSupersededNotice(owner: string, askId: string): void {
    showOrQueueAskNotice(
      owner,
      askId,
      i18n.global.t('agent.runApproval.answerSuperseded'),
    )
  }

  function showOrQueueAskNotice(
    owner: string,
    askId: string,
    notice: string,
    canRepeat = false,
  ): void {
    const key = JSON.stringify([
      owner,
      askId,
      notice,
      canRepeat ? ++askNoticeSequence : 0,
    ])
    if (activeAskNoticeSink?.(owner, key, notice)) return
    const pending =
      pendingAskNotices.get(owner) ??
      new Map<string, { text: string; queuedAt: number }>()
    pending.delete(key)
    pending.set(key, { text: notice, queuedAt: Date.now() })
    if (pending.size > MAX_DELIVERED_ASKS)
      pending.delete(pending.keys().next().value!)
    pendingAskNotices.delete(owner)
    pendingAskNotices.set(owner, pending)
    while (pendingAskNotices.size > MAX_DELIVERED_ASKS)
      pendingAskNotices.delete(pendingAskNotices.keys().next().value!)
  }

  function drainPendingAskNotices(owner: string): void {
    const pending = pendingAskNotices.get(owner)
    if (!pending) return
    pendingAskNotices.delete(owner)
    for (const [key, { text, queuedAt }] of pending)
      if (Date.now() - queuedAt <= TURN_RECOVERY_DEADLINE_MS)
        pushAskNotice(key, text)
  }

  function recordPendingAskObservation(
    key: string,
    pendingAskId: string | undefined,
    deliveredAskIds: Set<string>,
  ): PendingAskObservation {
    const observation = {
      pendingAskId,
      deliveredAskIds,
      observedAt: Date.now(),
    }
    recoveryPendingAskObservations.delete(key)
    recoveryPendingAskObservations.set(key, observation)
    if (recoveryPendingAskObservations.size > MAX_DELIVERED_ASKS) {
      const oldest = recoveryPendingAskObservations.keys().next().value
      if (oldest !== undefined) recoveryPendingAskObservations.delete(oldest)
    }
    return observation
  }

  function lateAskReportKey(threadId: string, askId: string): string {
    return `${threadId}\u0000${askId}`
  }

  function clearLateAskReports(
    outcome: 'restored' | 'abandoned',
    threadId?: string,
  ): void {
    for (const [key, scheduled] of lateAskReports) {
      if (threadId !== undefined && scheduled.threadId !== threadId) continue
      clearTimeout(scheduled.timer)
      lateAskReports.delete(key)
      if (scheduled.trackRunApproval)
        trackApprovalRecoveryOutcome(scheduled.askId, outcome)
    }
  }

  function pushError(text: string): void {
    notices.value.push({ level: 'error', text })
  }

  const shownAskNotices = new Set<string>()

  function pushAskNotice(key: string, notice: string): void {
    if (shownAskNotices.has(key)) return
    shownAskNotices.add(key)
    if (shownAskNotices.size > MAX_DELIVERED_ASKS)
      shownAskNotices.delete(shownAskNotices.values().next().value!)
    pushError(notice)
  }

  const askNoticeSink: AskNoticeSink = (owner, key, notice) => {
    if (
      stopped ||
      ownedGeneration !== sessionGeneration ||
      owner !== conversationStore.threadId
    )
      return false
    pushAskNotice(key, notice)
    return true
  }

  const malformedStreamReports = new Map<TurnId | null, boolean>()

  function trackMalformedStreamEvent(
    cause: ZodError,
    eventType: string,
    turnId: TurnId | null,
    uiTreatment: AgentErrorMetadata['ui_treatment'],
  ): void {
    const visible = uiTreatment !== 'none'
    const priorVisible = malformedStreamReports.get(turnId)
    if (priorVisible === true || (priorVisible === false && !visible)) return
    malformedStreamReports.set(turnId, visible)
    reportError(new Error('Malformed agent stream event'), {
      surface: 'agent',
      errorType: 'agent_malformed_stream_event',
      tags: { ui_treatment: uiTreatment, event_type: eventType },
      context: { issues: cause.issues },
    })
    trackAgentError(
      'malformed_stream_event',
      turnId === null ? 'pre_acceptance' : 'post_acceptance',
      uiTreatment,
      { retryable: false },
    )
  }

  function forgetBinding(): void {
    boundWorkflowId.value = null
    rememberedWorkflowId = null
    unadoptedMintBinding.clear()
  }

  function initializeWorkflowContext(hasThread: boolean): void {
    workflow?.initialize?.(hasThread)
    // The binding only outlives a remount together with its thread: a page
    // with no surviving thread has no resumed turn the binding could serve.
    if (
      conversationStore.threadId === null &&
      safeLocalStorage.getItem(threadStorageKey()) === null
    ) {
      rememberedWorkflowId = null
      boundWorkflowId.value = null
    }
  }

  function start({ restore = true }: { restore?: boolean } = {}): void {
    stopped = false
    activeAskNoticeSink = askNoticeSink
    readyThreadId.value = null
    ownedGeneration = ++sessionGeneration
    stopDeferredApprovalWatch?.()
    recoveryWaitingForAnswerGrace.clear()
    stopDeferredApprovalWatch = watch(
      answeringAskIds,
      resumeRecoveryAfterAnswerGrace,
    )
    connection = 'initial'
    receivedStatusSnapshot = false
    socketWasLive = false
    settleAnswersAfterChannelLoss(true)
    for (const awaiting of conversationStore.asksAwaitingResolution()) {
      if (awaiting.cleanupDeferred !== undefined) continue
      conversationStore.markAskAwaitingResolution(
        awaiting.askId,
        awaiting.kind,
        () => {
          if (awaiting.kind === 'accepted') {
            reportAcceptedRecoveredAnswer(awaiting.askId, true, false)
            showOrQueueAskNotice(
              awaiting.owner,
              awaiting.askId,
              i18n.global.t('agent.runApproval.answerAcceptedUnconfirmed'),
            )
          } else {
            reportUnconfirmedConflict(awaiting.askId, false)
            showOrQueueAskNotice(
              awaiting.owner,
              awaiting.askId,
              i18n.global.t('agent.runApproval.answerUncertain'),
            )
          }
          return true
        },
      )
    }
    const surviving = conversationStore.threadId
    const stored =
      conversationStore.messages.length === 0
        ? safeLocalStorage.getItem(threadStorageKey())
        : null
    const initialThreadId = surviving ?? stored
    if (surviving !== null) drainPendingAskNotices(surviving)
    initializeWorkflowContext(initialThreadId !== null)
    releaseInterruptedTurnsOnDone(events, conversationStore)
    unsubscribe = events.subscribe(onRaw)
    if (events.onStatus) unsubscribeStatus = events.onStatus(onStatus)
    unsubscribeSnapshotSettled = conversationStore.onSnapshotTurnSettled(
      (turn) => void reconcileSettledSnapshotTurn(turn),
    ).off
    if (!restore) return
    if (initialThreadId === null) {
      onThreadActivated?.(null)
      return
    }
    void restoreInitialThread(initialThreadId, surviving)
  }

  async function withHydrating<T>(
    threadId: string,
    work: () => Promise<T>,
    isCurrent: () => boolean = () => true,
  ): Promise<T> {
    const token = () => isCurrent()
    let active = pendingHydrations.get(threadId)
    if (!active) {
      active = new Set()
      pendingHydrations.set(threadId, active)
    }
    active.add(token)
    hydrationRevision.value += 1
    try {
      return await work()
    } finally {
      active.delete(token)
      if (active.size === 0) pendingHydrations.delete(threadId)
      hydrationRevision.value += 1
    }
  }

  function advanceLoadGeneration(): number {
    loadGeneration += 1
    hydrationRevision.value += 1
    return loadGeneration
  }

  async function restoreInitialThread(
    initialThreadId: string,
    surviving: string | null,
  ): Promise<void> {
    const generation = advanceLoadGeneration()
    const isCurrent = () =>
      generation === loadGeneration && ownedGeneration === sessionGeneration
    return await withHydrating(
      initialThreadId,
      async () => {
        const stashedTurn = beginInitialThread(initialThreadId, surviving)
        const ready = await hydrateFromServer(initialThreadId, isCurrent, {
          stashedTurn,
          forThreadLoad: true,
        })
        if (isCurrent()) settleInitialThread(initialThreadId, surviving, ready)
      },
      isCurrent,
    )
  }

  /** Returns whether a surviving thread's active turn was stashed. */
  function beginInitialThread(
    initialThreadId: string,
    surviving: string | null,
  ): boolean {
    if (surviving === null) {
      conversationStore.setThreadId(initialThreadId)
      return false
    }
    const stashedTurn = conversationStore.activeTurnId !== null
    conversationStore.stashActiveTurn()
    return stashedTurn
  }

  function settleInitialThread(
    initialThreadId: string,
    surviving: string | null,
    ready: boolean,
  ): void {
    if (ready) onThreadActivated?.(initialThreadId)
    else if (conversationStore.threadId === null) onThreadActivated?.(null)
    if (
      (surviving !== null && conversationStore.threadId === surviving) ||
      (ready && conversationStore.threadId === initialThreadId)
    )
      conversationStore.resumeBackgroundTurn()
  }

  /**
   * The buffer holding for each thread whose hydrate is still fetching.
   * `subscribe()` runs before the GET resolves, and until the transcript
   * installs a transport there is nothing for `ingest` to route a frame to --
   * a panel reopened over a live turn has no background entry to fall back on
   * either, so they are dropped outright. Losing an `agent_message_done` that
   * way leaves the turn the transcript then restores running for good
   * (PM-1776); losing a delta silently truncates the reply.
   *
   * More than one thread at a time is ordinary: `start()`'s hydrate is often
   * still fetching when the user picks a thread out of history. Keying by
   * thread is what makes "one buffer per thread" unrepresentable rather than
   * merely maintained.
   */
  let stopped = false

  function bufferFor(
    threadId: string | undefined,
    terminal: boolean,
  ): HydrationBuffer | undefined {
    if (threadId === undefined) return undefined
    return (
      hydrationBuffers.get(threadId) ??
      (terminal ? hydrationMailboxes.get(threadId) : undefined)
    )
  }

  /**
   * Arms a buffer for the thread a hydrate is about to fetch, taking over the
   * frames of any in-flight hydrate of that thread.
   *
   * Claimed here rather than when that earlier hydrate finishes, because the
   * two GETs can resolve in either order and only this end of the overlap is
   * ordered. Replayed after ours, its older delta lands on a turn our
   * `agent_message_done` has already settled -- and both `ingest` and a
   * settled transport drop what they cannot place.
   */
  function clearHydrationTimers(buffer: HydrationBuffer | undefined): void {
    if (!buffer) return
    if (buffer.retirement !== undefined) clearTimeout(buffer.retirement)
    if (buffer.mailboxRetirement !== undefined)
      clearTimeout(buffer.mailboxRetirement)
  }

  function armHydration(
    threadId: string,
    forThreadLoad = false,
  ): HydrationBuffer {
    const superseded =
      hydrationBuffers.get(threadId) ?? hydrationMailboxes.get(threadId)
    clearHydrationTimers(superseded)
    hydrationMailboxes.delete(threadId)
    const carriedOrigin = superseded?.pending
      ? superseded.loadOrigin
      : undefined
    const buffer: HydrationBuffer = {
      threadId,
      // Moved, not copied: a superseded hydrate still drains from its own
      // `finally`, and a frame left behind there is replayed a second time
      // into whatever is active by then.
      events: superseded?.events.splice(0) ?? [],
      pending: true,
      loadOwnerGeneration: forThreadLoad
        ? ownedGeneration
        : carriedOrigin?.loadOwnerGeneration,
    }
    buffer.loadOrigin = forThreadLoad ? buffer : carriedOrigin
    hydrationBuffers.set(threadId, buffer)
    buffer.retirement = setTimeout(
      () => retireHydrationCapture(buffer),
      HYDRATION_HANDOFF_MS,
    )
    return buffer
  }

  function retireHydrationCapture(buffer: HydrationBuffer): void {
    if (hydrationBuffers.get(buffer.threadId) !== buffer) return
    hydrationBuffers.delete(buffer.threadId)
    mailboxHydration(buffer)
  }

  /**
   * Parks a buffer where a later hydrate of its thread can claim it, under a
   * fresh TTL and the cap. Re-armed rather than reused, because a buffer
   * reaching here a second time -- captured before its session stopped, and
   * only now settled -- skipped the first TTL while it was still pending.
   */
  function mailboxHydration(buffer: HydrationBuffer): void {
    if (buffer.mailboxRetirement !== undefined)
      clearTimeout(buffer.mailboxRetirement)
    hydrationMailboxes.delete(buffer.threadId)
    hydrationMailboxes.set(buffer.threadId, buffer)
    buffer.mailboxRetirement = setTimeout(() => {
      if (buffer.pending) return
      if (hydrationMailboxes.get(buffer.threadId) === buffer)
        hydrationMailboxes.delete(buffer.threadId)
      buffer.events.length = 0
    }, HYDRATION_MAILBOX_MS)
    enforceMailboxCap()
  }

  function enforceMailboxCap(): void {
    while (hydrationMailboxes.size > MAX_HYDRATION_MAILBOXES) {
      const oldest = [...hydrationMailboxes].find(([, held]) => !held.pending)
      if (oldest === undefined) break
      const [threadId, retired] = oldest
      hydrationMailboxes.delete(threadId)
      if (retired.mailboxRetirement !== undefined)
        clearTimeout(retired.mailboxRetirement)
      retired.events.length = 0
    }
  }

  /**
   * Replays a hydrate's frames and retires its buffer. Deferred rather than
   * immediate: `ingest` routes each one by thread and turn, so a frame whose
   * hydrate was superseded or failed still reaches the background turn it
   * belongs to -- and a background turn that never receives its own
   * `agent_message_done` is one `resumeBackgroundTurn` later restores as
   * permanently running. Idempotent, so the success path and the `finally`
   * can both call it.
   *
   * Delivery is best-effort, and of its bounds only the per-queue one always
   * holds. A thread captures for `HYDRATION_HANDOFF_MS` from the moment its
   * hydrate is armed; past that the queue becomes a mailbox a later hydrate
   * of the same thread can still claim. That mailbox expires after
   * `HYDRATION_MAILBOX_MS` and gives way once it is no longer among the
   * newest `MAX_HYDRATION_MAILBOXES` threads -- but both are suspended while
   * its own GET is outstanding (see `pending`), so an unsettled hydrate keeps
   * its mailbox past either, and settling is what reimposes them. A queue
   * holds `MAX_HYDRATION_EVENTS` frames throughout, evicting non-terminal
   * ones first so an `agent_message_done` -- the frame whose loss strands a
   * turn -- outlives the deltas around it.
   *
   * Only ever deletes its own registration: a superseded hydrate draining
   * late would otherwise unregister the buffer that replaced it, leaving the
   * live hydrate's frames with nowhere to be held.
   */
  function replayHydrationEvent({
    event,
    liveDeliveryGeneration,
  }: BufferedHydrationEvent): void {
    if (
      liveDeliveryGeneration === ownedGeneration &&
      !hasRoutableLiveTurn(event.data.thread_id, event.data.message_id)
    )
      return
    try {
      handleAgentEvent(event)
    } catch (error) {
      reportError(error, {
        surface: 'agent',
        errorType: 'agent_hydration_replay_failed',
      })
    }
  }

  function drainHydration(buffer: HydrationBuffer): void {
    // Unregistering is not gated on `stopped`. The mailbox TTL is one-shot
    // and returns early while this buffer is pending, so settling is the
    // only remaining owner of the registration -- returning first would
    // strand the entry, and its frames, for the life of the page.
    buffer.pending = false
    clearHydrationTimers(buffer)
    if (hydrationBuffers.get(buffer.threadId) === buffer)
      hydrationBuffers.delete(buffer.threadId)
    if (hydrationMailboxes.get(buffer.threadId) === buffer)
      hydrationMailboxes.delete(buffer.threadId)
    const events = buffer.events.splice(0)
    if (stopped) {
      // Nothing here can replay, but these frames are owed to the successor
      // -- discarding a captured `done` strands the very turn its hydrate
      // will restore as streaming. Parked instead, and now under bounds that
      // bite: no longer pending, so the fresh TTL and the cap both apply.
      if (events.length === 0) return
      buffer.events.push(...events)
      mailboxHydration(buffer)
      return
    }
    for (const entry of events) replayHydrationEvent(entry)
  }

  /**
   * Turns whose liveness came from a transcript snapshot rather than from a
   * turn this client started. A snapshot is taken at one instant and the
   * stream carries no replay, so a terminal frame broadcast before this
   * session's socket attached reaches nobody: the row still read `streaming`
   * when the GET ran, and the frame that would have settled it is gone. Such a
   * turn has no in-flight local content to protect, which is what lets a 409
   * retire it outright.
   */
  const snapshotTurns = new Set<TurnId>()

  function rememberSnapshotTurn(turnId: TurnId | null): void {
    if (turnId !== null) snapshotTurns.add(turnId)
  }

  function installHydration(threadId: string, history: AgentMessages): void {
    latestTranscriptReadByThread.delete(threadId)
    deletedThreads.delete(threadId)
    conversationStore.hydrate(history)
    conversationStore.recordHydratedChat(
      threadId,
      history,
      conversationStore.latestWorkflowId,
    )
    rememberSnapshotTurn(conversationStore.activeTurnId)
    reconcileLiveTurns('hydrate')
    readyThreadId.value = threadId
  }

  function handleFailedWorkflowRestore(
    threadId: string,
    ownsLoad: boolean,
    onRestoreFailed?: () => void,
  ): false {
    if (ownsLoad) {
      invalidateChat(threadId)
      if (readyThreadId.value === threadId) readyThreadId.value = null
    }
    onRestoreFailed?.()
    return false
  }

  async function applyHydration(
    threadId: string,
    history: AgentMessages,
    buffer: HydrationBuffer,
    isCurrent: () => boolean,
    restoredWorkflow?: { workflowId: string | undefined },
    onRestoreFailed?: () => void,
    heldAtRead?: { record: InterruptedTurn; scope: string | null },
  ): Promise<boolean> {
    if (conversationStore.threadId !== threadId || !isCurrent()) return false
    // A read sent while a turn was held answers only for the account and
    // workspace it was sent from. Checked before installing: a `streaming`
    // row would take the active slot, and taking it drops the hold.
    if (heldAtRead !== undefined && !isScopeCurrent(heldAtRead.scope))
      return false
    installHydration(threadId, history)
    // The installed transcript now speaks for the thread: a running turn in
    // it took the active slot, a terminal row ended the turn.
    if (heldAtRead !== undefined)
      conversationStore.forgetInterruptedTurn(threadId, {
        record: heldAtRead.record,
      })
    drainPendingAskNotices(threadId)
    drainHydration(buffer)
    if (
      restoredWorkflow !== undefined &&
      conversationStore.latestWorkflowId === restoredWorkflow.workflowId
    )
      return true
    const workflowReady = await workflow?.restored?.(
      conversationStore.latestWorkflowId,
      isCurrent,
    )
    if (workflowReady === false)
      return handleFailedWorkflowRestore(
        threadId,
        conversationStore.threadId === threadId && isCurrent(),
        onRestoreFailed,
      )
    return conversationStore.threadId === threadId && isCurrent()
  }

  const transcripts = createTranscriptCache()
  const deferredRechecks = new Set<string>()
  const latestTranscriptReadByThread = new Map<string, number>()
  let transcriptReadSequence = 0

  function claimTranscriptRead(threadId: string): {
    owns: () => boolean
    release: () => void
  } {
    const token = ++transcriptReadSequence
    latestTranscriptReadByThread.set(threadId, token)
    return {
      owns: () =>
        !stopped &&
        ownedGeneration === sessionGeneration &&
        latestTranscriptReadByThread.get(threadId) === token,
      release: () => {
        if (latestTranscriptReadByThread.get(threadId) === token)
          latestTranscriptReadByThread.delete(threadId)
      },
    }
  }

  function hasLiveTurnForThread(threadId: string): boolean {
    return conversationStore
      .liveTurns()
      .some((turn) => turn.threadId === threadId)
  }

  function invalidateChat(threadId: string): void {
    deferredRechecks.delete(threadId)
    latestTranscriptReadByThread.delete(threadId)
    transcripts.touch(threadId)
    conversationStore.invalidateKnownChat(threadId)
  }

  function invalidateAllChats(): void {
    deferredRechecks.clear()
    latestTranscriptReadByThread.clear()
    transcripts.touchAll()
    conversationStore.invalidateAllKnownChats()
  }

  function readTranscript(
    threadId: string,
    signal?: AbortSignal,
  ): TranscriptRead {
    return transcripts.fetch(threadId, () =>
      signal === undefined
        ? rest.getMessages(threadId)
        : rest.getMessages(threadId, { signal }),
    )
  }

  function fetchTranscript(
    threadId: string,
    signal?: AbortSignal,
  ): Promise<AgentMessages> {
    return readTranscript(threadId, signal).answer
  }

  function settleReconciledTurns(
    settled: ReadonlyArray<{
      turn: LiveTurn
      persistedParts: AssistantMessage['parts'] | undefined
      ending: 'completed' | 'failed'
    }>,
  ): void {
    for (const item of settled) {
      const key = recoveryKey(item.turn)
      recoveringTurns.get(key)?.controller.abort()
      recoveringTurns.delete(key)
      settleTerminalTurn(item.turn, item.persistedParts, item.ending)
      conversationStore.retireSettledBackgroundTurn(
        item.turn.threadId,
        item.turn.messageId,
      )
    }
  }

  function applyWarmedHistory(threadId: string, history: AgentMessages): void {
    if (conversationStore.isKnownChat(threadId)) {
      const result = conversationStore.reconcileKnownChat(
        threadId,
        history,
        false,
      )
      if (result.status === 'applied')
        settleReconciledTurns(result.settledLiveTurns)
      return
    }
    conversationStore.recordHydratedChat(
      threadId,
      history,
      latestWorkflowIdOf(history),
    )
  }

  function canWarmTranscript(threadId: string | null): threadId is string {
    if (threadId === null || stopped) return false
    if (deletedThreads.has(threadId) || isDeletedThread?.(threadId))
      return false
    if (
      conversationStore.isKnownChatSettledFromServer(threadId) ||
      transcripts.isFetching(threadId)
    )
      return false
    const turnStillRunning = hasLiveTurnForThread(threadId)
    const sendInFlight = conversationStore.hasSendingForOrigin({
      kind: 'thread',
      threadId,
    })
    return !turnStillRunning && !sendInFlight
  }

  function warmTranscript(threadId: string | null): void {
    if (!canWarmTranscript(threadId)) return
    const ownership = claimTranscriptRead(threadId)
    const read = readTranscript(threadId)
    void read.answer
      .then(
        (history) => {
          if (
            !ownership.owns() ||
            read.isOutdated() ||
            conversationStore.threadId === threadId ||
            deletedThreads.has(threadId) ||
            isDeletedThread?.(threadId)
          )
            return
          applyWarmedHistory(threadId, history)
        },
        () => undefined,
      )
      .finally(() => {
        ownership.release()
        onBackgroundTranscriptSettled?.(threadId)
      })
  }

  function warmLeftChat(threadId: string | null): void {
    const beingReadBack = [...recoveringTurns.values()].some(
      (recovery) => recovery.threadId === threadId,
    )
    if (!beingReadBack) warmTranscript(threadId)
  }

  function dropFailedRecheckIfNeeded(threadId: string): void {
    const recalled = conversationStore.recallKnownChat(threadId)
    if (!recalled || (!recalled.createdHere && !recalled.hasLocalTurns))
      invalidateChat(threadId)
  }

  function hasRecheckSupersededSend(
    threadId: string,
    versionAtFetchStart: number,
  ): boolean {
    return (
      conversationStore.hasPendingSendForOrigin({
        kind: 'thread',
        threadId,
      }) || conversationStore.knownChatVersion(threadId) !== versionAtFetchStart
    )
  }

  function isRecheckOnScreen(threadId: string, generation: number): boolean {
    return (
      generation === loadGeneration &&
      ownedGeneration === sessionGeneration &&
      conversationStore.threadId === threadId
    )
  }

  function hasBufferedRemoteActivity(buffer: HydrationBuffer): {
    any: boolean
    terminal: boolean
  } {
    let any = false
    let terminal = false
    for (const entry of buffer.events) {
      if (
        entry.liveDeliveryGeneration !== undefined ||
        FRAMES_THAT_LEAVE_TRANSCRIPTS_ALONE.has(entry.event.type)
      )
        continue
      any = true
      if (entry.event.type === 'agent_message_done') terminal = true
    }
    return { any, terminal }
  }

  function forgetMissingThread(threadId: string, clearActive: boolean): void {
    invalidateChat(threadId)
    deletedThreads.add(threadId)
    if (safeLocalStorage.getItem(threadStorageKey()) === threadId)
      safeLocalStorage.removeItem(threadStorageKey())
    if (clearActive && conversationStore.threadId === threadId) {
      resetToBlankChat()
      onThreadActivated?.(null)
    }
  }

  /** Whether the result was applied to the chat, not only its cache shown. */
  function applyRecheckResult(
    threadId: string,
    fresh: AgentMessages,
    buffer: HydrationBuffer,
    onScreen: boolean,
  ): boolean {
    const result = conversationStore.reconcileKnownChat(
      threadId,
      fresh,
      onScreen,
    )
    if (result.status === 'applied') {
      settleReconciledTurns(result.settledLiveTurns)
      return true
    }
    if (!onScreen) return false
    invalidateChat(threadId)
    if (result.status === 'ambiguous') return false
    if (conversationStore.activeTurnId !== null)
      conversationStore.stashActiveTurn()
    installHydration(threadId, fresh)
    conversationStore.resumeBackgroundTurn()
    drainHydration(buffer)
    return true
  }

  /**
   * Releases a hold a known-chat recheck answered: only the record held when
   * the recheck started, only while its account scope is current, and only
   * when the fresh transcript shows the held turn ended.
   */
  function releaseHeldTurnAfterRecheck(
    threadId: string,
    fresh: AgentMessages,
    heldAtRead: { record: InterruptedTurn; scope: string | null } | undefined,
  ): void {
    if (heldAtRead === undefined || !isScopeCurrent(heldAtRead.scope)) return
    if (!historyShowsTurnEnded(fresh, heldAtRead.record.turnId)) return
    conversationStore.forgetInterruptedTurn(threadId, {
      record: heldAtRead.record,
    })
  }

  function shouldRetryOutdatedRecheck(
    threadId: string,
    versionAtFetchStart: number,
    generation: number,
    buffer: HydrationBuffer,
    remoteRetryCount: number,
  ): boolean {
    const remote = hasBufferedRemoteActivity(buffer)
    const withinRetryBudget =
      remoteRetryCount < 1 || (remote.terminal && remoteRetryCount < 2)
    return (
      remote.any &&
      withinRetryBudget &&
      isRecheckOnScreen(threadId, generation) &&
      !hasRecheckSupersededSend(threadId, versionAtFetchStart)
    )
  }

  function handleRecheckError(
    error: unknown,
    threadId: string,
    versionAtFetchStart: number,
    generation: number,
    owns: boolean,
    outdated: boolean,
    buffer: HydrationBuffer,
    remoteRetryCount: number,
  ): boolean {
    if (!owns) return false
    if (error instanceof AgentApiError && error.status === 404) {
      if (hasRecheckSupersededSend(threadId, versionAtFetchStart)) return false
      forgetMissingThread(threadId, isRecheckOnScreen(threadId, generation))
      return false
    }
    if (outdated)
      return shouldRetryOutdatedRecheck(
        threadId,
        versionAtFetchStart,
        generation,
        buffer,
        remoteRetryCount,
      )
    if (hasRecheckSupersededSend(threadId, versionAtFetchStart)) return false
    dropFailedRecheckIfNeeded(threadId)
    return false
  }

  function canRetryRecheckAfterDrain(
    threadId: string,
    generation: number,
    owns: boolean,
  ): boolean {
    return (
      owns &&
      !deletedThreads.has(threadId) &&
      !isDeletedThread?.(threadId) &&
      isRecheckOnScreen(threadId, generation) &&
      !conversationStore.hasPendingSendForOrigin({
        kind: 'thread',
        threadId,
      }) &&
      !hasLiveTurnForThread(threadId)
    )
  }

  function applyLoadedRecheck(
    threadId: string,
    fresh: AgentMessages,
    versionAtFetchStart: number,
    generation: number,
    buffer: HydrationBuffer,
    allowRemovedCache: boolean,
    heldAtRead: { record: InterruptedTurn; scope: string | null } | undefined,
  ): void {
    if (hasRecheckSupersededSend(threadId, versionAtFetchStart)) return
    const onScreen = isRecheckOnScreen(threadId, generation)
    if (
      !conversationStore.isKnownChat(threadId) &&
      !(allowRemovedCache && onScreen)
    )
      return
    if (applyRecheckResult(threadId, fresh, buffer, onScreen))
      releaseHeldTurnAfterRecheck(threadId, fresh, heldAtRead)
  }

  function finishRecheck(
    threadId: string,
    generation: number,
    buffer: HydrationBuffer,
    ownership: { owns: () => boolean; release: () => void },
    retryForRemoteActivity: boolean,
    remoteRetryCount: number,
  ): void {
    drainHydration(buffer)
    const canRetry =
      retryForRemoteActivity &&
      canRetryRecheckAfterDrain(threadId, generation, ownership.owns())
    ownership.release()
    if (canRetry) {
      void recheckKnownTranscript(
        threadId,
        conversationStore.knownChatVersion(threadId),
        generation,
        { allowRemovedCache: true, remoteRetryCount: remoteRetryCount + 1 },
      )
    }
    onBackgroundTranscriptSettled?.(threadId)
  }

  async function recheckKnownTranscript(
    threadId: string,
    versionAtFetchStart: number,
    generation: number,
    {
      allowRemovedCache = false,
      remoteRetryCount = 0,
    }: { allowRemovedCache?: boolean; remoteRetryCount?: number } = {},
  ): Promise<void> {
    const ownership = claimTranscriptRead(threadId)
    const buffer = armHydration(threadId)
    const heldRecord = conversationStore.interruptedTurnFor(threadId)
    const heldAtRead =
      heldRecord === undefined
        ? undefined
        : { record: heldRecord, scope: accountScope() }
    let read: TranscriptRead | undefined
    let retryForRemoteActivity = false
    try {
      read = readTranscript(threadId)
      const fresh = await read.answer
      if (!ownership.owns()) return
      if (read.isOutdated()) {
        retryForRemoteActivity = shouldRetryOutdatedRecheck(
          threadId,
          versionAtFetchStart,
          generation,
          buffer,
          remoteRetryCount,
        )
        return
      }
      applyLoadedRecheck(
        threadId,
        fresh,
        versionAtFetchStart,
        generation,
        buffer,
        allowRemovedCache,
        heldAtRead,
      )
    } catch (error) {
      retryForRemoteActivity = handleRecheckError(
        error,
        threadId,
        versionAtFetchStart,
        generation,
        ownership.owns(),
        read?.isOutdated() ?? false,
        buffer,
        remoteRetryCount,
      )
    } finally {
      finishRecheck(
        threadId,
        generation,
        buffer,
        ownership,
        retryForRemoteActivity,
        remoteRetryCount,
      )
    }
  }

  async function hydrateFromServer(
    threadId: string,
    isCurrent: () => boolean = () => true,
    {
      stashedTurn = false,
      forThreadLoad = false,
      openThread,
      failureNotice = 'error_overlay',
      restoredWorkflow,
      onRestoreFailed,
      rollbackOnFetchError = false,
      signal,
    }: {
      stashedTurn?: boolean
      forThreadLoad?: boolean
      openThread?: () => void
      failureNotice?: 'error_overlay' | 'inline_notice'
      restoredWorkflow?: { workflowId: string | undefined }
      onRestoreFailed?: () => void
      rollbackOnFetchError?: boolean
      /** Cancels the transcript request; its rejection is not reported. */
      signal?: AbortSignal
    } = {},
  ): Promise<boolean> {
    return await withHydrating(
      threadId,
      async () => {
        const buffer = armHydration(threadId, forThreadLoad)
        // Only a hold that already existed when this read was sent can be
        // answered by it; a newer one is left for a newer read.
        const heldRecord = conversationStore.interruptedTurnFor(threadId)
        const heldAtRead =
          heldRecord === undefined
            ? undefined
            : { record: heldRecord, scope: accountScope() }
        let fetched = false
        try {
          const history = await fetchTranscript(threadId, signal)
          fetched = true
          if (openThread && isCurrent()) openThread()
          return await applyHydration(
            threadId,
            history,
            buffer,
            isCurrent,
            restoredWorkflow,
            onRestoreFailed,
            heldAtRead,
          )
        } catch (error) {
          if (fetched && conversationStore.threadId === threadId && isCurrent())
            handleFailedWorkflowRestore(threadId, true)
          const result = handleHistoryLoadError(
            error,
            threadId,
            isCurrent,
            stashedTurn,
            failureNotice,
          )
          if (fetched || rollbackOnFetchError) onRestoreFailed?.()
          return result
        } finally {
          drainHydration(buffer)
        }
      },
      isCurrent,
    )
  }

  function handleHistoryLoadError(
    error: unknown,
    threadId: string,
    isCurrent: () => boolean,
    stashedTurn: boolean,
    failureNotice: 'error_overlay' | 'inline_notice',
  ): false {
    if (!isCurrent()) return false
    if (error instanceof AgentApiError && error.status === 404) {
      conversationStore.forgetInterruptedTurn(threadId)
      invalidateChat(threadId)
      deletedThreads.add(threadId)
      if (conversationStore.threadId === threadId)
        conversationStore.setThreadId(null)
      if (safeLocalStorage.getItem(threadStorageKey()) === threadId)
        safeLocalStorage.removeItem(threadStorageKey())
      return false
    }
    const diagnostics = describeAgentRequestFailure(error)
    reportError(error, {
      surface: 'agent',
      errorType: 'agent_history_load_failed',
      tags: diagnostics,
      fingerprint: agentRequestFailureFingerprint(
        'agent_history_load_failed',
        diagnostics,
      ),
    })
    if (failureNotice === 'error_overlay')
      pushError(error instanceof Error ? error.message : String(error))
    trackAgentError('history_load_failed', 'pre_acceptance', failureNotice, {
      retryable: isRetryableRequestFailure(error, false),
      turnAccepted: stashedTurn,
      diagnostics,
    })
    return false
  }

  function stop(): void {
    stopped = true
    settleReconnectWaiters(false)
    for (const controller of restartSendControllers) controller.abort()
    for (const controller of confirmingReads) controller.abort()
    if (activeAskNoticeSink === askNoticeSink) activeAskNoticeSink = undefined
    invalidateAllChats()
    readyThreadId.value = null
    inFlightSends.clear()
    pendingSendEvents.length = 0
    unsubscribe?.()
    unsubscribeStatus?.()
    unsubscribeSnapshotSettled?.()
    unsubscribe = null
    unsubscribeStatus = null
    unsubscribeSnapshotSettled = null
    for (const running of recoveringTurns.values()) running.controller.abort()
    recoveringTurns.clear()
    stopDeferredApprovalWatch?.()
    stopDeferredApprovalWatch = null
    recoveryWaitingForAnswerGrace.clear()
    recoveryPendingAskObservations.clear()
    clearLateAskReports('restored')
    const stoppedGeneration = ownedGeneration
    queueMicrotask(() => {
      if (stoppedGeneration !== sessionGeneration) return
      advanceLoadGeneration()
      turnStartedAt.clear()
      skillTurnUsage.clear()
      conversationStore.rememberInterruptedTurns()
      conversationStore.abortActiveTurn('panel-teardown')
      conversationStore.dropBackgroundTurns('panel-teardown')
    })
  }

  async function prepareWorkflow(
    clientMessageId?: string,
    origin?: TurnOrigin,
  ): Promise<'settled' | 'timed-out'> {
    if (!workflow?.prepare) return 'settled'
    return await Promise.race([
      workflow.prepare(clientMessageId, origin).then(
        () => 'settled' as const,
        () => 'settled' as const,
      ),
      new Promise<'timed-out'>((resolve) =>
        setTimeout(() => resolve('timed-out'), PREPARE_TIMEOUT_MS),
      ),
    ])
  }

  function originThreadId(origin: PendingSendOrigin): string | null {
    return origin.kind === 'thread' ? origin.threadId : null
  }

  function trackSendRefused(
    reason: AgentSessionRefusalReason,
    clientMessageId: string | undefined,
    origin: PendingSendOrigin = conversationStore.currentOrigin(),
  ): void {
    useTelemetry()?.trackAgentSendGated({
      gate: 'composer',
      outcome: 'dropped',
      reason,
      client_message_id: clientMessageId ?? null,
      held_ms: null,
      thread_id: originThreadId(origin),
      client_session_id: agentClientSessionId(),
    })
  }

  function recordFailedPendingSend(
    sendId: string,
    origin: PendingSendOrigin,
    failure: PendingSendFailure,
  ): void {
    const failed = conversationStore.failPendingSend(sendId, failure)
    if (
      failed &&
      origin.kind === 'blank' &&
      !conversationStore.isOriginOnScreen(origin) &&
      !(stopped && ownedGeneration === sessionGeneration)
    ) {
      onOffscreenBlankSendFailed?.({
        clientMessageId: sendId,
        blankChatId: origin.blankChatId,
      })
    }
  }

  function failTargetUnavailable(
    sendId: string,
    origin: PendingSendOrigin,
    clientMessageId: string | undefined,
    noticeKey: string,
  ): void {
    trackSendRefused('target_unavailable', clientMessageId, origin)
    recordFailedPendingSend(sendId, origin, {
      kind: 'target_unavailable',
      message: i18n.global.t(noticeKey),
    })
  }

  function refusesTarget(
    sendId: string,
    origin: PendingSendOrigin,
    originContext: WorkflowTurnContext | undefined,
    wfContext: WorkflowTurnContext | undefined,
    draft: DraftSnapshot | undefined,
    clientMessageId: string | undefined,
    boundAtSend: string | null,
    tabStillOpen: boolean,
    turnOrigin: TurnOrigin,
  ): boolean {
    if (workflowTargetChanged(originContext, wfContext, tabStillOpen)) {
      failTargetUnavailable(
        sendId,
        origin,
        clientMessageId,
        'agent.targetNavigationUnavailable',
      )
      return true
    }
    if (
      wfContext?.id === undefined &&
      workflow?.ambiguousTarget?.(turnOrigin)
    ) {
      failTargetUnavailable(
        sendId,
        origin,
        clientMessageId,
        'agent.ambiguousWorkflowTarget',
      )
      return true
    }
    if (!lacksCanvasForRemint(wfContext, draft, boundAtSend)) return false
    failTargetUnavailable(
      sendId,
      origin,
      clientMessageId,
      'agent.canvasNotReadyForSend',
    )
    return true
  }

  function postTurn(
    threadId: string,
    input: PostMessageInput,
    workflowId: string | undefined,
  ): Promise<AgentTurnReceipt> {
    if (workflowId === undefined) return rest.postMessage(threadId, input)
    return rest.postMessage(threadId, { ...input, workflowId })
  }

  function buildPostInput(
    threadId: string,
    text: string,
    origin: TurnOrigin,
    wfContext: WorkflowTurnContext | undefined,
    draft: DraftSnapshot | undefined,
    attachments?: SentAttachment[],
    tags?: SentTag[],
    workflowReferences?: WorkflowReference[],
    selectionWorkflowId?: () => string | undefined,
    clientMessageId?: string,
    canvasNodeIds?: string[],
    boundAtSend: string | null = boundWorkflowId.value,
    selectedModel?: AgentModelSelection,
  ): PostMessageInput {
    const tabs = workflow?.tabs?.(origin)
    const unboundTarget = isUnboundTarget(wfContext, boundAtSend, draft, tabs)
    const selectedWorkflowId = selectionWorkflowId?.()
    return {
      content: serializeWorkflowReferences(text, workflowReferences ?? []),
      tabs,
      workflowReferences: serializeReferencedWorkflows(
        workflowReferences,
        wfContext?.id,
      ),
      selection: selectedNodes(tags, selectedWorkflowId),
      canvasSelection: plainCanvasSelection(
        canvasNodeIds,
        tags,
        selectedWorkflowId,
      ),
      attachments: attachments?.map((attachment) => attachment.ref),
      clientMessageId,
      ...(selectedModel !== undefined ? { modelSelection: selectedModel } : {}),
      ...buildTargetFields(threadId, wfContext, draft, unboundTarget),
    }
  }

  function serializeReferencedWorkflows(
    references: WorkflowReference[] | undefined,
    currentWorkflowId: string | undefined,
  ) {
    return (references ?? [])
      .filter((reference) => reference.id !== currentWorkflowId)
      .map((reference) => ({
        workflow_id: reference.id,
        name: reference.name,
      }))
  }

  function selectedNodes(
    tags: SentTag[] | undefined,
    selectedWorkflowId: string | undefined,
  ) {
    const nodeIds = tags?.flatMap(selectionNodeIds) ?? []
    if (nodeIds.length === 0) return undefined
    return {
      node_ids: nodeIds,
      ...(selectedWorkflowId !== undefined
        ? { workflow_id: selectedWorkflowId }
        : {}),
    }
  }

  function plainCanvasSelection(
    canvasNodeIds: string[] | undefined,
    tags: SentTag[] | undefined,
    selectedWorkflowId: string | undefined,
  ) {
    const tagged = new Set((tags ?? []).flatMap(selectionNodeIds))
    const nodeIds = (canvasNodeIds ?? []).filter((id) => !tagged.has(id))
    if (nodeIds.length === 0) return undefined
    return {
      node_ids: nodeIds.slice(0, MAX_CANVAS_SELECTION_IDS),
      ...(nodeIds.length > MAX_CANVAS_SELECTION_IDS
        ? { total_selected: nodeIds.length }
        : {}),
      ...(selectedWorkflowId !== undefined
        ? { workflow_id: selectedWorkflowId }
        : {}),
    }
  }

  function canSendDraft(
    threadId: string,
    wfContext: WorkflowTurnContext | undefined,
    draft: DraftSnapshot | undefined,
    unboundTarget: boolean,
  ): boolean {
    if (draft === undefined) return false
    return threadId === 'new' || wfContext?.id !== undefined || unboundTarget
  }

  function isUnboundTarget(
    wfContext: WorkflowTurnContext | undefined,
    boundWorkflowId: string | null,
    draft: DraftSnapshot | undefined,
    tabs: OpenTabsSnapshot | undefined,
  ): boolean {
    if (
      wfContext === undefined ||
      wfContext.id !== undefined ||
      wfContext.canMint === false
    )
      return false
    if (mintAlreadyRequested(mintKey(wfContext), boundWorkflowId)) return false
    if (boundWorkflowId === null) return true
    if (draft === undefined) return false
    return hasContent(draft) || isOpenInATab(boundWorkflowId, tabs)
  }

  function hasContent(draft: DraftSnapshot): boolean {
    const { nodes, groups } = draft.content
    return [nodes, groups].some(
      (items) => Array.isArray(items) && items.length > 0,
    )
  }

  function isOpenInATab(
    workflowId: string,
    tabs: OpenTabsSnapshot | undefined,
  ): boolean {
    return (tabs?.open_tabs ?? []).some((tab) => tab.workflow_id === workflowId)
  }

  function mintKey(wfContext: WorkflowTurnContext): string {
    return wfContext.tabInstanceId ?? wfContext.tabPath
  }

  function mintAlreadyRequested(
    key: string,
    boundWorkflowId: string | null,
  ): boolean {
    return (
      unadoptedMintBinding.has(key) &&
      unadoptedMintBinding.get(key) === boundWorkflowId
    )
  }

  function rememberMint(
    input: PostMessageInput,
    wfContext: WorkflowTurnContext | undefined,
    workflowId: string | undefined,
    boundAtSend: string | null,
  ): void {
    if (!input.currentTabUnbound || wfContext === undefined) return
    const adoptedOrHeld =
      workflowId !== undefined &&
      (bindingStore.tabPathFor(workflowId) !== undefined ||
        workflow?.ownsWorkflowId?.(workflowId) === true)
    if (!adoptedOrHeld)
      unadoptedMintBinding.set(mintKey(wfContext), boundAtSend)
  }

  function lacksCanvasForRemint(
    wfContext: WorkflowTurnContext | undefined,
    draft: DraftSnapshot | undefined,
    boundAtSend: string | null,
  ): boolean {
    if (
      wfContext === undefined ||
      wfContext.id !== undefined ||
      wfContext.canMint === false
    )
      return false
    if (boundAtSend === null) return false
    return workflow?.draft !== undefined && draft === undefined
  }

  function buildTargetFields(
    threadId: string,
    wfContext: WorkflowTurnContext | undefined,
    draft: DraftSnapshot | undefined,
    unboundTarget: boolean,
  ): Pick<PostMessageInput, 'currentTabUnbound' | 'draft'> {
    return {
      ...(unboundTarget ? { currentTabUnbound: true } : {}),
      // unboundTarget must carry its draft alongside it: the server mints a
      // workflow for it, and without the draft that mint starts empty,
      // dropping whatever is already on the tab's canvas.
      ...(canSendDraft(threadId, wfContext, draft, unboundTarget)
        ? { draft }
        : {}),
    }
  }

  function recordTurnStarted(
    turnId: TurnId,
    startsThread: boolean,
    source: AgentSessionThreadStartSource | null = null,
  ): void {
    turnStartedAt.set(turnId, Date.now())
    if (startsThread && source !== null) {
      runAcceptedTurnSideEffect(
        () => onThreadStarted?.(source),
        'agent_thread_started_callback_failed',
      )
    }
  }

  function reportAcceptedTurnSideEffectFailure(
    error: unknown,
    errorType: string,
  ): void {
    reportError(error, { surface: 'agent', errorType })
    trackAgentError('request_failed', 'post_acceptance', 'none')
  }

  function runAcceptedTurnSideEffect(
    effect: () => void,
    errorType: string,
  ): void {
    try {
      effect()
    } catch (error) {
      reportAcceptedTurnSideEffectFailure(error, errorType)
    }
  }

  function toUserAttachments(attachments?: SentAttachment[]): UserAttachment[] {
    return (attachments ?? []).map(
      ({ name, previewUrl, mediaUrl, ref, mediaKind }) => ({
        name,
        previewUrl,
        mediaUrl,
        ref,
        ...(isAttachmentKind(mediaKind) ? { kind: mediaKind } : {}),
      }),
    )
  }

  function toTagStrings(tags?: SentTag[]): string[] {
    return (tags ?? []).map((tag) => `${tag.title} #${tag.address ?? tag.id}`)
  }

  function shouldAdoptWorkflow(
    workflowId: string,
    wfContext: WorkflowTurnContext | undefined,
    boundBeforeAck: string | null,
  ): boolean {
    if (wfContext?.canMint === false) return false
    return (
      wfContext?.id !== undefined ||
      (workflowId !== boundBeforeAck &&
        bindingStore.tabPathFor(workflowId) === undefined)
    )
  }

  function reconcileInterruptedAcceptedTurn(
    threadId: string,
    turnId: TurnId,
    missedCause: RecoveryCause | null,
  ): void {
    if (missedCause === null || connection !== 'live') return
    const liveTurn = conversationStore
      .liveTurns()
      .find((turn) => turn.threadId === threadId && turn.messageId === turnId)
    if (liveTurn) void reconcileTurn(liveTurn, missedCause)
  }

  function acceptTurn(
    ack: AgentTurnReceipt,
    origin: PendingSendOrigin,
    text: string,
    wfContext: WorkflowTurnContext | undefined,
    attachments: SentAttachment[] | undefined,
    tags: SentTag[] | undefined,
    workflowReferences: WorkflowReference[] | undefined,
    skillScope: string,
    threadSourceAtSend: AgentSessionThreadStartSource | null,
    stopped?: { method?: AgentStopMethod },
    canvasBaseline?: {
      outcomeAtStart?: number
      evidence?: readonly CanvasSyncEvidence[]
    },
    missedCause: RecoveryCause | null = null,
    clientMessageId?: string,
  ): void {
    transcripts.touch(ack.thread_id)
    const startsThread = conversationStore.threadId === null
    conversationStore.setThreadId(ack.thread_id)
    let adoptWorkflow: (() => void) | undefined
    const workflowId = ack.workflow_id
    if (workflowId !== undefined) {
      const boundAtAck = boundWorkflowId.value
      bindWorkflow(workflowId)
      if (shouldAdoptWorkflow(workflowId, wfContext, boundAtAck))
        adoptWorkflow = () =>
          workflow?.adopted(
            workflowId,
            wfContext,
            boundAtAck,
            undefined,
            stopped === undefined ? toTurnId(ack.message_id) : undefined,
          )
    }
    const turnId = toTurnId(ack.message_id)
    const userAttachments = toUserAttachments(attachments)
    const userTags = toTagStrings(tags)
    conversationStore.recordUser(
      turnId,
      text,
      userAttachments,
      userTags,
      workflowReferences,
    )
    conversationStore.startTurn(turnId, canvasBaseline)
    if (missedCause !== null) conversationStore.markActiveTurnMissedFrames()
    conversationStore.recordAcceptedTurn({
      threadId: ack.thread_id,
      turnId,
      clientMessageId,
      createdHere: startsThread,
      workflowId: ack.workflow_id ?? wfContext?.id,
      text,
      attachments: userAttachments,
      tags: userTags,
      workflowReferences,
    })
    observeSkillTurn({ threadId: ack.thread_id, messageId: turnId }, skillScope)
    readyThreadId.value = ack.thread_id
    consumeThreadSource(origin)
    recordTurnStarted(turnId, startsThread, threadSourceAtSend)
    if (stopped !== undefined) void stopTurn(stopped.method)
    runAcceptedTurnSideEffect(
      () => onThreadActivated?.(ack.thread_id),
      'agent_thread_activated_callback_failed',
    )
    const threadPersistence = safeLocalStorage.write(
      threadStorageKey(),
      ack.thread_id,
    )
    if (threadPersistence.result !== 'ok')
      reportAcceptedTurnSideEffectFailure(
        threadPersistence.error,
        'agent_thread_persistence_failed',
      )
    if (adoptWorkflow)
      runAcceptedTurnSideEffect(
        adoptWorkflow,
        'agent_workflow_adoption_callback_failed',
      )
    drainPendingSendEvents(ack.thread_id, turnId)
    reconcileInterruptedAcceptedTurn(ack.thread_id, turnId, missedCause)
  }

  function cancelBackgroundTurn(threadId: string, turnId: TurnId): void {
    void rest.cancelMessage(threadId, turnId).catch((error: unknown) => {
      const status = error instanceof AgentApiError ? error.status : undefined
      if (status === 409) return
      reportStopFailure(
        error,
        status === undefined ? true : isRetryableRequestFailure(error, false),
      )
    })
  }

  function turnInProgressNotice(): string {
    return i18n.global.t(
      conversationStore.awaitsRunApproval
        ? 'agent.sendAwaitingRunApproval'
        : 'agent.sendTurnInProgress',
    )
  }

  function resolveAcceptedTabWorkflowId(
    ack: AgentTurnReceipt,
    wfContext: WorkflowTurnContext | undefined,
  ): string | undefined {
    if (wfContext === undefined) return undefined
    if (wfContext.id !== undefined) return wfContext.id
    const tabPath = workflow?.liveTabPath
      ? workflow.liveTabPath(wfContext)
      : wfContext.tabPath
    if (
      tabPath !== undefined &&
      ack.workflow_id !== undefined &&
      bindingStore.tabPathFor(ack.workflow_id) === tabPath
    )
      return ack.workflow_id
    return undefined
  }

  function adoptBackgroundWorkflow(
    workflowId: string | undefined,
    wfContext: WorkflowTurnContext | undefined,
    boundAtSend: string | null,
    threadId: string,
    turnId: TurnId | undefined,
  ): void {
    if (
      workflowId !== undefined &&
      shouldAdoptWorkflow(workflowId, wfContext, boundAtSend)
    )
      runAcceptedTurnSideEffect(
        () =>
          workflow?.adopted(
            workflowId,
            wfContext,
            boundAtSend,
            threadId,
            turnId,
          ),
        'agent_workflow_adoption_callback_failed',
      )
  }

  function notifyBlankSendAccepted(
    origin: PendingSendOrigin,
    threadId: string,
  ): void {
    if (origin.kind === 'blank')
      runAcceptedTurnSideEffect(
        () => onBlankSendAccepted?.(origin.blankChatId, threadId),
        'agent_thread_activated_callback_failed',
      )
  }

  function acceptBackgroundTurn({
    sendId,
    ack,
    origin,
    turnOrigin,
    text,
    wfContext,
    attachments,
    tags,
    workflowReferences,
    skillScope,
    threadSourceAtSend,
    boundAtSend,
    stopped,
    canvasBaseline,
    missedCause = null,
    clientMessageId,
  }: {
    sendId: string
    ack: AgentTurnReceipt
    origin: PendingSendOrigin
    turnOrigin: TurnOrigin
    text: string
    wfContext: WorkflowTurnContext | undefined
    attachments: SentAttachment[] | undefined
    tags: SentTag[] | undefined
    workflowReferences: WorkflowReference[] | undefined
    skillScope: string
    threadSourceAtSend: AgentSessionThreadStartSource | null
    boundAtSend: string | null
    stopped?: { method?: AgentStopMethod }
    canvasBaseline?: {
      outcomeAtStart?: number
      evidence?: readonly CanvasSyncEvidence[]
    }
    missedCause?: RecoveryCause | null
    clientMessageId?: string
  }): void {
    transcripts.touch(ack.thread_id)
    const turnId = toTurnId(ack.message_id)
    const workflowId = ack.workflow_id
    adoptBackgroundWorkflow(
      workflowId,
      wfContext,
      boundAtSend,
      ack.thread_id,
      stopped === undefined ? turnId : undefined,
    )
    const tabWorkflowId = resolveAcceptedTabWorkflowId(ack, wfContext)
    notifyBlankSendAccepted(origin, ack.thread_id)
    const userAttachments = toUserAttachments(attachments)
    const userTags = toTagStrings(tags)
    conversationStore.startBackgroundTurn({
      threadId: ack.thread_id,
      turnId,
      text,
      attachments: userAttachments,
      tags: userTags,
      workflowReferences,
      tab: workflow?.turnTab?.(turnOrigin, workflowId) ?? { status: 'unknown' },
      canvasBaseline,
    })
    conversationStore.recordAcceptedTurn({
      threadId: ack.thread_id,
      turnId,
      clientMessageId,
      createdHere: origin.kind === 'blank',
      workflowId: ack.workflow_id ?? wfContext?.id,
      text,
      attachments: userAttachments,
      tags: userTags,
      workflowReferences,
    })
    observeSkillTurn({ threadId: ack.thread_id, messageId: turnId }, skillScope)
    consumeThreadSource(origin)
    recordTurnStarted(turnId, origin.kind === 'blank', threadSourceAtSend)
    runAcceptedTurnSideEffect(() => {
      onBackgroundTurnAccepted?.(ack, text, tabWorkflowId, sendId)
      if (origin.kind === 'blank')
        onBlankTurnAccepted?.(ack, origin.blankChatId)
    }, 'agent_thread_activated_callback_failed')
    if (stopped !== undefined) cancelBackgroundTurn(ack.thread_id, turnId)
    drainPendingSendEvents(ack.thread_id, turnId)
    reconcileInterruptedAcceptedTurn(ack.thread_id, turnId, missedCause)
  }

  function classifyAdmissionFailure(
    admission: NonNullable<ReturnType<typeof parseAdmissionError>>,
  ): PendingSendFailure {
    if (admission.reason === 'no_funds')
      return { kind: 'paywall', message: admission.message }
    const retryAfterSeconds =
      admission.reason === 'funds_unavailable'
        ? admission.retryAfterSeconds
        : undefined
    return {
      kind: retryAfterSeconds !== undefined ? 'retry_after' : 'admission',
      message: admission.message,
      retryAfterSeconds,
    }
  }

  function classifyApiFailure(error: AgentApiError): PendingSendFailure {
    if (isUncertainGatewaySendStatus(error)) {
      return {
        kind: 'request',
        message: i18n.global.t('agent.sendFailedUncertain'),
        retryable: false,
        uncertain: true,
      }
    }
    if (error.retryAfterSeconds !== undefined) {
      return {
        kind: 'retry_after',
        message: `${i18n.global.t('agent.sendFailed')}: ${error.message}`,
        retryAfterSeconds: error.retryAfterSeconds,
      }
    }
    return {
      kind: 'request',
      message: `${i18n.global.t('agent.sendFailed')}: ${error.message}`,
    }
  }

  function classifySendFailure(error: unknown): PendingSendFailure {
    const admission = parseAdmissionError(error)
    if (admission) return classifyAdmissionFailure(admission)
    if (disownsWorkflow(error)) {
      return {
        kind: 'disowned',
        message: i18n.global.t('agent.sendFailedDisownedWorkflow'),
      }
    }
    if (
      isUnreadableAckFailure(error) ||
      (error instanceof DOMException && error.name === 'TimeoutError')
    ) {
      return {
        kind: 'request',
        message: i18n.global.t('agent.sendFailedUncertain'),
        retryable: false,
        uncertain: true,
      }
    }
    if (error instanceof AgentApiError) return classifyApiFailure(error)
    return {
      kind: 'network',
      message: i18n.global.t('agent.sendFailedNetwork'),
      uncertain: true,
    }
  }

  function reportRejectedSend(
    error: unknown,
    accepted: boolean,
    reattached?: boolean,
  ): void {
    const turnAccepted = accepted || isUnreadableAckFailure(error)
    reportSendFailure(error, reattached)
    trackAgentError(
      'request_failed',
      turnAccepted ? 'post_acceptance' : 'pre_acceptance',
      'inline_notice',
      {
        retryable:
          !isUncertainGatewaySendStatus(error) &&
          isRetryableRequestFailure(error, turnAccepted),
        diagnostics: describeAgentRequestFailure(error),
      },
    )
  }

  /**
   * The server will not serve the id this turn was posted under, and the
   * binding that produced it outlives the page. Left in place it poisons the
   * tab: every later turn re-posts the same dead id, and a reload re-affirms
   * the binding through the thread's own workflow pointer.
   *
   * Everything here is keyed by the refused id, never by its tab path: the tab
   * may already have been rebound to a healthy workflow while the POST was in
   * flight. `disowned` evicts the id from the resolver's cloud index, which
   * `cloudIdFor` consults ahead of the binding store.
   */
  function releaseDisownedWorkflow(
    sent: WorkflowTurnContext | undefined,
    error: unknown,
  ): void {
    if (sent?.id === undefined || !disownsWorkflow(error)) return
    bindingStore.unbindWorkflow(sent.id)
    workflow?.disowned?.(sent.id)
    if (boundWorkflowId.value === sent.id) boundWorkflowId.value = null
    if (rememberedWorkflowId === sent.id) rememberedWorkflowId = null
  }

  async function reattachRefusedTurn(
    error: unknown,
    threadAtSend: string,
    generation: number,
  ): Promise<boolean> {
    const conflict = parseTurnInProgress(error)
    if (conflict === undefined || threadAtSend === 'new') return false
    const reattachGeneration = ++refusedTurnReattachGeneration
    const isCurrentReattachment = () =>
      reattachGeneration === refusedTurnReattachGeneration &&
      generation === loadGeneration &&
      ownedGeneration === sessionGeneration &&
      conversationStore.threadId === threadAtSend
    await Promise.race([
      hydrateFromServer(threadAtSend, isCurrentReattachment),
      new Promise<void>((resolve) => setTimeout(resolve, RECONCILE_TIMEOUT_MS)),
    ])
    const activeTurnId = conversationStore.activeTurnId
    const adoptedActiveTurn =
      isCurrentReattachment() &&
      activeTurnId !== null &&
      (conflict.active_message_id === undefined ||
        activeTurnId === conflict.active_message_id)
    if (reattachGeneration === refusedTurnReattachGeneration) {
      refusedTurnReattachGeneration++
      hydrationRevision.value += 1
    }
    return adoptedActiveTurn
  }

  function isServer404DeletedSend(
    origin: PendingSendOrigin,
    ackThreadId: string,
  ): boolean {
    return (
      (origin.kind === 'thread' && deletedThreads.has(origin.threadId)) ||
      deletedThreads.has(ackThreadId)
    )
  }

  function isHistoryDeletedSend(
    origin: PendingSendOrigin,
    ackThreadId: string,
    backgroundOrStopped: boolean,
  ): boolean {
    if (origin.kind === 'thread' && isDeletedThread?.(origin.threadId))
      return true
    return backgroundOrStopped && Boolean(isDeletedThread?.(ackThreadId))
  }

  function isDeletedThreadOrigin(origin: PendingSendOrigin): boolean {
    if (origin.kind !== 'thread') return false
    return (
      deletedThreads.has(origin.threadId) ||
      Boolean(isDeletedThread?.(origin.threadId))
    )
  }

  function recordTurnInProgressConflict(
    sendId: string,
    origin: PendingSendOrigin,
    reattached: boolean,
  ): void {
    const pending = reattached
      ? conversationStore.getPendingSend(sendId)
      : undefined
    recordFailedPendingSend(sendId, origin, {
      kind: 'turn_in_progress',
      message: reattached
        ? turnInProgressNotice()
        : i18n.global.t('agent.sendFailedTurnInProgress'),
    })
    if (pending?.stopRequested) void stopTurn(pending.stopRequested.method)
  }

  async function recoverTurnInProgress({
    sendId,
    origin,
    error,
    threadAtSend,
    generation,
  }: {
    sendId: string
    origin: PendingSendOrigin
    error: unknown
    threadAtSend: string
    generation: number
  }): Promise<{ reattached: boolean } | null> {
    if (parseTurnInProgress(error) === undefined || threadAtSend === 'new')
      return null
    const onScreen =
      (!stopped || ownedGeneration !== sessionGeneration) &&
      conversationStore.isOriginOnScreen(origin)
    const reattached = onScreen
      ? await reattachRefusedTurn(error, threadAtSend, generation)
      : false
    if (isDeletedThreadOrigin(origin)) {
      conversationStore.takePendingSend(sendId)
      return { reattached }
    }
    recordTurnInProgressConflict(sendId, origin, reattached)
    return { reattached }
  }

  async function recoverFailedSend({
    sendId,
    origin,
    error,
    sentContext,
    accepted,
    threadAtSend,
    generation,
  }: {
    sendId: string
    origin: PendingSendOrigin
    error: unknown
    sentContext: WorkflowTurnContext | undefined
    accepted: boolean
    threadAtSend: string
    generation: number
  }): Promise<false> {
    releaseDisownedWorkflow(sentContext, error)
    let conflict: { reattached: boolean } | null = null
    if (isDeletedThreadOrigin(origin)) {
      conversationStore.takePendingSend(sendId)
    } else {
      conflict = await recoverTurnInProgress({
        sendId,
        origin,
        error,
        threadAtSend,
        generation,
      })
      if (conflict === null)
        recordFailedPendingSend(sendId, origin, classifySendFailure(error))
    }
    reportRejectedSend(error, accepted, conflict?.reattached)
    return false
  }

  function resolveOriginContext(
    sendId: string,
    origin: PendingSendOrigin,
    clientMessageId: string | undefined,
    targetTabPath: string | null | undefined,
    targetTabInstanceId: string | null | undefined,
  ): {
    originContext: WorkflowTurnContext | undefined
    turnOrigin: TurnOrigin
  } | null {
    if (targetTabPath === undefined && targetTabInstanceId === undefined) {
      const originContext = workflow?.current()
      return {
        originContext,
        turnOrigin:
          originContext === undefined
            ? null
            : {
                tabPath: originContext.tabPath,
                tabInstanceId: originContext.tabInstanceId,
              },
      }
    }
    const turnOrigin: TurnOrigin =
      targetTabPath !== null && targetTabPath !== undefined
        ? {
            tabPath: targetTabPath,
            tabInstanceId: targetTabInstanceId ?? undefined,
          }
        : targetTabInstanceId !== null && targetTabInstanceId !== undefined
          ? { tabPath: '', tabInstanceId: targetTabInstanceId }
          : null
    const originContext = workflow?.current(turnOrigin)
    if (turnOrigin !== null && originContext === undefined) {
      failTargetUnavailable(
        sendId,
        origin,
        clientMessageId,
        'agent.targetNavigationUnavailable',
      )
      return null
    }
    return { originContext, turnOrigin }
  }

  function readThreadSource(
    origin: PendingSendOrigin,
  ): AgentSessionThreadStartSource | null {
    if (origin.kind !== 'blank') return null
    return pendingThreadSources.get(origin.blankChatId) ?? null
  }

  function consumeThreadSource(origin: PendingSendOrigin): void {
    if (origin.kind === 'blank') pendingThreadSources.delete(origin.blankChatId)
  }

  function finalizeStoppedSessionAcceptance({
    sendId,
    ack,
    input,
    text,
    origin,
    wfContext,
    boundAtSend,
    threadSourceAtSend,
  }: {
    sendId: string
    ack: AgentTurnReceipt
    input: PostMessageInput
    text: string
    origin: PendingSendOrigin
    wfContext: WorkflowTurnContext | undefined
    boundAtSend: string | null
    threadSourceAtSend: AgentSessionThreadStartSource | null
  }): false {
    const pending = conversationStore.takePendingSend(sendId)
    if (pending?.stopRequested)
      void rest
        .cancelMessage(ack.thread_id, toTurnId(ack.message_id))
        .catch(() => undefined)
    if (
      isServer404DeletedSend(origin, ack.thread_id) ||
      isHistoryDeletedSend(origin, ack.thread_id, true)
    )
      return false
    if (
      ack.workflow_id !== undefined &&
      shouldAdoptWorkflow(ack.workflow_id, wfContext, boundAtSend)
    ) {
      const workflowId = ack.workflow_id
      runAcceptedTurnSideEffect(
        () =>
          workflow?.adopted(workflowId, wfContext, boundAtSend, ack.thread_id),
        'agent_workflow_adoption_callback_failed',
      )
    }
    const tabWorkflowId = resolveAcceptedTabWorkflowId(ack, wfContext)
    notifyBlankSendAccepted(origin, ack.thread_id)
    rememberMint(input, wfContext, ack.workflow_id, boundAtSend)
    consumeThreadSource(origin)
    recordTurnStarted(
      toTurnId(ack.message_id),
      origin.kind === 'blank',
      threadSourceAtSend,
    )
    runAcceptedTurnSideEffect(() => {
      onBackgroundTurnAccepted?.(ack, text, tabWorkflowId, sendId)
      if (origin.kind === 'blank')
        onBlankTurnAccepted?.(ack, origin.blankChatId)
    }, 'agent_thread_activated_callback_failed')
    return false
  }

  function isHydratingThreadForLoad(threadId: string): boolean {
    const activeBuffer = hydrationBuffers.get(threadId)
    return (
      activeBuffer?.pending === true &&
      activeBuffer.loadOrigin?.pending === true &&
      activeBuffer.loadOwnerGeneration === ownedGeneration
    )
  }

  function dropDeletedAcceptedAck(
    origin: PendingSendOrigin,
    ack: AgentTurnReceipt,
    onScreen: boolean,
    stoppedRequest: NonNullable<
      ReturnType<typeof conversationStore.takePendingSend>
    >['stopRequested'],
  ): boolean | null {
    const server404 = isServer404DeletedSend(origin, ack.thread_id)
    const historyDeleted = isHistoryDeletedSend(
      origin,
      ack.thread_id,
      !onScreen,
    )
    if (!server404 && !historyDeleted) return null
    if (stoppedRequest !== undefined)
      void rest
        .cancelMessage(ack.thread_id, toTurnId(ack.message_id))
        .catch(() => undefined)
    return !server404
  }

  function pendingAcceptanceContext(
    pending: ReturnType<typeof conversationStore.takePendingSend>,
    fallbackAttachments: SentAttachment[] | undefined,
  ) {
    return {
      attachments: pending?.sentAttachments.length
        ? pending.sentAttachments
        : fallbackAttachments,
      canvasBaseline: pending
        ? {
            outcomeAtStart: pending.canvasOutcomeAtStart,
            evidence: pending.canvasEvidence,
          }
        : undefined,
    }
  }

  function adoptBlankChatFailures(
    origin: PendingSendOrigin,
    ack: AgentTurnReceipt,
    pending: ReturnType<typeof conversationStore.takePendingSend>,
  ): void {
    if (origin.kind !== 'blank') return
    const scope = pending
      ? (pending.workspaceId ?? null)
      : (workspaceId?.() ?? null)
    conversationStore.bindCertainBlankChatFailures(
      origin.blankChatId,
      ack.thread_id,
      toTurnId(ack.message_id),
      scope,
      pending?.createdOrder,
    )
  }

  function routeAcceptedAck(params: {
    sendId: string
    ack: AgentTurnReceipt
    input: PostMessageInput
    origin: PendingSendOrigin
    turnOrigin: TurnOrigin
    text: string
    wfContext: WorkflowTurnContext | undefined
    attachments?: SentAttachment[]
    tags?: SentTag[]
    workflowReferences?: WorkflowReference[]
    skillScopeAtSend: string
    threadSourceAtSend: AgentSessionThreadStartSource | null
    boundAtSend: string | null
  }): boolean {
    const { sendId, ack, input, origin, wfContext, boundAtSend } = params
    if (stopped && ownedGeneration === sessionGeneration)
      return finalizeStoppedSessionAcceptance(params)
    const pending = conversationStore.takePendingSend(sendId)
    const stoppedRequest = pending?.stopRequested
    const onScreen = conversationStore.isOriginOnScreen(origin)
    const deletedResult = dropDeletedAcceptedAck(
      origin,
      ack,
      onScreen,
      stoppedRequest,
    )
    if (deletedResult !== null) return deletedResult
    const { attachments, canvasBaseline } = pendingAcceptanceContext(
      pending,
      params.attachments,
    )
    const missedCause = inFlightSends.get(sendId)?.missedCause ?? null
    adoptBlankChatFailures(origin, ack, pending)
    if (onScreen && !isHydratingThreadForLoad(ack.thread_id)) {
      notifyBlankSendAccepted(origin, ack.thread_id)
      acceptTurn(
        ack,
        origin,
        params.text,
        wfContext,
        attachments,
        params.tags,
        params.workflowReferences,
        params.skillScopeAtSend,
        params.threadSourceAtSend,
        stoppedRequest,
        canvasBaseline,
        missedCause,
        input.clientMessageId,
      )
    } else {
      acceptBackgroundTurn({
        sendId,
        ack,
        origin,
        turnOrigin: params.turnOrigin,
        text: params.text,
        wfContext,
        attachments,
        tags: params.tags,
        workflowReferences: params.workflowReferences,
        skillScope: params.skillScopeAtSend,
        threadSourceAtSend: params.threadSourceAtSend,
        boundAtSend,
        stopped: stoppedRequest,
        canvasBaseline,
        missedCause,
        clientMessageId: input.clientMessageId,
      })
    }
    rememberMint(input, wfContext, ack.workflow_id, boundAtSend)
    return true
  }

  function initialSendMissedCause(): RecoveryCause | null {
    return connection === 'dropped' ? 'reconnect' : null
  }

  function finishInFlightSend(sendId: string): void {
    inFlightSends.delete(sendId)
    if (inFlightSends.size > 0) return
    for (const event of pendingSendEvents.splice(0)) {
      try {
        handleAgentEvent(event)
      } catch (error) {
        reportError(error, {
          surface: 'agent',
          errorType: 'agent_pending_send_replay_failed',
        })
      }
    }
  }

  function currentWorkspaceId(): string | null {
    return workspaceId?.() ?? null
  }

  function resolveModelSelectionAtSend(
    origin: PendingSendOrigin,
  ): AgentModelSelection | undefined {
    if (!conversationStore.isOriginOnScreen(origin)) return undefined
    const targetThreadId = origin.kind === 'thread' ? origin.threadId : null
    return modelSelection?.(targetThreadId)
  }

  async function notifyModelUnavailable(
    threadAtSend: string,
    workspaceIdAtSend: string | null,
    modelSelectionAtSend: AgentModelSelection | undefined,
  ): Promise<void> {
    if (!onModelUnavailable) return
    const failedThreadId = threadAtSend === 'new' ? null : threadAtSend
    await Promise.resolve(
      onModelUnavailable({
        threadId: failedThreadId,
        workspaceId: workspaceIdAtSend,
        modelSelection: modelSelectionAtSend,
      }),
    ).catch(() => {})
  }

  function shouldAbortModelFallbackRetry(
    sendId: string,
    workspaceIdAtSend: string | null,
    modelSelectionAtSend: AgentModelSelection | undefined,
  ): boolean {
    if (modelSelectionAtSend === undefined) return true
    if (stopped && ownedGeneration === sessionGeneration) return true
    if (conversationStore.getPendingSend(sendId)?.stopRequested) return true
    return currentWorkspaceId() !== workspaceIdAtSend
  }

  function settleReconnectWaiters(back: boolean): void {
    for (const settle of reconnectWaiters) settle(back)
  }

  function waitForLocalAgentReturn(signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) return Promise.resolve(false)
    return new Promise((resolve) => {
      const cancel = () => settle(false)
      const settle = (back: boolean) => {
        reconnectWaiters.delete(settle)
        signal.removeEventListener('abort', cancel)
        clearTimeout(timer)
        resolve(back)
      }
      const timer = setTimeout(cancel, LOCAL_SEND_RECONNECT_DEADLINE_MS)
      signal.addEventListener('abort', cancel, { once: true })
      reconnectWaiters.add(settle)
    })
  }

  type PreparedSend = {
    sendId: string
    origin: PendingSendOrigin
    threadAtSend: string
    input: PostMessageInput
    postedWorkflowId: string | undefined
    workspaceIdAtSend: string | null
    modelSelectionAtSend: AgentModelSelection | undefined
  }
  type PostedTurn = { ack: AgentTurnReceipt; postedInput: PostMessageInput }

  function postPreparedTurn(params: PreparedSend): Promise<PostedTurn | null> {
    const holdForRestart =
      !isCloud &&
      connection === 'dropped' &&
      (socketWasLive || params.threadAtSend !== 'new')
    return holdForRestart
      ? postLocalTurnAfterReconnect(params)
      : dispatchPreparedTurn(params)
  }

  function dispatchPreparedTurn(
    params: PreparedSend,
  ): Promise<PostedTurn | null> {
    conversationStore.capturePendingSendCanvasBaseline(params.sendId)
    onTurnDispatched?.(
      params.input.clientMessageId,
      params.postedWorkflowId ?? null,
      params.input.draft,
    )
    return postTurnWithModelFallback(params)
  }

  function retryableNetworkFailure(): PendingSendFailure {
    return {
      kind: 'network',
      message: i18n.global.t('agent.sendFailedNetwork'),
      retryable: true,
    }
  }

  async function postLocalTurnAfterReconnect(
    params: PreparedSend,
  ): Promise<PostedTurn | null> {
    const { sendId, origin, workspaceIdAtSend } = params
    const controller = new AbortController()
    const userCanceled = () =>
      conversationStore.getPendingSend(sendId)?.stopRequested !== undefined ||
      isDeletedThreadOrigin(origin) ||
      currentWorkspaceId() !== workspaceIdAtSend
    const canceled = () => stopped || userCanceled()
    const stopWatching = watch(
      canceled,
      (ended) => {
        if (ended) controller.abort(userCanceled() ? 'user' : 'teardown')
      },
      { flush: 'sync', immediate: true },
    )
    restartSendControllers.add(controller)
    const deadlineAt = Date.now() + LOCAL_SEND_RECONNECT_DEADLINE_MS
    try {
      const reconnected = await waitForLocalAgentReturn(controller.signal)
      if (controller.signal.aborted || canceled()) {
        if (controller.signal.reason === 'user' || userCanceled())
          conversationStore.takePendingSend(sendId)
        else recordFailedPendingSend(sendId, origin, retryableNetworkFailure())
        return null
      }
      if (!reconnected || connection !== 'live' || Date.now() >= deadlineAt) {
        reportError(new Error('Local Agent did not reconnect before sending'), {
          surface: 'agent',
          errorType: 'failure_sending_agent_turn_reconnect_timeout',
        })
        recordFailedPendingSend(sendId, origin, retryableNetworkFailure())
        return null
      }
      const inFlight = inFlightSends.get(sendId)
      if (inFlight) inFlight.missedCause = null
      return dispatchPreparedTurn(params)
    } finally {
      stopWatching()
      restartSendControllers.delete(controller)
    }
  }

  async function postTurnWithModelFallback(
    params: PreparedSend,
  ): Promise<PostedTurn | null> {
    try {
      const ack = await postTurn(
        params.threadAtSend,
        params.input,
        params.postedWorkflowId,
      )
      return { ack, postedInput: params.input }
    } catch (postError) {
      if (!isModelUnavailableRefusal(postError)) throw postError
      await notifyModelUnavailable(
        params.threadAtSend,
        params.workspaceIdAtSend,
        params.modelSelectionAtSend,
      )
      if (isDeletedThreadOrigin(params.origin)) {
        conversationStore.takePendingSend(params.sendId)
        return null
      }
      if (
        shouldAbortModelFallbackRetry(
          params.sendId,
          params.workspaceIdAtSend,
          params.modelSelectionAtSend,
        )
      ) {
        throw postError
      }
      const { modelSelection: _omitted, ...defaultInput } = params.input
      const ack = await postTurn(
        params.threadAtSend,
        defaultInput,
        params.postedWorkflowId,
      )
      return { ack, postedInput: defaultInput }
    }
  }

  async function performSend({
    sendId,
    origin,
    text,
    attachments,
    tags,
    workflowReferences,
    selectionWorkflowId,
    clientMessageId,
    onAccepted,
    targetTabPath,
    targetTabInstanceId,
  }: {
    sendId: string
    origin: PendingSendOrigin
    text: string
    attachments?: SentAttachment[]
    tags?: SentTag[]
    workflowReferences?: WorkflowReference[]
    selectionWorkflowId?: () => string | undefined
    clientMessageId?: string
    onAccepted?: () => void
    targetTabPath?: string | null
    targetTabInstanceId?: string | null
  }): Promise<boolean> {
    const resolved = resolveOriginContext(
      sendId,
      origin,
      clientMessageId,
      targetTabPath,
      targetTabInstanceId,
    )
    if (!resolved) return false
    const generation = loadGeneration
    const skillScopeAtSend = skillPacks.scope
    const threadAtSend = origin.kind === 'thread' ? origin.threadId : 'new'
    const workspaceIdAtSend = currentWorkspaceId()
    const modelSelectionAtSend = resolveModelSelectionAtSend(origin)
    const canvasNodeIds = workflow?.canvasSelection?.(resolved.turnOrigin)
    const boundAtSend = boundWorkflowId.value
    const threadSourceAtSend = readThreadSource(origin)
    let sentContext: WorkflowTurnContext | undefined
    let accepted = false
    inFlightSends.set(sendId, {
      origin,
      missedCause: initialSendMissedCause(),
    })
    try {
      const preparation = await prepareWorkflow(
        clientMessageId,
        resolved.turnOrigin,
      )
      const wfContext = withOriginBinding(
        workflow?.current(resolved.turnOrigin),
        resolved.originContext,
      )
      const draft = workflow?.draft?.(resolved.turnOrigin)
      if (
        refusesTarget(
          sendId,
          origin,
          resolved.originContext,
          wfContext,
          draft,
          clientMessageId,
          boundAtSend,
          workflow?.hasTab?.(resolved.turnOrigin) ?? false,
          resolved.turnOrigin,
        )
      )
        return false
      if (
        isCloud &&
        preparation === 'timed-out' &&
        wfContext?.canMint === false &&
        wfContext.id === undefined
      ) {
        trackSendRefused('target_unavailable', clientMessageId, origin)
        recordFailedPendingSend(sendId, origin, {
          kind: 'request',
          message: i18n.global.t('agent.savedWorkflowNotReadyForSend'),
        })
        return false
      }
      sentContext = wfContext
      const input = buildPostInput(
        threadAtSend,
        text,
        resolved.turnOrigin,
        wfContext,
        draft,
        attachments,
        tags,
        workflowReferences,
        selectionWorkflowId,
        clientMessageId,
        canvasNodeIds,
        boundAtSend,
        modelSelectionAtSend,
      )
      const posted = await postPreparedTurn({
        sendId,
        origin,
        threadAtSend,
        input,
        postedWorkflowId: wfContext?.id,
        workspaceIdAtSend,
        modelSelectionAtSend,
      })
      if (!posted) return false
      accepted = true
      runAcceptedTurnSideEffect(
        () => onAccepted?.(),
        'agent_turn_accepted_callback_failed',
      )
      return routeAcceptedAck({
        sendId,
        ack: posted.ack,
        input: posted.postedInput,
        origin,
        turnOrigin: resolved.turnOrigin,
        text,
        wfContext,
        attachments,
        tags,
        workflowReferences,
        skillScopeAtSend,
        threadSourceAtSend,
        boundAtSend,
      })
    } catch (error) {
      return recoverFailedSend({
        sendId,
        origin,
        error,
        sentContext,
        accepted,
        threadAtSend,
        generation,
      })
    } finally {
      finishInFlightSend(sendId)
    }
  }

  function withOriginBinding(
    current: WorkflowTurnContext | undefined,
    origin: WorkflowTurnContext | undefined,
  ): WorkflowTurnContext | undefined {
    return current === undefined ||
      current.boundIdAtSend === origin?.boundIdAtSend
      ? current
      : { ...current, boundIdAtSend: origin?.boundIdAtSend }
  }

  function workflowTargetChanged(
    origin: WorkflowTurnContext | undefined,
    current: WorkflowTurnContext | undefined,
    tabStillOpen: boolean,
  ): boolean {
    if (origin !== undefined && current === undefined && !tabStillOpen)
      return true
    if (origin?.id === undefined) return false
    if (
      origin.tabInstanceId !== undefined &&
      current?.tabInstanceId === origin.tabInstanceId &&
      current.id !== undefined
    )
      return false
    return current?.id !== origin.id
  }

  function ensurePendingSendEntry(
    sendId: string,
    origin: PendingSendOrigin,
    text: string,
    attachments: SentAttachment[] = [],
    tags: SentTag[] = [],
    workflowReferences: WorkflowReference[] = [],
    targetTabPath?: string | null,
    targetTabInstanceId?: string | null,
  ): void {
    if (conversationStore.getPendingSend(sendId)) return
    const fallbackOrigin =
      targetTabPath === undefined && targetTabInstanceId === undefined
        ? workflow?.current()
        : undefined
    conversationStore.startPendingSend({
      clientMessageId: sendId,
      origin,
      workspaceId: workspaceId?.() ?? null,
      rawText: text,
      text,
      attachments: toUserAttachments(attachments),
      sentAttachments: attachments,
      sentTags: tags,
      tags: toTagStrings(tags),
      workflowReferences,
      targetTabPath:
        fallbackOrigin !== undefined
          ? fallbackOrigin.tabPath
          : (targetTabPath ?? null),
      targetTabInstanceId:
        fallbackOrigin !== undefined
          ? (fallbackOrigin.tabInstanceId ?? null)
          : (targetTabInstanceId ?? null),
    })
  }

  function touchSendOrigin(origin: PendingSendOrigin): void {
    if (origin.kind === 'thread') {
      transcripts.touch(origin.threadId)
      conversationStore.bumpKnownChatVersion(origin.threadId)
    }
  }

  async function sendMessage(
    text: string,
    attachments?: SentAttachment[],
    tags?: SentTag[],
    workflowReferences?: WorkflowReference[],
    selectionWorkflowId?: () => string | undefined,
    clientMessageId?: string,
    onAccepted?: () => void,
    targetTabPath?: string | null,
    targetTabInstanceId?: string | null,
  ): Promise<boolean> {
    const sendId = clientMessageId ?? createUuidv4()
    const existingPending = conversationStore.getPendingSend(sendId)
    const origin = existingPending?.origin ?? conversationStore.currentOrigin()
    if (conversationStore.hasSendingForOrigin(origin, sendId)) {
      trackSendRefused('send_busy', clientMessageId, origin)
      ensurePendingSendEntry(
        sendId,
        origin,
        text,
        attachments,
        tags,
        workflowReferences,
        targetTabPath,
        targetTabInstanceId,
      )
      recordFailedPendingSend(sendId, origin, {
        kind: 'request',
        message: i18n.global.t('agent.sendBusy'),
      })
      return false
    }
    ensurePendingSendEntry(
      sendId,
      origin,
      text,
      attachments,
      tags,
      workflowReferences,
      targetTabPath,
      targetTabInstanceId,
    )
    touchSendOrigin(origin)
    promptEditState.value = { phase: 'idle' }
    const releaseSendGate = sendGateStore.begin()
    try {
      return await performSend({
        sendId,
        origin,
        text,
        attachments,
        tags,
        workflowReferences,
        selectionWorkflowId,
        clientMessageId,
        onAccepted,
        targetTabPath,
        targetTabInstanceId,
      })
    } finally {
      releaseSendGate()
    }
  }

  function captureStopMetadata(
    turnId: TurnId,
    method: AgentStopMethod | undefined,
  ): AgentStopClickedMetadata | null {
    if (method === undefined) return null
    const startedAt = turnStartedAt.get(turnId)
    return {
      method,
      turn_id: turnId,
      turn_elapsed_ms:
        startedAt === undefined ? null : Math.max(0, Date.now() - startedAt),
    }
  }

  function forgetActiveTurnStartedAt(): void {
    const activeTurnId = conversationStore.activeTurnId
    if (activeTurnId !== null) turnStartedAt.delete(activeTurnId)
  }

  function isStoppingTurn(turnId: TurnId): boolean {
    return (
      promptEditState.value.phase === 'stopping' &&
      promptEditState.value.turnId === turnId
    )
  }

  function trackCommittedStop(metadata: AgentStopClickedMetadata | null): void {
    if (metadata !== null) useTelemetry()?.trackAgentStopClicked(metadata)
  }

  function releaseStoppingPhase(turnId: TurnId): void {
    if (isStoppingTurn(turnId)) promptEditState.value = { phase: 'idle' }
  }

  function abandonedStop(turnId: TurnId): boolean {
    return conversationStore.activeTurnId !== turnId
  }

  /**
   * Re-reads the thread so a persisted terminal row can replace the stale
   * `streaming` snapshot this Stop was answered for, then retires the
   * snapshot's provenance.
   *
   * Bounded, because `stopTurn` awaits this and the composer sits in
   * `stopping` until it returns: an unbounded GET would cost the user the one
   * escape from the orphan this path exists to retire. The hydrate's own
   * currency check carries the turn as well as the thread, so a response that
   * arrives after the turn settled and a newer send took the active slot is
   * discarded instead of overwriting the newer transport.
   */
  async function reconcileSnapshotTurn(turnId: TurnId): Promise<void> {
    const threadId = conversationStore.threadId
    if (threadId !== null)
      await Promise.race([
        hydrateFromServer(
          threadId,
          () =>
            conversationStore.threadId === threadId &&
            conversationStore.activeTurnId === turnId,
        ),
        new Promise<void>((resolve) =>
          setTimeout(resolve, RECONCILE_TIMEOUT_MS),
        ),
      ])
    if (conversationStore.activeTurnId === turnId)
      conversationStore.abortActiveTurn()
    snapshotTurns.delete(turnId)
  }

  function reportStopFailure(error: unknown, retryable: boolean): void {
    pushError(reportStopFailureTelemetry(error, retryable))
  }

  /** Reports a failed cancel once and returns the notice text to show. */
  function reportStopFailureTelemetry(
    error: unknown,
    retryable: boolean,
  ): string {
    reportError(error, {
      surface: 'agent',
      errorType: 'agent_cancel_turn_failed',
    })
    trackAgentError('cancel_failed', 'post_acceptance', 'error_overlay', {
      retryable,
    })
    return error instanceof Error ? error.message : String(error)
  }

  async function handleStopFailure(
    error: unknown,
    turnId: TurnId,
  ): Promise<void> {
    if (abandonedStop(turnId)) {
      releaseStoppingPhase(turnId)
      return
    }
    const status = error instanceof AgentApiError ? error.status : undefined
    // 409 and 404 both say the server has no turn to stop, but only for a turn
    // restored from a snapshot is that the end of it. A turn this client
    // started has a stream that will settle it, and neither status proves
    // otherwise: a 409 still owes its trailing frames, and a 404 answers a
    // cancel that beat the run into existence as readily as one that outlived
    // it. Tearing either down would abandon a turn the server goes on to run
    // -- the state this whole change exists to remove.
    if ((status === 404 || status === 409) && snapshotTurns.has(turnId)) {
      try {
        await reconcileSnapshotTurn(turnId)
      } finally {
        releaseStoppingPhase(turnId)
      }
      return
    }
    // A 409 for a turn we started is swallowed whole: `handleMessageDone`
    // settles it, keeps the trailing content, and promotes the phase to
    // `ready`, the only route to an editable prompt.
    if (status === 409) return
    releaseStoppingPhase(turnId)
    reportStopFailure(
      error,
      status === undefined ? true : isRetryableRequestFailure(error, false),
    )
  }

  /** Interrupted-turn records whose Stop is in flight; see `stopTurn`. */
  const stoppingInterruptedTurns = new WeakSet<InterruptedTurn>()
  /** Transcript requests of running confirmation attempts; see `stop`. */
  const confirmingReads = new Set<AbortController>()
  /** The latest confirmation queued for each interrupted-turn record. */
  const interruptedTurnConfirmations = new WeakMap<
    InterruptedTurn,
    Promise<void>
  >()
  /**
   * Records whose confirmation was running when the socket reconnected, and
   * has not sent a read since. Each is owed one read after that reconnect.
   */
  const reconnectsAwaitingRead = new WeakSet<InterruptedTurn>()

  function stillHoldsInterruptedTurn(
    threadId: string,
    held: InterruptedTurn,
  ): boolean {
    return (
      !stopped &&
      conversationStore.interruptedTurnFor(threadId) === held &&
      conversationStore.activeTurnId === null
    )
  }

  /**
   * Whether a confirming read for `held` may still write the panel. Before it
   * installs, the hold must be intact. After the hold is released (by this
   * read's install or by the turn's done frame), only the held turn's own
   * snapshot slot or an idle thread may be written; a newer turn's slot
   * never is.
   */
  function isConfirmationCurrent(
    threadId: string,
    held: InterruptedTurn,
    scope: string | null,
  ): boolean {
    if (stopped || conversationStore.threadId !== threadId) return false
    if (!isScopeCurrent(scope)) return false
    const activeTurnId = conversationStore.activeTurnId
    if (conversationStore.interruptedTurnFor(threadId) === held)
      return activeTurnId === null
    return activeTurnId === null || activeTurnId === held.turnId
  }

  /**
   * Re-reads the thread until an installed transcript answers whether the held
   * turn is still running, the turn's `agent_message_done` releases it, or
   * the attempts run out. Each attempt is bounded by `RECONCILE_TIMEOUT_MS`,
   * and its read is current only while the attempt is: once its deadline
   * passes, or a newer turn, record or thread owns the panel, a late answer
   * is discarded instead of installed over the newer state.
   *
   * Running out of attempts keeps the hold. Only authority releases it; Stop
   * and the next reconnect each start a fresh confirmation, queued behind
   * any confirmation already running for the same record.
   */
  function confirmInterruptedTurn(
    threadId: string,
    held: InterruptedTurn,
  ): Promise<void> {
    const previous = interruptedTurnConfirmations.get(held)
    const next = (previous ?? Promise.resolve()).then(() =>
      runInterruptedTurnConfirmation(threadId, held),
    )
    interruptedTurnConfirmations.set(held, next)
    void next.finally(() => {
      if (interruptedTurnConfirmations.get(held) === next)
        interruptedTurnConfirmations.delete(held)
    })
    return next
  }

  async function runInterruptedTurnConfirmation(
    threadId: string,
    held: InterruptedTurn,
  ): Promise<void> {
    for (
      let attempt = 0;
      attempt < INTERRUPTED_TURN_CONFIRM_ATTEMPTS;
      attempt += 1
    ) {
      if (attempt > 0)
        await new Promise<void>((resolve) =>
          setTimeout(resolve, INTERRUPTED_TURN_CONFIRM_BACKOFF_MS * attempt),
        )
      if (!stillHoldsInterruptedTurn(threadId, held)) return
      // A read sent during a workspace switch can never release the hold.
      const scope = accountScope()
      if (scope === null) return
      // This attempt's read is sent after any reconnect seen so far.
      reconnectsAwaitingRead.delete(held)
      let attemptLive = true
      let deadline: ReturnType<typeof setTimeout> | undefined
      // The attempt owns its request: once the attempt ends, by answer,
      // deadline or teardown, a response still being read is canceled
      // rather than left pending behind the next attempt.
      const reading = new AbortController()
      confirmingReads.add(reading)
      try {
        await Promise.race([
          hydrateFromServer(
            threadId,
            () => attemptLive && isConfirmationCurrent(threadId, held, scope),
            { failureNotice: 'inline_notice', signal: reading.signal },
          ),
          new Promise<void>((resolve) => {
            deadline = setTimeout(resolve, RECONCILE_TIMEOUT_MS)
          }),
        ])
      } finally {
        attemptLive = false
        clearTimeout(deadline)
        confirmingReads.delete(reading)
        reading.abort()
      }
      if (!stillHoldsInterruptedTurn(threadId, held)) return
    }
    // A reconnect during the last attempt has had no read of its own.
    if (reconnectsAwaitingRead.has(held))
      void confirmInterruptedTurn(threadId, held)
  }

  /**
   * Stops a turn the panel lost track of at teardown and could not re-read
   * (see `interruptedTurnFor`). There is no local slot to settle, so the
   * record itself is the turn. A 202 only asks the server to cancel, and a
   * 404/409 says the server has no runnable turn by that id without saying
   * the transcript is final, so none of them releases the hold: the record
   * stays until a re-read installs the thread's state or the turn's
   * `agent_message_done` arrives. One cancel per record is in flight at a
   * time across the page: a Stop pressed after a remount, while the previous
   * panel's cancel is still pending, waits for that cancel and then confirms
   * here, because the previous panel's confirmation ended with it. If that
   * cancel fails, this panel shows the failure. A cancel is bounded by
   * `INTERRUPTED_TURN_CANCEL_TIMEOUT_MS`, so a stalled one ends as a failure
   * and the next Stop sends a fresh cancel; the hold stays either way.
   */
  async function stopInterruptedTurn(
    threadId: string,
    held: InterruptedTurn,
    method: AgentStopMethod | undefined,
  ): Promise<void> {
    if (stoppingInterruptedTurns.has(held)) return
    stoppingInterruptedTurns.add(held)
    try {
      const cancel =
        interruptedTurnCancels.get(held) ??
        cancelInterruptedTurn(threadId, held, method)
      const outcome = await cancel
      if (outcome.confirm) await confirmInterruptedTurn(threadId, held)
      else pushError(outcome.notice)
    } finally {
      stoppingInterruptedTurns.delete(held)
    }
  }

  /** Sends the record's cancel, registered page-wide until it settles. */
  function cancelInterruptedTurn(
    threadId: string,
    held: InterruptedTurn,
    method: AgentStopMethod | undefined,
  ): Promise<InterruptedTurnCancelOutcome> {
    const stopMetadata = captureStopMetadata(held.turnId, method)
    // The cancel owns its request, response body included: once its
    // deadline passes it is aborted and settles as a retryable failure.
    const controller = new AbortController()
    const deadline = setTimeout(
      () =>
        controller.abort(
          new DOMException('Agent cancel timeout', 'TimeoutError'),
        ),
      INTERRUPTED_TURN_CANCEL_TIMEOUT_MS,
    )
    const cancel = rest
      .cancelMessage(threadId, held.turnId, { signal: controller.signal })
      .then(
        (): InterruptedTurnCancelOutcome => {
          trackCommittedStop(stopMetadata)
          return { confirm: true }
        },
        (error: unknown): InterruptedTurnCancelOutcome => {
          const status =
            error instanceof AgentApiError ? error.status : undefined
          if (status === 404 || status === 409) return { confirm: true }
          const notice = reportStopFailureTelemetry(
            error,
            status === undefined
              ? true
              : isRetryableRequestFailure(error, false),
          )
          return { confirm: false, notice }
        },
      )
      .finally(() => clearTimeout(deadline))
    interruptedTurnCancels.set(held, cancel)
    void cancel.finally(() => {
      if (interruptedTurnCancels.get(held) === cancel)
        interruptedTurnCancels.delete(held)
    })
    return cancel
  }

  async function stopTurn(method?: AgentStopMethod): Promise<void> {
    const threadId = conversationStore.threadId
    const turnId = conversationStore.activeTurnId
    const interrupted = conversationStore.interruptedTurnFor(threadId)
    if (threadId !== null && turnId === null && interrupted !== undefined) {
      await stopInterruptedTurn(threadId, interrupted, method)
      return
    }
    if (threadId === null || turnId === null) {
      conversationStore.markPendingSendStopped(
        conversationStore.currentOrigin(),
        method,
      )
      return
    }
    if (isStoppingTurn(turnId)) return
    promptEditState.value = { phase: 'stopping', turnId }
    const stopMetadata = captureStopMetadata(
      conversationStore.activeMessageId ?? turnId,
      method,
    )
    try {
      await rest.cancelMessage(threadId, turnId)
      trackCommittedStop(stopMetadata)
    } catch (error) {
      await handleStopFailure(error, turnId)
    }
  }

  async function answerAsk(
    askId: string,
    answer: AgentAnswerRequest,
    onRequestFailed?: () => void,
  ): Promise<boolean> {
    const currentThreadId = conversationStore.threadId
    if (currentThreadId === null) {
      failUnroutableAsk(askId)
      return false
    }
    if (answeringAskIds.value.has(askId)) return false
    const wasRetiredBeforeRequest = conversationStore.isAskRetired(
      askId,
      currentThreadId,
    )
    conversationStore.recordAskAnswer(askId, answer, currentThreadId)
    const minSelections = conversationStore.submittedAskMinSelections(askId)
    conversationStore.setAskAnswering(askId, true)
    const answerChannelEpoch = resolutionChannelEpoch
    const answerStartedBeforeFirstOpen = connection === 'initial'
    const answerStartedDropped = connection === 'dropped'
    const resolutionChannelDropped = () =>
      stopped ||
      answerStartedDropped ||
      resolutionChannelEpoch !== answerChannelEpoch
    const resolutionChannelWasLost = () =>
      answerStartedBeforeFirstOpen || resolutionChannelDropped()
    let answerRetried = false
    const inFlightKey = inFlightAskAnswerKey(currentThreadId, askId)
    const request: InFlightAskAnswer = { owner: currentThreadId }
    inFlightAskAnswers.set(inFlightKey, request)
    const stillOwnsAnswer = () =>
      inFlightAskAnswers.get(inFlightKey) === request
    try {
      const receipt = await sendAnswer(currentThreadId, askId, answer, () => {
        answerRetried = true
      })
      if (!stillOwnsAnswer()) return false
      return commitAskReceipt({
        askId,
        answer,
        currentThreadId,
        receipt,
        minSelections,
        resolutionChannelDropped,
      })
    } catch (error) {
      if (!stillOwnsAnswer()) return false
      if (
        !(error instanceof AgentApiError && error.status === 409) &&
        !wasRetiredBeforeRequest &&
        conversationStore.isAskRetired(askId, currentThreadId)
      ) {
        conversationStore.completeAskResolutionReport(askId)
        return false
      }
      if (
        answeringAskIds.value.has(askId) &&
        !(error instanceof AgentApiError && error.status === 409)
      )
        onRequestFailed?.()
      if (answeringAskIds.value.has(askId))
        return handleAnswerFailure(
          error,
          askId,
          currentThreadId,
          minSelections,
          answerRetried,
          resolutionChannelWasLost(),
        )
      return false
    } finally {
      if (stillOwnsAnswer()) {
        inFlightAskAnswers.delete(inFlightKey)
        request.resumeRecovery?.()
      }
    }
  }

  function commitAskReceipt({
    askId,
    answer,
    currentThreadId,
    receipt,
    minSelections,
    resolutionChannelDropped,
  }: {
    askId: string
    answer: AgentAnswerRequest
    currentThreadId: string
    receipt: AgentAnswerReceipt
    minSelections: number | undefined
    resolutionChannelDropped: () => boolean
  }): boolean {
    if (!receiptNamesCommittedAnswer(receipt, minSelections, answer))
      return commitStatusOnlyAskReceipt({
        askId,
        answer,
        currentThreadId,
        resolutionChannelDropped,
      })
    const committed = toAskResolution(receipt)
    conversationStore.clearAskAwaitingResolution(askId)
    const superseded =
      committed.status === 'answered' &&
      isSupersededAnswer(answer, committed, Array.isArray(receipt.selected))
    reportSupersededAnswer(askId, receipt)
    recordDeliveredAsk(askId)
    conversationStore.commitAsk(askId, currentThreadId, committed)
    return !superseded
  }

  function receiptNamesCommittedAnswer(
    receipt: AnswerReceiptSource,
    minSelections: number | undefined,
    submitted?: AgentAnswerRequest,
  ): boolean {
    if (receipt.status !== 'answered') return false
    return namesCommittedAnswer(receipt, minSelections, submitted)
  }

  function commitStatusOnlyAskReceipt({
    askId,
    answer,
    currentThreadId,
    resolutionChannelDropped,
  }: {
    askId: string
    answer: AgentAnswerRequest
    currentThreadId: string
    resolutionChannelDropped: () => boolean
  }): boolean {
    const channelDropped = resolutionChannelDropped()
    const askKind = conversationStore.submittedAskKind(askId)
    const askMessageId = conversationStore.submittedAskMessageId(askId)
    const minSelections = conversationStore.submittedAskMinSelections(askId)
    const resolutionStillPending =
      conversationStore.submittedAskAnswer(askId) !== undefined
    if (resolutionStillPending && channelDropped) {
      reportAcceptedRecoveredAnswer(askId, true, false)
      showOrQueueAskNotice(
        currentThreadId,
        askId,
        i18n.global.t('agent.runApproval.answerAcceptedUnconfirmed'),
      )
    }
    recordDeliveredAsk(askId)
    if (resolutionStillPending)
      conversationStore.commitAsk(askId, currentThreadId, {
        status: askKind === 'paused' ? 'retired' : 'unconfirmed',
      })
    if (resolutionStillPending && !channelDropped) {
      conversationStore.recordAskAnswer(
        askId,
        answer,
        currentThreadId,
        askKind,
        askMessageId,
        minSelections,
      )
      conversationStore.markAskAwaitingResolution(askId, 'accepted', () => {
        reportAcceptedRecoveredAnswer(askId, true, false)
        showOrQueueAskNotice(
          currentThreadId,
          askId,
          i18n.global.t('agent.runApproval.answerAcceptedUnconfirmed'),
        )
        return true
      })
    }
    return !supersededAnswerReports.has(askId)
  }

  function failUnroutableAsk(askId: string): void {
    reportError(new Error('agent ask answered with no thread to send on'), {
      surface: 'agent',
      errorType: 'agent_ask_answer_unroutable',
    })
    pushError(i18n.global.t('agent.runApproval.answerFailed'))
    recordDeliveredAsk(askId)
    conversationStore.retireAsk(askId, { status: 'retired' })
  }

  function reportAcceptedRecoveredAnswer(
    askId: string,
    resolutionChannelWasLost: boolean,
    showNotice = true,
  ): void {
    if (
      !resolutionChannelWasLost ||
      !recordAnswerReport(acceptedUnconfirmedReports, askId)
    )
      return
    reportError(new Error('accepted restored approval cannot be verified'), {
      surface: 'agent',
      errorType: 'agent_ask_answer_winner_unconfirmed',
    })
    if (showNotice)
      pushError(i18n.global.t('agent.runApproval.answerAcceptedUnconfirmed'))
  }

  function reportUnconfirmedConflict(askId: string, showNotice = true): void {
    if (!recordAnswerReport(conflictUnconfirmedReports, askId)) return
    reportError(new Error('restored approval conflict cannot be verified'), {
      surface: 'agent',
      errorType: 'agent_ask_answer_unconfirmed',
    })
    if (showNotice)
      pushError(i18n.global.t('agent.runApproval.answerUncertain'))
  }

  function handleAnswerFailure(
    error: unknown,
    askId: string,
    threadId: string,
    minSelections: number | undefined,
    answerRetried: boolean,
    resolutionChannelWasLost = connection === 'dropped',
  ): boolean {
    conversationStore.clearAskAwaitingResolution(askId)
    if (error instanceof AgentApiError && error.status === 409) {
      return handleConflictAnswerFailure(
        error,
        askId,
        threadId,
        minSelections,
        answerRetried,
        resolutionChannelWasLost,
      )
    }
    const classifiedFailure = classifyAnswerFailure(error)
    const failure =
      answerRetried && classifiedFailure === 'refused'
        ? 'unconfirmed'
        : classifiedFailure
    reportError(error, {
      surface: 'agent',
      errorType: ANSWER_FAILURE_ERROR_TYPES[failure],
    })
    trackAgentError('ask_answer_failed', 'post_acceptance', 'error_overlay', {
      retryable: isRetryableRequestFailure(error, false),
    })
    const settle: Record<AnswerFailure, () => void> = {
      rejected: () => {
        deliveredAsks.delete(askId)
        conversationStore.takeSubmittedAskAnswer(askId)
        conversationStore.setAskAnswering(askId, false)
        showOrQueueAskNotice(
          threadId,
          askId,
          i18n.global.t('agent.askUser.answerRejected'),
          true,
        )
      },
      refused: () => {
        showOrQueueAskNotice(
          threadId,
          askId,
          i18n.global.t('agent.runApproval.answerFailed'),
        )
        conversationStore.retireAsk(askId, { status: 'retired' }, threadId)
      },
      unconfirmed: () => {
        recordDeliveredAsk(askId)
        conversationStore.retireAsk(
          askId,
          { status: 'unconfirmed' },
          threadId,
          !answerRetried,
          undefined,
          answerRetried,
        )
        if (answerRetried)
          conversationStore.deferSubmittedAskCleanup(askId, 'unconfirmed')
        showOrQueueAskNotice(
          threadId,
          askId,
          i18n.global.t('agent.runApproval.answerUncertain'),
          true,
        )
      },
    }
    settle[failure]()
    return false
  }

  function handleConflictAnswerFailure(
    error: AgentApiError,
    askId: string,
    threadId: string,
    minSelections: number | undefined,
    answerRetried: boolean,
    resolutionChannelWasLost: boolean,
  ): boolean {
    const conflict = zAgentAskConflict.safeParse(error.body)
    if (
      conflict.success &&
      conflict.data.status !== undefined &&
      conflict.data.status !== 'answered'
    ) {
      conversationStore.retireAsk(
        askId,
        toAskResolution(conflict.data),
        threadId,
      )
      return false
    }
    const submitted = conversationStore.submittedAskAnswer(askId)
    if (
      conflict.success &&
      receiptNamesCommittedAnswer(conflict.data, minSelections, submitted)
    ) {
      const committed = toAskResolution(conflict.data)
      const superseded =
        submitted !== undefined &&
        committed.status === 'answered' &&
        isSupersededAnswer(
          submitted,
          committed,
          Array.isArray(conflict.data.selected),
        )
      reportSupersededAnswer(askId, conflict.data)
      conversationStore.retireAsk(askId, committed, threadId)
      return !superseded
    }
    retireUnknownConflict(
      error,
      askId,
      threadId,
      submitted,
      resolutionChannelWasLost,
      answerRetried,
    )
    return false
  }

  function retireUnknownConflict(
    error: AgentApiError,
    askId: string,
    threadId: string,
    submitted: AgentAnswerRequest | undefined,
    resolutionChannelWasLost: boolean,
    answerRetried: boolean,
  ): void {
    const askKind = conversationStore.submittedAskKind(askId)
    const askMessageId = conversationStore.submittedAskMessageId(askId)
    const minSelections = conversationStore.submittedAskMinSelections(askId)
    recordDeliveredAsk(askId)
    conversationStore.retireAsk(
      askId,
      {
        status:
          answerRetried || resolutionChannelWasLost ? 'unconfirmed' : 'retired',
      },
      threadId,
      true,
      undefined,
      submitted !== undefined,
    )
    if (!answerRetried) {
      if (resolutionChannelWasLost) {
        reportUnconfirmedConflict(askId, false)
        showOrQueueAskNotice(
          threadId,
          askId,
          i18n.global.t('agent.runApproval.answerUncertain'),
        )
        conversationStore.completeAskResolutionReport(askId)
      } else if (submitted !== undefined)
        conversationStore.deferSubmittedAskCleanup(askId)
      return
    }
    if (stopped) {
      reportUnconfirmedConflict(askId, false)
      showOrQueueAskNotice(
        threadId,
        askId,
        i18n.global.t('agent.runApproval.answerUncertain'),
      )
      conversationStore.completeAskResolutionReport(askId)
      return
    }
    if (!resolutionChannelWasLost) {
      if (submitted) {
        conversationStore.recordAskAnswer(
          askId,
          submitted,
          threadId,
          askKind,
          askMessageId,
          minSelections,
        )
        conversationStore.markAskAwaitingResolution(askId, 'conflict', () => {
          reportUnconfirmedConflict(askId, false)
          showOrQueueAskNotice(
            threadId,
            askId,
            i18n.global.t('agent.runApproval.answerUncertain'),
          )
          return true
        })
      }
      return
    }
    reportError(error, {
      surface: 'agent',
      errorType: 'agent_ask_answer_unconfirmed',
    })
    showOrQueueAskNotice(
      threadId,
      askId,
      i18n.global.t('agent.runApproval.answerUncertain'),
    )
    conversationStore.completeAskResolutionReport(askId)
  }

  function reportSupersededAnswer(
    askId: string,
    source: CommittedAnswerSource,
  ): void {
    if (
      !namesCommittedAnswer(
        source,
        conversationStore.submittedAskMinSelections(askId),
        conversationStore.submittedAskAnswer(askId),
      )
    )
      return
    const committed = toAskResolution(source)
    if (committed.status !== 'answered') return
    const submitted = conversationStore.takeSubmittedAskAnswer(askId)
    if (submitted === undefined) return
    const selectionKnown = Array.isArray(source.selected)
    const changes = diffAnswers(submitted.answer, committed, selectionKnown)
    if (
      (!changes.selection_changed && !changes.other_text_changed) ||
      !recordAnswerReport(supersededAnswerReports, askId)
    )
      return
    reportError(new Error('agent ask resolved with a different answer'), {
      surface: 'agent',
      errorType: 'agent_ask_answer_superseded',
      tags: {
        ...changes,
        selection_known: selectionKnown,
        committed_selected_count: selectionKnown
          ? committed.selected.length
          : undefined,
        submitted_selected_count: submitted.answer.selected.length,
        ask_kind: submitted.kind,
      },
    })
    showOrQueueSupersededNotice(submitted.owner, askId)
  }

  async function sendAnswer(
    threadId: string,
    askId: string,
    answer: AgentAnswerRequest,
    onRetry: () => void,
  ): Promise<AgentAnswerReceipt> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await rest.answerAsk(threadId, askId, answer)
      } catch (error) {
        if (
          attempt >= ANSWER_RETRY_BACKOFF_MS.length ||
          !isRetryableAnswerFailure(error)
        )
          throw error
        onRetry()
        await new Promise((resolve) =>
          setTimeout(resolve, ANSWER_RETRY_BACKOFF_MS[attempt]),
        )
      }
    }
  }

  let loadGeneration = 0
  let refusedTurnReattachGeneration = 0

  function clearUnactivatedThread(blankChatId?: string): void {
    readyThreadId.value = null
    advanceLoadGeneration()
    promptEditState.value = { phase: 'idle' }
    conversationStore.stashActiveTurn()
    conversationStore.reset(blankChatId)
    pruneSkillTurns()
    forgetBinding()
    pendingWorkflowBind = null
    malformedStreamReports.clear()
  }

  function resetToBlankChat(blankChatId?: string): void {
    clearUnactivatedThread(blankChatId)
    onThreadActivated?.(null)
    safeLocalStorage.removeItem(threadStorageKey())
  }

  function newChat(
    source?: Exclude<AgentSessionThreadStartSource, 'first_open'>,
    blankChatId?: string,
  ): void {
    warmLeftChat(conversationStore.threadId)
    resetToBlankChat(blankChatId)
    if (source !== undefined)
      pendingThreadSources.set(conversationStore.activeBlankChatId, source)
  }

  function openBlankChat(blankChatId: string): boolean {
    if (!conversationStore.hasPendingSendForBlankChat(blankChatId)) return false
    newChat(undefined, blankChatId)
    return true
  }

  function activateLoadedThread(threadId: string): void {
    drainPendingAskNotices(threadId)
    safeLocalStorage.setItem(threadStorageKey(), threadId)
    onThreadActivated?.(threadId)
  }

  function tryHydrateKnownChat(threadId: string): boolean {
    const buffer = armHydration(threadId)
    try {
      const hydrated = conversationStore.hydrateKnownChat(threadId)
      if (hydrated) readyThreadId.value = threadId
      return hydrated
    } finally {
      drainHydration(buffer)
    }
  }

  function scheduleKnownRecheck(threadId: string, generation: number): void {
    if (hasLiveTurnForThread(threadId)) {
      deferredRechecks.add(threadId)
      return
    }
    deferredRechecks.delete(threadId)
    void recheckKnownTranscript(
      threadId,
      conversationStore.knownChatVersion(threadId),
      generation,
    )
  }

  function loadKnownThread(
    threadId: string,
    known: {
      latestWorkflowId?: string
    },
    stashedTurn: () => boolean,
    keepOpenChatUntilLoaded: boolean,
    generation: () => number,
    openThread: () => void,
    ownsGeneration: () => boolean,
    isLoadCurrent: () => boolean,
    isNavigationCurrent: () => boolean,
    isCurrent: () => boolean,
    outlivedItsNavigation: () => boolean,
    previousBlankChatId: string | undefined,
  ): Promise<boolean> {
    const ownsUnloadedThread = () =>
      ownsGeneration() && conversationStore.threadId === threadId
    const stillOwned = () =>
      isLoadCurrent() &&
      conversationStore.threadId === threadId &&
      (isNavigationCurrent() || keepOpenChatUntilLoaded)

    function clearUnloadedThread(): void {
      if (ownsUnloadedThread()) clearUnactivatedThread(previousBlankChatId)
    }

    function failKnownRestore(): false {
      const owned = ownsUnloadedThread()
      handleFailedWorkflowRestore(threadId, owned && isCurrent())
      if (owned) clearUnactivatedThread(previousBlankChatId)
      return false
    }

    function handleRestoreError(error: unknown): false {
      const owned = ownsUnloadedThread()
      if (owned) invalidateChat(threadId)
      handleHistoryLoadError(
        error,
        threadId,
        isCurrent,
        stashedTurn(),
        keepOpenChatUntilLoaded ? 'inline_notice' : 'error_overlay',
      )
      if (owned) clearUnactivatedThread(previousBlankChatId)
      return false
    }

    function finishAfterRestore(
      restoredWorkflowId: string | undefined,
    ): Promise<boolean> | boolean {
      if (!stillOwned()) {
        clearUnloadedThread()
        return false
      }
      const currentKnown = conversationStore.recallKnownChat(threadId)
      if (
        currentKnown !== undefined &&
        currentKnown.latestWorkflowId !== restoredWorkflowId
      )
        return restoreWorkflowAndFinish(currentKnown.latestWorkflowId)
      if (!tryHydrateKnownChat(threadId)) {
        if (!isCurrent()) {
          clearUnloadedThread()
          return false
        }
        return loadServerThread(
          threadId,
          stashedTurn,
          keepOpenChatUntilLoaded,
          openThread,
          ownsGeneration,
          isCurrent,
          outlivedItsNavigation,
          previousBlankChatId,
          {
            alreadyOpened: true,
            restoredWorkflow: { workflowId: restoredWorkflowId },
          },
        )
      }
      const opened = isCurrent()
      if (opened || outlivedItsNavigation()) activateLoadedThread(threadId)
      if (opened) scheduleKnownRecheck(threadId, generation())
      return opened
    }

    function restoreWorkflowAndFinish(
      targetWorkflowId: string | undefined,
    ): Promise<boolean> {
      let restored: Promise<boolean> | boolean | undefined
      try {
        restored = workflow?.restored?.(targetWorkflowId, isCurrent)
      } catch (error) {
        return Promise.resolve(handleRestoreError(error))
      }
      if (restored === undefined || typeof restored === 'boolean') {
        if (restored === false) return Promise.resolve(failKnownRestore())
        return Promise.resolve(finishAfterRestore(targetWorkflowId))
      }

      return withHydrating(
        threadId,
        () =>
          restored.then(
            (workflowReady) => {
              if (!workflowReady) return failKnownRestore()
              return finishAfterRestore(targetWorkflowId)
            },
            (error) => handleRestoreError(error),
          ),
        isCurrent,
      )
    }

    openThread()
    return restoreWorkflowAndFinish(known.latestWorkflowId)
  }

  function serverHydrateOptions(
    stashedTurn: () => boolean,
    keepOpenChatUntilLoaded: boolean,
    openThread: () => void,
    alreadyOpened: boolean,
    restoredWorkflow?: { workflowId: string | undefined },
    onRestoreFailed?: () => void,
  ) {
    if (alreadyOpened)
      return {
        stashedTurn: stashedTurn(),
        failureNotice: keepOpenChatUntilLoaded
          ? ('inline_notice' as const)
          : ('error_overlay' as const),
        forThreadLoad: true,
        restoredWorkflow,
        onRestoreFailed,
        rollbackOnFetchError: true,
      }
    return keepOpenChatUntilLoaded
      ? {
          openThread,
          failureNotice: 'inline_notice' as const,
          forThreadLoad: true,
          restoredWorkflow,
          onRestoreFailed,
        }
      : {
          stashedTurn: stashedTurn(),
          forThreadLoad: true,
          restoredWorkflow,
          onRestoreFailed,
        }
  }

  async function loadServerThread(
    threadId: string,
    stashedTurn: () => boolean,
    keepOpenChatUntilLoaded: boolean,
    openThread: () => void,
    ownsGeneration: () => boolean,
    isCurrent: () => boolean,
    outlivedItsNavigation: () => boolean,
    previousBlankChatId: string | undefined,
    {
      alreadyOpened = false,
      restoredWorkflow,
    }: {
      alreadyOpened?: boolean
      restoredWorkflow?: { workflowId: string | undefined }
    } = {},
  ): Promise<boolean> {
    if (!alreadyOpened && !keepOpenChatUntilLoaded) openThread()
    const onRestoreFailed = () => {
      if (!ownsGeneration() || conversationStore.threadId !== threadId) return
      invalidateChat(threadId)
      clearUnactivatedThread(previousBlankChatId)
    }
    return await withHydrating(
      threadId,
      async () => {
        const hydrated = await hydrateFromServer(
          threadId,
          isCurrent,
          serverHydrateOptions(
            stashedTurn,
            keepOpenChatUntilLoaded,
            openThread,
            alreadyOpened,
            restoredWorkflow,
            onRestoreFailed,
          ),
        )
        const opened = hydrated && isCurrent()
        if (opened || outlivedItsNavigation()) {
          activateLoadedThread(threadId)
          conversationStore.resumeBackgroundTurn()
        }
        return opened
      },
      isCurrent,
    )
  }

  function isUnverifiedClosedWorkflow(
    known: { hasBaseHistory: boolean; latestWorkflowId?: string },
    keepOpenChatUntilLoaded: boolean,
  ): boolean {
    if (keepOpenChatUntilLoaded || known.hasBaseHistory) return false
    if (known.latestWorkflowId === undefined || !workflow?.ownsWorkflowId)
      return false
    return !workflow.ownsWorkflowId(known.latestWorkflowId)
  }

  function canLoadKnownChat(
    threadId: string,
    switchingChats: boolean,
    keepOpenChatUntilLoaded: boolean,
  ) {
    if (!switchingChats || deletedThreads.has(threadId)) return undefined
    if (isDeletedThread?.(threadId)) return undefined
    const known = conversationStore.recallKnownChat(threadId)
    if (known === undefined) return undefined
    return isUnverifiedClosedWorkflow(known, keepOpenChatUntilLoaded)
      ? undefined
      : known
  }

  async function loadThread(
    threadId: string,
    isNavigationCurrent: () => boolean = () => true,
    { keepOpenChatUntilLoaded = false } = {},
  ): Promise<boolean> {
    if (isDeletedThread?.(threadId)) return false
    const previousBlankChatId =
      conversationStore.threadId === null
        ? conversationStore.activeBlankChatId
        : undefined
    const discardVersion = threadDiscardVersion.get(threadId) ?? 0
    const load = {
      generation: loadGeneration,
      stashedTurn: false,
      switched: false,
    }
    const known = canLoadKnownChat(
      threadId,
      conversationStore.threadId !== threadId,
      keepOpenChatUntilLoaded,
    )
    const ownsGeneration = () =>
      load.generation === loadGeneration &&
      ownedGeneration === sessionGeneration
    const isLoadCurrent = () =>
      ownsGeneration() &&
      !isDeletedThread?.(threadId) &&
      (threadDiscardVersion.get(threadId) ?? 0) === discardVersion
    const isCurrent = () => isLoadCurrent() && isNavigationCurrent()
    const outlivedItsNavigation = () =>
      load.switched &&
      isLoadCurrent() &&
      !isNavigationCurrent() &&
      readyThreadId.value === threadId
    function openThread(): void {
      if (conversationStore.threadId !== threadId)
        warmLeftChat(conversationStore.threadId)
      readyThreadId.value = null
      load.generation = advanceLoadGeneration()
      promptEditState.value = { phase: 'idle' }
      load.stashedTurn = conversationStore.activeTurnId !== null
      conversationStore.stashActiveTurn()
      forgetBinding()
      pendingWorkflowBind = null
      malformedStreamReports.clear()
      conversationStore.setThreadId(threadId)
      load.switched = keepOpenChatUntilLoaded
    }
    if (known !== undefined)
      return loadKnownThread(
        threadId,
        known,
        () => load.stashedTurn,
        keepOpenChatUntilLoaded,
        () => load.generation,
        openThread,
        ownsGeneration,
        isLoadCurrent,
        isNavigationCurrent,
        isCurrent,
        outlivedItsNavigation,
        previousBlankChatId,
      )
    return loadServerThread(
      threadId,
      () => load.stashedTurn,
      keepOpenChatUntilLoaded,
      openThread,
      ownsGeneration,
      isCurrent,
      outlivedItsNavigation,
      previousBlankChatId,
    )
  }

  function malformedEventTurnId(raw: object): TurnId | undefined {
    if (!('data' in raw) || typeof raw.data !== 'object' || raw.data === null)
      return undefined
    if (!('message_id' in raw.data)) return undefined
    const messageId = raw.data.message_id
    return typeof messageId === 'string' ? toTurnId(messageId) : undefined
  }

  function malformedEventThreadId(raw: object): string | undefined {
    if (!('data' in raw) || typeof raw.data !== 'object' || raw.data === null)
      return undefined
    if (!('thread_id' in raw.data)) return undefined
    const threadId = raw.data.thread_id
    return typeof threadId === 'string' ? threadId : undefined
  }

  function finishSkillTurnsFor(messageId: TurnId | null): void {
    for (const turn of conversationStore.liveTurns())
      if (turn.messageId === messageId) finishSkillTurn(turn)
  }

  function handleMalformedEvent(
    type: string,
    raw: object,
    error: ZodError,
  ): void {
    const turnId = malformedEventTurnId(raw)
    let reportedTurnId = turnId ?? conversationStore.activeTurnId
    let uiTreatment: AgentErrorMetadata['ui_treatment'] = 'none'
    if (type === 'agent_message_done') {
      finishSkillTurnsFor(turnId ?? conversationStore.activeTurnId)
      if (turnId !== undefined) turnStartedAt.delete(turnId)
      if (turnId === undefined || turnId === conversationStore.activeTurnId) {
        forgetActiveTurnStartedAt()
        conversationStore.abortActiveTurn()
        pushError(i18n.global.t('agent.malformedEvent'))
        uiTreatment = 'error_overlay'
      } else {
        reportedTurnId =
          conversationStore.settleBackgroundTurn(turnId) ?? reportedTurnId
      }
      const malformedThreadId = malformedEventThreadId(raw)
      if (malformedThreadId !== undefined) invalidateChat(malformedThreadId)
      else invalidateAllChats()
    }
    trackMalformedStreamEvent(error, type, reportedTurnId, uiTreatment)
  }

  function canReuseRecoveredTranscript(
    threadId: string,
    recovered: { history: AgentMessages; outdated: boolean } | undefined,
  ): recovered is { history: AgentMessages; outdated: false } {
    return (
      recovered !== undefined &&
      !recovered.outdated &&
      !stopped &&
      !deletedThreads.has(threadId) &&
      !isDeletedThread?.(threadId) &&
      !transcripts.isFetching(threadId) &&
      !conversationStore.hasPendingSendForOrigin({
        kind: 'thread',
        threadId,
      })
    )
  }

  function afterTurnSettled(
    threadId: string,
    recovered?: { history: AgentMessages; outdated: boolean },
  ): void {
    if (threadId !== conversationStore.threadId) {
      deferredRechecks.delete(threadId)
      if (
        !hasLiveTurnForThread(threadId) &&
        canReuseRecoveredTranscript(threadId, recovered)
      ) {
        applyWarmedHistory(threadId, recovered.history)
        return
      }
      warmTranscript(threadId)
      return
    }
    if (hasLiveTurnForThread(threadId)) return
    if (
      !deferredRechecks.delete(threadId) ||
      !conversationStore.isKnownChat(threadId)
    )
      return
    if (canReuseRecoveredTranscript(threadId, recovered)) {
      const result = conversationStore.reconcileKnownChat(
        threadId,
        recovered.history,
        true,
      )
      if (result.status === 'applied') {
        settleReconciledTurns(result.settledLiveTurns)
        return
      }
    }
    void recheckKnownTranscript(
      threadId,
      conversationStore.knownChatVersion(threadId),
      loadGeneration,
    )
  }

  function handleMessageDone(
    event: Extract<AgentWsEvent, { type: 'agent_message_done' }>,
  ): void {
    turnStartedAt.delete(toTurnId(event.data.message_id))
    // Only a terminal event may hand the prompt back. A delta after Stop leaves
    // the turn live on the server, so exposing Edit there would let the resend
    // race the single-active-turn lock.
    markStoppedTurnReady({
      threadId: event.data.thread_id,
      messageId: toTurnId(event.data.message_id),
    })
    afterTurnSettled(event.data.thread_id)
  }

  /**
   * Whether the store can place this frame right now. `liveTurns()` is the
   * whole answer and is asked without qualification: it carries the active
   * slot and every unsettled background turn, each keyed by its own thread, so
   * an off-screen stash, a stash on the thread being displayed, and the active
   * turn are all one lookup. Re-deriving any part of that here is what made
   * the check right for the case under test and wrong for its sibling three
   * times over -- active-slot-only missed background turns, and keying on the
   * selected thread then missed same-thread stashes (PM-1776).
   */
  function hasRoutableLiveTurn(
    eventThreadId: string | undefined,
    eventMessageId: string | undefined,
  ): boolean {
    if (eventThreadId === undefined || eventMessageId === undefined)
      return false
    return conversationStore
      .liveTurns()
      .some(
        (turn) =>
          turn.threadId === eventThreadId && turn.messageId === eventMessageId,
      )
  }

  /**
   * Holds a frame a hydrate has nowhere to put yet, and reports whether
   * delivery was taken over. A routable frame is never withheld -- its
   * transport is waiting, and deferring it onto a drain the mailbox bounds can
   * cancel is how a turn gets stranded.
   *
   * A terminal frame is nevertheless *retained* as well as delivered, because
   * this session's delivery dies with it: `stop()` before the hydrate installs
   * the transcript leaves a successor facing the server's still-`streaming`
   * row, and the buffer is the only thing that carries the frame across. Only
   * the terminal one -- a delta replayed onto the transport that already took
   * it would render twice, while settling an already-settled turn is inert.
   */
  function heldForHydration(event: AgentWsEvent): boolean {
    const terminal = event.type === 'agent_message_done'
    const buffer = bufferFor(event.data.thread_id, terminal)
    if (buffer === undefined) return false
    const routable = hasRoutableLiveTurn(
      event.data.thread_id,
      event.data.message_id,
    )
    if (routable && !terminal) return false
    if (buffer.events.length >= MAX_HYDRATION_EVENTS) {
      const replace = buffer.events.findIndex(
        (held) => held.event.type !== 'agent_message_done',
      )
      if (replace === -1 && !terminal) return true
      buffer.events.splice(Math.max(0, replace), 1)
    }
    buffer.events.push(
      routable ? { event, liveDeliveryGeneration: ownedGeneration } : { event },
    )
    return !routable
  }

  function handleActiveTab(
    event: Extract<AgentWsEvent, { type: 'agent_active_tab' }>,
  ): void {
    if (
      event.data.thread_id === undefined ||
      event.data.thread_id === conversationStore.threadId
    )
      workflow?.activeTab?.(event.data)
  }

  /**
   * A frame that reaches the active turn rather than a buffer proves this
   * session has a stream for it, which is exactly what a snapshot-restored
   * turn was missing. From here its liveness no longer rests on the snapshot,
   * so a stop failure must leave it alone and let the stream settle it.
   */
  function observeLiveDelivery(event: AgentWsEvent): void {
    const messageId = event.data.message_id
    if (messageId !== undefined) snapshotTurns.delete(toTurnId(messageId))
  }

  function handleResolvedAsk(
    event: Extract<AgentWsEvent, { type: 'agent_ask_resolved' }>,
  ): boolean {
    const namesAnswer =
      event.data.status === 'answered' &&
      namesCommittedAnswer(
        event.data,
        conversationStore.submittedAskMinSelections(event.data.ask_id),
        conversationStore.submittedAskAnswer(event.data.ask_id),
      )
    if (event.data.status !== 'answered' || namesAnswer)
      conversationStore.clearAskAwaitingResolution(event.data.ask_id)
    reportSupersededAnswer(event.data.ask_id, event.data)
    const preserveSubmitted = event.data.status === 'answered' && !namesAnswer
    if (
      preserveSubmitted &&
      conversationStore.hasPendingAskCommit(event.data.ask_id)
    )
      return false
    const preserveAnswering =
      preserveSubmitted &&
      inFlightAskAnswers.has(
        inFlightAskAnswerKey(event.data.thread_id, event.data.ask_id),
      )
    conversationStore.retireAsk(
      event.data.ask_id,
      preserveSubmitted
        ? {
            status:
              conversationStore.submittedAskKind(event.data.ask_id) === 'paused'
                ? 'retired'
                : 'unconfirmed',
          }
        : toAskResolution(event.data),
      event.data.thread_id,
      true,
      toTurnId(event.data.message_id),
      preserveSubmitted,
    )
    if (preserveAnswering)
      conversationStore.setAskAnswering(event.data.ask_id, true)
    recordDeliveredAsk(event.data.ask_id)
    onAskResolved?.(event.data.ask_id)
    return !preserveSubmitted
  }

  function observeSkillEvent(event: AgentWsEvent): void {
    for (const turn of conversationStore.liveTurns()) observeSkillTurn(turn)
    if (event.type !== 'agent_message_done') return
    finishSkillTurn({
      threadId: event.data.thread_id,
      messageId: toTurnId(event.data.message_id),
    })
  }

  function isLiveUnkeyedActiveTab(event: AgentWsEvent): boolean {
    if (
      event.type !== 'agent_active_tab' ||
      event.data.message_id !== undefined
    )
      return false
    const eventThreadId = event.data.thread_id
    if (eventThreadId === undefined) return true
    if (
      eventThreadId === conversationStore.threadId &&
      conversationStore.activeTurnId !== null
    )
      return true
    return (
      conversationStore
        .liveTurns()
        .filter((turn) => turn.threadId === eventThreadId).length === 1
    )
  }

  function hasInFlightSendForThread(threadId: string): boolean {
    for (const { origin } of inFlightSends.values()) {
      if (origin.kind === 'thread' && origin.threadId === threadId) return true
    }
    return false
  }

  function shouldBufferPendingSendEvent(event: AgentWsEvent): boolean {
    if (inFlightSends.size === 0) return false
    if (hasRoutableLiveTurn(event.data.thread_id, event.data.message_id))
      return false
    if (event.type === 'agent_ask_resolved' || isLiveUnkeyedActiveTab(event))
      return false
    if (
      event.data.thread_id !== undefined &&
      hydrationBuffers.has(event.data.thread_id) &&
      !hasInFlightSendForThread(event.data.thread_id)
    )
      return false
    return true
  }

  function isProtectedPendingSendEvent(event: AgentWsEvent): boolean {
    return event.type === 'agent_message_done' || event.type === 'agent_ask'
  }

  function heldForPendingSend(event: AgentWsEvent): boolean {
    if (!shouldBufferPendingSendEvent(event)) return false
    if (
      !FRAMES_THAT_LEAVE_TRANSCRIPTS_ALONE.has(event.type) &&
      typeof event.data.thread_id === 'string' &&
      !conversationStore.hasSendingForOrigin({
        kind: 'thread',
        threadId: event.data.thread_id,
      })
    )
      conversationStore.invalidateKnownChat(event.data.thread_id)
    if (pendingSendEvents.length >= MAX_HYDRATION_EVENTS) {
      const replace = pendingSendEvents.findIndex(
        (held) => !isProtectedPendingSendEvent(held),
      )
      if (replace !== -1) {
        pendingSendEvents.splice(replace, 1)
      } else if (!isProtectedPendingSendEvent(event)) {
        return true
      } else {
        const askIndex = pendingSendEvents.findIndex(
          (held) => held.type === 'agent_ask',
        )
        pendingSendEvents.splice(Math.max(0, askIndex), 1)
      }
    }
    pendingSendEvents.push(event)
    return true
  }

  function matchesAcceptedTurn(
    event: AgentWsEvent,
    threadId: string,
    turnId: TurnId,
  ): boolean {
    if (event.data.thread_id !== threadId) return false
    if (event.data.message_id !== undefined)
      return event.data.message_id === turnId
    return event.type === 'agent_active_tab'
  }

  function dispatchPendingSendEvent(event: AgentWsEvent): void {
    try {
      dispatchAgentEvent(event)
    } catch (error) {
      reportError(error, {
        surface: 'agent',
        errorType: 'agent_pending_send_replay_failed',
      })
    }
  }

  function drainPendingSendEvents(threadId: string, turnId: TurnId): void {
    if (pendingSendEvents.length === 0) return
    const remaining: AgentWsEvent[] = []
    const matched: AgentWsEvent[] = []
    for (const event of pendingSendEvents) {
      if (matchesAcceptedTurn(event, threadId, turnId)) matched.push(event)
      else remaining.push(event)
    }
    pendingSendEvents.length = 0
    pendingSendEvents.push(...remaining)
    for (const event of matched) {
      noteTranscriptActivity(event.type, event.data.thread_id)
      dispatchPendingSendEvent(event)
    }
  }

  function dispatchAgentEvent(event: AgentWsEvent): void {
    observeLiveDelivery(event)
    if (event.type === 'agent_ask_resolved' && !handleResolvedAsk(event)) return
    observeSkillEvent(event)
    if (event.type === 'agent_ask') {
      deliverAsk(event)
      for (const turn of conversationStore.liveTurns()) observeSkillTurn(turn)
      return
    }
    conversationStore.ingest(event)
    for (const turn of conversationStore.liveTurns()) observeSkillTurn(turn)
    if (event.type === 'agent_active_tab') handleActiveTab(event)
    else if (event.type === 'agent_message_done') handleMessageDone(event)
  }

  function handleAgentEvent(event: AgentWsEvent): void {
    if (heldForPendingSend(event) || heldForHydration(event)) return
    invalidateIfUnroutedChatActivity(
      event.type,
      event.data.thread_id,
      event.data.message_id,
    )
    dispatchAgentEvent(event)
  }

  function invalidateIfUnroutedChatActivity(
    type: string,
    threadId: unknown,
    messageId: unknown,
  ): void {
    if (FRAMES_THAT_LEAVE_TRANSCRIPTS_ALONE.has(type)) return
    if (typeof threadId !== 'string') {
      conversationStore.invalidateAllKnownChats()
      return
    }
    const id = typeof messageId === 'string' ? messageId : undefined
    if (
      type === 'agent_ask_resolved' &&
      id !== undefined &&
      conversationStore.hasKnownLocalTurn(threadId, toTurnId(id))
    )
      return
    if (!hasRoutableLiveTurn(threadId, id))
      conversationStore.invalidateKnownChat(threadId)
  }

  function noteTranscriptActivity(
    type: string,
    threadId?: unknown,
    invalidateKnown = false,
  ): void {
    if (FRAMES_THAT_LEAVE_TRANSCRIPTS_ALONE.has(type)) return
    if (typeof threadId === 'string') {
      if (invalidateKnown) invalidateChat(threadId)
      else transcripts.touch(threadId)
    } else {
      if (invalidateKnown) invalidateAllChats()
      else transcripts.touchAll()
    }
  }

  function forgetInterruptedTurnOnDone(event: AgentWsEvent): void {
    if (event.type !== 'agent_message_done') return
    conversationStore.forgetInterruptedTurn(event.data.thread_id, {
      turnId: toTurnId(event.data.message_id),
    })
  }

  function onRaw(raw: unknown): void {
    if (typeof raw !== 'object' || raw === null) return
    const type = (raw as { type?: unknown }).type
    if (typeof type !== 'string' || !isAgentEvent(type)) return
    const parsed = parseAgentWsEvent(raw)
    if (!parsed.success) {
      noteTranscriptActivity(type, malformedEventThreadId(raw), true)
      handleMalformedEvent(type, raw, parsed.error)
      return
    }
    noteTranscriptActivity(type, parsed.data.data.thread_id)
    forgetInterruptedTurnOnDone(parsed.data)
    onAgentEvent?.(parsed.data)
    handleAgentEvent(parsed.data)
  }

  function onStatus(live: boolean): void {
    if (stopped) return
    if (!live) return handleSocketOffline()
    receivedStatusSnapshot = true
    const reconnected = connection === 'dropped'
    const firstLive = connection === 'initial'
    connection = 'live'
    socketWasLive = true
    if (firstLive) {
      for (const state of inFlightSends.values())
        state.missedCause ??= 'hydrate'
    }
    if (reconnected) {
      conversationStore.markActiveTurnMissedFrames()
      invalidateAllChats()
      reconcileLiveTurns('reconnect')
      reconfirmInterruptedTurn()
      settleReconnectWaiters(true)
    } else if (firstLive) {
      reconcileLiveTurns('hydrate')
    }
  }

  function settleAnswersAfterChannelLoss(onlyDeferred = false): void {
    for (const awaiting of conversationStore.asksAwaitingResolution()) {
      if (awaiting.cleanupDeferred === 'unconfirmed') continue
      if (onlyDeferred && awaiting.cleanupDeferred === undefined) continue
      if (awaiting.kind === 'accepted') {
        reportAcceptedRecoveredAnswer(awaiting.askId, true, false)
        showOrQueueAskNotice(
          awaiting.owner,
          awaiting.askId,
          i18n.global.t('agent.runApproval.answerAcceptedUnconfirmed'),
        )
      } else {
        reportUnconfirmedConflict(awaiting.askId, false)
        showOrQueueAskNotice(
          awaiting.owner,
          awaiting.askId,
          i18n.global.t('agent.runApproval.answerUncertain'),
        )
      }
      conversationStore.retireAsk(
        awaiting.askId,
        {
          status:
            awaiting.kind === 'accepted' &&
            conversationStore.submittedAskKind(awaiting.askId) === 'paused'
              ? 'retired'
              : 'unconfirmed',
        },
        awaiting.owner,
      )
      conversationStore.completeAskResolutionReport(awaiting.askId)
    }
  }

  function handleSocketOffline(): void {
    if (connection === 'initial' && !receivedStatusSnapshot) {
      receivedStatusSnapshot = true
      settleAnswersAfterChannelLoss(true)
      return
    }
    receivedStatusSnapshot = true
    if (connection === 'dropped') return
    connection = 'dropped'
    for (const state of inFlightSends.values()) state.missedCause = 'reconnect'
    resolutionChannelEpoch += 1
    settleAnswersAfterChannelLoss()
  }

  /**
   * A done frame sent while the socket was down never arrives, so a reconnect
   * asks the transcript again for the open thread's held turn.
   */
  function reconfirmInterruptedTurn(): void {
    const threadId = conversationStore.threadId
    const held = conversationStore.interruptedTurnFor(threadId)
    if (threadId === null || held === undefined) return
    if (conversationStore.activeTurnId !== null) return
    // A running confirmation owes this reconnect one read after it: a later
    // attempt sends it, or, after the last attempt, one more confirmation.
    if (interruptedTurnConfirmations.has(held)) {
      reconnectsAwaitingRead.add(held)
      return
    }
    void confirmInterruptedTurn(threadId, held)
  }

  function reconcileLiveTurns(cause: RecoveryCause): void {
    for (const turn of conversationStore.liveTurns()) {
      if (cause === 'reconnect') invalidateChat(turn.threadId)
      void reconcileTurn(turn, cause)
    }
  }

  async function reconcileTurn(
    turn: LiveTurn,
    cause: RecoveryCause,
    isAutomaticRerun = false,
  ): Promise<void> {
    observeSkillTurn(turn)
    const key = recoveryKey(turn)
    if (deferToRunningRecovery(key, cause)) return
    const recovery = new AbortController()
    const state: RunningRecovery = {
      threadId: turn.threadId,
      controller: recovery,
      cause,
      rerun: false,
      rerunCause: cause,
      automaticRerun: false,
    }
    recoveringTurns.set(key, state)
    const deadline = setTimeout(() => {
      if (recoveringTurns.get(key)?.controller !== recovery) return
      recoveringTurns.delete(key)
      recovery.abort()
      if (!isTurnLive(turn, ownedGeneration)) return
      if (state.rerun)
        void reconcileTurn(turn, state.rerunCause, state.automaticRerun)
    }, TURN_RECOVERY_DEADLINE_MS)
    try {
      const needsRerun = await recoverTurn(
        turn,
        cause,
        ownedGeneration,
        recovery.signal,
      )
      if (needsRerun && !isAutomaticRerun && !state.rerun) {
        state.rerun = true
        state.automaticRerun = true
      }
    } catch (error) {
      // `onStatus` floats this job (`void reconcileTurn(turn)`), so a rethrow
      // would land as an `unhandledrejection` the session never sees. Abort is
      // the expected end of a canceled job; anything else is an unexpected
      // settlement or storage failure and goes through the module's reporter.
      if (!recovery.signal.aborted)
        reportError(error, {
          surface: 'agent',
          errorType: 'failure_recovering_agent_turn',
        })
    } finally {
      clearTimeout(deadline)
      finishRecovery(key, recovery, state, turn)
    }
  }

  function isRetryableSettledRead(outcome: TurnOutcome): boolean {
    if (
      outcome.kind === 'streaming' ||
      outcome.kind === 'turn-missing' ||
      outcome.kind === 'thread-missing'
    )
      return true
    return (
      outcome.kind === 'error' &&
      isRetryableRequestFailure(outcome.cause, false)
    )
  }

  function retainedSettledOutcomeAtDeadline(
    signal: AbortSignal,
    deadlineReason: Error,
    outcome: TurnOutcome | undefined,
  ): TurnOutcome | undefined {
    if (signal.reason !== deadlineReason) return undefined
    return outcome?.kind === 'error' || outcome?.kind === 'turn-missing'
      ? outcome
      : undefined
  }

  async function fetchSettledTurnOutcome(
    turn: LiveTurn,
    generation: number,
    signal: AbortSignal,
    deadlineReason: Error,
  ): Promise<TurnOutcome> {
    let outcome: TurnOutcome | undefined
    let consecutiveThreadMissing = 0
    try {
      outcome = await fetchTurnOutcome(turn, signal)
      consecutiveThreadMissing = nextThreadMissingCount(
        outcome,
        consecutiveThreadMissing,
      )
      for (const ms of TURN_RECOVERY_DELAYS_MS.slice(1)) {
        if (
          !isRetryableSettledRead(outcome) ||
          (outcome.kind === 'thread-missing' &&
            consecutiveThreadMissing >= 2) ||
          generation !== sessionGeneration
        )
          return outcome
        await delay(ms, { signal })
        outcome = await fetchTurnOutcome(turn, signal)
        consecutiveThreadMissing = nextThreadMissingCount(
          outcome,
          consecutiveThreadMissing,
        )
      }
      return outcome.kind === 'thread-missing' && consecutiveThreadMissing < 2
        ? { kind: 'turn-missing' }
        : outcome
    } catch (error) {
      const retained = retainedSettledOutcomeAtDeadline(
        signal,
        deadlineReason,
        outcome,
      )
      if (retained) return retained
      throw error
    }
  }

  function reportSettledReadFailure(cause: unknown): void {
    reportError(cause, {
      surface: 'agent',
      errorType: 'failure_recovering_agent_turn',
    })
  }

  function applySettledRead(turn: LiveTurn, outcome: TurnOutcome): void {
    if (outcome.kind === 'error') reportSettledReadFailure(outcome.cause)
    else if (outcome.kind === 'turn-missing')
      reportSettledReadFailure(new Error('agent turn missing after settlement'))
    else if (outcome.kind === 'thread-missing') forgetDeletedThread(turn)
    else if (outcome.kind === 'terminal')
      conversationStore.reconcileSettledTurn(turn, outcome.parts)
  }

  function releaseSettledRead(
    key: string,
    recovery: AbortController,
    state: RunningRecovery,
    turn: LiveTurn,
    generation: number,
  ): void {
    const ownsKey = recoveringTurns.get(key) === state
    if (ownsKey && generation === sessionGeneration)
      conversationStore.reconcileSettledTurn(turn, undefined)
    if (ownsKey) recoveryPendingAskObservations.delete(key)
    finishRecovery(key, recovery, state, turn)
    if (ownsKey && !state.rerun && isTurnLive(turn, generation))
      void reconcileTurn(turn, 'hydrate')
  }

  async function reconcileSettledSnapshotTurn(turn: LiveTurn): Promise<void> {
    const generation = ownedGeneration
    const key = recoveryKey(turn)
    recoveringTurns.get(key)?.controller.abort()
    const recovery = new AbortController()
    const state: RunningRecovery = {
      threadId: turn.threadId,
      controller: recovery,
      cause: 'hydrate',
      rerun: false,
      rerunCause: 'hydrate',
      automaticRerun: false,
    }
    recoveringTurns.set(key, state)
    const deadlineReason = new Error('settled read deadline')
    const deadline = setTimeout(
      () => recovery.abort(deadlineReason),
      TURN_RECOVERY_DEADLINE_MS,
    )
    try {
      const outcome = await fetchSettledTurnOutcome(
        turn,
        generation,
        recovery.signal,
        deadlineReason,
      )
      if (
        generation === sessionGeneration &&
        recoveringTurns.get(key) === state
      )
        applySettledRead(turn, outcome)
    } catch (error) {
      if (!recovery.signal.aborted) reportSettledReadFailure(error)
    } finally {
      clearTimeout(deadline)
      releaseSettledRead(key, recovery, state, turn, generation)
    }
  }

  function deferToRunningRecovery(key: string, cause: RecoveryCause): boolean {
    const running = recoveringTurns.get(key)
    if (running === undefined) return false
    if (cause !== 'reconnect') {
      running.rerun = true
      return true
    }
    if (running.cause === 'reconnect') {
      running.rerun = true
      running.rerunCause = 'reconnect'
      return true
    }
    running.controller.abort()
    return false
  }

  function finishRecovery(
    key: string,
    recovery: AbortController,
    state: RunningRecovery,
    turn: LiveTurn,
  ): void {
    if (recoveringTurns.get(key)?.controller !== recovery) return
    recoveringTurns.delete(key)
    if (state.rerun && isTurnLive(turn, ownedGeneration))
      void reconcileTurn(turn, state.rerunCause, state.automaticRerun)
  }

  async function recoverTurn(
    turn: LiveTurn,
    cause: RecoveryCause,
    generation: number,
    signal: AbortSignal,
  ): Promise<boolean> {
    const key = recoveryKey(turn)
    const previousObservation = recentPendingAskObservation(key)
    const deliveredAtRecoveryStart = new Set(deliveredAsks)
    const state: RecoveryObservationState = {
      previousObservation: undefined,
      hasUnconfirmedObservation: false,
      sawStreamingObservation: false,
      consecutiveThreadMissing: 0,
      deliveredAtRecoveryStart,
      snapshotNamedDeliveredAsks: new Set(),
      deliveredAsksAwaitingSnapshot: new Set(
        previousObservation === undefined
          ? deliveredAtRecoveryStart
          : [...deliveredAtRecoveryStart].filter(
              (askId) =>
                !previousObservation.deliveredAskIds.has(askId) &&
                askId !== previousObservation.pendingAskId,
            ),
      ),
      consumedSnapshotProtection: new Set(),
    }
    for (const ms of TURN_RECOVERY_DELAYS_MS) {
      await delay(ms, { signal })
      if (!isTurnLive(turn, generation)) return false
      const deliveredBeforeFetch = new Set(deliveredAsks)
      const outcome = await fetchTurnOutcome(turn, signal)
      throwIfAborted(signal)
      if (!isTurnLive(turn, generation)) return false
      if (
        observeRecoveryOutcome(
          key,
          state,
          outcome,
          deliveredBeforeFetch,
          turn,
          cause,
        )
      )
        return false
    }
    return state.hasUnconfirmedObservation && state.sawStreamingObservation
  }

  interface RecoveryObservationState {
    previousObservation: PendingAskObservation | undefined
    hasUnconfirmedObservation: boolean
    sawStreamingObservation: boolean
    consecutiveThreadMissing: number
    deliveredAtRecoveryStart: Set<string>
    snapshotNamedDeliveredAsks: Set<string>
    deliveredAsksAwaitingSnapshot: Set<string>
    consumedSnapshotProtection: Set<string>
  }

  function observeRecoveryOutcome(
    key: string,
    state: RecoveryObservationState,
    outcome: TurnOutcome,
    deliveredBeforeFetch: Set<string>,
    turn: LiveTurn,
    cause: RecoveryCause,
  ): boolean {
    state.consecutiveThreadMissing = nextThreadMissingCount(
      outcome,
      state.consecutiveThreadMissing,
    )
    if (isTransientMissingTurn(outcome, state.consecutiveThreadMissing)) {
      state.hasUnconfirmedObservation = true
      return false
    }
    if (settleFinishedTurn(turn, outcome)) {
      recoveryPendingAskObservations.delete(key)
      recoveryWaitingForAnswerGrace.delete(key)
      return true
    }
    if (outcome.kind !== 'streaming') {
      state.hasUnconfirmedObservation = true
      return false
    }
    state.sawStreamingObservation = true
    const pendingAskId = streamingPendingAskId(outcome)
    const pendingAskConfirmed =
      state.previousObservation !== undefined &&
      state.previousObservation.pendingAskId === pendingAskId
    trackDeliveredAsksAwaitingSnapshot(state, pendingAskId)
    state.hasUnconfirmedObservation = !reconcileStreamingApproval(
      turn,
      outcome,
      cause,
      pendingAskConfirmed,
      state.deliveredAsksAwaitingSnapshot,
    )
    if (pendingAskConfirmed)
      consumeDeliveredAskSnapshotProtection(state, pendingAskId)
    state.previousObservation = recordPendingAskObservation(
      key,
      pendingAskId,
      deliveredBeforeFetch,
    )
    return false
  }

  function trackDeliveredAsksAwaitingSnapshot(
    state: RecoveryObservationState,
    pendingAskId: string | undefined,
  ): void {
    if (pendingAskId !== undefined) {
      state.snapshotNamedDeliveredAsks.add(pendingAskId)
      state.deliveredAsksAwaitingSnapshot.delete(pendingAskId)
    }
    for (const askId of deliveredAsks)
      if (
        !state.deliveredAtRecoveryStart.has(askId) &&
        !state.snapshotNamedDeliveredAsks.has(askId) &&
        !state.consumedSnapshotProtection.has(askId)
      )
        state.deliveredAsksAwaitingSnapshot.add(askId)
  }

  function consumeDeliveredAskSnapshotProtection(
    state: RecoveryObservationState,
    pendingAskId: string | undefined,
  ): void {
    for (const askId of state.deliveredAsksAwaitingSnapshot)
      if (askId !== pendingAskId) {
        state.deliveredAsksAwaitingSnapshot.delete(askId)
        state.consumedSnapshotProtection.add(askId)
      }
  }

  function nextThreadMissingCount(
    outcome: TurnOutcome,
    current: number,
  ): number {
    return outcome.kind === 'thread-missing' ? current + 1 : 0
  }

  function recentPendingAskObservation(
    key: string,
  ): PendingAskObservation | undefined {
    const observation = recoveryPendingAskObservations.get(key)
    if (
      observation === undefined ||
      Date.now() - observation.observedAt <= TURN_RECOVERY_DEADLINE_MS
    )
      return observation
    recoveryPendingAskObservations.delete(key)
    return undefined
  }

  function resumeRecoveryAfterAnswerGrace(): void {
    for (const [key, { turn, askId }] of recoveryWaitingForAnswerGrace) {
      const live = isTurnLive(turn, ownedGeneration)
      if (live && answeringAskIds.value.has(askId)) continue
      recoveryWaitingForAnswerGrace.delete(key)
      if (live) void reconcileTurn(turn, 'hydrate')
    }
  }

  function reconcileStreamingApproval(
    turn: LiveTurn,
    outcome: Extract<TurnOutcome, { kind: 'streaming' }>,
    cause: RecoveryCause,
    pendingAskConfirmed: boolean,
    deliveredDuringPoll: ReadonlySet<string>,
  ): boolean {
    if (pendingAskConfirmed)
      reconcileConfirmedApproval(turn, outcome, deliveredDuringPoll)
    if (
      shouldDeferApprovalReplacement(
        turn,
        outcome.pendingAsk,
        pendingAskConfirmed,
        deliveredDuringPoll,
      )
    )
      return false
    recoveryWaitingForAnswerGrace.delete(recoveryKey(turn))
    restoreMissingApproval(turn, outcome.pendingAsk, cause, pendingAskConfirmed)
    return pendingAskConfirmed
  }

  function shouldDeferApprovalReplacement(
    turn: LiveTurn,
    pendingAsk: PendingAsk | undefined,
    confirmed: boolean,
    protectedAskIds: ReadonlySet<string>,
  ): boolean {
    if (!pendingAsk || conversationStore.isAskShown(turn, pendingAsk.ask_id))
      return false
    const answeringAskId = [...answeringAskIds.value].find((askId) =>
      conversationStore.isAskShown(turn, askId),
    )
    if (answeringAskId !== undefined) {
      const request = inFlightAskAnswers.get(
        inFlightAskAnswerKey(turn.threadId, answeringAskId),
      )
      if (request) {
        const generation = ownedGeneration
        request.resumeRecovery = () => {
          if (!stopped && isTurnLive(turn, generation))
            void reconcileTurn(turn, 'hydrate')
        }
      } else {
        recoveryWaitingForAnswerGrace.set(recoveryKey(turn), {
          turn,
          askId: answeringAskId,
        })
      }
      return true
    }
    if (!confirmed) return conversationStore.hasApprovalShown(turn)
    return [...protectedAskIds].some((askId) =>
      conversationStore.isAskShown(turn, askId),
    )
  }

  function reconcileConfirmedApproval(
    turn: LiveTurn,
    outcome: Extract<TurnOutcome, { kind: 'streaming' }>,
    deliveredDuringPoll: ReadonlySet<string>,
  ): void {
    if (outcome.pendingAsk)
      conversationStore.confirmAskPending(
        outcome.pendingAsk.ask_id,
        turn.threadId,
      )
    const hiddenAskIds = conversationStore.reconcileApprovalParts(
      turn,
      outcome.pendingAsk?.ask_id,
      deliveredDuringPoll,
    )
    for (const askId of hiddenAskIds) deliveredAsks.delete(askId)
  }

  function restoreMissingApproval(
    turn: LiveTurn,
    pendingAsk: PendingAsk | undefined,
    cause: RecoveryCause,
    snapshotConfirmed: boolean,
  ): void {
    if (!pendingAsk) return
    const trackRunApproval = pendingAsk.kind === 'run_approval'
    if (
      conversationStore.isAskPermanentlyRetired(
        pendingAsk.ask_id,
        turn.threadId,
      )
    ) {
      if (trackRunApproval && cause === 'reconnect')
        trackRetiredApprovalSkipped(pendingAsk.ask_id, turn, cause)
      return
    }
    if (!shouldRestoreApproval(turn, pendingAsk, snapshotConfirmed)) return
    if (trackRunApproval)
      trackApprovalRecoveryAttempted(pendingAsk.ask_id, turn, cause)
    const wasDeliveredBefore = observedDeliveredAsks.has(pendingAsk.ask_id)
    if (snapshotConfirmed)
      conversationStore.confirmAskPending(pendingAsk.ask_id, turn.threadId)
    conversationStore.ingest({
      type: 'agent_ask',
      data: {
        ...pendingAsk,
        thread_id: turn.threadId,
        message_id: turn.messageId,
      },
    })
    if (!conversationStore.isAskShown(turn, pendingAsk.ask_id)) {
      if (trackRunApproval)
        trackApprovalRecoveryOutcome(pendingAsk.ask_id, 'not_found')
      return
    }
    recordDeliveredAsk(pendingAsk.ask_id)
    if (!wasDeliveredBefore)
      reportRestoredApproval(turn, pendingAsk.ask_id, cause, trackRunApproval)
    else if (trackRunApproval)
      trackApprovalRecoveryOutcome(pendingAsk.ask_id, 'restored')
  }

  function trackApprovalRecoveryAttempted(
    askId: string,
    turn: LiveTurn,
    cause: RecoveryCause,
  ): void {
    if (approvalRecoveryAttempts.has(askId)) return
    const turnId = recoveryTelemetryTurnId(turn)
    approvalRecoveryAttempts.set(askId, { turnId, cause, settled: false })
    if (approvalRecoveryAttempts.size > MAX_DELIVERED_ASKS)
      approvalRecoveryAttempts.delete(
        approvalRecoveryAttempts.keys().next().value!,
      )
    useTelemetry()?.trackAgentRunApprovalRecoveryAttempted({
      ask_id: askId,
      turn_id: turnId,
      cause,
    })
  }

  function trackApprovalRecoveryOutcome(
    askId: string,
    outcome: AgentRunApprovalRecoveryOutcome,
  ): void {
    const attempt = approvalRecoveryAttempts.get(askId)
    if (!attempt || attempt.settled) return
    approvalRecoveryAttempts.set(askId, { ...attempt, settled: true })
    useTelemetry()?.trackAgentRunApprovalRecoveryOutcome({
      ask_id: askId,
      turn_id: attempt.turnId,
      cause: attempt.cause,
      outcome,
    })
  }

  function trackRetiredApprovalSkipped(
    askId: string,
    turn: LiveTurn,
    cause: RecoveryCause,
  ): void {
    if (!recordAnswerReport(approvalRecoverySkips, askId)) return
    useTelemetry()?.trackAgentRunApprovalRecoverySkipped({
      ask_id: askId,
      turn_id: recoveryTelemetryTurnId(turn),
      cause,
      reason: 'retired',
    })
  }

  function recoveryTelemetryTurnId(turn: LiveTurn): string {
    return conversationStore.liveTurnMessageId(turn) ?? turn.messageId
  }

  function shouldRestoreApproval(
    turn: LiveTurn,
    pendingAsk: PendingAsk,
    snapshotConfirmed: boolean,
  ): boolean {
    if (!snapshotConfirmed && deliveredAsks.has(pendingAsk.ask_id)) return false
    if (conversationStore.submittedAskAnswer(pendingAsk.ask_id) !== undefined)
      return false
    if (answeringAskIds.value.has(pendingAsk.ask_id)) return false
    if (
      !snapshotConfirmed &&
      conversationStore.isAskRetired(pendingAsk.ask_id, turn.threadId)
    )
      return false
    if (
      conversationStore.isAskPermanentlyRetired(
        pendingAsk.ask_id,
        turn.threadId,
      )
    )
      return false
    return !conversationStore.isAskShown(turn, pendingAsk.ask_id)
  }

  function reportRestoredApproval(
    turn: LiveTurn,
    askId: string,
    cause: RecoveryCause,
    trackRunApproval: boolean,
  ): void {
    const key = lateAskReportKey(turn.threadId, askId)
    withdrawLateAskReport(turn.threadId, askId)
    lateAskReports.set(key, {
      threadId: turn.threadId,
      askId,
      messageId: turn.messageId,
      trackRunApproval,
      timer: setTimeout(() => {
        lateAskReports.delete(key)
        sendRestoredApprovalReport(turn, askId, cause, trackRunApproval)
      }, LATE_ASK_FRAME_GRACE_MS),
    })
  }

  function deliverAsk(
    event: Extract<AgentWsEvent, { type: 'agent_ask' }>,
  ): void {
    const askId = event.data.ask_id
    if (conversationStore.isAskRetired(askId, event.data.thread_id)) {
      supersedeLateAskReport(event.data.thread_id, askId)
      return
    }
    const turn = {
      threadId: event.data.thread_id,
      messageId: toTurnId(event.data.message_id),
    }
    if (
      deliveredAsks.has(askId) &&
      (conversationStore.isAskShown(turn, askId) ||
        conversationStore.submittedAskAnswer(askId) !== undefined)
    ) {
      supersedeLateAskReport(event.data.thread_id, askId)
      return
    }
    conversationStore.ingest(event)
    supersedeLateAskReport(event.data.thread_id, askId)
    if (conversationStore.isAskShown(turn, askId)) recordDeliveredAsk(askId)
  }

  function supersedeLateAskReport(threadId: string, askId: string): void {
    const scheduled = lateAskReports.get(lateAskReportKey(threadId, askId))
    withdrawLateAskReport(threadId, askId)
    if (scheduled === undefined || !scheduled.trackRunApproval) return
    trackApprovalRecoveryOutcome(askId, 'superseded')
  }

  function withdrawLateAskReport(threadId: string, askId: string): void {
    const key = lateAskReportKey(threadId, askId)
    const scheduled = lateAskReports.get(key)
    if (scheduled === undefined) return
    clearTimeout(scheduled.timer)
    lateAskReports.delete(key)
  }

  function sendRestoredApprovalReport(
    turn: LiveTurn,
    askId: string,
    cause: RecoveryCause,
    trackRunApproval: boolean,
  ): void {
    if (trackRunApproval) trackApprovalRecoveryOutcome(askId, 'restored')
    reportError(
      new Error('Agent approval ask was missing from the panel when polled'),
      {
        surface: 'agent',
        errorType: 'failure_delivering_agent_approval_ask',
        level: 'warning',
        fingerprint: ['agent-approval-ask-restored'],
        tags: {
          feature_area: 'agent',
          operation: 'recovery',
          recovery_cause: cause,
        },
        context: { threadId: turn.threadId, messageId: turn.messageId, askId },
      },
    )
  }

  function isTurnLive(turn: LiveTurn, generation: number): boolean {
    return (
      generation === sessionGeneration &&
      conversationStore
        .liveTurns()
        .some(
          (live) =>
            live.threadId === turn.threadId &&
            live.messageId === turn.messageId,
        )
    )
  }

  function markRecoveredSkillUse(
    turn: LiveTurn,
    parts: Extract<TurnOutcome, { kind: 'terminal' }>['parts'],
  ): void {
    if (
      !parts?.some((part) => part.type === 'tool' && part.name === 'load_skill')
    )
      return
    observeSkillTurn(turn)
    const usage = skillTurnUsage.get(recoveryKey(turn))
    if (usage) usage.used = true
  }

  function settleTerminalTurn(
    turn: LiveTurn,
    parts: Extract<TurnOutcome, { kind: 'terminal' }>['parts'],
    ending: Extract<TurnOutcome, { kind: 'terminal' }>['ending'],
  ): void {
    markRecoveredSkillUse(turn, parts)
    finishSkillTurn(turn)
    conversationStore.settleTurn(turn, parts, ending)
    markStoppedTurnReady(turn)
  }

  function settleFinishedTurn(turn: LiveTurn, outcome: TurnOutcome): boolean {
    switch (outcome.kind) {
      case 'terminal':
        settleTerminalTurn(turn, outcome.parts, outcome.ending)
        afterTurnSettled(turn.threadId, {
          history: outcome.history,
          outdated: outcome.outdated,
        })
        return true
      case 'thread-missing':
        forgetDeletedThread(turn)
        return true
      case 'streaming':
      case 'turn-missing':
      case 'error':
        return false
      default: {
        const unhandled: never = outcome
        return unhandled
      }
    }
  }

  function markStoppedTurnReady(turn: LiveTurn): void {
    if (
      promptEditState.value.phase !== 'stopping' ||
      turn.messageId !== promptEditState.value.turnId ||
      turn.threadId !== conversationStore.threadId
    )
      return
    promptEditState.value = {
      phase: 'ready',
      turnId: promptEditState.value.turnId,
    }
  }

  async function fetchTurnOutcome(
    turn: LiveTurn,
    signal: AbortSignal,
  ): Promise<TurnOutcome> {
    const read = transcripts.fetch(turn.threadId, () =>
      rest.getMessages(turn.threadId, { signal }),
    )
    try {
      const history = await read.answer
      const anchor = history.find(
        (entry) => entry.role === 'assistant' && entry.id === turn.messageId,
      )
      if (!anchor) return { kind: 'turn-missing' }
      const rows = history
        .filter(
          (entry) =>
            entry.role === 'assistant' && entry.turn_id === anchor.turn_id,
        )
        .sort((a, b) => a.seq - b.seq)
      const latest = rows.at(-1)
      if (latest && !isTerminalTurnStatus(latest.status))
        return {
          kind: 'streaming',
          pendingAsk: pendingApprovalFromStreamingRows(rows),
        }
      return {
        kind: 'terminal',
        parts: terminalRecoveryParts(rows),
        ending: rows.at(-1)?.status === 'complete' ? 'completed' : 'failed',
        history,
        outdated: read.isOutdated(),
      }
    } catch (error) {
      if (signal.aborted) throw error
      return turnOutcomeFromError(error)
    }
  }

  function discardThreadAskWork(threadId: string): void {
    pendingAskNotices.delete(threadId)
    for (const [key, request] of inFlightAskAnswers)
      if (request.owner === threadId) inFlightAskAnswers.delete(key)
  }

  function discardThread(targetThreadId: string): string[] {
    threadDiscardVersion.set(
      targetThreadId,
      (threadDiscardVersion.get(targetThreadId) ?? 0) + 1,
    )
    for (const [key, running] of recoveringTurns) {
      if (recoveryKeyThreadId(key) !== targetThreadId) continue
      running.controller.abort()
      recoveringTurns.delete(key)
    }
    for (const key of recoveryPendingAskObservations.keys()) {
      if (recoveryKeyThreadId(key) === targetThreadId)
        recoveryPendingAskObservations.delete(key)
    }
    for (const key of recoveryThreadMissingCounts.keys()) {
      if (recoveryKeyThreadId(key) === targetThreadId)
        recoveryThreadMissingCounts.delete(key)
    }
    for (const key of recoveryWaitingForAnswerGrace.keys()) {
      if (recoveryKeyThreadId(key) === targetThreadId)
        recoveryWaitingForAnswerGrace.delete(key)
    }
    clearLateAskReports('abandoned', targetThreadId)
    discardThreadAskWork(targetThreadId)
    const removedPendingSendIds =
      conversationStore.dropTurnsForThread(targetThreadId)
    pruneSkillTurns()
    return removedPendingSendIds
  }

  function forgetDeletedThread(turn: LiveTurn): void {
    invalidateChat(turn.threadId)
    deletedThreads.add(turn.threadId)
    skillTurnUsage.delete(recoveryKey(turn))
    recoveryPendingAskObservations.delete(recoveryKey(turn))
    recoveryThreadMissingCounts.delete(recoveryKey(turn))
    clearLateAskReports('abandoned', turn.threadId)
    discardThreadAskWork(turn.threadId)
    if (conversationStore.threadId !== turn.threadId) {
      conversationStore.discardAskState(turn.threadId)
      conversationStore.settleTurn(turn, undefined, 'failed')
      return
    }
    advanceLoadGeneration()
    conversationStore.reset({ discardCurrentThread: true })
    pruneSkillTurns()
    onThreadActivated?.(null)
    forgetBinding()
    safeLocalStorage.removeItem(threadStorageKey())
  }

  const isSending = computed(() => conversationStore.hasSendingPendingSend)
  const editableTurnId = computed(() =>
    promptEditState.value.phase === 'ready'
      ? promptEditState.value.turnId
      : null,
  )

  function bindWorkflow(workflowId: string): void {
    boundWorkflowId.value = workflowId
    rememberedWorkflowId = workflowId
  }

  function forgetChat(threadId: string): void {
    invalidateChat(threadId)
  }

  return {
    boundWorkflowId: computed(() => boundWorkflowId.value),
    bindWorkflow,
    reportWorkflowBound,
    isSending,
    isHydrating: computed(() => {
      void hydrationRevision.value
      const id = conversationStore.threadId
      if (id === null) return false
      const active = pendingHydrations.get(id)
      if (!active) return false
      for (const isCurrent of active) if (isCurrent()) return true
      return false
    }),
    isTranscriptReady: computed(
      () =>
        readyThreadId.value !== null &&
        readyThreadId.value === conversationStore.threadId,
    ),
    editableTurnId,
    start,
    stop,
    sendMessage,
    stopTurn,
    answerAsk,
    answeringAskIds: computed(() => answeringAskIds.value),
    newChat,
    openBlankChat,
    loadThread,
    isThreadDeleted: (id: string) => deletedThreads.has(id),
    forgetChat,
    discardThread,
    entries: computed(() => conversationStore.entries),
    status: computed(() => conversationStore.status),
    isStreaming: computed(() => conversationStore.isStreaming),
    /**
     * A turn was running when the panel was torn down and no transcript read
     * has confirmed whether it still is. Treat it as running.
     */
    isTurnUnconfirmed: computed(
      () =>
        conversationStore.activeTurnId === null &&
        conversationStore.interruptedTurnFor(conversationStore.threadId) !==
          undefined,
    ),
    notices: computed(() => notices.value),
    threadId: computed(() => conversationStore.threadId),
  }
}
