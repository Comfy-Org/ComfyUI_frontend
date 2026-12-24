import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { shallowReactive } from 'vue'

import type { UUID } from '@/utils/uuid'

type ScopedNodeKey = `${UUID}:${NodeId}`

const excludedNodeCounts = shallowReactive(new Map<ScopedNodeKey, number>())

/** Keeps a graph's node in full detail until the returned release is called. */
export function registerNodeCullingOptOut(
  graphId: UUID,
  nodeId: NodeId,
): () => void {
  const key: ScopedNodeKey = `${graphId}:${nodeId}`
  excludedNodeCounts.set(key, (excludedNodeCounts.get(key) ?? 0) + 1)

  let registered = true
  return () => {
    if (!registered) return
    registered = false

    const count = excludedNodeCounts.get(key) ?? 0
    if (count <= 1) excludedNodeCounts.delete(key)
    else excludedNodeCounts.set(key, count - 1)
  }
}

export function isNodeExcludedFromCulling(
  graphId: UUID,
  nodeId: NodeId,
): boolean {
  return excludedNodeCounts.has(`${graphId}:${nodeId}`)
}
