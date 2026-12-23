import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'

import type { ResolvedErrorMessage } from '@/platform/workflowErrors/errorCatalog/types'

export interface ErrorItem extends ResolvedErrorMessage {
  message: string
  details?: string
  isRuntimeError?: boolean
  exceptionType?: string
  jobId?: string
}

export interface ErrorCardData {
  id: string
  title: string
  nodeId?: NodeExecutionId
  rawNodeId?: string
  nodeTitle?: string
  graphNodeId?: string
  errors: ErrorItem[]
}

export type ErrorGroupSeverity = 'error' | 'missing' | 'warning'

interface ErrorGroupBase extends Omit<ResolvedErrorMessage, 'displayTitle'> {
  groupKey: string
  displayTitle: string
  count: number
  priority: number
  severity: ErrorGroupSeverity
  blockedLastRun: boolean
}

export type ErrorGroup =
  | (ErrorGroupBase & {
      type: 'execution'
      cards: ErrorCardData[]
    })
  | (ErrorGroupBase & {
      type: 'missing_node'
    })
  | (ErrorGroupBase & {
      type: 'swap_nodes'
    })
  | (ErrorGroupBase & {
      type: 'missing_model'
    })
  | (ErrorGroupBase & {
      type: 'missing_media'
    })
