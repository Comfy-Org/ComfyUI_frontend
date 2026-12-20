import type { LLink } from '@comfyorg/graph-model/entityRegistry'
import { UNASSIGNED_NODE_ID, toNodeId } from '@comfyorg/graph-model/nodeId'

import type { ISerialisedNode } from '@comfyorg/graph-model/serialisation'
import type { EndpointPatch } from '@/stores/linkStore'
import type { NodeId } from '@comfyorg/graph-model/nodeId'

export function countRequestedNodeIds(
  nodesData: readonly ISerialisedNode[] | undefined,
): Map<NodeId, number> {
  const counts = new Map<NodeId, number>()
  if (!nodesData) return counts
  for (const nodeData of nodesData) {
    const requestedId = toNodeId(nodeData.id)
    counts.set(requestedId, (counts.get(requestedId) ?? 0) + 1)
  }
  return counts
}

export function recordUnambiguousRemint(
  remintedIds: Map<NodeId, NodeId>,
  requestedIdCounts: ReadonlyMap<NodeId, number>,
  requestedId: NodeId,
  finalId: NodeId,
): void {
  if (requestedId === UNASSIGNED_NODE_ID) return
  if (requestedIdCounts.get(requestedId) === 1) {
    remintedIds.set(requestedId, finalId)
  }
}

export function getRemintedEndpointPatch(
  link: LLink,
  remintedIds: ReadonlyMap<NodeId, NodeId>,
): EndpointPatch | undefined {
  const originNodeId = remintedIds.get(link.origin_id)
  const targetNodeId = remintedIds.get(link.target_id)
  if (originNodeId === undefined && targetNodeId === undefined) return
  return {
    ...(originNodeId === undefined ? {} : { originNodeId }),
    ...(targetNodeId === undefined ? {} : { targetNodeId }),
  }
}
