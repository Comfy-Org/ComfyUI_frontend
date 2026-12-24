import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { UUID } from '@comfyorg/graph-model/uuid'
import type { Point2D as Point } from '@comfyorg/shared-frontend-utils/geometry'

import type { OwnerGraph } from '#/graphOwner'

import { layoutStore } from './layoutStore'
import type { LayoutSource } from './types'

export function useLayoutMutations(source: LayoutSource) {
  const moveNode = (
    rootGraphId: UUID,
    nodeId: NodeId,
    position: Point,
  ): void => {
    const existing = layoutStore.getNodeLayout(rootGraphId, nodeId)
    if (!existing) return

    layoutStore.applyOperation({
      type: 'moveNode',
      graphId: rootGraphId,
      nodeId,
      position,
      timestamp: Date.now(),
      source,
    })
  }

  function batchMoveNodes(
    rootGraphId: UUID,
    updates: Array<{ nodeId: NodeId; position: Point }>,
  ): void {
    if (updates.length === 0) return

    const nodeBoundsUpdates = updates.flatMap(({ nodeId, position }) => {
      const existing = layoutStore.getNodeLayout(rootGraphId, nodeId)
      if (!existing) return []

      return [
        {
          nodeId,
          bounds: {
            x: position.x,
            y: position.y,
            width: existing.size.width,
            height: existing.size.height,
          },
        },
      ]
    })

    if (nodeBoundsUpdates.length === 0) return
    layoutStore.batchUpdateNodeBounds(rootGraphId, nodeBoundsUpdates, {
      source,
    })
  }

  const setNodeZIndex = (
    rootGraphId: UUID,
    nodeId: NodeId,
    zIndex: number,
  ): void => {
    const existing = layoutStore.getNodeLayout(rootGraphId, nodeId)
    if (!existing) return

    layoutStore.applyOperation({
      type: 'setNodeZIndex',
      graphId: rootGraphId,
      nodeId,
      zIndex,
      timestamp: Date.now(),
      source,
    })
  }

  const bringNodeToFront = (rootGraphId: UUID, nodeId: NodeId): void => {
    setNodeZIndex(rootGraphId, nodeId, layoutStore.allocateZIndex())
  }

  const setNodeOrder = (
    graph: Pick<OwnerGraph, 'rootGraph'> & {
      readonly _nodes: readonly { readonly id: NodeId }[]
    },
    nodeId: NodeId,
    order: 'front' | 'back',
  ): void => {
    const rootGraphId = graph.rootGraph.id
    if (!graph._nodes.some((node) => node.id === nodeId)) return
    if (!layoutStore.getNodeLayout(rootGraphId, nodeId)) return

    const zIndex =
      order === 'front'
        ? layoutStore.allocateZIndex()
        : graph._nodes.reduce(
            (lowest, node) =>
              Math.min(
                lowest,
                layoutStore.getNodeLayout(rootGraphId, node.id)?.zIndex ?? 0,
              ),
            0,
          ) - 1
    setNodeZIndex(rootGraphId, nodeId, zIndex)
  }

  return {
    moveNode,
    batchMoveNodes,
    setNodeZIndex,
    bringNodeToFront,
    setNodeOrder,
  }
}
