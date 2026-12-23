import type { NodeId } from '@comfyorg/graph-model/nodeId'

const heightFits = new Map<NodeId, () => void>()

export function registerNodeHeightFit(nodeId: NodeId, fit: () => void) {
  heightFits.set(nodeId, fit)
  return () => {
    if (heightFits.get(nodeId) === fit) heightFits.delete(nodeId)
  }
}

export function fitNodeHeight(nodeId: NodeId) {
  const fit = heightFits.get(nodeId)
  fit?.()
  return fit !== undefined
}
