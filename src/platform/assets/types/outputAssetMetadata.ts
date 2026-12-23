import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'

export interface OutputAssetMetadata extends Record<string, unknown> {
  jobId: string
  nodeId?: string | number
  subfolder: string
  executionTimeInSeconds?: number
  format?: string
  workflow?: ComfyWorkflowJSON
  outputCount?: number
  allOutputs?: AugmentedResultItem[]
  assetId?: string
  can_delete?: boolean
}

function isOutputAssetMetadata(
  metadata: Record<string, unknown> | undefined,
): metadata is OutputAssetMetadata {
  return (
    !!metadata &&
    typeof metadata.jobId === 'string' &&
    typeof metadata.subfolder === 'string'
  )
}

export function getOutputAssetMetadata(
  userMetadata: Record<string, unknown> | undefined,
): OutputAssetMetadata | null {
  if (isOutputAssetMetadata(userMetadata)) {
    return userMetadata
  }
  return null
}
