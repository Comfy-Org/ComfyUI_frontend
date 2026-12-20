import type {
  LGraph,
  LGraphNode,
  Subgraph,
} from '@comfyorg/graph-model/entityRegistry'
import type { INodeSlot } from '@comfyorg/graph-model/interfaces'
import type { ResultItemType } from '@comfyorg/api-client/resultItemTypeSchema'

export const isAbortError = (
  err: unknown,
): err is DOMException & { name: 'AbortError' } =>
  err instanceof DOMException && err.name === 'AbortError'

export const isSubgraph = (
  item: LGraph | Subgraph | undefined | null,
): item is Subgraph => item?.isRootGraph === false

export const isNonNullish = <T>(item: T | undefined | null): item is T =>
  item != null

export const isSubgraphIoNode = (
  node: Omit<LGraphNode, 'constructor'> & {
    constructor?: LGraphNode['constructor']
  },
): node is LGraphNode & {
  constructor: { comfyClass: 'SubgraphInputNode' | 'SubgraphOutputNode' }
} => {
  const nodeClass = node.constructor?.comfyClass
  return nodeClass === 'SubgraphInputNode' || nodeClass === 'SubgraphOutputNode'
}

export const isSlotObject = (obj: unknown): obj is INodeSlot => {
  return (
    obj !== null &&
    typeof obj === 'object' &&
    'name' in obj &&
    'type' in obj &&
    'boundingRect' in obj
  )
}

export const isResultItemType = (
  value: string | undefined,
): value is ResultItemType => {
  return value === 'input' || value === 'output' || value === 'temp'
}
