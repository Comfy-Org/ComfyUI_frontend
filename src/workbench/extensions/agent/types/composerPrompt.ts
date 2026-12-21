import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'
import type { SelectedNode } from '@/workbench/extensions/agent/composables/agent/useCanvasSelection'
import { selectedNodeKey } from '@/workbench/extensions/agent/composables/agent/useCanvasSelection'

import type { ComposerAttachment } from './composerAttachment'
import type { SkillReference } from './skillReference'
import type { WorkflowReference } from './workflowReference'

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

/** A caret request; `'end'` resolves against the editor's document when handled. */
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
      return `${reference.node.title} #${reference.node.address ?? reference.node.id}`
    case 'asset':
      return reference.attachment.name
    case 'error':
      return reference.context.label
  }
}
