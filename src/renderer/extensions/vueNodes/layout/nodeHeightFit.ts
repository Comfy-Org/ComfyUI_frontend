import type { NodeId } from '@comfyorg/graph-model/nodeId'

const heightFits = new Map<NodeId, () => void>()

/** Registers how a mounted Vue node fits its height to its widgets and previews; returns its unregister function. */
export function registerNodeHeightFit(nodeId: NodeId, fit: () => void) {
  heightFits.set(nodeId, fit)
  return () => {
    if (heightFits.get(nodeId) === fit) heightFits.delete(nodeId)
  }
}

/** Fits the mounted Vue node `nodeId`'s height to its widgets and previews, keeping its width; false when no Vue node is mounted for it. */
export function fitNodeHeight(nodeId: NodeId) {
  const fit = heightFits.get(nodeId)
  fit?.()
  return fit !== undefined
}
