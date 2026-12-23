import { shallowRef } from 'vue'

import { safeSessionStorage } from '@/base/storage/safeStorage'
import { isCloud } from '@/platform/distribution/types'
import { currentProjectId } from '@/platform/remote/ingest/selectedProject'
import { WORKSPACE_STORAGE_KEYS } from '@/platform/workspace/workspaceConstants'

import { hashPath } from './hashUtil'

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

export function setStorageAccountSubject(
  subject: string | null | undefined,
): void {
  accountSubject.value = subject
}

export function setStorageApiKeySubject(subject: string | null): void {
  apiKeySubject.value = subject
}

export function getAccountStorageSubject(): string | null | undefined {
  if (!isCloud) return undefined
  const identity = accountSubject.value
  return identity === undefined ? undefined : (identity ?? apiKeySubject.value)
}

export function getAccountStorageScope(): string {
  const workspaceId = getWorkspaceId()
  const subject = getAccountStorageSubject()
  if (subject === undefined) return workspaceId
  return `${encodeURIComponent(subject ?? 'unauthenticated')}:${workspaceId}`
}

export function getWorkflowPersistenceScope(): string {
  const projectId = currentProjectId()
  const workspaceId = getWorkspaceId()
  return projectId
    ? `${workspaceId}~${encodeURIComponent(projectId)}`
    : workspaceId
}

export const StorageKeys = {
  draftIndex(workspaceId: string): string {
    return `Comfy.Workflow.DraftIndex.v2:${workspaceId}`
  },

  draftIndexV3(workspaceId: string): string {
    return `Comfy.Workflow.DraftIndex.v3:${workspaceId}`
  },

  draftPayload(path: string, workspaceId: string): string {
    const draftKey = hashPath(path)
    return `Comfy.Workflow.Draft.v2:${workspaceId}:${draftKey}`
  },

  draftKey(path: string): string {
    return hashPath(path)
  },

  activePath(clientId: string): string {
    return `Comfy.Workflow.ActivePath:${clientId}`
  },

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

  agentComposerDraft(workspaceId: string): string {
    return `Comfy.Agent.ComposerDraft:${workspaceId}`
  },

  agentPendingSendDraft(workspaceId: string): string {
    return `Comfy.Agent.PendingSendDraft:${workspaceId}`
  },

  agentSkillDrafts(scope: string): string {
    return `Comfy.Agent.SkillDrafts:${scope}`
  },

  lastActivePath(workspaceId: string): string {
    return `Comfy.Workflow.LastActivePath:${workspaceId}`
  },

  lastOpenPaths(workspaceId: string): string {
    return `Comfy.Workflow.LastOpenPaths:${workspaceId}`
  },

  prefixes: {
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
  },
} as const
