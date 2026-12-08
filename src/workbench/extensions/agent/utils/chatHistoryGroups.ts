import type { ResolvedTabPrimaryStatus } from '@/components/topbar/workflowTabStatus'
import { resolvePrimaryTabStatus } from '@/components/topbar/workflowTabStatus'
import type { WorkflowExecutionStatus } from '@/stores/executionStore'
import type { ChatSession } from '@/workbench/extensions/agent/stores/agent/agentChatHistoryStore'

export const RECENT_HISTORY_LIMIT = 5
export const UNASSIGNED_WORKFLOW_GROUP_KEY = '__unassigned__'

export interface ChatHistoryItem {
  session: ChatSession
  workflowName: string
  isCurrent: boolean
  status?: ResolvedTabPrimaryStatus
}

export interface WorkflowHistoryGroup {
  key: string
  workflowId?: string
  workflowName: string
  isOpen: boolean
  isCurrent: boolean
  items: ChatHistoryItem[]
}

export interface HistoryGroups {
  recent: ChatHistoryItem[]
  workflows: WorkflowHistoryGroup[]
}

export const EMPTY_HISTORY_GROUPS: HistoryGroups = {
  recent: [],
  workflows: []
}

export interface HistoryWorkflowMeta {
  name?: string
  isOpen: boolean
}

export interface HistoryTabStatusInput {
  awaitingApproval: boolean
  agentWorking: boolean
  agentReplied: boolean
  editWaiting: boolean
  workflowStatus?: WorkflowExecutionStatus
}

interface LiveThreadTurnState {
  awaitingApproval: boolean
}

export interface ResolveHistoryStatusesOptions {
  sessions: readonly ChatSession[]
  activeSessionId: string | null
  tabStatusesByWorkflowId: ReadonlyMap<string, HistoryTabStatusInput>
  rememberedChatByWorkflowId: ReadonlyMap<string, string>
  liveTurnsBySessionId: ReadonlyMap<string, LiveThreadTurnState>
}

export interface BuildHistoryGroupsOptions {
  sessions: readonly ChatSession[]
  activeSessionId: string | null
  currentWorkflowId: string | null
  workflowsById: ReadonlyMap<string, HistoryWorkflowMeta>
  statusBySessionId?: ReadonlyMap<string, ResolvedTabPrimaryStatus>
  fallbackWorkflowName: string
}

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
const WEEK_MS = 7 * DAY_MS
const MONTH_MS = 30 * DAY_MS
const YEAR_MS = 365 * DAY_MS

function sortByRecency(sessions: readonly ChatSession[]): ChatSession[] {
  return [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)
}

function groupRank(group: WorkflowHistoryGroup): number {
  if (group.isCurrent) return 0
  if (group.isOpen) return 1
  return 2
}

function toHistoryWorkflowStatus(
  status: WorkflowExecutionStatus | undefined
): 'failed' | 'running' | undefined {
  return status === 'failed' || status === 'running' ? status : undefined
}

export function resolveHistoryStatuses({
  sessions,
  activeSessionId,
  tabStatusesByWorkflowId,
  rememberedChatByWorkflowId,
  liveTurnsBySessionId
}: ResolveHistoryStatusesOptions): Map<string, ResolvedTabPrimaryStatus> {
  const ordered = sortByRecency(sessions)
  const sessionsByWorkflowId = new Map<string, ChatSession[]>()
  for (const session of ordered) {
    if (session.workflowId === undefined) continue
    const list = sessionsByWorkflowId.get(session.workflowId)
    if (list) list.push(session)
    else sessionsByWorkflowId.set(session.workflowId, [session])
  }

  const tabOwnerByWorkflowId = new Map<string, string>()
  const workflowsWithLiveTurns = new Set<string>()
  for (const [workflowId, workflowSessions] of sessionsByWorkflowId) {
    if (workflowSessions.some(({ id }) => liveTurnsBySessionId.has(id)))
      workflowsWithLiveTurns.add(workflowId)
    if (!tabStatusesByWorkflowId.has(workflowId)) continue
    const activeInWorkflow =
      activeSessionId !== null &&
      workflowSessions.some(({ id }) => id === activeSessionId)
        ? activeSessionId
        : undefined
    const remembered = rememberedChatByWorkflowId.get(workflowId)
    const rememberedInWorkflow =
      remembered !== undefined &&
      workflowSessions.some(({ id }) => id === remembered)
        ? remembered
        : undefined
    const owner =
      activeInWorkflow ?? rememberedInWorkflow ?? workflowSessions[0].id
    tabOwnerByWorkflowId.set(workflowId, owner)
  }

  const statuses = new Map<string, ResolvedTabPrimaryStatus>()
  for (const session of ordered) {
    const live = liveTurnsBySessionId.get(session.id)
    const workflowId = session.workflowId
    const tabSignals =
      workflowId !== undefined
        ? tabStatusesByWorkflowId.get(workflowId)
        : undefined
    const isTabOwner =
      workflowId !== undefined &&
      tabOwnerByWorkflowId.get(workflowId) === session.id
    if (live === undefined && (!isTabOwner || tabSignals === undefined))
      continue
    const hasLiveTurnInWorkflow =
      workflowId !== undefined && workflowsWithLiveTurns.has(workflowId)
    const resolved = resolvePrimaryTabStatus({
      awaitingApproval:
        (live?.awaitingApproval ?? false) ||
        (isTabOwner &&
          !hasLiveTurnInWorkflow &&
          (tabSignals?.awaitingApproval ?? false)),
      agentWorking:
        live !== undefined ||
        (isTabOwner &&
          !hasLiveTurnInWorkflow &&
          (tabSignals?.agentWorking ?? false)),
      agentReplied: isTabOwner && (tabSignals?.agentReplied ?? false),
      editWaiting: isTabOwner && (tabSignals?.editWaiting ?? false),
      workflowStatus: isTabOwner
        ? toHistoryWorkflowStatus(tabSignals?.workflowStatus)
        : undefined
    })
    if (resolved !== undefined) statuses.set(session.id, resolved)
  }

  return statuses
}

export function buildHistoryGroups({
  sessions,
  activeSessionId,
  currentWorkflowId,
  workflowsById,
  statusBySessionId,
  fallbackWorkflowName
}: BuildHistoryGroupsOptions): HistoryGroups {
  if (sessions.length === 0) return { recent: [], workflows: [] }

  const ordered = sortByRecency(sessions)
  const itemsBySessionId = new Map<string, ChatHistoryItem>()
  const groupsByKey = new Map<string, WorkflowHistoryGroup>()

  for (const session of ordered) {
    const workflowId = session.workflowId
    const meta =
      workflowId !== undefined ? workflowsById.get(workflowId) : undefined
    const resolvedName = meta?.name?.trim()
    const isOpen = meta?.isOpen ?? false
    const hasDedicatedGroup =
      workflowId !== undefined &&
      (isOpen || (resolvedName !== undefined && resolvedName.length > 0))
    const groupKey = hasDedicatedGroup
      ? workflowId
      : UNASSIGNED_WORKFLOW_GROUP_KEY
    const workflowName = resolvedName || fallbackWorkflowName
    const item: ChatHistoryItem = {
      session,
      workflowName,
      isCurrent: session.id === activeSessionId,
      status: statusBySessionId?.get(session.id)
    }
    itemsBySessionId.set(session.id, item)

    const existing = groupsByKey.get(groupKey)
    if (existing) {
      existing.items.push(item)
    } else {
      groupsByKey.set(groupKey, {
        key: groupKey,
        workflowId: hasDedicatedGroup ? workflowId : undefined,
        workflowName,
        isOpen: hasDedicatedGroup && isOpen,
        isCurrent:
          hasDedicatedGroup &&
          isOpen &&
          currentWorkflowId !== null &&
          workflowId === currentWorkflowId,
        items: [item]
      })
    }
  }

  const activeSession =
    activeSessionId !== null
      ? ordered.find(({ id }) => id === activeSessionId)
      : undefined
  const recentSessions = activeSession
    ? [
        activeSession,
        ...ordered
          .filter(({ id }) => id !== activeSession.id)
          .slice(0, RECENT_HISTORY_LIMIT - 1)
      ]
    : ordered.slice(0, RECENT_HISTORY_LIMIT)

  const recent = recentSessions
    .map(({ id }) => itemsBySessionId.get(id))
    .filter((item): item is ChatHistoryItem => item !== undefined)

  const workflows = [...groupsByKey.values()].sort((a, b) => {
    const rankDiff = groupRank(a) - groupRank(b)
    if (rankDiff !== 0) return rankDiff
    return (
      (b.items[0]?.session.updatedAt ?? 0) -
      (a.items[0]?.session.updatedAt ?? 0)
    )
  })

  return { recent, workflows }
}

export function formatCompactRelativeTime(
  timestampMs: number,
  nowMs: number,
  translate: (key: string, params?: Record<string, unknown>) => string
): string {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return ''
  const elapsedMs = Math.max(0, nowMs - timestampMs)
  if (elapsedMs < MINUTE_MS) return translate('g.relativeTime.now')
  if (elapsedMs < HOUR_MS)
    return translate('agent.historyTimeMinutes', {
      count: Math.floor(elapsedMs / MINUTE_MS)
    })
  if (elapsedMs < DAY_MS)
    return translate('agent.historyTimeHours', {
      count: Math.floor(elapsedMs / HOUR_MS)
    })
  if (elapsedMs < WEEK_MS)
    return translate('agent.historyTimeDays', {
      count: Math.floor(elapsedMs / DAY_MS)
    })
  if (elapsedMs < MONTH_MS)
    return translate('agent.historyTimeWeeks', {
      count: Math.floor(elapsedMs / WEEK_MS)
    })
  if (elapsedMs < YEAR_MS)
    return translate('agent.historyTimeMonths', {
      count: Math.floor(elapsedMs / MONTH_MS)
    })
  return translate('agent.historyTimeYears', {
    count: Math.floor(elapsedMs / YEAR_MS)
  })
}
