import { until } from '@vueuse/core'
import { v4 as uuidv4 } from 'uuid'
import type { Ref } from 'vue'
import { computed, nextTick, watch } from 'vue'

import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import type { PendingSendFailure } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentPromptQueueStore } from '@/workbench/extensions/agent/stores/agent/agentPromptQueueStore'
import { useAgentWorkflowTabBindingStore } from '@/workbench/extensions/agent/stores/agent/agentWorkflowTabBindingStore'
import { queuedNodesFor } from '@/workbench/extensions/agent/stores/agent/promptQueueState'
import type { PromptQueueItem } from '@/workbench/extensions/agent/stores/agent/promptQueueState'
import { promptSkillCount } from '@/workbench/extensions/agent/utils/composerPrompt'
import { parseSkillReferenceText } from '@/workbench/extensions/agent/utils/skillReferenceText'

import { draftKeyForOrigin } from './useAgentChatDrafts'
import type { useAgentDraftReconciliation } from './useAgentDraftReconciliation'
import type { useAgentDraftSubmission } from './useAgentDraftSubmission'
import { useAgentPromptQueue } from './useAgentPromptQueue'
import type { useAgentSubmissionPrerequisites } from './useAgentSubmissionPrerequisites'
import type { useAgentTurnDispatch } from './useAgentTurnDispatch'

interface AgentQueuedSendOptions {
  dispatch: Pick<
    ReturnType<typeof useAgentTurnDispatch>,
    'sendTurn' | 'dispatchRetry'
  >
  drafts: Pick<
    ReturnType<typeof useAgentDraftReconciliation>,
    | 'chatDrafts'
    | 'activeBlankChatTabPath'
    | 'holdPendingSend'
    | 'releasePendingSendUnlessHeld'
    | 'transferPendingSend'
  >
  submitDraft: ReturnType<typeof useAgentDraftSubmission>['submit']
  ensureRetryAllowed: ReturnType<
    typeof useAgentSubmissionPrerequisites
  >['ensureRetryAllowed']
  takeConsentDeclined: (clientMessageId: string) => boolean
  isBusy: () => boolean
  currentChatReady: Readonly<Ref<boolean>>
  selectedTargetPath: () => string | undefined
  savingReferenceFor: (draftKey: string) => boolean
  deferCapture: () => void
}

function canRetryPendingFailure(
  failure: PendingSendFailure | undefined,
): boolean {
  if (!failure || failure.retryable === false) return false
  if (failure.kind === 'disowned' || failure.kind === 'target_unavailable')
    return false
  if (failure.kind !== 'retry_after') return true
  return failure.retryAtMs === undefined || failure.retryAtMs <= Date.now()
}

/**
 * Pumps the Agent prompt queue and retries failed pending sends through the
 * turn-dispatch commands, so queued, retried and immediate sends share one
 * dispatch path.
 */
export function useAgentQueuedSend({
  dispatch,
  drafts,
  submitDraft,
  ensureRetryAllowed,
  takeConsentDeclined,
  isBusy,
  currentChatReady,
  selectedTargetPath,
  savingReferenceFor,
  deferCapture,
}: AgentQueuedSendOptions) {
  const conversationStore = useAgentConversationStore()
  const promptQueueStore = useAgentPromptQueueStore()
  const workflowStore = useWorkflowStore()
  const workspaceStore = useTeamWorkspaceStore()
  const bindingStore = useAgentWorkflowTabBindingStore()
  const { chatDrafts } = drafts

  const busy = computed(isBusy)

  function queuedNodesAt(item: PromptQueueItem, target: ComfyWorkflow | null) {
    const movedToCopy =
      item.target !== null &&
      target !== null &&
      bindingStore.isSaveAsCopyOf(target, item.target)
    return queuedNodesFor(item, movedToCopy ? item.target : target)
  }

  const { handleComposerSend, settleActiveAndPump } = useAgentPromptQueue({
    isBusy: () => busy.value,
    submitDraft,
    sendItem: async (item) => {
      const startGeneration = chatDrafts.draftGeneration.value
      const clientMessageId = uuidv4()
      const parsed = parseSkillReferenceText(item.text, item.references)
      drafts.holdPendingSend(
        clientMessageId,
        item.attachments.map(({ id }) => id),
        {
          tabPath:
            drafts.activeBlankChatTabPath.value ??
            workflowStore.activeWorkflow?.path ??
            item.target?.path ??
            selectedTargetPath(),
          text: item.text,
          workflowReferences: item.references,
          expectedText: parsed.text,
          expectedSkillName: parsed.skillReference?.name,
          knownTurnIds: conversationStore.knownUserTurnIds(),
        },
      )
      try {
        const outcome = await dispatch.sendTurn(
          item.text,
          item.attachments,
          (target) => queuedNodesAt(item, target),
          item.references,
          {
            clientMessageId,
            inputMethod: 'typed',
            starterPrompt: null,
            skillCount: promptSkillCount(item.prompt),
          },
          undefined,
          () =>
            promptQueueStore.runningId === item.id &&
            chatDrafts.draftGeneration.value === startGeneration,
        )
        if (outcome === 'withdrawn') {
          const declined = takeConsentDeclined(clientMessageId)
          return declined ||
            chatDrafts.draftGeneration.value === startGeneration
            ? 'withdrawn'
            : 'deferred'
        }
        return outcome === 'sent'
      } finally {
        drafts.releasePendingSendUnlessHeld(clientMessageId)
      }
    },
    deferCapture,
  })
  watch(
    [busy, chatDrafts.draftKey],
    ([isNowBusy, key], [wasBusy, previousKey]) => {
      if (!isNowBusy && (wasBusy || key !== previousKey))
        void settleActiveAndPump()
    },
  )
  void until(currentChatReady)
    .toBe(true)
    .then(nextTick)
    .then(() => {
      if (promptQueueStore.runningId) void settleActiveAndPump()
    })

  function retryablePendingSend(clientMessageId: string) {
    const pending = conversationStore.getPendingSend(clientMessageId)
    if (!pending || pending.status !== 'failed') return null
    if (
      (pending.workspaceId ?? null) !==
      (workspaceStore.activeWorkspaceId ?? null)
    )
      return null
    if (!canRetryPendingFailure(pending.failure)) return null
    if (
      savingReferenceFor(draftKeyForOrigin(pending.origin)) ||
      conversationStore.isOriginBusy(pending.origin)
    )
      return null
    return pending
  }

  async function retryPendingSend(clientMessageId: string): Promise<void> {
    if (!retryablePendingSend(clientMessageId)) return
    if (!(await ensureRetryAllowed())) return

    const retryClientMessageId = uuidv4()
    const retried = conversationStore.retryPendingSend(
      clientMessageId,
      retryClientMessageId,
    )
    if (!retried) return
    drafts.transferPendingSend(
      clientMessageId,
      retryClientMessageId,
      retried.origin.kind === 'thread' ? retried.origin.threadId : null,
    )
    await dispatch.dispatchRetry(retryClientMessageId, retried)
  }

  return { handleComposerSend, retryPendingSend }
}
