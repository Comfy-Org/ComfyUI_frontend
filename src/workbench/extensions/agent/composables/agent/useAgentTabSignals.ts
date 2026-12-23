import { watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowTabActivityStore } from '@/platform/workflow/management/stores/workflowTabActivityStore'
import {
  holdAgentTabTitlePrefixUntil,
  setAgentTabTitlePrefix,
} from '@/workbench/extensions/agent/services/agent/agentTabTitlePrefix'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'

/**
 * How long the title keeps an ask the panel no longer watches when the server
 * sent no `expires_at` (cloud asks set no per-ask wait). A display cap, not
 * the server's wait: once the panel closes nothing reports the answer.
 */
const UNWATCHED_ASK_TITLE_HOLD_MS = 15 * 60_000

interface AgentTabSignalsOptions {
  onIdentityChange(listener: () => void): () => void
}

/** Mirrors the agent's turns onto the workflow tabs and the browser tab title. */
export function useAgentTabSignals({
  onIdentityChange,
}: AgentTabSignalsOptions) {
  const { t } = useI18n()
  const conversationStore = useAgentConversationStore()
  const workflowStore = useWorkflowStore()
  const tabActivity = useWorkflowTabActivityStore()
  const askHoldUntil = new Map<string, number>()

  conversationStore.onTurnCompleted((path) => {
    if (path !== workflowStore.activeWorkflow?.path)
      tabActivity.markModified(path)
  })
  watch(
    () => conversationStore.turnTabs,
    (tabs) => tabActivity.setAgentTurnTabs(tabs),
    { immediate: true, flush: 'sync' },
  )
  watch(
    () =>
      conversationStore.awaitingApproval ? t('g.agentInputNeededShort') : null,
    setAgentTabTitlePrefix,
    { immediate: true, flush: 'sync' },
  )
  watch(
    () => conversationStore.pendingAskIds,
    (askIds) => {
      const now = Date.now()
      for (const askId of askIds)
        if (!askHoldUntil.has(askId))
          askHoldUntil.set(
            askId,
            conversationStore.askExpiresAtMs(askId) ??
              now + UNWATCHED_ASK_TITLE_HOLD_MS,
          )
    },
    { immediate: true, flush: 'sync' },
  )

  function clearTurnSignals(): void {
    tabActivity.setAgentTurnTabs([])
    const askIds = conversationStore.pendingAskIds
    for (const askId of askHoldUntil.keys())
      if (!askIds.includes(askId)) askHoldUntil.delete(askId)
    if (!conversationStore.awaitingApproval || askHoldUntil.size === 0)
      setAgentTabTitlePrefix(null)
    else
      holdAgentTabTitlePrefixUntil(
        Math.max(...askHoldUntil.values()),
        onIdentityChange,
      )
  }

  return { clearTurnSignals }
}
