import { orderBy } from 'es-toolkit'
import { defineStore } from 'pinia'
import { computed, ref, shallowReactive } from 'vue'

import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'
import { clearLegacyAgentStorage } from '@/platform/workflow/persistence/base/storageIO'
import {
  getAccountStorageScope,
  StorageKeys,
} from '@/platform/workflow/persistence/base/storageKeys'

export interface ChatSession {
  id: string
  title: string
  updatedAt: number
  titleSource: 'server' | 'fallback'
  workflowId?: string
  /** First user message as listed by the server; absent when none. */
  preview?: string
  lastActivityAt?: number
}

export interface ChatDeleteSnapshot {
  session?: ChatSession
  customTitle?: string
  pending?: boolean
}

export const useAgentChatHistoryStore = defineStore('agentChatHistory', () => {
  const serverSessions = ref<ChatSession[]>([])
  const pendingServerSessions = ref<ChatSession[]>([])
  const activeId = ref<string | null>(null)

  clearLegacyAgentStorage()

  // The server owns thread titles but has no rename endpoint yet (BE-3130),
  // so renames live in a local overlay applied over the server titles. Deletes
  // go to the server; the local tombstone set only hides chats the server
  // could not delete for this browser (no endpoint yet, or already gone).
  const customTitles = useSafeLocalStorage<Partial<Record<string, string>>>(
    () => StorageKeys.agentChatTitles(getAccountStorageScope()),
    {},
  )
  const deletedIds = useSafeLocalStorage<string[]>(
    () => StorageKeys.agentDeletedThreads(getAccountStorageScope()),
    [],
    { flush: 'sync' },
  )
  const pendingDeletes = shallowReactive(new Map<string, string | undefined>())
  const committedDeletes = shallowReactive(new Set<string>())
  const deletedWorkflowIds = shallowReactive(new Set<string>())
  const observedWorkflowNames = shallowReactive(new Map<string, string>())

  function isSessionExcluded(session: ChatSession): boolean {
    return (
      isDeleted(session.id) ||
      (session.workflowId !== undefined &&
        deletedWorkflowIds.has(session.workflowId))
    )
  }

  const sessions = computed(() =>
    [...pendingServerSessions.value, ...serverSessions.value].filter(
      (session) => !isSessionExcluded(session),
    ),
  )

  const titledSessions = computed(() =>
    sessions.value.map((session) => {
      const custom = customTitles.value[session.id]
      return custom === undefined ? session : { ...session, title: custom }
    }),
  )

  function titleFor(id: string | null): string | undefined {
    return id === null ? undefined : customTitles.value[id]
  }

  function sessionsFor(workflowId: string): ChatSession[] {
    return orderBy(
      titledSessions.value.filter(
        (session) => session.workflowId === workflowId,
      ),
      [({ lastActivityAt }) => lastActivityAt ?? Number.NEGATIVE_INFINITY],
      ['desc'],
    )
  }

  function rename(id: string, title: string): void {
    const trimmed = title.trim()
    if (trimmed === '') return
    customTitles.value = { ...customTitles.value, [id]: trimmed }
  }

  function dropSessionFromMemory(id: string): void {
    serverSessions.value = serverSessions.value.filter((item) => item.id !== id)
    pendingServerSessions.value = pendingServerSessions.value.filter(
      (item) => item.id !== id,
    )
    const { [id]: _removed, ...rest } = customTitles.value
    customTitles.value = rest
    if (activeId.value === id) activeId.value = null
  }

  function remove(id: string): void {
    pendingDeletes.delete(id)
    committedDeletes.delete(id)
    dropSessionFromMemory(id)
    if (!deletedIds.value.includes(id))
      deletedIds.value = [...deletedIds.value, id]
  }

  function beginDelete(id: string): ChatDeleteSnapshot {
    const pendingSession = pendingServerSessions.value.find(
      (item) => item.id === id,
    )
    const snapshot: ChatDeleteSnapshot = {
      session:
        pendingSession ?? serverSessions.value.find((item) => item.id === id),
      customTitle: customTitles.value[id],
      pending: pendingSession !== undefined,
    }
    pendingDeletes.set(id, snapshot.session?.workflowId)
    dropSessionFromMemory(id)
    return snapshot
  }

  function commitDelete(
    id: string,
    { tombstone = false }: { tombstone?: boolean } = {},
  ): void {
    pendingDeletes.delete(id)
    if (tombstone) {
      committedDeletes.delete(id)
      if (!deletedIds.value.includes(id))
        deletedIds.value = [...deletedIds.value, id]
      return
    }
    committedDeletes.add(id)
  }

  function restoreDelete(id: string, snapshot: ChatDeleteSnapshot): boolean {
    pendingDeletes.delete(id)
    if (
      isDeleted(id) ||
      (snapshot.session?.workflowId !== undefined &&
        deletedWorkflowIds.has(snapshot.session.workflowId))
    )
      return false
    if (snapshot.customTitle !== undefined) {
      customTitles.value = {
        ...customTitles.value,
        [id]: snapshot.customTitle,
      }
    }
    if (
      snapshot.session !== undefined &&
      !serverSessions.value.some((item) => item.id === id) &&
      !pendingServerSessions.value.some((item) => item.id === id)
    ) {
      if (snapshot.pending) {
        pendingServerSessions.value = [
          snapshot.session,
          ...pendingServerSessions.value,
        ]
      } else {
        serverSessions.value = [snapshot.session, ...serverSessions.value]
      }
    }
    return true
  }

  function dropByWorkflow(workflowId: string): ChatSession[] {
    const dropped = sessions.value.filter(
      (session) => session.workflowId === workflowId,
    )
    deletedWorkflowIds.add(workflowId)
    observedWorkflowNames.delete(workflowId)
    for (const [id, pendingWorkflowId] of pendingDeletes) {
      if (pendingWorkflowId !== workflowId) continue
      pendingDeletes.delete(id)
      committedDeletes.add(id)
    }
    if (dropped.length === 0) return []
    const droppedIds = new Set(dropped.map(({ id }) => id))
    for (const id of droppedIds) committedDeletes.add(id)
    serverSessions.value = serverSessions.value.filter(
      (item) => !droppedIds.has(item.id),
    )
    pendingServerSessions.value = pendingServerSessions.value.filter(
      (item) => !droppedIds.has(item.id),
    )
    const remainingTitles: Partial<Record<string, string>> = {}
    for (const [id, title] of Object.entries(customTitles.value)) {
      if (!droppedIds.has(id)) remainingTitles[id] = title
    }
    customTitles.value = remainingTitles
    return dropped
  }

  function replaceAll(next: ChatSession[]): void {
    const filtered = next.filter((session) => !isSessionExcluded(session))
    const listedIds = new Set(filtered.map((session) => session.id))
    serverSessions.value = filtered
    pendingServerSessions.value = pendingServerSessions.value.filter(
      (session) => !isSessionExcluded(session) && !listedIds.has(session.id),
    )
  }

  function setActive(id: string | null): void {
    activeId.value = id
  }

  function isDeleted(id: string): boolean {
    return (
      deletedIds.value.includes(id) ||
      pendingDeletes.has(id) ||
      committedDeletes.has(id)
    )
  }

  function rememberSession(session: ChatSession): void {
    if (isSessionExcluded(session)) return
    if (
      serverSessions.value.some((item) => item.id === session.id) ||
      pendingServerSessions.value.some((item) => item.id === session.id)
    )
      return
    pendingServerSessions.value = [session, ...pendingServerSessions.value]
  }

  function workflowNameFor(workflowId: string): string | undefined {
    return observedWorkflowNames.get(workflowId)
  }

  function rememberWorkflowName(workflowId: string, name: string): void {
    const trimmed = name.trim()
    if (trimmed === '' || deletedWorkflowIds.has(workflowId)) return
    if (observedWorkflowNames.get(workflowId) !== trimmed)
      observedWorkflowNames.set(workflowId, trimmed)
  }

  return {
    sessions,
    titledSessions,
    activeId,
    titleFor,
    workflowNameFor,
    sessionsFor,
    rename,
    remove,
    beginDelete,
    commitDelete,
    restoreDelete,
    dropByWorkflow,
    replaceAll,
    setActive,
    isDeleted,
    rememberSession,
    rememberWorkflowName,
  }
})
