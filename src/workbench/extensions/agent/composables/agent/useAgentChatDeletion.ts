import { onScopeDispose } from 'vue'

import { AgentApiError } from '@/workbench/extensions/agent/services/agent/agentRestClient'
import type { ChatDeleteSnapshot } from '@/workbench/extensions/agent/stores/agent/agentChatHistoryStore'

const MAX_RETRY_AFTER_RETRIES = 2
const MAX_RETRY_AFTER_MS = 30_000

interface HistoryDeleteStore {
  activeId: string | null
  beginDelete: (id: string) => ChatDeleteSnapshot
  commitDelete: (id: string, options?: { tombstone?: boolean }) => void
  restoreDelete: (id: string, snapshot: ChatDeleteSnapshot) => boolean
}

interface UseAgentChatDeletionOptions {
  deleteThread: (id: string) => Promise<void>
  history: HistoryDeleteStore
  onOptimisticDelete: (
    id: string,
    context: { previousActiveId: string | null },
  ) => void
  onCommitDelete?: (id: string) => void
  onDeleteFailed: (id: string, retry: () => void, error: unknown) => void
  onFallbackRefresh?: () => void
}

type DeleteAttemptOutcome =
  | { kind: 'deleted' }
  | { kind: 'tombstone' }
  | { kind: 'retry'; delayMs: number }
  | { kind: 'failed'; error: unknown }

function isGoneDeleteError(error: unknown): boolean {
  return (
    error instanceof AgentApiError &&
    (error.status === 404 || error.status === 405)
  )
}

function retryAfterDelayMs(
  error: unknown,
  retryCount: number,
): number | undefined {
  if (
    !(error instanceof AgentApiError) ||
    error.status !== 503 ||
    error.retryAfterSeconds === undefined ||
    retryCount >= MAX_RETRY_AFTER_RETRIES
  )
    return undefined
  const delayMs = error.retryAfterSeconds * 1000
  return delayMs >= 0 && delayMs <= MAX_RETRY_AFTER_MS ? delayMs : undefined
}

function waitForRetryDelay(
  delayMs: number,
  signal: AbortSignal,
): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(true)
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve(false)
    }, delayMs)
    function onAbort() {
      clearTimeout(timer)
      resolve(true)
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

export function useAgentChatDeletion({
  deleteThread,
  history,
  onOptimisticDelete,
  onCommitDelete,
  onDeleteFailed,
  onFallbackRefresh,
}: UseAgentChatDeletionOptions) {
  const inFlight = new Set<string>()
  const disposeController = new AbortController()

  onScopeDispose(() => disposeController.abort())

  const isDisposed = (): boolean => disposeController.signal.aborted

  async function tryDeleteOnce(
    id: string,
    retryCount: number,
  ): Promise<DeleteAttemptOutcome> {
    try {
      await deleteThread(id)
      return { kind: 'deleted' }
    } catch (error) {
      if (isGoneDeleteError(error)) return { kind: 'tombstone' }
      const delayMs = retryAfterDelayMs(error, retryCount)
      return delayMs !== undefined
        ? { kind: 'retry', delayMs }
        : { kind: 'failed', error }
    }
  }

  function handleFailure(
    id: string,
    snapshot: ChatDeleteSnapshot,
    error: unknown,
  ): void {
    if (!history.restoreDelete(id, snapshot)) {
      onCommitDelete?.(id)
      return
    }
    if (isDisposed()) return
    if (snapshot.session === undefined) onFallbackRefresh?.()
    onDeleteFailed(
      id,
      () => {
        void deleteChat(id)
      },
      error,
    )
  }

  async function runDeleteLoop(
    id: string,
    snapshot: ChatDeleteSnapshot,
  ): Promise<void> {
    for (
      let retryCount = 0;
      retryCount <= MAX_RETRY_AFTER_RETRIES;
      retryCount += 1
    ) {
      const outcome = await tryDeleteOnce(id, retryCount)
      if (outcome.kind === 'deleted') {
        history.commitDelete(id)
        onCommitDelete?.(id)
        return
      }
      if (outcome.kind === 'tombstone') {
        history.commitDelete(id, { tombstone: true })
        onCommitDelete?.(id)
        return
      }
      if (outcome.kind === 'failed') {
        handleFailure(id, snapshot, outcome.error)
        return
      }
      if (await waitForRetryDelay(outcome.delayMs, disposeController.signal)) {
        if (!history.restoreDelete(id, snapshot)) onCommitDelete?.(id)
        return
      }
    }
  }

  async function deleteChat(id: string): Promise<void> {
    if (isDisposed() || inFlight.has(id)) return
    inFlight.add(id)
    const previousActiveId = history.activeId
    const snapshot = history.beginDelete(id)
    try {
      onOptimisticDelete(id, { previousActiveId })
    } catch (error) {
      inFlight.delete(id)
      handleFailure(id, snapshot, error)
      return
    }

    try {
      await runDeleteLoop(id, snapshot)
    } finally {
      inFlight.delete(id)
    }
  }

  return { deleteChat }
}
