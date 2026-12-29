import { reportError } from '@comfyorg/telemetry/reportError'
import type { Ref } from 'vue'
import { computed, onScopeDispose, readonly, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { createToastId } from '@/types/toastId'
import type { ToastId } from '@/types/toastId'
import {
  agentRequestFailureFingerprint,
  describeAgentRequestFailure,
} from '@/workbench/extensions/agent/services/agent/agentRequestFailure'
import type { AgentRestClient } from '@/workbench/extensions/agent/services/agent/agentRestClient'
import {
  isLoopbackOnlyRefusal,
  rateLimitReporting,
} from '@/workbench/extensions/agent/services/agent/agentRestClient'
import type { useAgentChatHistoryStore } from '@/workbench/extensions/agent/stores/agent/agentChatHistoryStore'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentOpenChatsStore } from '@/workbench/extensions/agent/stores/agent/agentOpenChatsStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import { useAgentWorkflowTabBindingStore } from '@/workbench/extensions/agent/stores/agent/agentWorkflowTabBindingStore'

import { useAgentChatDeletion } from './useAgentChatDeletion'
import { useAgentChatHistoryRefresh } from './useAgentChatHistoryRefresh'
import { pendingAssetOwnerKey } from './useAgentDraftSubmission'
import { isRetryableRequestFailure, trackAgentError } from './useAgentSession'

interface ChatHistorySession {
  threadId: () => string | null
  boundWorkflowId: () => string | null
  forgetChat: (id: string) => void
  discardThread: (id: string) => readonly string[]
  discardChatDraft: (id: string) => void
}

interface ChatHistoryWorkflowIds {
  persistedCloudIdFor: (workflow: ComfyWorkflow) => string | undefined
  forgetCloudWorkflowId: (workflowId: string) => void
}

interface AgentChatHistoryCommandsOptions {
  rest: Pick<AgentRestClient, 'listThreads' | 'deleteThread'>
  history: ReturnType<typeof useAgentChatHistoryStore>
  session: ChatHistorySession
  workflowIds: ChatHistoryWorkflowIds
  /** Blank-chat titles typed before the chat has a thread. */
  provisionalTitles: Ref<Map<string, string>>
  surfaceError: (details: string) => void
  /** Leaves a chat that was just deleted out from under the panel. */
  leaveDeletedChat: () => void
}

/**
 * History refresh with its host-fence and failure treatment, plus the chat
 * rename and delete commands the history screen and header invoke.
 *
 * Durable state stays in the history and open-chat stores; this owns only
 * the refresh fencing, failure reporting and delete-failure toasts.
 */
export function useAgentChatHistoryCommands({
  rest,
  history,
  session,
  workflowIds,
  provisionalTitles,
  surfaceError,
  leaveDeletedChat,
}: AgentChatHistoryCommandsOptions) {
  const { t } = useI18n()
  const toast = useToast()
  const openChats = useAgentOpenChatsStore()
  const composerStore = useAgentComposerStore()
  const conversationStore = useAgentConversationStore()
  const agentPanelStore = useAgentPanelStore()
  const bindingStore = useAgentWorkflowTabBindingStore()
  const workflowStore = useWorkflowStore()

  const warnedIncompleteReasons = new Set<string>()

  function warnIncompleteHistory(reason: string, announce: boolean): void {
    if (warnedIncompleteReasons.has(reason)) return
    reportError(new Error('Agent thread list ended before its last page'), {
      surface: 'agent',
      errorType: 'agent_thread_list_load_failed',
      tags: { reason },
    })
    if (announce) {
      warnedIncompleteReasons.add(reason)
      toast.warning(t('agent.historyIncomplete'), { duration: 5000 })
    }
    trackAgentError(
      'thread_list_load_failed',
      'pre_acceptance',
      announce ? 'toast' : 'none',
      { retryable: false },
    )
  }

  const hostFenceMessage = ref<string>()
  const hostFenced = computed(() => hostFenceMessage.value !== undefined)
  let startedRefreshes = 0
  let fencedAtRefresh = 0

  const { refreshHistory: runHistoryRefresh, hasCompleteCoverage } =
    useAgentChatHistoryRefresh({
      listThreads: rest.listThreads,
      history,
      untitledChat: () => t('agent.untitledChat'),
      onFailure: (failure, uiTreatment) => {
        if (failure.status === 'incomplete') {
          warnIncompleteHistory(failure.reason, uiTreatment === 'error_overlay')
          return
        }
        const error = failure.cause
        const diagnostics = describeAgentRequestFailure(error)
        reportError(error, {
          surface: 'agent',
          errorType: 'agent_thread_list_load_failed',
          tags: diagnostics,
          fingerprint: agentRequestFailureFingerprint(
            'agent_thread_list_load_failed',
            diagnostics,
          ),
          ...rateLimitReporting(error),
        })
        const loopbackOnly = isLoopbackOnlyRefusal(error)
        if (loopbackOnly) {
          hostFenceMessage.value = error.message
          fencedAtRefresh = startedRefreshes
        } else if (uiTreatment === 'error_overlay')
          surfaceError(error instanceof Error ? error.message : String(error))
        trackAgentError(
          'thread_list_load_failed',
          'pre_acceptance',
          loopbackOnly ? 'inline_notice' : uiTreatment,
          {
            retryable: isRetryableRequestFailure(error, false),
            diagnostics,
          },
        )
      },
    })

  async function refreshHistory(
    ...args: Parameters<typeof runHistoryRefresh>
  ): ReturnType<typeof runHistoryRefresh> {
    const refresh = ++startedRefreshes
    const outcome = await runHistoryRefresh(...args)
    if (
      (outcome === 'complete' || outcome === 'incomplete') &&
      refresh >= fencedAtRefresh
    )
      hostFenceMessage.value = undefined
    return outcome
  }

  function renameCurrentChat(title: string): void {
    const id = session.threadId()
    if (id === null)
      provisionalTitles.value.set(conversationStore.activeBlankChatId, title)
    else history.rename(id, title)
  }

  function renameChat(id: string, title: string): void {
    history.rename(id, title)
  }

  const deleteFailureToastIds = new Map<string, ToastId>()

  function dismissDeleteFailureToast(id: string): void {
    const failureToastId = deleteFailureToastIds.get(id)
    if (failureToastId === undefined) return
    deleteFailureToastIds.delete(id)
    toast.dismiss(failureToastId)
  }

  function forgetChatLocally(
    id: string,
    { discardLiveThread = true }: { discardLiveThread?: boolean } = {},
  ): void {
    dismissDeleteFailureToast(id)
    session.forgetChat(id)
    if (discardLiveThread) {
      for (const clientMessageId of session.discardThread(id)) {
        composerStore.clearPendingSendDraft(clientMessageId)
        composerStore.releaseRetainedAssets(
          pendingAssetOwnerKey(clientMessageId),
        )
      }
    }
    openChats.forget(id)
    session.discardChatDraft(id)
  }

  onScopeDispose(() => {
    for (const toastId of deleteFailureToastIds.values()) toast.dismiss(toastId)
    deleteFailureToastIds.clear()
  })

  function notifyDeleteChatFailed(id: string, retry: () => void): void {
    const previous = deleteFailureToastIds.get(id)
    if (previous !== undefined) toast.dismiss(previous)
    const toastId = createToastId()
    deleteFailureToastIds.set(id, toastId)
    toast.error(t('agent.deleteFailed'), {
      id: toastId,
      action: {
        label: t('g.retry'),
        onClick: () => {
          const isCurrentToast = deleteFailureToastIds.get(id) === toastId
          if (isCurrentToast) deleteFailureToastIds.delete(id)
          toast.dismiss(toastId)
          if (!isCurrentToast || history.isDeleted(id)) return
          retry()
        },
      },
    })
  }

  const { deleteChat } = useAgentChatDeletion({
    deleteThread: (id) => rest.deleteThread(id),
    history,
    onOptimisticDelete: (id, { previousActiveId }) => {
      dismissDeleteFailureToast(id)
      const isCurrent =
        id === previousActiveId ||
        (previousActiveId === null && id === session.threadId())
      if (isCurrent) leaveDeletedChat()
    },
    onCommitDelete: (id) => {
      forgetChatLocally(id)
    },
    onDeleteFailed: (id, retry, error) => {
      const diagnostics = describeAgentRequestFailure(error)
      reportError(error, {
        surface: 'agent',
        errorType: 'agent_thread_delete_failed',
        tags: diagnostics,
        fingerprint: agentRequestFailureFingerprint(
          'agent_thread_delete_failed',
          diagnostics,
        ),
      })
      notifyDeleteChatFailed(id, retry)
    },
    onFallbackRefresh: () => {
      void refreshHistory('none')
    },
  })

  // A deleted cloud workflow takes its chats with it.
  onScopeDispose(
    workflowStore.$onAction(({ name, args, after }) => {
      if (name !== 'deleteWorkflow') return
      const [workflow] = args
      if (workflow.isTemporary) return
      const deletedWorkflowId =
        workflowIds.persistedCloudIdFor(workflow) ??
        (agentPanelStore.isRetainedTarget(workflow)
          ? (session.boundWorkflowId() ?? undefined)
          : undefined)
      if (
        deletedWorkflowId === undefined ||
        (bindingStore.followsSaveAs(deletedWorkflowId) &&
          bindingStore.tabPathFor(deletedWorkflowId) === workflow.path)
      )
        return
      after(() => {
        workflowIds.forgetCloudWorkflowId(deletedWorkflowId)
        bindingStore.unbindWorkflow(deletedWorkflowId)
        for (const deleted of history.dropByWorkflow(deletedWorkflowId)) {
          forgetChatLocally(deleted.id, {
            discardLiveThread: deleted.id !== session.threadId(),
          })
        }
        const remembered = openChats.recall(deletedWorkflowId)
        if (remembered !== undefined) {
          forgetChatLocally(remembered, {
            discardLiveThread: remembered !== session.threadId(),
          })
        }
      })
    }),
  )

  return {
    hostFenceMessage: readonly(hostFenceMessage),
    hostFenced,
    refreshHistory,
    hasCompleteCoverage,
    renameCurrentChat,
    renameChat,
    deleteChat,
  }
}
