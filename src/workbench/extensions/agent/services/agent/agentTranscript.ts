import { findLast } from '@/utils/arrayUtil'
import type {
  AgentMessages,
  TurnId,
} from '@/workbench/extensions/agent/schemas/agentApiSchema'
import {
  toTurnId,
  zPersistedThinkingEntry,
  zPersistedToolCallSummary,
} from '@/workbench/extensions/agent/schemas/agentApiSchema'
import type { SkillReference } from '@/workbench/extensions/agent/types/skillReference'
import type { WorkflowReference } from '@/workbench/extensions/agent/types/workflowReference'
import { parseSkillReferenceText } from '@/workbench/extensions/agent/utils/skillReferenceText'
import { parseWorkflowReferences } from '@/workbench/extensions/agent/utils/workflowReferenceText'

import type {
  AssistantMessage,
  ThinkingPart,
  ToolPart,
} from './agentMessageParts'
import {
  askIdOf,
  createAssistantMessage,
  isOpenAskPart,
  toAskOrNoticePart,
} from './agentMessageParts'

type AttachmentKind = 'image' | 'video' | 'audio'

export interface UserAttachment {
  name: string
  previewUrl?: string
  mediaUrl?: string
  ref?: string
  id?: string
  kind?: AttachmentKind
}

type ParsedAttachmentRef = Pick<UserAttachment, 'id' | 'kind'> & {
  ref: string
  key: string
  displayName?: string
}

export interface NormalizedAgentTranscript {
  messages: AssistantMessage[]
  userTexts: Map<TurnId, string>
  userAttachments: Map<TurnId, UserAttachment[]>
  userWorkflowReferences: Map<TurnId, WorkflowReference[]>
  userSkillReferences: Map<TurnId, SkillReference>
  latestWorkflowId?: string
  rowIds: Set<string>
  assistantTurnIds: Set<TurnId>
  pending?: {
    messageId: TurnId
    message: AssistantMessage
  }
}

function isNamedAttachment(name: unknown): name is string {
  return typeof name === 'string' && name.trim() !== ''
}

function attachmentId(entry: object): Pick<UserAttachment, 'id'> {
  if (!('id' in entry) || typeof entry.id !== 'string' || entry.id === '')
    return {}
  return { id: entry.id }
}

function attachmentKind(entry: object): Pick<UserAttachment, 'kind'> {
  if (!('kind' in entry) || !isAttachmentKind(entry.kind)) return {}
  return { kind: entry.kind }
}

function attachmentDisplayName(
  entry: object,
): Pick<ParsedAttachmentRef, 'displayName'> {
  if (!('display_name' in entry) || !isNamedAttachment(entry.display_name))
    return {}
  return { displayName: entry.display_name }
}

function parseAttachmentRef(entry: unknown): ParsedAttachmentRef | undefined {
  if (typeof entry !== 'object' || entry === null || !('name' in entry))
    return undefined
  if (!isNamedAttachment(entry.name)) return undefined

  return {
    ref: entry.name,
    key: entry.name.trim(),
    ...attachmentId(entry),
    ...attachmentKind(entry),
    ...attachmentDisplayName(entry),
  }
}

function parseAttachmentRefs(value: unknown): ParsedAttachmentRef[] {
  if (!Array.isArray(value)) return []
  const entries: unknown[] = value
  return entries.flatMap((entry) => {
    const parsed = parseAttachmentRef(entry)
    return parsed ? [parsed] : []
  })
}

export function isAttachmentKind(value: unknown): value is AttachmentKind {
  return value === 'image' || value === 'video' || value === 'audio'
}

function parseUserAttachments(
  content: Record<string, unknown> | undefined,
): UserAttachment[] | undefined {
  const refs = parseAttachmentRefs(content?.attachment_refs)
  const resolved = new Map<string, ParsedAttachmentRef>()
  for (const entry of refs) {
    if (!resolved.has(entry.key)) resolved.set(entry.key, entry)
  }
  const rawAttachments: unknown = content?.attachments
  let postedNames: string[] | undefined
  if (Array.isArray(rawAttachments)) {
    const entries: unknown[] = rawAttachments
    postedNames = entries.filter(isNamedAttachment)
  }
  const names = postedNames ?? refs.map(({ ref }) => ref)
  return names.length > 0
    ? names.map((ref) => {
        const match = resolved.get(ref.trim())
        return {
          name: match?.displayName ?? ref,
          ref,
          ...(match?.id ? { id: match.id } : {}),
          ...(match?.kind ? { kind: match.kind } : {}),
        }
      })
    : undefined
}

function parseUserWorkflowReferences(
  text: string,
  rawReferences: unknown,
): { text: string; references: WorkflowReference[] } | undefined {
  if (!Array.isArray(rawReferences)) return undefined
  const references = (rawReferences as unknown[]).flatMap((value) => {
    if (
      typeof value !== 'object' ||
      value === null ||
      !('workflow_id' in value) ||
      !('name' in value)
    )
      return []
    const { workflow_id: id, name } = value
    return typeof id === 'string' && typeof name === 'string'
      ? [
          {
            id,
            name,
            ...('unavailable' in value && value.unavailable === true
              ? { unavailable: true }
              : {}),
          },
        ]
      : []
  })
  return references.length > 0
    ? parseWorkflowReferences(text, references)
    : undefined
}

function toolCallPartState(
  status: unknown,
  isLive: boolean,
): ToolPart['state'] {
  const inProgress = status === 'pending' || status === 'running'
  return inProgress && isLive ? 'streaming' : 'done'
}

function toolCallOk(
  status: unknown,
  state: ToolPart['state'],
): boolean | undefined {
  if (state === 'streaming') return undefined
  return status === 'success' || status === 'ok'
}

interface ParsedToolCall {
  part: ToolPart
  unclampedStatus: unknown
}

function isLiveEntryMissingToolCallId(
  isLive: boolean,
  toolCallId: string | null | undefined,
): boolean {
  return isLive && !toolCallId
}

function parseDurationMs(
  rawDuration: number | null | undefined,
): number | undefined {
  return typeof rawDuration === 'number' &&
    Number.isFinite(rawDuration) &&
    rawDuration >= 0
    ? rawDuration
    : undefined
}

function toolPartOptionalFields(
  ok: boolean | undefined,
  skill: string | null | undefined,
  durationMs: number | undefined,
): Pick<Partial<ToolPart>, 'ok' | 'skill' | 'durationMs'> {
  return {
    ...(ok !== undefined ? { ok } : {}),
    ...(skill ? { skill } : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
  }
}

function parseToolCallEntry(
  entry: unknown,
  isLive: boolean,
): ParsedToolCall | undefined {
  const parsed = zPersistedToolCallSummary
    .pick({
      id: true,
      tool_call_id: true,
      tool_name: true,
      status: true,
      duration_ms: true,
      skill: true,
      compare_pairs: true,
    })
    .safeParse(entry)
  if (!parsed.success) return undefined
  const {
    id,
    tool_call_id: toolCallId,
    tool_name: toolName,
    status,
    skill,
    duration_ms: rawDuration,
    compare_pairs: comparePairs,
  } = parsed.data
  if (isLiveEntryMissingToolCallId(isLive, toolCallId)) return undefined
  const state = toolCallPartState(status, isLive)
  const ok = toolCallOk(status, state)
  const durationMs = parseDurationMs(rawDuration)
  return {
    unclampedStatus: status,
    part: {
      type: 'tool',
      callId: toolCallId || id,
      name: toolName,
      state,
      ...toolPartOptionalFields(ok, skill, durationMs),
      ...(comparePairs ? { comparePairs } : {}),
    },
  }
}

function parseToolCalls(
  content: Record<string, unknown> | undefined,
  isLive: boolean,
): ParsedToolCall[] | undefined {
  const raw = content?.tool_calls
  if (!Array.isArray(raw)) return undefined
  const parsedByCallId = new Map<string, ParsedToolCall>()
  for (const entry of raw as unknown[]) {
    const parsed = parseToolCallEntry(entry, isLive)
    if (parsed) parsedByCallId.set(parsed.part.callId, parsed)
  }
  return parsedByCallId.size > 0 ? [...parsedByCallId.values()] : undefined
}

function restoredThinkingPart(entry: unknown): ThinkingPart | undefined {
  const parsed = zPersistedThinkingEntry.safeParse(entry)
  if (!parsed.success || !parsed.data.text.trim()) return undefined
  const part: ThinkingPart = {
    type: 'thinking',
    text: parsed.data.text,
    state: 'done',
  }
  if (parsed.data.truncated) part.truncated = true
  if (parsed.data.tool_call_id) part.toolCallId = parsed.data.tool_call_id
  return part
}

function insertThinking(
  parts: AssistantMessage['parts'],
  content: Record<string, unknown> | undefined,
): AssistantMessage['parts'] {
  const raw = content?.thinking
  if (!Array.isArray(raw)) return parts
  const next = [...parts]
  let unplaced: ThinkingPart[] = []
  for (const entry of raw as unknown[]) {
    const part = restoredThinkingPart(entry)
    if (!part) continue
    unplaced.push(part)
    const anchor = part.toolCallId
    const index = anchor
      ? next.findIndex(
          (existing) => existing.type === 'tool' && existing.callId === anchor,
        )
      : -1
    if (index === -1) continue
    next.splice(index, 0, ...unplaced)
    unplaced = []
  }
  return [...next, ...unplaced]
}

function isTerminalStatus(status: unknown): boolean {
  return status !== 'pending' && status !== 'running'
}

const toolCallStatusByMessage = new WeakMap<
  AssistantMessage,
  Map<string, unknown>
>()

function appendAssistantContent(
  message: AssistantMessage,
  row: AgentMessages[number],
  text: string,
  isLive: boolean,
): void {
  const toolCalls = parseToolCalls(row.content, isLive)
  if (toolCalls) {
    let statusByCallId = toolCallStatusByMessage.get(message)
    if (!statusByCallId) {
      statusByCallId = new Map()
      toolCallStatusByMessage.set(message, statusByCallId)
    }
    let parts = message.parts
    const appended: ToolPart[] = []
    for (const { part, unclampedStatus: status } of toolCalls) {
      const existingIndex = parts.findIndex(
        (existing) =>
          existing.type === 'tool' && existing.callId === part.callId,
      )
      if (existingIndex === -1) {
        appended.push(part)
        statusByCallId.set(part.callId, status)
        continue
      }
      const existingStatus = statusByCallId.get(part.callId)
      if (!isTerminalStatus(existingStatus) && isTerminalStatus(status)) {
        parts = parts.map((existing, index) =>
          index === existingIndex ? part : existing,
        )
        statusByCallId.set(part.callId, status)
      }
    }
    message.parts = appended.length > 0 ? [...parts, ...appended] : parts
  }
  message.parts = insertThinking(message.parts, row.content)
  if (text)
    message.parts = [...message.parts, { type: 'text', text, state: 'done' }]
}

function applyAssistantRow(
  row: AgentMessages[number],
  message: AssistantMessage,
  text: string,
): NormalizedAgentTranscript['pending'] {
  const isLive = row.status === 'streaming'
  message.streaming = isLive
  if (row.workflow_id) message.workflowId = row.workflow_id
  appendAssistantContent(message, row, text, isLive)

  if (!isLive) return undefined

  if (row.pending_ask) message.parts.push(toAskOrNoticePart(row.pending_ask))
  return { messageId: toTurnId(row.id), message }
}

interface UserRowUpdate {
  text: string
  attachments?: UserAttachment[]
  workflowReferences?: WorkflowReference[]
  skillReference?: SkillReference
  workflowId?: string
}

function applyUserRow(row: AgentMessages[number], text: string): UserRowUpdate {
  const referenceUpdate = parseUserWorkflowReferences(
    text,
    row.content?.workflow_references,
  )
  const prompt = parseSkillReferenceText(
    referenceUpdate?.text ?? text,
    referenceUpdate?.references,
  )
  return {
    text: prompt.text,
    attachments: parseUserAttachments(row.content),
    workflowReferences: referenceUpdate ? prompt.workflowReferences : undefined,
    skillReference: prompt.skillReference,
    workflowId: row.workflow_id || undefined,
  }
}

function recordTurnOrder(
  turnId: TurnId,
  seenTurns: Set<TurnId>,
  turnOrder: TurnId[],
): void {
  if (seenTurns.has(turnId)) return
  seenTurns.add(turnId)
  turnOrder.push(turnId)
}

function recordUserRow(
  row: AgentMessages[number],
  turnId: TurnId,
  text: string,
  userTexts: Map<TurnId, string>,
  userAttachments: Map<TurnId, UserAttachment[]>,
  userWorkflowReferences: Map<TurnId, WorkflowReference[]>,
  userSkillReferences: Map<TurnId, SkillReference>,
): string | undefined {
  const update = applyUserRow(row, text)
  userTexts.set(turnId, update.text)
  if (update.attachments) userAttachments.set(turnId, update.attachments)
  if (update.workflowReferences)
    userWorkflowReferences.set(turnId, update.workflowReferences)
  if (update.skillReference)
    userSkillReferences.set(turnId, update.skillReference)
  else userSkillReferences.delete(turnId)
  return update.workflowId
}

function recordAssistantRow(
  row: AgentMessages[number],
  turnId: TurnId,
  text: string,
  assistants: Map<TurnId, AssistantMessage>,
): NormalizedAgentTranscript['pending'] {
  const message = assistants.get(turnId) ?? createAssistantMessage(turnId)
  const rowPending = applyAssistantRow(row, message, text)
  assistants.set(turnId, message)
  return rowPending
}

function keepAuthoritativeAsk(
  message: AssistantMessage,
  row: AgentMessages[number],
): void {
  const previousAsk = findLast(message.parts, isOpenAskPart)
  const previousAskId = previousAsk ? askIdOf(previousAsk) : undefined
  const authoritativeAskId =
    row.status === 'streaming'
      ? (row.pending_ask?.ask_id ?? previousAskId)
      : undefined
  let keptAuthoritativeAsk = false
  message.parts = [...message.parts]
    .reverse()
    .filter((part) => {
      if (!isOpenAskPart(part)) return true
      const askId = askIdOf(part)
      if (
        askId === undefined ||
        askId !== authoritativeAskId ||
        keptAuthoritativeAsk
      )
        return false
      keptAuthoritativeAsk = true
      return true
    })
    .reverse()
}

export function settleLiveMessage(message: AssistantMessage): void {
  message.streaming = false
  message.waitHint = undefined
  message.parts = message.parts.filter((part) => !isOpenAskPart(part))
  for (const part of message.parts) {
    if (part.type !== 'tool' || part.state !== 'streaming') continue
    part.state = 'done'
    part.ok ??= false
  }
}

function liveTranscriptTurn(
  pendingByTurn: Map<TurnId, NormalizedAgentTranscript['pending']>,
  assistants: Map<TurnId, AssistantMessage>,
): NormalizedAgentTranscript['pending'] {
  const liveTurn = [...assistants.keys()].at(-1)
  return liveTurn === undefined ? undefined : pendingByTurn.get(liveTurn)
}

function recordTranscriptRow(
  row: AgentMessages[number],
  state: {
    turnOrder: TurnId[]
    seenTurns: Set<TurnId>
    rowIds: Set<string>
    userTexts: Map<TurnId, string>
    userAttachments: Map<TurnId, UserAttachment[]>
    userWorkflowReferences: Map<TurnId, WorkflowReference[]>
    userSkillReferences: Map<TurnId, SkillReference>
    assistants: Map<TurnId, AssistantMessage>
    pendingByTurn: Map<TurnId, NormalizedAgentTranscript['pending']>
  },
): string | undefined {
  const turnId = row.turn_id as TurnId
  state.rowIds.add(row.id)
  recordTurnOrder(turnId, state.seenTurns, state.turnOrder)
  const text = typeof row.content?.text === 'string' ? row.content.text : ''
  if (row.role === 'user')
    return recordUserRow(
      row,
      turnId,
      text,
      state.userTexts,
      state.userAttachments,
      state.userWorkflowReferences,
      state.userSkillReferences,
    )
  if (row.role !== 'assistant') return undefined
  const pending = recordAssistantRow(row, turnId, text, state.assistants)
  const message = state.assistants.get(turnId)
  if (message) keepAuthoritativeAsk(message, row)
  state.pendingByTurn.set(turnId, pending)
  return row.workflow_id ?? undefined
}

export function normalizeAgentTranscript(
  history: AgentMessages,
): NormalizedAgentTranscript {
  let latestWorkflowId: string | undefined

  const state = {
    turnOrder: [] as TurnId[],
    seenTurns: new Set<TurnId>(),
    rowIds: new Set<string>(),
    userTexts: new Map<TurnId, string>(),
    userAttachments: new Map<TurnId, UserAttachment[]>(),
    userWorkflowReferences: new Map<TurnId, WorkflowReference[]>(),
    userSkillReferences: new Map<TurnId, SkillReference>(),
    assistants: new Map<TurnId, AssistantMessage>(),
    pendingByTurn: new Map<TurnId, NormalizedAgentTranscript['pending']>(),
  }

  for (const row of [...history].sort((a, b) => a.seq - b.seq)) {
    const workflowId = recordTranscriptRow(row, state)
    if (workflowId) latestWorkflowId = workflowId
  }

  const live = liveTranscriptTurn(state.pendingByTurn, state.assistants)
  const messages = state.turnOrder.map((turnId) => {
    const message =
      state.assistants.get(turnId) ?? createAssistantMessage(turnId)
    if (message === live?.message) message.streaming = true
    else settleLiveMessage(message)
    return message
  })

  return {
    messages,
    userTexts: state.userTexts,
    userAttachments: state.userAttachments,
    userWorkflowReferences: state.userWorkflowReferences,
    userSkillReferences: state.userSkillReferences,
    latestWorkflowId,
    rowIds: state.rowIds,
    assistantTurnIds: new Set(state.assistants.keys()),
    pending: live,
  }
}
