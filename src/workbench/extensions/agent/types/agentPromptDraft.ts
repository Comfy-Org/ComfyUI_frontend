import type { ComposerAttachment } from '@/workbench/extensions/agent/types/composerAttachment'
import type { WorkflowReference } from '@/workbench/extensions/agent/types/workflowReference'

/** A prompt handed to the agent panel from outside it, with what the composer staged. */
export interface AgentPromptDraft {
  text: string
  attachments?: ComposerAttachment[]
  workflowReferences?: WorkflowReference[]
}

/** Whether a draft has anything to send: text, an attachment or a workflow reference, as the composer allows. */
export function hasAgentPromptDraftContent(
  draft: AgentPromptDraft | undefined,
): draft is AgentPromptDraft {
  return (
    !!draft &&
    (draft.text.trim() !== '' ||
      !!draft.attachments?.length ||
      !!draft.workflowReferences?.length)
  )
}
