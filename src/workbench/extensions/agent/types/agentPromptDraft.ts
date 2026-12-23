import type { ComposerAttachment } from '@/workbench/extensions/agent/types/composerAttachment'
import type { WorkflowReference } from '@/workbench/extensions/agent/types/workflowReference'

export interface AgentPromptDraft {
  text: string
  attachments?: ComposerAttachment[]
  workflowReferences?: WorkflowReference[]
}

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
