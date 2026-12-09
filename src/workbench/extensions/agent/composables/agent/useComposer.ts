import type { ComposerAttachment } from '@/workbench/extensions/agent/types/composerAttachment'
import type { ComposerInsertionPoint } from '@/workbench/extensions/agent/types/composerPrompt'
import type { WorkflowReferenceMetadata } from '@/workbench/extensions/agent/types/workflowReference'
import { storeToRefs } from 'pinia'
import {
  computed,
  getCurrentScope,
  hasInjectionContext,
  inject,
  onScopeDispose
} from 'vue'
import { v4 as uuidv4 } from 'uuid'

import { useTelemetry } from '@comfyorg/telemetry'

import { composerPromptForSubmission } from '@/workbench/extensions/agent/utils/composerPrompt'
import type { AgentStarterPromptAttribution } from '@/workbench/extensions/agent/utils/starterPrompts'
import {
  composerStoreKey,
  useAgentComposerStore
} from '@/workbench/extensions/agent/stores/agent/agentComposerStore'

export interface UseComposerOptions {
  onSend: (text: string, attachments: ComposerAttachment[]) => void
  isRunning: () => boolean
  onStop: () => void
}

type ComposerSubmitIntent = 'keyboard' | 'explicit'

export function useComposer(options: UseComposerOptions) {
  const useStore =
    (hasInjectionContext() && inject(composerStoreKey, null)) ||
    useAgentComposerStore
  const store = useStore()
  const {
    draft,
    attachments,
    prompt,
    workflowReferences,
    promptEpoch,
    errorContext,
    errorReportAttached,
    pendingCaret
  } = storeToRefs(store)
  if (getCurrentScope()) onScopeDispose(store.releaseUnusedAssets)

  const canSend = computed(
    () =>
      (draft.value.trim().length > 0 ||
        prompt.value.references.length > 0 ||
        attachments.value.length > 0) &&
      !attachments.value.some((item) => item.uploading || item.validationError)
  )

  function submit(intent: ComposerSubmitIntent = 'explicit'): void {
    if (options.isRunning() && !canSend.value) {
      options.onStop()
      return
    }
    if (!canSend.value) return
    if (intent === 'keyboard' && store.rejectedDraftUnchanged) return
    options.onSend(
      composerPromptForSubmission(prompt.value).text.trim(),
      attachments.value
    )
  }

  /**
   * Puts an affordance's text in the composer. `starterPrompt` identifies the
   * empty-state chip it came from; it is what emits
   * `app:agent_starter_prompt_clicked` and what lets the resulting send be
   * attributed to that chip. New suggestion affordances need their own origin
   * contract instead of silently entering the starter-prompt population.
   */
  function insert(
    text: string,
    starterPrompt?: AgentStarterPromptAttribution
  ): void {
    const draftWasEmpty =
      !draft.value.trim() &&
      prompt.value.references.length === 0 &&
      attachments.value.length === 0
    store.setText(draft.value ? `${draft.value} ${text}` : text)
    if (!starterPrompt) {
      store.markSuggestedPrompt()
      return
    }
    const clickId = uuidv4()
    store.markSuggestedPrompt({
      id: starterPrompt.promptId,
      clickId
    })
    useTelemetry()?.trackAgentStarterPromptClicked({
      prompt_id: starterPrompt.promptId,
      prompt_index: starterPrompt.promptIndex,
      prompt_count: starterPrompt.promptCount,
      visible_prompt_count: starterPrompt.visiblePromptCount,
      prompt_text_hash: starterPrompt.promptTextHash,
      locale: starterPrompt.locale,
      click_id: clickId,
      draft_was_empty: draftWasEmpty
    })
  }

  function captureReferenceTarget(
    from?: number,
    to?: number,
    point?: ComposerInsertionPoint
  ) {
    const captured = store.captureReferenceInsertion(from, to, point)
    return {
      isLive: () => store.isCapturedInsertionLive(captured),
      insert: (reference: WorkflowReferenceMetadata) =>
        store.insertWorkflowReferenceInDraft(captured, reference)
    }
  }

  return {
    draft,
    attachments,
    prompt,
    promptEpoch,
    errorContext,
    errorReportAttached,
    pendingCaret,
    clearPendingCaret: store.clearPendingCaret,
    setErrorContext: store.setErrorContext,
    clearErrorContext: store.clearErrorContext,
    applyEditorPrompt: store.applyEditorPrompt,
    resolveSkillMetadata: store.resolveSkillMetadata,
    setInsertionPoint: store.setInsertionPoint,
    setSkillScope: store.setSkillScope,
    removeReference: store.removeReference,
    captureReferenceTarget,
    workflowReferences,
    canSend,
    submit,
    insert,
    setText: store.setText,
    replacePrompt: store.replacePrompt,
    addAttachment: store.addAttachment,
    referenceAttachment: store.referenceAttachment,
    updateAttachment: store.updateAttachment,
    removeAttachment: store.removeAttachment
  }
}
