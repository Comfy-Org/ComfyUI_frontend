import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { draftKeyForOrigin } from '@/workbench/extensions/agent/composables/agent/useAgentChatDrafts'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentPromptQueueStore } from '@/workbench/extensions/agent/stores/agent/agentPromptQueueStore'

/** Binds the shared agent composer draft to this tab's new chat, the one the agent panel opens for it. */
export function useStartScreenComposerDraft() {
  const composerStore = useAgentComposerStore()
  const conversationStore = useAgentConversationStore()
  const promptQueueStore = useAgentPromptQueueStore()

  function draftKeyFor(tab: ComfyWorkflow): string {
    return draftKeyForOrigin({
      kind: 'blank',
      blankChatId: conversationStore.blankChatIdForTab(tab.instanceId)
    })
  }

  function bindToTab(tab: ComfyWorkflow): void {
    const key = draftKeyFor(tab)
    promptQueueStore.activateQueue(key)
    composerStore.activateDraft(key)
    composerStore.trackDraftThread(null, tab.path)
  }

  function carryText(text: string): void {
    if (text.trim() && text !== composerStore.draft) composerStore.setText(text)
  }

  return {
    draftKeyFor,
    bindToTab,
    carryText,
    draftText: () => composerStore.draft
  }
}
