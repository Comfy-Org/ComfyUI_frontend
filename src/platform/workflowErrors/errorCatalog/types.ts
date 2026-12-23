import type { ExecutionErrorWsMessage } from '@comfyorg/api-client/executionTypes'
import type { PromptError } from '@comfyorg/api-client/types'

import type { MissingMediaGroup } from '@/platform/workflowErrors/missingMedia/types'
import type { MissingModelGroup } from '@/platform/workflowErrors/missingModel/types'
import type { MissingNodeType } from '@/platform/workflowErrors/nodeReplacement/types'
import type { NodeValidationError } from '@/utils/executionErrorUtil'

export type { NodeValidationError }

export interface ResolvedErrorMessage {
  catalogId?: string
  displayTitle?: string
  displayMessage?: string
  displayDetails?: string
  displayItemLabel?: string
  toastTitle?: string
  toastMessage?: string
  toastUnclamped?: true
}

export type ResolvedCatalogErrorMessage = ResolvedErrorMessage & {
  catalogId: string
}

export type ResolvedMissingErrorMessage = ResolvedErrorMessage & {
  displayTitle: string
  displayMessage: string
}

export type RunErrorMessageSource =
  | {
      kind: 'node_validation'
      error: NodeValidationError
      nodeDisplayName: string
    }
  | {
      kind: 'prompt'
      error: PromptError
      isCloud: boolean
    }
  | {
      kind: 'execution'
      error: Pick<
        ExecutionErrorWsMessage,
        'exception_type' | 'exception_message'
      >
      nodeDisplayName: string
    }

export type MissingErrorMessageSource =
  | {
      kind: 'missing_node'
      nodeTypes: MissingNodeType[]
      count: number
      isCloud: boolean
      deploymentLabel?: string
      buildLabel?: string
    }
  | {
      kind: 'swap_nodes'
      nodeTypes: MissingNodeType[]
      count: number
      isCloud: boolean
    }
  | {
      kind: 'missing_model'
      groups: MissingModelGroup[]
      count: number
      isCloud: boolean
      deploymentLabel?: string
      buildLabel?: string
    }
  | {
      kind: 'missing_media'
      groups: MissingMediaGroup[]
      count: number
      isCloud: boolean
    }
