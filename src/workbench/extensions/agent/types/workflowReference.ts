import type { SkillReference } from './skillReference'

export interface WorkflowReferenceMetadata {
  id: string
  name: string
  unavailable?: boolean
}

export interface WorkflowReference extends WorkflowReferenceMetadata {
  /** UTF-16 offset in the prompt text, excluding reference tokens. */
  textOffset: number
}

export interface PromptSnapshot {
  text: string
  workflowReferences: WorkflowReference[]
  skillReference?: SkillReference
}

export type WorkflowReferenceOption =
  | { id: string; name: string }
  | {
      id?: undefined
      name: string
      tabPath: string
      saved?: true
      /** Folder path shown when another option shares this name. */
      location?: string
    }
