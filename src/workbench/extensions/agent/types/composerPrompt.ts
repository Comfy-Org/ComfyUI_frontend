import type { SelectedNode } from '@/workbench/extensions/agent/composables/agent/useCanvasSelection'
import { selectedNodeKey } from '@/workbench/extensions/agent/composables/agent/useCanvasSelection'
import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'
import type { ComposerAttachment } from './composerAttachment'
import type { WorkflowReference } from './workflowReference'
import type { SkillReference } from './skillReference'

export type ComposerReference =
  | (WorkflowReference & { kind: 'workflow' })
  | (SkillReference & {
      kind: 'skill'
      scope: string
      resolvePastedName?: true
    })
  | {
      kind: 'node'
      node: SelectedNode
      scope: string
      textOffset: number
    }
  | {
      kind: 'asset'
      attachment: ComposerAttachment
      textOffset: number
    }
  | {
      kind: 'error'
      id: string
      context: AgentErrorContext
      textOffset: number
    }

export interface ComposerPrompt {
  text: string
  references: ComposerReference[]
}

export interface ComposerInsertionPoint {
  textOffset: number
  referenceIndex: number
}

// A caret the editor should place when it next can. 'end' is resolved against
// the document the editor holds at that moment, not the draft at request time.
export type ComposerCaretRequest = ComposerInsertionPoint | 'end'

export function composerReferenceKey(reference: ComposerReference): string {
  switch (reference.kind) {
    case 'workflow':
      return `workflow:${reference.id}`
    case 'skill':
      return `skill:${reference.name}`
    case 'node':
      return `node:${JSON.stringify([reference.scope, selectedNodeKey(reference.node)])}`
    case 'asset':
      return `asset:${reference.attachment.id}`
    case 'error':
      return `error:${reference.id}`
  }
}

export function composerReferenceName(reference: ComposerReference): string {
  switch (reference.kind) {
    case 'workflow':
      return reference.name
    case 'skill':
      return reference.name
    case 'node':
      return `${reference.node.title} #${reference.node.id}`
    case 'asset':
      return reference.attachment.name
    case 'error':
      return reference.context.label
  }
}
