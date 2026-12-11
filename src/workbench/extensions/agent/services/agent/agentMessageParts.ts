import type {
  AgentAskConflict,
  AgentAskOption,
  AgentExtensionChangedData
} from '@comfyorg/ingest-types'
import {
  zAgentDeleteApprovalContext,
  zAgentPausedContext,
  zAgentRunApprovalContext
} from '@comfyorg/ingest-types/zod'
import { isEqual, uniqBy } from 'es-toolkit'
import { microUsdToCredits } from '@comfyorg/shared-frontend-utils/creditsUtil'

import type {
  AgentMessages,
  RenderedAskKind,
  TurnId
} from '@/workbench/extensions/agent/schemas/agentApiSchema'
import type { ComparePair } from '@/workbench/extensions/agent/types/comparePair'
import { RENDERED_ASK_KINDS } from '@/workbench/extensions/agent/schemas/agentApiSchema'

export type PartState = 'streaming' | 'done'

export interface TextPart {
  type: 'text'
  text: string
  state: PartState
}

export interface ToolPart {
  type: 'tool'
  callId: string
  name: string
  skill?: string
  /** The model file a bash `comfy model download` call fetches, named live. */
  download?: string
  /** Bytes of that download received so far, while the call runs. */
  downloadBytes?: number
  /** The download's full size, once the server has said it. */
  downloadTotalBytes?: number
  state: PartState
  ok?: boolean
  runApprovalBlocked?: boolean
  durationMs?: number
  comparePairs?: ComparePair[]
  /** Client clock (Date.now()) when this call was first seen running; absent on parts rebuilt from history or first seen finished. */
  startedAtMs?: number
  /** Whether a successful canvas write was observed on the bound canvas. */
  canvasConfirmed?: boolean
}

export function isUnconfirmedCanvasWrite(
  part: Pick<ToolPart, 'ok' | 'canvasConfirmed'>
): boolean {
  return part.ok !== false && part.canvasConfirmed === false
}

export interface ThinkingPart {
  type: 'thinking'
  text: string
  state: PartState
  durationMs?: number
  /** The stored reasoning stops being whole here. */
  truncated?: boolean
  /** Stored round's first tool-call id; set only on restored thinking. */
  toolCallId?: string
}

export interface NoticePart {
  type: 'notice'
  level: 'info' | 'warning' | 'error'
  text: string
  /**
   * Seconds the server asked the client to wait before retrying (parsed from
   * a `Retry-After` response header), e.g. on `funds_unavailable` admission
   * denials. Presentation-only - the caller decides whether/how to honour it
   * (countdown, disabled input, auto-retry); never implies a scheduled retry
   * on its own.
   */
  retryAfterSeconds?: number
}

export interface AskUnavailablePart {
  type: 'askUnavailable'
  askId: string
}

export interface TabLinkPart {
  type: 'tabLink'
  workflowId: string
  locatorId?: string
  name?: string
}

export interface ExtensionChangePart {
  type: 'extensionChange'
  action: AgentExtensionChangedData['action']
  pack: string
  agentCreated: boolean
  restartRequired: boolean
}

interface AskDeadline {
  /**
   * When the server stops waiting for the answer (epoch ms), from the ask's
   * `expires_at`. Absent when the server sets no per-ask wait (cloud asks).
   */
  expiresAtMs?: number
}

export interface RunApprovalPart extends AskDeadline {
  type: 'runApproval'
  askId: string
  workflowId?: string
  workflowName?: string
  dismissed?: boolean
}

export type AskUserResolution =
  | { status: 'answered'; selected: string[]; otherText?: string }
  | { status: 'closed' | 'unconfirmed' | 'retired' }

const UNANSWERED_SCORE: Record<
  Exclude<AskUserResolution['status'], 'answered'>,
  number
> = { retired: 0, unconfirmed: 1, closed: 2 }

function resolutionScore(resolution: AskUserResolution): number {
  if (resolution.status !== 'answered')
    return UNANSWERED_SCORE[resolution.status]
  return resolution.selected.length > 0 || resolution.otherText !== undefined
    ? 3
    : 2
}

export function settleResolution(
  shown: AskUserResolution | undefined,
  next: AskUserResolution
): AskUserResolution {
  return shown === undefined || resolutionScore(next) > resolutionScore(shown)
    ? next
    : shown
}

export function toAskResolution({
  status,
  selected,
  other_text: otherText
}: Pick<
  AgentAskConflict,
  'status' | 'selected' | 'other_text'
>): AskUserResolution {
  if (status === undefined) return { status: 'retired' }
  if (status !== 'answered') return { status: 'closed' }
  return otherText
    ? { status: 'answered', selected: selected ?? [], otherText }
    : { status: 'answered', selected: selected ?? [] }
}

export interface AskUserPart extends AskDeadline {
  type: 'askUser'
  askId: string
  prompt: string
  options: AgentAskOption[]
  minSelections: number
  maxSelections: number
  allowOther: boolean
  resolution?: AskUserResolution
  dismissed?: boolean
}

interface DeleteTarget {
  id: string
  name?: string
}

/** The agent asking before it deletes nodes the user added. */
export interface DeleteApprovalPart extends AskDeadline {
  type: 'deleteApproval'
  askId: string
  prompt: string
  nodes: DeleteTarget[]
  hiddenNodeCount: number
  resolution?: AskUserResolution
  dismissed?: boolean
}

export const NO_FUNDS_PAUSE_REASON = 'no_funds'

export interface PausedPart extends AskDeadline {
  type: 'paused'
  askId: string
  prompt: string
  message: string
  reason: string
  recheckAfterSeconds: number
}

export type AskPart =
  | RunApprovalPart
  | AskUserPart
  | DeleteApprovalPart
  | PausedPart

function isAskPart(part: MessagePart): part is AskPart {
  return (
    part.type === 'runApproval' ||
    part.type === 'askUser' ||
    part.type === 'deleteApproval' ||
    part.type === 'paused'
  )
}

export function isPendingAskPart(part: MessagePart): part is AskPart {
  if (!isAskPart(part)) return false
  if (part.type === 'paused') return true
  if (part.dismissed) return false
  return part.type === 'runApproval' || part.resolution === undefined
}

export function isOpenAskPart(part: MessagePart): boolean {
  return isPendingAskPart(part) || part.type === 'askUnavailable'
}

export function hidesTurnWait(part: MessagePart): boolean {
  if (isOpenAskPart(part)) return true
  if (!isAskPart(part) || part.type === 'paused' || part.dismissed !== true)
    return false
  return part.type === 'runApproval' || part.resolution === undefined
}

/** A part that tells the user, inline in the transcript, that credits ran out. */
export function isCreditsStopPart(part: MessagePart): boolean {
  return (
    part.type === 'paywall' ||
    (part.type === 'paused' && part.reason === NO_FUNDS_PAUSE_REASON)
  )
}

export function askIdOf(part: MessagePart): string | undefined {
  return 'askId' in part ? part.askId : undefined
}

const ASK_KIND_BY_PART_TYPE: Record<AskPart['type'], RenderedAskKind> = {
  runApproval: 'run_approval',
  askUser: 'ask_user',
  deleteApproval: 'delete_approval',
  paused: 'paused'
}

/** The wire kind of the ask card with this id, if one is among the parts. */
export function askKindOf(
  parts: readonly MessagePart[],
  askId: string
): RenderedAskKind | undefined {
  const part = parts.find(
    (candidate): candidate is AskPart =>
      isAskPart(candidate) && candidate.askId === askId
  )
  return part && ASK_KIND_BY_PART_TYPE[part.type]
}

export function askMinSelectionsOf(
  parts: readonly MessagePart[],
  askId: string
): number | undefined {
  const part = parts.find(
    (candidate): candidate is AskPart =>
      isAskPart(candidate) && candidate.askId === askId
  )
  if (!part) return undefined
  return part.type === 'askUser' ? part.minSelections : 1
}

export function retireAskParts(
  parts: MessagePart[],
  askId: string,
  resolution: AskUserResolution
): MessagePart[] {
  const next = parts.flatMap((part): MessagePart[] => {
    if (askIdOf(part) !== askId) return [part]
    if (part.type === 'paused')
      return resolution.status === 'unconfirmed' ? [part] : []
    if (part.type === 'runApproval') return part.dismissed ? [part] : []
    if (!isAskPart(part)) return []
    const settled = settleResolution(part.resolution, resolution)
    return [
      settled === part.resolution ? part : { ...part, resolution: settled }
    ]
  })
  return next.length === parts.length &&
    next.every((part, index) => part === parts[index])
    ? parts
    : next
}

export function isDismissibleAskPart(
  part: MessagePart,
  answering: ReadonlySet<string>
): part is AskPart {
  return (
    isPendingAskPart(part) &&
    part.type !== 'paused' &&
    !answering.has(part.askId)
  )
}

export interface AskMark {
  askIds: readonly string[]
  dismissed: boolean
}

export function markAskParts(
  parts: MessagePart[],
  { askIds, dismissed }: AskMark
): MessagePart[] {
  const marks = (part: MessagePart): part is Exclude<AskPart, PausedPart> =>
    isAskPart(part) &&
    part.type !== 'paused' &&
    askIds.includes(part.askId) &&
    (part.dismissed ?? false) !== dismissed
  if (!parts.some(marks)) return parts
  return parts.map((part) => (marks(part) ? { ...part, dismissed } : part))
}

export function retireKnownAskParts(
  parts: MessagePart[],
  resolutions: ReadonlyMap<string, AskUserResolution>
): MessagePart[] {
  if (resolutions.size === 0) return parts
  const next = parts.flatMap((part): MessagePart[] => {
    const askId = askIdOf(part)
    if (askId === undefined) return [part]
    const resolution = resolutions.get(askId)
    return resolution === undefined
      ? [part]
      : retireAskParts([part], askId, resolution)
  })
  return next.length === parts.length &&
    next.every((part, index) => part === parts[index])
    ? parts
    : next
}

type PendingAsk = NonNullable<AgentMessages[number]['pending_ask']>

type AskInput = Omit<PendingAsk, 'message_id'>

const ASK_LIMITS = {
  options: 50,
  prompt: 2000,
  label: 200,
  description: 500
} as const

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}\u2026` : text
}

function toAskUserOptions(options: AgentAskOption[]): AgentAskOption[] {
  return uniqBy(options, ({ id }) => id)
    .slice(0, ASK_LIMITS.options)
    .map(({ id, label, description }) => ({
      id,
      label: clip(label, ASK_LIMITS.label),
      description:
        clip(description?.trim() ?? '', ASK_LIMITS.description) || undefined
    }))
}

export function choosableCount({
  options,
  allowOther
}: Pick<AskUserPart, 'options' | 'allowOther'>): number {
  return options.length + (allowOther ? 1 : 0)
}

function toAskUserPart(ask: AskInput): AskUserPart | undefined {
  const options = toAskUserOptions(ask.options)
  const choosable = choosableCount({ options, allowOther: ask.allow_other })
  const maxSelections = Math.min(ask.max_selections, choosable)
  if (maxSelections < 1 || ask.min_selections > maxSelections) return undefined
  return {
    type: 'askUser',
    askId: ask.ask_id,
    prompt: clip(ask.prompt, ASK_LIMITS.prompt),
    options,
    minSelections: Math.max(0, ask.min_selections),
    maxSelections,
    allowOther: ask.allow_other
  }
}

function toDeleteTargets(
  context: AskInput['context']
): Pick<DeleteApprovalPart, 'nodes' | 'hiddenNodeCount'> | undefined {
  const parsed = zAgentDeleteApprovalContext.safeParse(context)
  if (!parsed.success) return undefined
  const { nodes, hidden_node_count: hiddenNodeCount = 0 } = parsed.data
  if (nodes.some(({ id }) => id.trim() === '')) return undefined
  return {
    nodes: uniqBy(nodes, ({ id }) => id).map(({ id, title, type }) => {
      const name = title?.trim() || type?.trim()
      return { id, name: name ? clip(name, ASK_LIMITS.label) : undefined }
    }),
    hiddenNodeCount
  }
}

function toDeleteApprovalPart(ask: AskInput): DeleteApprovalPart | undefined {
  const offersDeleteOrKeep =
    isEqual(ask.options.map(({ id }) => id).sort(), ['delete', 'keep']) &&
    ask.min_selections === 1 &&
    ask.max_selections === 1 &&
    !ask.allow_other
  const targets = toDeleteTargets(ask.context)
  if (!offersDeleteOrKeep || !targets) return undefined
  return {
    type: 'deleteApproval',
    askId: ask.ask_id,
    prompt: clip(ask.prompt, ASK_LIMITS.prompt),
    ...targets
  }
}

function toPausedPart(ask: AskInput): PausedPart | undefined {
  const context = zAgentPausedContext.safeParse(ask.context).data
  if (!context) return undefined
  const offersResume =
    isEqual(
      ask.options.map(({ id }) => id),
      ['resume']
    ) &&
    ask.min_selections <= 1 &&
    ask.max_selections === 1 &&
    !ask.allow_other
  if (!offersResume) return undefined
  return {
    type: 'paused',
    askId: ask.ask_id,
    prompt: clip(ask.prompt, ASK_LIMITS.prompt),
    message: clip(context.message, ASK_LIMITS.prompt),
    reason: context.reason,
    recheckAfterSeconds: Math.max(0, context.recheck_after_seconds)
  }
}

const ASK_PART_BUILDERS: Record<
  RenderedAskKind,
  (ask: AskInput) => AskPart | undefined
> = {
  run_approval: (ask) => {
    const context = zAgentRunApprovalContext.safeParse(ask.context).data
    return {
      type: 'runApproval',
      askId: ask.ask_id,
      workflowId: context?.workflow_id || undefined,
      workflowName: context?.workflow_name || undefined
    }
  },
  ask_user: toAskUserPart,
  delete_approval: toDeleteApprovalPart,
  paused: toPausedPart
}

function isRenderedAskKind(kind: AskInput['kind']): kind is RenderedAskKind {
  return RENDERED_ASK_KINDS.some((rendered) => rendered === kind)
}

function expiresAtMsOf(ask: AskInput): number | undefined {
  if (ask.expires_at === undefined) return undefined
  const expiresAtMs = Date.parse(ask.expires_at)
  return Number.isFinite(expiresAtMs) ? expiresAtMs : undefined
}

export function toAskPart(ask: AskInput): AskPart | undefined {
  const part = isRenderedAskKind(ask.kind)
    ? ASK_PART_BUILDERS[ask.kind](ask)
    : undefined
  const expiresAtMs = expiresAtMsOf(ask)
  return part && expiresAtMs !== undefined ? { ...part, expiresAtMs } : part
}

/** The server's answer deadline for the ask with this id, if one is among the parts. */
export function askExpiresAtMsOf(
  parts: readonly MessagePart[],
  askId: string
): number | undefined {
  const part = parts.find(
    (candidate): candidate is AskPart =>
      isAskPart(candidate) && candidate.askId === askId
  )
  return part?.expiresAtMs
}

export function toAskOrNoticePart(ask: AskInput): AskPart | AskUnavailablePart {
  return toAskPart(ask) ?? { type: 'askUnavailable', askId: ask.ask_id }
}

export interface PaywallPart {
  type: 'paywall'
  message?: string
}

export type ActivityPart = ThinkingPart | ToolPart

export type MessagePart =
  | TextPart
  | ThinkingPart
  | ToolPart
  | NoticePart
  | AskUnavailablePart
  | TabLinkPart
  | ExtensionChangePart
  | RunApprovalPart
  | AskUserPart
  | DeleteApprovalPart
  | PausedPart
  | PaywallPart

export interface TurnWaitHint {
  messageId?: string
  reason: string
  position: number
  limit?: number
  episode: number
}

export interface AssistantMessage {
  id: TurnId
  role: 'assistant'
  parts: MessagePart[]
  streaming: boolean
  thinking: boolean
  thinkingText?: string
  waitHint?: TurnWaitHint
  creditsUsed?: number
  /** The turn's workflow, as recorded on the server's history row. */
  workflowId?: string
}

export function creditsFromChargeMicroUsd(
  chargeMicroUsd: unknown
): number | undefined {
  if (
    typeof chargeMicroUsd !== 'number' ||
    !Number.isFinite(chargeMicroUsd) ||
    chargeMicroUsd <= 0
  )
    return undefined
  return microUsdToCredits(chargeMicroUsd)
}

export function createAssistantMessage(id: TurnId): AssistantMessage {
  return {
    id,
    role: 'assistant',
    parts: [],
    streaming: true,
    thinking: false
  }
}

export function snapshotMessage(message: AssistantMessage): AssistantMessage {
  return {
    ...message,
    parts: message.parts.map((part) => ({ ...part })),
    ...(message.waitHint !== undefined && {
      waitHint: { ...message.waitHint }
    })
  }
}
