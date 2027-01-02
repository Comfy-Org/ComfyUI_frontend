import type {
  NodeExecutionOutput,
  ResultItem,
} from '@comfyorg/api-client/executionTypes'

type InputPreviewOutput = Pick<NodeExecutionOutput, 'images'> & {
  images: ResultItem[]
}

/** Values keyed by locator, plus each subgraph instance's own values grouped by locator and keyed by execution ID. */
export interface NodeOutputLayers<T = NodeExecutionOutput> {
  shared: Partial<Record<string, T>>
  instances: Partial<Record<string, Partial<Record<string, T>>>>
  inputPreviews?: Partial<Record<string, T>>
}

export function isInputPreviewOutput(
  output: { images?: (ResultItem | null)[] } | undefined,
): output is InputPreviewOutput {
  const images = output?.images
  return (
    Array.isArray(images) &&
    images.length > 0 &&
    images.every((image) => image?.type === 'input')
  )
}

/** Merges an incremental `executed` output into a prior one, concatenating fields that are arrays on both sides. */
export function mergeNodeOutput(
  existing: NodeExecutionOutput,
  incoming: NodeExecutionOutput,
): NodeExecutionOutput {
  const merged = { ...existing }
  for (const [key, value] of Object.entries(incoming)) {
    const prior = existing[key]
    merged[key] =
      Array.isArray(prior) && Array.isArray(value) ? prior.concat(value) : value
  }
  return merged
}
