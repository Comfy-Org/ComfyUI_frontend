import type { ExecutionErrorWsMessage } from '@comfyorg/api-client/executionTypes'
import type { PromptError } from '@comfyorg/api-client/types'

import type { MissingMediaGroup } from '@/platform/workflowErrors/missingMedia/types'
import type { MissingModelGroup } from '@/platform/workflowErrors/missingModel/types'
import type { MissingNodeType } from '@/platform/workflowErrors/nodeReplacement/types'
import type { NodeValidationError } from '@/utils/executionErrorUtil'

export type { NodeValidationError }

export interface ResolvedErrorMessage {
  catalogId?: string
  /** Category/title for the error panel. */
  displayTitle?: string
  /** Message for grouped panel/overlay display. */
  displayMessage?: string
  /** Detail copy for expanded panel rows. */
  displayDetails?: string
  /** Short item label for rows/actions, e.g. "KSampler - model". */
  displayItemLabel?: string
  /** Title for single-error overlays/toasts. */
  toastTitle?: string
  /** Message for single-error overlays/toasts. */
  toastMessage?: string
  /** Show the whole overlay message instead of clamping it. */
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
      /**
       * The deployment the editor runs on (FE-2434), named instead of Cloud;
       * absent on Comfy Cloud and outside Cloud.
       */
      deploymentLabel?: string
      /** The Build that deployment runs, named in its place when it has a name. */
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
      /**
       * The deployment the editor runs on (FE-2434), named instead of Cloud;
       * absent on Comfy Cloud and outside Cloud.
       */
      deploymentLabel?: string
      /** The Build that deployment runs, named in its place when it has a name. */
      buildLabel?: string
    }
  | {
      kind: 'missing_media'
      groups: MissingMediaGroup[]
      count: number
      isCloud: boolean
    }
