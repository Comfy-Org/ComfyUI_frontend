import type { NodeExecutionOutput } from '@comfyorg/api-client/executionTypes'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import { parseNodeOutput } from '@comfyorg/api-client/results/resultItemParsing'

export function flattenNodeOutput([nodeId, nodeOutput]: [
  string | number,
  NodeExecutionOutput | null | undefined,
]): AugmentedResultItem[] {
  return parseNodeOutput(nodeId, nodeOutput)
}
