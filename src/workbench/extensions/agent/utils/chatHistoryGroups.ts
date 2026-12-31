import type { ResolvedTabPrimaryStatus } from '@/platform/workflow/management/components/tabs/workflowTabStatus'
import { resolvePrimaryTabStatus } from '@/platform/workflow/management/components/tabs/workflowTabStatus'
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
  workflows: [],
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
  formatDuplicateWorkflowName?: (name: string, index: number) => string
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

function groupRank(
  group: Pick<WorkflowHistoryGroup, 'isCurrent' | 'isOpen'>,
): number {
  if (group.isCurrent) return 0
  if (group.isOpen) return 1
  return 2
}

function toHistoryWorkflowStatus(
  status: WorkflowExecutionStatus | undefined,
): 'failed' | 'running' | undefined {
  return status === 'failed' || status === 'running' ? status : undefined
}

function groupSessionsByWorkflow(
  ordered: readonly ChatSession[],
): Map<string, ChatSession[]> {
  const grouped = new Map<string, ChatSession[]>()
  for (const session of ordered) {
    if (session.workflowId === undefined) continue
    const list = grouped.get(session.workflowId)
    if (list) list.push(session)
    else grouped.set(session.workflowId, [session])
  }
  return grouped
}

function pickTabOwnerSessionId(
  workflowSessions: readonly ChatSession[],
  activeSessionId: string | null,
  rememberedId: string | undefined,
): string {
  const hasSession = (id: string) =>
    workflowSessions.some((session) => session.id === id)
  if (activeSessionId !== null && hasSession(activeSessionId))
    return activeSessionId
  if (rememberedId !== undefined && hasSession(rememberedId))
    return rememberedId
  return workflowSessions[0].id
}

function resolveSessionStatus(
  live: LiveThreadTurnState | undefined,
  tabSignals: HistoryTabStatusInput | undefined,
  hasLiveTurnInWorkflow: boolean,
): ResolvedTabPrimaryStatus | undefined {
  if (live === undefined && tabSignals === undefined) return undefined
  const useWorkflowTurnSignals =
    tabSignals !== undefined && !hasLiveTurnInWorkflow
  return resolvePrimaryTabStatus({
    awaitingApproval:
      (live?.awaitingApproval ?? false) ||
      (useWorkflowTurnSignals && tabSignals.awaitingApproval),
    agentWorking:
      live !== undefined || (useWorkflowTurnSignals && tabSignals.agentWorking),
    agentReplied: tabSignals?.agentReplied ?? false,
    editWaiting: tabSignals?.editWaiting ?? false,
    workflowStatus: toHistoryWorkflowStatus(tabSignals?.workflowStatus),
  })
}

export function resolveHistoryStatuses({
  sessions,
  activeSessionId,
  tabStatusesByWorkflowId,
  rememberedChatByWorkflowId,
  liveTurnsBySessionId,
}: ResolveHistoryStatusesOptions): Map<string, ResolvedTabPrimaryStatus> {
  const ordered = sortByRecency(sessions)
  const sessionsByWorkflowId = groupSessionsByWorkflow(ordered)

  const tabOwnerByWorkflowId = new Map<string, string>()
  const workflowsWithLiveTurns = new Set<string>()
  for (const [workflowId, workflowSessions] of sessionsByWorkflowId) {
    if (workflowSessions.some(({ id }) => liveTurnsBySessionId.has(id)))
      workflowsWithLiveTurns.add(workflowId)
    if (!tabStatusesByWorkflowId.has(workflowId)) continue
    tabOwnerByWorkflowId.set(
      workflowId,
      pickTabOwnerSessionId(
        workflowSessions,
        activeSessionId,
        rememberedChatByWorkflowId.get(workflowId),
      ),
    )
  }

  const statuses = new Map<string, ResolvedTabPrimaryStatus>()
  for (const session of ordered) {
    const workflowId = session.workflowId
    const isTabOwner =
      workflowId !== undefined &&
      tabOwnerByWorkflowId.get(workflowId) === session.id
    const resolved = resolveSessionStatus(
      liveTurnsBySessionId.get(session.id),
      isTabOwner ? tabStatusesByWorkflowId.get(workflowId) : undefined,
      workflowId !== undefined && workflowsWithLiveTurns.has(workflowId),
    )
    if (resolved !== undefined) statuses.set(session.id, resolved)
  }

  return statuses
}

interface WorkflowGroupDescriptor {
  key: string
  workflowId?: string
  workflowName: string
  isOpen: boolean
  isCurrent: boolean
}

interface RawWorkflowGroup {
  descriptor: WorkflowGroupDescriptor
  sessions: ChatSession[]
}

function defaultFormatDuplicateWorkflowName(
  name: string,
  index: number,
): string {
  return `${name} (${index})`
}

function describeWorkflowGroup(
  session: ChatSession,
  workflowsById: ReadonlyMap<string, HistoryWorkflowMeta>,
  currentWorkflowId: string | null,
  fallbackWorkflowName: string,
): WorkflowGroupDescriptor {
  const workflowId = session.workflowId?.trim() || undefined
  const meta =
    workflowId !== undefined ? workflowsById.get(workflowId) : undefined
  const resolvedName = meta?.name?.trim()
  const isOpen = meta?.isOpen ?? false
  return {
    key: workflowId ?? UNASSIGNED_WORKFLOW_GROUP_KEY,
    workflowId,
    workflowName: resolvedName || fallbackWorkflowName,
    isOpen: workflowId !== undefined && isOpen,
    isCurrent:
      workflowId !== undefined && isOpen && workflowId === currentWorkflowId,
  }
}

function pickRecentItems(
  ordered: readonly ChatSession[],
  itemsBySessionId: ReadonlyMap<string, ChatHistoryItem>,
  activeSessionId: string | null,
): ChatHistoryItem[] {
  const activeSession =
    activeSessionId !== null
      ? ordered.find(({ id }) => id === activeSessionId)
      : undefined
  const recentSessions = activeSession
    ? [
        activeSession,
        ...ordered
          .filter(({ id }) => id !== activeSession.id)
          .slice(0, RECENT_HISTORY_LIMIT - 1),
      ]
    : ordered.slice(0, RECENT_HISTORY_LIMIT)

  return recentSessions
    .map(({ id }) => itemsBySessionId.get(id))
    .filter((item): item is ChatHistoryItem => item !== undefined)
}

function compareRawWorkflowGroups(
  a: RawWorkflowGroup,
  b: RawWorkflowGroup,
): number {
  const rankDiff = groupRank(a.descriptor) - groupRank(b.descriptor)
  if (rankDiff !== 0) return rankDiff
  return (b.sessions[0]?.updatedAt ?? 0) - (a.sessions[0]?.updatedAt ?? 0)
}

function disambiguateGroupNames(
  groups: readonly RawWorkflowGroup[],
  formatDuplicateWorkflowName: (name: string, index: number) => string,
): string[] {
  const claimedNames = new Set(
    groups.map(({ descriptor }) => descriptor.workflowName),
  )
  const seenBaseNames = new Set<string>()
  return groups.map(({ descriptor: { workflowName } }) => {
    if (!seenBaseNames.has(workflowName)) {
      seenBaseNames.add(workflowName)
      return workflowName
    }
    let index = 2
    let candidate = formatDuplicateWorkflowName(workflowName, index)
    while (claimedNames.has(candidate)) {
      index += 1
      candidate = formatDuplicateWorkflowName(workflowName, index)
    }
    claimedNames.add(candidate)
    return candidate
  })
}

export function buildHistoryGroups({
  sessions,
  activeSessionId,
  currentWorkflowId,
  workflowsById,
  statusBySessionId,
  fallbackWorkflowName,
  formatDuplicateWorkflowName = defaultFormatDuplicateWorkflowName,
}: BuildHistoryGroupsOptions): HistoryGroups {
  if (sessions.length === 0) return { recent: [], workflows: [] }

  const ordered = sortByRecency(sessions)
  const rawGroupsByKey = new Map<string, RawWorkflowGroup>()

  for (const session of ordered) {
    const descriptor = describeWorkflowGroup(
      session,
      workflowsById,
      currentWorkflowId,
      fallbackWorkflowName,
    )
    const existing = rawGroupsByKey.get(descriptor.key)
    if (existing) existing.sessions.push(session)
    else rawGroupsByKey.set(descriptor.key, { descriptor, sessions: [session] })
  }

  const sortedRawGroups = [...rawGroupsByKey.values()].sort(
    compareRawWorkflowGroups,
  )
  const resolvedNames = disambiguateGroupNames(
    sortedRawGroups,
    formatDuplicateWorkflowName,
  )
  const itemsBySessionId = new Map<string, ChatHistoryItem>()
  const workflows: WorkflowHistoryGroup[] = sortedRawGroups.map(
    ({ descriptor, sessions: groupSessions }, index) => {
      const workflowName = resolvedNames[index]
      const items = groupSessions.map((session) => {
        const item: ChatHistoryItem = {
          session,
          workflowName,
          isCurrent: session.id === activeSessionId,
          status: statusBySessionId?.get(session.id),
        }
        itemsBySessionId.set(session.id, item)
        return item
      })
      return { ...descriptor, workflowName, items }
    },
  )

  return {
    recent: pickRecentItems(ordered, itemsBySessionId, activeSessionId),
    workflows,
  }
}

export function formatCompactRelativeTime(
  timestampMs: number,
  nowMs: number,
  translate: (key: string, params?: Record<string, unknown>) => string,
): string {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return ''
  const elapsedMs = Math.max(0, nowMs - timestampMs)
  if (elapsedMs < MINUTE_MS) return translate('g.relativeTime.now')
  if (elapsedMs < HOUR_MS)
    return translate('agent.historyTimeMinutes', {
      count: Math.floor(elapsedMs / MINUTE_MS),
    })
  if (elapsedMs < DAY_MS)
    return translate('agent.historyTimeHours', {
      count: Math.floor(elapsedMs / HOUR_MS),
    })
  if (elapsedMs < WEEK_MS)
    return translate('agent.historyTimeDays', {
      count: Math.floor(elapsedMs / DAY_MS),
    })
  if (elapsedMs < MONTH_MS)
    return translate('agent.historyTimeWeeks', {
      count: Math.floor(elapsedMs / WEEK_MS),
    })
  if (elapsedMs < YEAR_MS)
    return translate('agent.historyTimeMonths', {
      count: Math.floor(elapsedMs / MONTH_MS),
    })
  return translate('agent.historyTimeYears', {
    count: Math.floor(elapsedMs / YEAR_MS),
  })
}
