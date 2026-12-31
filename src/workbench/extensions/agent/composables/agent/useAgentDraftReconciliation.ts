import type { Ref } from 'vue'
import { computed, onScopeDispose, ref, watch } from 'vue'

import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useAgentChatHistoryStore } from '@/workbench/extensions/agent/stores/agent/agentChatHistoryStore'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentPromptQueueStore } from '@/workbench/extensions/agent/stores/agent/agentPromptQueueStore'

import { draftKeyForOrigin, useAgentChatDrafts } from './useAgentChatDrafts'
import { pendingAssetOwnerKey } from './useAgentDraftSubmission'

type PendingSendBackup = Parameters<
  ReturnType<typeof useAgentComposerStore>['holdPendingSendDraft']
>[1]

interface AgentDraftReconciliationOptions {
  threadId: Readonly<Ref<string | null>>
  rekeySavingReference: (fromKey: string, toKey: string) => void
  cancelUpload: (id: string) => void
}

/**
 * Keeps composer drafts and pending-send resources with the chat they belong
 * to: blank-to-thread rekeying, provisional titles, transcript and pending-send
 * reconciliation, retained asset handoff, and blank-chat transitions.
 *
 * Durable state stays in the composer and conversation stores; this owns the
 * subscriptions that stitch their events together and the provisional titles.
 */
export function useAgentDraftReconciliation({
  threadId,
  rekeySavingReference,
  cancelUpload,
}: AgentDraftReconciliationOptions) {
  const composerStore = useAgentComposerStore()
  const conversationStore = useAgentConversationStore()
  const promptQueueStore = useAgentPromptQueueStore()
  const history = useAgentChatHistoryStore()
  const workflowStore = useWorkflowStore()
  const workspaceStore = useTeamWorkspaceStore()

  const chatDrafts = useAgentChatDrafts({
    threadId,
    activeBlankChatId: computed(() => conversationStore.activeBlankChatId),
  })
  const provisionalTitles = ref(new Map<string, string>())

  const activeBlankChatTabPath = computed(() => {
    const tabKey = conversationStore.tabKeyForBlankChat(
      conversationStore.activeBlankChatId,
    )
    if (tabKey === null) return workflowStore.activeWorkflow?.path ?? null
    return (
      workflowStore.openWorkflows.find((wf) => wf.instanceId === tabKey)
        ?.path ?? null
    )
  })

  function releasePendingSend(clientMessageId: string): void {
    composerStore.clearPendingSendDraft(clientMessageId)
    composerStore.releaseRetainedAssets(pendingAssetOwnerKey(clientMessageId))
  }

  function discardPendingSend(clientMessageId: string): void {
    conversationStore.takePendingSend(clientMessageId)
    releasePendingSend(clientMessageId)
  }

  function releasePendingSendUnlessHeld(clientMessageId: string): void {
    if (!conversationStore.getPendingSend(clientMessageId))
      releasePendingSend(clientMessageId)
  }

  function holdPendingSend(
    clientMessageId: string,
    assetIds: readonly string[],
    backup: PendingSendBackup,
  ): void {
    if (assetIds.length > 0)
      composerStore.retainAssets(
        pendingAssetOwnerKey(clientMessageId),
        assetIds,
      )
    composerStore.holdPendingSendDraft(clientMessageId, backup)
  }

  function transferPendingSend(
    fromClientMessageId: string,
    toClientMessageId: string,
    retriedThreadId: string | null,
  ): void {
    composerStore.transferPendingSendDraft(
      fromClientMessageId,
      toClientMessageId,
      retriedThreadId,
    )
    composerStore.transferRetainedAssets(
      pendingAssetOwnerKey(fromClientMessageId),
      pendingAssetOwnerKey(toClientMessageId),
    )
  }

  function discardPendingSendsOutsideWorkspace(
    activeWorkspace: string | null,
  ): void {
    for (const clientMessageId of conversationStore.discardPendingSendsOutsideWorkspace(
      activeWorkspace,
      composerStore.gateHold?.clientMessageId,
    ))
      releasePendingSend(clientMessageId)
  }

  function rekeyBlankDraft(blankChatId: string, acceptedThreadId: string) {
    chatDrafts.rekeyBlankDraft(blankChatId, acceptedThreadId)
    rekeySavingReference(
      blankChatId,
      draftKeyForOrigin({ kind: 'thread', threadId: acceptedThreadId }),
    )
  }

  function promoteProvisionalTitle(blankChatId: string, toThreadId: string) {
    const title = provisionalTitles.value.get(blankChatId)
    if (title === undefined) return
    history.rename(toThreadId, title)
    provisionalTitles.value.delete(blankChatId)
  }

  function dropProvisionalTitleUnlessPending(): void {
    if (
      !conversationStore.hasPendingSendForBlankChat(
        conversationStore.activeBlankChatId,
      )
    )
      provisionalTitles.value.delete(conversationStore.activeBlankChatId)
  }

  function activeTabBlankOrigin() {
    return {
      kind: 'blank' as const,
      blankChatId: conversationStore.blankChatIdForTab(
        workflowStore.activeWorkflow?.instanceId ?? null,
      ),
    }
  }

  function discardBlankComposerBeforeNewChat(
    options: { keepUploads?: boolean } = {},
  ): void {
    const targetBlankOrigin = activeTabBlankOrigin()
    // A held prompt stays with this tab's blank chat while a history thread is
    // open, so its failed send must still be cleared or New chat skips past it.
    const holdsBlankQueue = promptQueueStore.hasHeldFor(
      draftKeyForOrigin(targetBlankOrigin),
    )
    if (
      !holdsBlankQueue &&
      (threadId.value !== null ||
        conversationStore.activeBlankChatId !== targetBlankOrigin.blankChatId)
    )
      return
    for (const discardedId of conversationStore.discardFailedPendingSends(
      targetBlankOrigin,
      workspaceStore.activeWorkspaceId ?? null,
    ))
      releasePendingSend(discardedId)
    if (options.keepUploads || holdsBlankQueue) return
    for (const { id } of composerStore.attachments) cancelUpload(id)
    chatDrafts.resetUploadScope(targetBlankOrigin.blankChatId)
  }

  function advanceBlankTabIfPending(): void {
    if (conversationStore.hasPendingSendForOrigin(activeTabBlankOrigin()))
      conversationStore.advanceBlankChatIdForTab(
        workflowStore.activeWorkflow?.instanceId ?? null,
      )
  }

  /**
   * Follows chat, tab and draft-key changes so the composer restores each
   * chat's draft, including a new chat that replaces a pending one on a tab.
   */
  function trackDraftThread(): void {
    watch(
      [threadId, activeBlankChatTabPath, chatDrafts.draftKey],
      ([id, tabPath]) => composerStore.trackDraftThread(id, tabPath),
      { immediate: true, flush: 'sync' },
    )
  }

  const subscriptions = [
    composerStore.onAssetPreviewUpdated(({ id, previewUrl }) =>
      conversationStore.updatePendingAttachmentPreview(id, previewUrl),
    ),
    conversationStore.onPendingSendsReconciled((clientMessageIds) => {
      for (const clientMessageId of clientMessageIds)
        releasePendingSend(clientMessageId)
    }),
    conversationStore.onTranscriptHydrated(
      ({ threadId: hydratedThreadId, userTurns }) =>
        composerStore.reconcilePendingSendDraft(hydratedThreadId, userTurns),
    ),
    conversationStore.onBlankChatFailuresBound(
      ({ clientMessageIds, threadId: boundThreadId, acceptedTurnId }) =>
        composerStore.rebindPendingSendDrafts(
          clientMessageIds,
          boundThreadId,
          acceptedTurnId,
        ),
    ),
  ]
  onScopeDispose(() => {
    for (const subscription of subscriptions) subscription.off()
  })

  return {
    chatDrafts,
    activeBlankChatTabPath,
    provisionalTitles,
    releasePendingSend,
    discardPendingSend,
    releasePendingSendUnlessHeld,
    holdPendingSend,
    transferPendingSend,
    discardPendingSendsOutsideWorkspace,
    rekeyBlankDraft,
    promoteProvisionalTitle,
    dropProvisionalTitleUnlessPending,
    discardBlankComposerBeforeNewChat,
    advanceBlankTabIfPending,
    trackDraftThread,
  }
}
