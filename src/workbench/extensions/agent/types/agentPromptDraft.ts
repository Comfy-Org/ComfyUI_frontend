import type { ComposerAttachment } from '@/workbench/extensions/agent/types/composerAttachment'
import type { WorkflowReference } from '@/workbench/extensions/agent/types/workflowReference'

/** A prompt handed to the agent panel from outside it, with what the composer staged. */
export interface AgentPromptDraft {
  text: string
  attachments?: ComposerAttachment[]
  workflowReferences?: WorkflowReference[]
}
