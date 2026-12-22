import type { WorkflowExecutionStatus } from '@/stores/executionStore'
import { WORKFLOW_STATUS_I18N_KEYS } from '@/stores/executionStore'

export type TabPrimaryStatus =
  | 'waiting'
  | 'failed'
  | 'busy'
  | 'unseen'
  | 'completed'

export type TabPopoverStatusKind =
  | 'waiting'
  | 'failed'
  | 'edit-waiting'
  | 'agent-working'
  | 'workflow-running'
  | 'agent-replied'
  | 'run-finished'
  | 'unsaved'

export interface TabStatusSignals {
  awaitingApproval: boolean
  agentWorking: boolean
  agentReplied: boolean
  editWaiting?: boolean
  workflowStatus?: WorkflowExecutionStatus
  unsaved?: boolean
  /** An outside client's name; the generic "Agent" text is used when absent. */
  agentName?: string
}

export interface ResolvedTabPrimaryStatus {
  kind: TabPrimaryStatus
  labelKey: string
  labelParams?: Record<string, string>
}

/** Translation keys for each status line shown in the inactive tab hover popover. */
export const TAB_POPOVER_STATUS_I18N_KEYS: Record<
  TabPopoverStatusKind,
  string
> = {
  waiting: 'sideToolbar.workflowTab.status.waitingForAnswer',
  failed: 'sideToolbar.workflowTab.status.runFailed',
  'edit-waiting': 'sideToolbar.workflowTab.status.editNotSent',
  'agent-working': 'sideToolbar.workflowTab.status.agentWorking',
  'workflow-running': 'sideToolbar.workflowTab.status.workflowRunning',
  'agent-replied': 'sideToolbar.workflowTab.status.agentReplied',
  'run-finished': 'sideToolbar.workflowTab.status.runFinished',
  unsaved: 'sideToolbar.workflowTab.status.unsavedChanges',
}

/** Status lines that name an outside client instead of "Agent". */
const CLIENT_POPOVER_STATUS_I18N_KEYS: Partial<
  Record<TabPopoverStatusKind, string>
> = {
  'agent-working': 'sideToolbar.workflowTab.status.clientWorking',
  'agent-replied': 'sideToolbar.workflowTab.status.clientChanged',
}

/** The text for one popover status line, naming the outside client when there is one. */
export function tabPopoverStatusText(
  t: (key: string, params?: Record<string, string>) => string,
  status: TabPopoverStatusKind,
  agentName?: string,
): string {
  const clientKey = agentName && CLIENT_POPOVER_STATUS_I18N_KEYS[status]
  return clientKey
    ? t(clientKey, { client: agentName })
    : t(TAB_POPOVER_STATUS_I18N_KEYS[status])
}

/** Resolves the highest-priority status mark for a workflow tab's left status slot. */
export function resolvePrimaryTabStatus(
  signals: TabStatusSignals,
): ResolvedTabPrimaryStatus | undefined {
  if (signals.awaitingApproval) {
    return { kind: 'waiting', labelKey: 'g.agentNeedsApproval' }
  }
  if (signals.workflowStatus === 'failed') {
    return { kind: 'failed', labelKey: WORKFLOW_STATUS_I18N_KEYS.failed }
  }
  if (signals.editWaiting) {
    return { kind: 'waiting', labelKey: 'g.agentEditNotSent' }
  }
  const workflowRunning = signals.workflowStatus === 'running'
  const client = signals.agentName
  if (signals.agentWorking && workflowRunning) {
    return client
      ? {
          kind: 'busy',
          labelKey: 'g.clientWorkingAndWorkflowRunning',
          labelParams: { client },
        }
      : { kind: 'busy', labelKey: 'g.agentWorkingAndWorkflowRunning' }
  }
  if (signals.agentWorking) {
    return client
      ? { kind: 'busy', labelKey: 'g.clientWorking', labelParams: { client } }
      : { kind: 'busy', labelKey: 'g.agentWorking' }
  }
  if (workflowRunning) {
    return { kind: 'busy', labelKey: WORKFLOW_STATUS_I18N_KEYS.running }
  }
  if (signals.agentReplied) {
    return client
      ? {
          kind: 'unseen',
          labelKey: 'g.clientChangedUnseen',
          labelParams: { client },
        }
      : { kind: 'unseen', labelKey: 'g.agentFinishedUnseen' }
  }
  if (signals.workflowStatus === 'completed') {
    return { kind: 'completed', labelKey: WORKFLOW_STATUS_I18N_KEYS.completed }
  }
  return undefined
}

/** Lists every applicable status in priority order for an inactive tab's hover preview. */
export function resolveTabPopoverStatuses(
  signals: TabStatusSignals,
): TabPopoverStatusKind[] {
  const statuses: TabPopoverStatusKind[] = []
  if (signals.awaitingApproval) {
    statuses.push('waiting')
  }
  if (signals.workflowStatus === 'failed') {
    statuses.push('failed')
  }
  if (signals.editWaiting) {
    statuses.push('edit-waiting')
  }
  if (!signals.awaitingApproval && signals.agentWorking) {
    statuses.push('agent-working')
  }
  if (signals.workflowStatus === 'running') {
    statuses.push('workflow-running')
  }
  if (signals.agentReplied) {
    statuses.push('agent-replied')
  }
  if (signals.workflowStatus === 'completed') {
    statuses.push('run-finished')
  }
  if (signals.unsaved) {
    statuses.push('unsaved')
  }
  return statuses
}
