import { isEqual } from 'es-toolkit'

import { STALE_AFTER_MS } from '@/workbench/extensions/agent/crdt/lifecycleTiming'
import type { AgentWsEvent } from '@/workbench/extensions/agent/schemas/agentApiSchema'

import type {
  AskUserResolution,
  AssistantMessage,
  TextPart,
  ThinkingPart,
  ToolPart,
  TurnWaitHint,
} from './agentMessageParts'
import {
  askIdOf,
  creditsFromChargeMicroUsd,
  retireAskParts,
  snapshotMessage,
  toAskOrNoticePart,
  toAskResolution,
} from './agentMessageParts'
import { toolCanMutateCanvas } from './agentToolClassification'
import { canonicalAgentWorkflowId } from './agentWorkflowId'
import type {
  UndeliverableAskContext,
  UndeliverableAskReason,
} from './undeliverableAskReporter'
import { createUndeliverableAskReporter } from './undeliverableAskReporter'

export type AgentChatEvent = Extract<
  AgentWsEvent,
  {
    type:
      | 'agent_thinking'
      | 'agent_tool_call'
      | 'agent_message_delta'
      | 'agent_message_draft'
      | 'agent_thinking_draft'
      | 'agent_tool_call_draft'
      | 'agent_message_done'
      | 'agent_active_tab'
      | 'agent_ask'
      | 'agent_ask_resolved'
      | 'agent_extension_changed'
      | 'agent_turn_status'
  }
>
type AgentNonTerminalEvent = Exclude<
  AgentChatEvent,
  { type: 'agent_message_done' }
>
type AgentWorkEvent = Exclude<
  AgentNonTerminalEvent,
  { type: 'agent_turn_status' }
>
type AgentTurnStatusEvent = Extract<
  AgentChatEvent,
  { type: 'agent_turn_status' }
>
type WorkEventOutcome = 'none' | 'publish' | 'work'

type AgentToolCallEvent = Extract<AgentChatEvent, { type: 'agent_tool_call' }>
type AgentActiveTabEvent = Extract<AgentChatEvent, { type: 'agent_active_tab' }>
type AgentAskEvent = Extract<AgentChatEvent, { type: 'agent_ask' }>
type AgentExtensionChangedEvent = Extract<
  AgentChatEvent,
  { type: 'agent_extension_changed' }
>
type AgentThinkingEvent = Extract<AgentChatEvent, { type: 'agent_thinking' }>
type AgentAskResolvedEvent = Extract<
  AgentChatEvent,
  { type: 'agent_ask_resolved' }
>
type AgentMessageDeltaEvent = Extract<
  AgentChatEvent,
  { type: 'agent_message_delta' }
>
type AgentThinkingDraftEvent = Extract<
  AgentChatEvent,
  { type: 'agent_thinking_draft' }
>
type AgentMessageDraftEvent = Extract<
  AgentChatEvent,
  { type: 'agent_message_draft' }
>
type AgentToolCallDraftEvent = Extract<
  AgentChatEvent,
  { type: 'agent_tool_call_draft' }
>

type AgentDraftEvent = Extract<
  AgentChatEvent,
  {
    type:
      | 'agent_message_draft'
      | 'agent_thinking_draft'
      | 'agent_tool_call_draft'
  }
>

const DRAFT_EVENT_TYPES: ReadonlySet<AgentChatEvent['type']> = new Set([
  'agent_message_draft',
  'agent_thinking_draft',
  'agent_tool_call_draft',
])

function isDraftEvent(event: AgentNonTerminalEvent): event is AgentDraftEvent {
  return DRAFT_EVENT_TYPES.has(event.type)
}

export type CanvasConfirmation = 'none' | 'awaiting' | 'unavailable'

export interface CanvasSyncEvidence {
  workflowId: string
  opIds: readonly string[]
  isLive: boolean
}

const MAX_OBSERVED_CANVAS_WORKFLOWS = 8
const MAX_OBSERVED_CANVAS_OPS_PER_WORKFLOW = 512
/** How long a correlated call that timed out can still be confirmed. */
export const LATE_CANVAS_CONFIRMATION_MS = 10 * 60_000

interface PendingCanvasSync {
  timer: ReturnType<typeof setTimeout>
  correlation?: CanvasCorrelation
}

interface CanvasCorrelation {
  workflowId: string
  opIds: ReadonlySet<string>
}

interface LateCanvasConfirmation {
  correlation: CanvasCorrelation
  expiresAt: number
}

export interface TurnWaitEpisodeSeed {
  episode: number
  active: boolean
}

export interface AgentEventTransport {
  ingest: (event: AgentChatEvent) => void
  settle: () => void
  notifyCanvasCaughtUp: (evidence?: CanvasSyncEvidence) => void
  hasPendingCanvasSync: () => boolean
  retireAskPart: (askId: string, resolution: AskUserResolution) => void
  waitEpisodeSeed: () => TurnWaitEpisodeSeed
  /**
   * Settles every held part that names no workflow and op ids as not
   * confirmed, keeping only parts that can be matched to one exact operation.
   * Used when the panel leaves a conversation without discarding it, so a
   * later canvas catch-up can still confirm the matching operation but no
   * unrelated canvas activity can settle it.
   */
  releaseUncorrelatedCanvasSync: () => void
  /** Call ids of the tool-call parts still held pending canvas catch-up. */
  heldCanvasCallIds: () => string[]
  /** Call ids of timed-out parts still inside their late confirmation window. */
  lateCanvasCallIds: () => string[]
  /**
   * Whether a held part, or a correlated part that timed out within
   * `LATE_CANVAS_CONFIRMATION_MS`, can still be settled by canvas catch-up.
   */
  awaitsCanvasConfirmation: () => boolean
  /**
   * Tears the transport down for a reason other than natural completion
   * (abort, drop, reset, hydrate). Flushes any tool-call parts held pending
   * canvas catch-up to `done` and cancels their `STALE_AFTER_MS` timers, so
   * none can fire later against a `message` object the store has since
   * discarded or replaced with authoritative content under the same id.
   */
  dispose: () => void
}

const TOOLS_THAT_KEEP_ANSWER_DRAFT: ReadonlySet<string> = new Set([
  'remember',
  'forget',
])

function updateSkill(
  part: ToolPart,
  skill: string | null | undefined,
): boolean {
  if (!skill || part.skill === skill) return false
  part.skill = skill
  return true
}

function updateComparePairs(
  part: ToolPart,
  pairs: ToolPart['comparePairs'] | undefined,
): boolean {
  if (!pairs || isEqual(part.comparePairs, pairs)) return false
  part.comparePairs = pairs
  return true
}

function updateCommand(part: ToolPart, command: string | undefined): boolean {
  if (!command || part.command === command) return false
  part.command = command
  return true
}

function updateDownload(
  part: ToolPart,
  data: AgentToolCallEvent['data'],
): boolean {
  const before = [part.download, part.downloadBytes, part.downloadTotalBytes]
  const { download, download_bytes: bytes, download_total_bytes: total } = data
  const fileChanged = download && part.download && download !== part.download

  if (download) part.download = download
  if (fileChanged || data.status !== 'running') {
    delete part.downloadBytes
    delete part.downloadTotalBytes
  }
  if (data.status === 'running') {
    if (bytes !== undefined) part.downloadBytes = bytes
    if (total !== undefined) part.downloadTotalBytes = total
    else if (bytes !== undefined) delete part.downloadTotalBytes
  }
  const after = [part.download, part.downloadBytes, part.downloadTotalBytes]
  return after.some((value, index) => value !== before[index])
}

export function createAgentEventTransport(
  message: AssistantMessage,
  emit: (m: AssistantMessage) => void,
  canvasConfirmation: (workflowId?: string) => CanvasConfirmation = () =>
    'none',
  getCanvasSyncOutcomeCount: () => number = () => 0,
  reportUndeliverableAsk: (
    data: AgentAskEvent['data'],
    reason: UndeliverableAskReason,
    context?: UndeliverableAskContext,
  ) => void = createUndeliverableAskReporter().report,
  initialCanvasSyncOutcomeCount?: number,
  initialWaitEpisode?: TurnWaitEpisodeSeed,
): AgentEventTransport {
  let openText: TextPart | null = null
  let draft: TextPart | null = null
  let answerToolRunning = false
  let openThinking: ThinkingPart | null = null
  let openThinkingStartedAt = 0
  let thinkingDraft: ThinkingPart | null = null
  const toolDrafts = new Map<string, ToolPart>()
  const tools = new Map<string, ToolPart>(
    message.parts
      .filter((part): part is ToolPart => part.type === 'tool')
      .map((part) => [part.callId, part]),
  )
  let settled = false
  let lastTabTargetKey: string | undefined
  const pendingCanvasSync = new Map<ToolPart, PendingCanvasSync>()
  const lateCanvasConfirmations = new Map<ToolPart, LateCanvasConfirmation>()
  const observedCanvasOps = new Map<string, Set<string>>()
  const canvasSyncOutcomeAtStart =
    initialCanvasSyncOutcomeCount ?? getCanvasSyncOutcomeCount()
  const canvasSyncBaseline = new Map<ToolPart, number>()

  function clearPendingCanvasSyncTimer(part: ToolPart): void {
    const pending = pendingCanvasSync.get(part)
    if (pending !== undefined) clearTimeout(pending.timer)
    pendingCanvasSync.delete(part)
    lateCanvasConfirmations.delete(part)
  }

  function observedCanvasOutcome(
    correlation: CanvasCorrelation | undefined,
  ): true | undefined {
    return correlation === undefined ? undefined : true
  }

  function settlePendingCanvasSync(
    part: ToolPart,
    { canvasConfirmed }: { canvasConfirmed: boolean | undefined },
  ): void {
    clearPendingCanvasSyncTimer(part)
    part.state = 'done'
    part.canvasConfirmed = canvasConfirmed
  }

  function flushPendingCanvasSync(): void {
    if (pendingCanvasSync.size === 0) return
    for (const part of pendingCanvasSync.keys())
      settlePendingCanvasSync(part, { canvasConfirmed: false })
    emit(snapshotMessage(message))
  }

  function correlationFrom(
    data: AgentToolCallEvent['data'],
  ): CanvasCorrelation | undefined {
    if (!data.workflow_id || !data.op_ids?.length) return undefined
    return {
      workflowId: canonicalAgentWorkflowId(data.workflow_id),
      opIds: new Set(data.op_ids),
    }
  }

  function correlationObserved(correlation: CanvasCorrelation): boolean {
    const observed = observedCanvasOps.get(correlation.workflowId)
    return (
      observed !== undefined &&
      [...correlation.opIds].every((opId) => observed.has(opId))
    )
  }

  function rememberCanvasEvidence(evidence: CanvasSyncEvidence): void {
    const workflowId = canonicalAgentWorkflowId(evidence.workflowId)
    let observed = observedCanvasOps.get(workflowId)
    if (observed === undefined) {
      if (observedCanvasOps.size === MAX_OBSERVED_CANVAS_WORKFLOWS)
        observedCanvasOps.delete(observedCanvasOps.keys().next().value!)
      observed = new Set()
      observedCanvasOps.set(workflowId, observed)
    }
    for (const opId of evidence.opIds) {
      observed.delete(opId)
      observed.add(opId)
      if (observed.size > MAX_OBSERVED_CANVAS_OPS_PER_WORKFLOW)
        observed.delete(observed.values().next().value!)
    }
  }

  function shouldSettlePendingCanvasSync(
    pending: PendingCanvasSync,
    evidence: CanvasSyncEvidence | undefined,
  ): boolean {
    if (pending.correlation === undefined)
      return evidence === undefined || evidence.isLive
    return evidence !== undefined && correlationObserved(pending.correlation)
  }

  function notifyCanvasCaughtUp(evidence?: CanvasSyncEvidence): void {
    if (evidence !== undefined) rememberCanvasEvidence(evidence)

    let changed = false
    for (const [part, pending] of pendingCanvasSync) {
      if (shouldSettlePendingCanvasSync(pending, evidence)) {
        settlePendingCanvasSync(part, {
          canvasConfirmed: observedCanvasOutcome(pending.correlation),
        })
        changed = true
      }
    }
    if (evidence !== undefined && confirmLateCanvasSync()) changed = true
    if (!changed) return
    emit(snapshotMessage(message))
  }

  function pruneLateCanvasConfirmations(): void {
    const now = Date.now()
    for (const [part, late] of lateCanvasConfirmations)
      if (late.expiresAt <= now) lateCanvasConfirmations.delete(part)
  }

  function confirmLateCanvasSync(): boolean {
    pruneLateCanvasConfirmations()
    let changed = false
    for (const [part, late] of lateCanvasConfirmations) {
      if (!correlationObserved(late.correlation)) continue
      lateCanvasConfirmations.delete(part)
      part.canvasConfirmed = true
      changed = true
    }
    return changed
  }

  function hasPendingCanvasSync(): boolean {
    return pendingCanvasSync.size > 0
  }

  function awaitsCanvasConfirmation(): boolean {
    pruneLateCanvasConfirmations()
    return pendingCanvasSync.size > 0 || lateCanvasConfirmations.size > 0
  }

  function heldCanvasCallIds(): string[] {
    return [...pendingCanvasSync.keys()].map((part) => part.callId)
  }

  function lateCanvasCallIds(): string[] {
    pruneLateCanvasConfirmations()
    return [...lateCanvasConfirmations.keys()].map((part) => part.callId)
  }

  function releaseUncorrelatedCanvasSync(): void {
    let changed = false
    for (const [part, pending] of pendingCanvasSync) {
      if (pending.correlation !== undefined) continue
      settlePendingCanvasSync(part, { canvasConfirmed: false })
      changed = true
    }
    if (changed) emit(snapshotMessage(message))
  }

  function settleUnresolvedToolParts(): void {
    for (const part of message.parts) {
      if (
        part.type !== 'tool' ||
        part.state !== 'streaming' ||
        part.ok !== undefined
      )
        continue
      part.state = 'done'
    }
  }

  function dispose(): void {
    settled = true
    lateCanvasConfirmations.clear()
    const toolDraftRemoved = dropToolDrafts()
    if (hasPendingCanvasSync()) flushPendingCanvasSync()
    else if (toolDraftRemoved) emit(snapshotMessage(message))
  }

  function canvasConfirmationFor(
    part: ToolPart,
    status: 'success' | 'error',
    correlation: CanvasCorrelation | undefined,
  ): CanvasConfirmation {
    if (status !== 'success' || !toolCanMutateCanvas(part.name)) return 'none'
    return canvasConfirmation(correlation?.workflowId)
  }

  function canvasWasObserved(
    correlation: CanvasCorrelation | undefined,
    baseline: number | undefined,
  ): boolean {
    if (correlation !== undefined) return correlationObserved(correlation)
    return baseline !== undefined && getCanvasSyncOutcomeCount() > baseline
  }

  function isRunApprovalBlocked(
    part: ToolPart,
    status: 'success' | 'error',
    data: AgentToolCallEvent['data'],
  ): boolean {
    return (
      status === 'error' &&
      part.name === 'run' &&
      data.error_code === 'approval_required'
    )
  }

  function isPartialEdits(data: AgentToolCallEvent['data']): boolean {
    return (
      data.status === 'error' &&
      data.tool_name === 'run_script' &&
      data.error_code === 'edits_partial'
    )
  }

  function resolveToolCallState(
    part: ToolPart,
    status: 'success' | 'error',
    durationMs: number | undefined,
    data: AgentToolCallEvent['data'],
  ): boolean {
    const approvalBlocked = isRunApprovalBlocked(part, status, data)
    const markedApprovalBlocked = approvalBlocked && !part.runApprovalBlocked
    if (markedApprovalBlocked) part.runApprovalBlocked = true
    const partialEdits = isPartialEdits(data)
    const markedPartialEdits = partialEdits && !part.partialEdits
    if (markedPartialEdits) part.partialEdits = true
    if (part.state === 'done' && part.ok === (status === 'success'))
      return markedApprovalBlocked || markedPartialEdits
    part.runApprovalBlocked = approvalBlocked || undefined
    part.partialEdits = partialEdits || undefined
    part.ok = status === 'success'
    part.durationMs = durationMs
    clearPendingCanvasSyncTimer(part)
    const baseline = canvasSyncBaseline.get(part)
    canvasSyncBaseline.delete(part)
    const correlation = correlationFrom(data)
    const confirmation = canvasConfirmationFor(part, status, correlation)
    if (confirmation === 'none') {
      part.state = 'done'
      return true
    }
    if (confirmation === 'unavailable') {
      settlePendingCanvasSync(part, { canvasConfirmed: false })
      return true
    }
    if (canvasWasObserved(correlation, baseline)) {
      settlePendingCanvasSync(part, {
        canvasConfirmed: observedCanvasOutcome(correlation),
      })
      return true
    }
    holdForCanvasSync(part, correlation)
    return true
  }

  function holdForCanvasSync(
    part: ToolPart,
    correlation: CanvasCorrelation | undefined,
  ): void {
    pendingCanvasSync.set(part, {
      correlation,
      timer: setTimeout(() => {
        settlePendingCanvasSync(part, { canvasConfirmed: false })
        if (correlation !== undefined)
          lateCanvasConfirmations.set(part, {
            correlation,
            expiresAt: Date.now() + LATE_CANVAS_CONFIRMATION_MS,
          })
        emit(snapshotMessage(message))
      }, STALE_AFTER_MS),
    })
  }

  function isCompletedToolReplay(data: AgentToolCallEvent['data']): boolean {
    const existing = tools.get(data.tool_call_id)
    if (existing?.state !== 'done') return false
    return (
      data.status === 'running' || existing.ok === (data.status === 'success')
    )
  }

  function clearThinkingState(): boolean {
    if (!message.thinking && message.thinkingText === undefined) return false
    message.thinking = false
    message.thinkingText = undefined
    return true
  }

  function handleToolCallEvent(data: AgentToolCallEvent['data']): boolean {
    let part = tools.get(data.tool_call_id)
    let changed = false
    if (!part) {
      part = {
        type: 'tool',
        callId: data.tool_call_id,
        name: data.tool_name,
        state: 'streaming',
        ...(data.status === 'running' && { startedAtMs: Date.now() }),
      }
      tools.set(data.tool_call_id, part)
      message.parts.push(part)
      canvasSyncBaseline.set(part, canvasSyncOutcomeAtStart)
      changed = true
    }
    if (part.name !== data.tool_name) {
      part.name = data.tool_name
      changed = true
    }
    changed = updateSkill(part, data.skill) || changed
    changed = updateDownload(part, data) || changed
    changed = updateCommand(part, data.command) || changed
    changed = updateComparePairs(part, data.compare_pairs) || changed
    if (data.status !== 'running') {
      changed =
        resolveToolCallState(part, data.status, data.duration_ms, data) ||
        changed
    }
    return changed
  }

  function handleToolCallFrame(
    data: AgentToolCallEvent['data'],
  ): WorkEventOutcome {
    const completedReplay = isCompletedToolReplay(data)
    let changed: boolean
    if (TOOLS_THAT_KEEP_ANSWER_DRAFT.has(data.tool_name)) {
      if (!completedReplay) answerToolRunning = data.status === 'running'
      changed = dropThinkingDraft()
    } else {
      changed = dropDrafts()
    }
    changed = closeOpenText() || changed
    changed = closeOpenThinking() || changed
    changed = clearThinkingState() || changed
    changed = handleToolCallEvent(data) || changed
    if (!changed) return 'none'
    return completedReplay ? 'publish' : 'work'
  }

  function handleActiveTabEvent(data: AgentActiveTabEvent['data']): boolean {
    const targetKey = `${data.workflow_id}\u0000${data.node_locator_id ?? ''}`
    if (lastTabTargetKey === targetKey) return false
    lastTabTargetKey = targetKey
    dropThinkingDraft()
    closeOpenText()
    closeOpenThinking()
    message.thinking = false
    message.thinkingText = undefined
    message.parts.push({
      type: 'tabLink',
      workflowId: data.workflow_id,
      locatorId: data.node_locator_id,
      name: data.name,
    })
    return true
  }

  function handleExtensionChangedEvent(
    data: AgentExtensionChangedEvent['data'],
  ): void {
    dropThinkingDraft()
    closeOpenText()
    closeOpenThinking()
    message.thinking = false
    message.thinkingText = undefined
    message.parts.push({
      type: 'extensionChange',
      action: data.action,
      pack: data.pack,
      agentCreated: data.agent_created,
      restartRequired: data.restart_required,
    })
  }

  function reportUnrenderedAsk(data: AgentAskEvent['data']): void {
    reportUndeliverableAsk(
      data,
      data.kind === 'unknown' ? 'unknown-kind' : 'unrendered-kind',
    )
  }

  function handleAskEvent(data: AgentAskEvent['data']): boolean {
    const shown = message.parts.find((part) => askIdOf(part) === data.ask_id)
    if (shown) {
      if (shown.type === 'askUnavailable') reportUnrenderedAsk(data)
      return false
    }
    const part = toAskOrNoticePart(data)
    if (part.type === 'askUnavailable') reportUnrenderedAsk(data)
    if (!answerToolRunning) dropDraft()
    dropThinkingDraft()
    closeOpenText()
    closeOpenThinking()
    message.thinking = false
    message.thinkingText = undefined
    message.parts.push(part)
    return true
  }

  function roundWasRestored(toolCallId: string | undefined): boolean {
    if (!toolCallId) return false
    return message.parts.some(
      (part) => part.type === 'thinking' && part.toolCallId === toolCallId,
    )
  }

  function handleThinkingEvent(
    data: AgentThinkingEvent['data'],
  ): WorkEventOutcome {
    if (roundWasRestored(data.tool_call_id))
      return dropThinkingDraft() ? 'publish' : 'none'
    closeOpenText()
    adoptThinkingDraft()
    message.thinking = true
    ;(openThinking ?? openNewThinking()).text += data.delta
    message.thinkingText = openThinking?.text
    return 'work'
  }

  function adoptThinkingDraft(): void {
    if (!thinkingDraft) return
    thinkingDraft.text = ''
    thinkingDraft.state = 'streaming'
    openThinking = thinkingDraft
    thinkingDraft = null
  }

  function handleThinkingDraftEvent(
    data: AgentThinkingDraftEvent['data'],
  ): WorkEventOutcome {
    if (!data.text) return dropThinkingDraft() ? 'publish' : 'none'
    if (!thinkingDraft) {
      closeOpenText()
      closeOpenThinking()
      thinkingDraft = openNewThinking()
      keepAnswerDraftLast()
    }
    thinkingDraft.state = 'streaming'
    openThinking = thinkingDraft
    thinkingDraft.text = data.text
    message.thinking = true
    message.thinkingText = data.text
    return 'work'
  }

  function keepAnswerDraftLast(): void {
    if (!draft || message.parts.at(-1) === draft) return
    const answer = draft
    message.parts = [...message.parts.filter((part) => part !== answer), answer]
  }

  function dropThinkingDraft(): boolean {
    if (!thinkingDraft) return false
    const stale = thinkingDraft
    if (openThinking === stale) openThinking = null
    message.parts = message.parts.filter((part) => part !== stale)
    thinkingDraft = null
    message.thinking = false
    message.thinkingText = undefined
    return true
  }

  function handleAskResolvedEvent(
    data: AgentAskResolvedEvent['data'],
  ): boolean {
    const parts = retireAskParts(
      message.parts,
      data.ask_id,
      toAskResolution(data),
    )
    if (parts === message.parts) return false
    message.parts = parts
    return true
  }

  function handleMessageDeltaEvent(data: AgentMessageDeltaEvent['data']): void {
    dropDrafts()
    closeOpenThinking()
    message.thinking = false
    message.thinkingText = undefined
    ;(openText ?? openNewText()).text += data.delta
  }

  function closeOpenText(): boolean {
    if (!openText) return false
    openText.state = 'done'
    openText = null
    return true
  }

  function openNewText(): TextPart {
    const part: TextPart = { type: 'text', text: '', state: 'streaming' }
    message.parts.push(part)
    openText = part
    return part
  }

  function dropDraft(): boolean {
    if (!draft) return false
    const stale = draft
    message.parts = message.parts.filter((part) => part !== stale)
    draft = null
    return true
  }

  function dropDrafts(): boolean {
    const droppedAnswer = dropDraft()
    const droppedThinking = dropThinkingDraft()
    const droppedTools = dropToolDrafts()
    return droppedAnswer || droppedThinking || droppedTools
  }

  function handleToolCallDraftEvent(
    data: AgentToolCallDraftEvent['data'],
  ): WorkEventOutcome {
    if (!data.tool_call_id || !data.tool_name)
      return dropToolDrafts() ? 'publish' : 'none'
    if (toolDrafts.has(data.tool_call_id) || tools.has(data.tool_call_id))
      return 'none'
    const part: ToolPart = {
      type: 'tool',
      callId: data.tool_call_id,
      name: data.tool_name,
      state: 'streaming',
    }
    toolDrafts.set(data.tool_call_id, part)
    message.parts.push(part)
    return 'work'
  }

  function dropToolDrafts(): boolean {
    if (!toolDrafts.size) return false
    message.parts = message.parts.filter(
      (part) => part.type !== 'tool' || toolDrafts.get(part.callId) !== part,
    )
    toolDrafts.clear()
    return true
  }

  function handleMessageDraftEvent(
    data: AgentMessageDraftEvent['data'],
  ): WorkEventOutcome {
    if (!data.text) return dropDraft() ? 'publish' : 'none'
    showDraft(data.text)
    return 'work'
  }

  function showDraft(text: string): void {
    closeOpenThinking()
    message.thinking = false
    message.thinkingText = undefined
    if (!draft) {
      closeOpenText()
      draft = { type: 'text', text: '', state: 'streaming' }
      message.parts.push(draft)
    }
    draft.text = text
  }

  function closeOpenThinking(): boolean {
    if (!openThinking) return false
    openThinking.state = 'done'
    const durationMs = Date.now() - openThinkingStartedAt
    if (durationMs > 0) openThinking.durationMs = durationMs
    openThinking = null
    return true
  }

  function openNewThinking(): ThinkingPart {
    const part: ThinkingPart = {
      type: 'thinking',
      text: '',
      state: 'streaming',
    }
    message.parts.push(part)
    openThinking = part
    openThinkingStartedAt = Date.now()
    return part
  }

  let waitEpisode = initialWaitEpisode?.episode ?? 0
  let resumedWaitEpisode =
    initialWaitEpisode?.active && waitEpisode > 0 ? waitEpisode : null

  function waitEpisodeSeed(): TurnWaitEpisodeSeed {
    return {
      episode: waitEpisode,
      active: message.waitHint !== undefined || resumedWaitEpisode !== null,
    }
  }

  function sameWaitHint(
    current: TurnWaitHint | undefined,
    data: AgentTurnStatusEvent['data'],
  ): boolean {
    return (
      current !== undefined &&
      current.messageId === data.message_id &&
      current.reason === data.reason &&
      current.position === data.position &&
      current.limit === data.limit
    )
  }

  function applyTurnStatusEvent(data: AgentTurnStatusEvent['data']): boolean {
    if (data.phase === 'wait') {
      const current = message.waitHint
      if (sameWaitHint(current, data)) return false
      const episode = current?.episode ?? resumedWaitEpisode ?? ++waitEpisode
      resumedWaitEpisode = null
      message.waitHint = {
        messageId: data.message_id,
        reason: data.reason,
        position: data.position,
        ...(data.limit !== undefined && { limit: data.limit }),
        episode,
      }
      return true
    }
    resumedWaitEpisode = null
    if (message.waitHint === undefined) return false
    message.waitHint = undefined
    return true
  }

  function applyContentEvent(
    event: Extract<
      AgentWorkEvent,
      | { type: 'agent_thinking' }
      | { type: 'agent_thinking_draft' }
      | { type: 'agent_message_delta' }
      | { type: 'agent_message_draft' }
      | { type: 'agent_tool_call_draft' }
    >,
  ): WorkEventOutcome {
    switch (event.type) {
      case 'agent_thinking':
        return handleThinkingEvent(event.data)
      case 'agent_message_delta':
        handleMessageDeltaEvent(event.data)
        return 'work'
      case 'agent_message_draft':
        return handleMessageDraftEvent(event.data)
      case 'agent_thinking_draft':
        return handleThinkingDraftEvent(event.data)
      case 'agent_tool_call_draft':
        return handleToolCallDraftEvent(event.data)
    }
  }

  function applyWorkEvent(event: AgentWorkEvent): WorkEventOutcome {
    switch (event.type) {
      case 'agent_tool_call':
        return handleToolCallFrame(event.data)
      case 'agent_active_tab':
        return handleActiveTabEvent(event.data) ? 'work' : 'none'
      case 'agent_ask':
        return handleAskEvent(event.data) ? 'work' : 'none'
      case 'agent_ask_resolved':
        return handleAskResolvedEvent(event.data) ? 'work' : 'none'
      case 'agent_extension_changed':
        handleExtensionChangedEvent(event.data)
        return 'work'
      default:
        return applyContentEvent(event)
    }
  }

  function applyChatEvent(event: AgentNonTerminalEvent): boolean {
    if (event.type === 'agent_turn_status')
      return applyTurnStatusEvent(event.data)
    const toolDraftRemoved = isDraftEvent(event) ? false : dropToolDrafts()
    const outcome = applyWorkEvent(event)
    if (outcome === 'work') {
      message.waitHint = undefined
      resumedWaitEpisode = null
    }
    return toolDraftRemoved || outcome !== 'none'
  }

  function ingest(event: AgentChatEvent): void {
    if (settled) {
      if (event.type === 'agent_ask')
        reportUndeliverableAsk(event.data, 'settled-turn')
      return
    }
    if (event.type === 'agent_message_done') {
      message.creditsUsed = creditsFromChargeMicroUsd(
        event.data.usage?.charge_micro_usd,
      )
      settle()
      return
    }
    if (applyChatEvent(event)) emit(snapshotMessage(message))
  }

  function settle(): void {
    if (settled) return
    settled = true
    dropDrafts()
    closeOpenText()
    closeOpenThinking()
    settleUnresolvedToolParts()
    message.thinking = false
    message.thinkingText = undefined
    resumedWaitEpisode = null
    message.waitHint = undefined
    message.streaming = false
    emit(snapshotMessage(message))
  }

  function retireAskPart(askId: string, resolution: AskUserResolution): void {
    const parts = retireAskParts(message.parts, askId, resolution)
    if (parts === message.parts) return
    message.parts = parts
    emit(snapshotMessage(message))
  }

  return {
    ingest,
    settle,
    notifyCanvasCaughtUp,
    releaseUncorrelatedCanvasSync,
    heldCanvasCallIds,
    lateCanvasCallIds,
    awaitsCanvasConfirmation,
    hasPendingCanvasSync,
    dispose,
    retireAskPart,
    waitEpisodeSeed,
  }
}
