import { shallowRef } from 'vue'

import { safeSessionStorage } from '@/base/storage/safeStorage'
import { isCloud } from '@/platform/distribution/types'
import { currentProjectId } from '@/platform/remote/ingest/selectedProject'
import { WORKSPACE_STORAGE_KEYS } from '@/platform/workspace/workspaceConstants'

import { hashPath } from './hashUtil'

/**
 * Gets the current workspace ID from sessionStorage.
 * Returns 'personal' for personal workspace or when no workspace is set.
 *
 * NOTE: This is called fresh each time rather than cached at module load,
 * because the workspace auth store may not have set sessionStorage yet
 * when this module is first imported.
 */
export function getWorkspaceId(): string {
  if (!isCloud) return 'personal'

  try {
    const json = safeSessionStorage.getItem(
      WORKSPACE_STORAGE_KEYS.CURRENT_WORKSPACE,
    )
    if (!json) return 'personal'

    const workspace = JSON.parse(json)
    if (workspace.type === 'personal' || !workspace.id) return 'personal'
    return workspace.id
  } catch {
    return 'personal'
  }
}

const accountSubject = shallowRef<string | null | undefined>(undefined)

const apiKeySubject = shallowRef<string | null>(null)

/** Records the signed-in account that Cloud browser storage is scoped to. */
export function setStorageAccountSubject(
  subject: string | null | undefined,
): void {
  accountSubject.value = subject
}

/** Records the validated API-key account, used when no other identity is signed in. */
export function setStorageApiKeySubject(subject: string | null): void {
  apiKeySubject.value = subject
}

/** The signed-in or API-key account on every distribution; null when signed out, undefined before auth reports. */
export function getStorageAccountIdentity(): string | null | undefined {
  const identity = accountSubject.value
  return identity === undefined ? undefined : (identity ?? apiKeySubject.value)
}

/** The signed-in account Cloud storage is scoped to; null when signed out, undefined before auth reports. */
export function getAccountStorageSubject(): string | null | undefined {
  return isCloud ? getStorageAccountIdentity() : undefined
}

/** Joins an account subject and a workspace into a storage scope; the workspace alone before auth reports. */
export function accountWorkspaceScope(
  subject: string | null | undefined,
  workspaceId: string,
): string {
  if (subject === undefined) return workspaceId
  return `${encodeURIComponent(subject ?? 'unauthenticated')}:${workspaceId}`
}

/** The workspace and, on Cloud, the signed-in account; reactive to account changes. */
export function getAccountStorageScope(): string {
  return accountWorkspaceScope(getAccountStorageSubject(), getWorkspaceId())
}

/** Scopes workflow drafts and tab pointers to the workspace and, outside the default project, to the selected project. */
export function getWorkflowPersistenceScope(): string {
  const projectId = currentProjectId()
  const workspaceId = getWorkspaceId()
  return projectId
    ? `${workspaceId}~${encodeURIComponent(projectId)}`
    : workspaceId
}

/**
 * Storage key generators for V2 workflow persistence.
 *
 * localStorage keys are scoped by workspaceId.
 * sessionStorage keys are scoped by clientId.
 */
export const StorageKeys = {
  /**
   * Draft index key for localStorage.
   * Contains LRU order and metadata for all drafts.
   */
  draftIndex(workspaceId: string): string {
    return `Comfy.Workflow.DraftIndex.v2:${workspaceId}`
  },

  draftIndexV3(workspaceId: string): string {
    return `Comfy.Workflow.DraftIndex.v3:${workspaceId}`
  },

  /**
   * Individual draft payload key for localStorage.
   * @param path - Workflow path (will be hashed to create key)
   */
  draftPayload(path: string, workspaceId: string): string {
    const draftKey = hashPath(path)
    return `Comfy.Workflow.Draft.v2:${workspaceId}:${draftKey}`
  },

  /**
   * Creates a draft key (hash) from a workflow path.
   */
  draftKey(path: string): string {
    return hashPath(path)
  },

  /**
   * Active workflow pointer key for sessionStorage.
   * @param clientId - Browser tab identifier from api.clientId
   */
  activePath(clientId: string): string {
    return `Comfy.Workflow.ActivePath:${clientId}`
  },

  /**
   * Open workflows pointer key for sessionStorage.
   * @param clientId - Browser tab identifier from api.clientId
   */
  openPaths(clientId: string): string {
    return `Comfy.Workflow.OpenPaths:${clientId}`
  },

  agentThread(workspaceId: string): string {
    return `Comfy.Agent.ThreadId:${workspaceId}`
  },

  agentWorkflowTabBindings(workspaceId: string): string {
    return `Comfy.Agent.WorkflowTabBindings:${workspaceId}`
  },

  agentChatTitles(workspaceId: string): string {
    return `Comfy.Agent.ChatTitles:${workspaceId}`
  },

  agentDeletedThreads(workspaceId: string): string {
    return `Comfy.Agent.DeletedThreads:${workspaceId}`
  },

  agentOnboarded(scope: string): string {
    return `Comfy.AgentPanel.onboarded:${scope}`
  },

  agentRunModePreference(scope: string): string {
    return `Comfy.Agent.RunModePreference:${scope}`
  },

  agentPanelDiscovered(scope: string): string {
    return `Comfy.AgentPanel.discovered:${scope}`
  },

  agentRunNoticeDismissed(scope: string): string {
    return `Comfy.AgentPanel.runNoticeDismissed:${scope}`
  },

  agentFreeUseNoticeDismissed(scope: string): string {
    return `Comfy.AgentPanel.freeUseNoticeDismissed:${scope}`
  },

  agentCrdtNote(scope: string): string {
    return `Comfy.Agent.CrdtDevPanel.note:${scope}`
  },

  agentPanelOpen: 'Comfy.AgentPanel.open',
  agentCrdtPanelOpen: 'Comfy.Agent.CrdtDevPanel.open',
  agentCrdtPanelHidden: 'Comfy.Agent.CrdtDevPanel.hidden',
  agentCrdtDocId: 'Comfy.Agent.CrdtDocId',

  agentComposerDraft(workspaceId: string): string {
    return `Comfy.Agent.ComposerDraft:${workspaceId}`
  },

  agentPendingSendDraft(workspaceId: string): string {
    return `Comfy.Agent.PendingSendDraft:${workspaceId}`
  },

  agentSkillDrafts(scope: string): string {
    return `Comfy.Agent.SkillDrafts:${scope}`
  },

  /**
   * localStorage copies of tab pointers for cross-session restore.
   * sessionStorage is per-tab (correct for in-session use) but lost
   * on browser restart; these keys preserve the last-written state.
   */
  lastActivePath(workspaceId: string): string {
    return `Comfy.Workflow.LastActivePath:${workspaceId}`
  },

  lastOpenPaths(workspaceId: string): string {
    return `Comfy.Workflow.LastOpenPaths:${workspaceId}`
  },

  /**
   * Prefix patterns for cleanup operations.
   */
  prefixes: {
    draftOwner: 'Comfy.Workflow.DraftOwner.v1:',
    draftIndex: 'Comfy.Workflow.DraftIndex.v2:',
    draftPayload: 'Comfy.Workflow.Draft.v2:',
    draftIndexV3: 'Comfy.Workflow.DraftIndex.v3:',
    draftPayloadRescue: 'Comfy.Workflow.Draft.v3:',
    activePath: 'Comfy.Workflow.ActivePath:',
    openPaths: 'Comfy.Workflow.OpenPaths:',
    lastActivePath: 'Comfy.Workflow.LastActivePath:',
    lastOpenPaths: 'Comfy.Workflow.LastOpenPaths:',
    agentThread: 'Comfy.Agent.ThreadId:',
    agentWorkflowTabBindings: 'Comfy.Agent.WorkflowTabBindings:',
    agentChatTitles: 'Comfy.Agent.ChatTitles:',
    agentDeletedThreads: 'Comfy.Agent.DeletedThreads:',
    agentComposerDraft: 'Comfy.Agent.ComposerDraft:',
    agentPendingSendDraft: 'Comfy.Agent.PendingSendDraft:',
    agentSkillDrafts: 'Comfy.Agent.SkillDrafts:',
    agentOnboarded: 'Comfy.AgentPanel.onboarded:',
    agentRunModePreference: 'Comfy.Agent.RunModePreference:',
    agentPanelDiscovered: 'Comfy.AgentPanel.discovered:',
    agentRunNoticeDismissed: 'Comfy.AgentPanel.runNoticeDismissed:',
    agentFreeUseNoticeDismissed: 'Comfy.AgentPanel.freeUseNoticeDismissed:',
    agentCrdtNote: 'Comfy.Agent.CrdtDevPanel.note:',
  },
} as const
