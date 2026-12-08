import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { Size2D } from '@comfyorg/shared-frontend-utils/geometry'

interface MountedNodeResize {
  minimumAt(width: number): Size2D
  requestedSize(drawn: Size2D): Size2D
}

const views = new Map<NodeId, MountedNodeResize>()

/** Publishes a mounted node's resize contract; returns a function that withdraws it. */
export function bindMountedNodeResize(
  id: NodeId,
  view: MountedNodeResize
): () => void {
  views.set(id, view)
  return () => {
    if (views.get(id) === view) views.delete(id)
  }
}

export function mountedNodeResize(id: NodeId): MountedNodeResize | undefined {
  return views.get(id)
}
