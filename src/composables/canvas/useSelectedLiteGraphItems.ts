import { uniq } from 'es-toolkit'

import type { LGraphNode, Positionable } from '@/lib/litegraph/src/litegraph'
import { LGraphEventMode, Reroute } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { collectFromNodes } from '@/utils/graphTraversalUtil'
import { isLGraphGroup, isLGraphNode } from '@/utils/litegraphUtil'

export function useSelectedLiteGraphItems() {
  const canvasStore = useCanvasStore()

  const isIgnoredItem = (item: Positionable): boolean => {
    return item instanceof Reroute
  }

  const filterSelectableItems = (
    items: Set<Positionable>,
  ): Set<Positionable> => {
    const result = new Set<Positionable>()
    for (const item of items) {
      if (!isIgnoredItem(item)) {
        result.add(item)
      }
    }
    return result
  }

  const getSelectableItems = (): Set<Positionable> => {
    const { selectedItems } = canvasStore.getCanvas()
    return filterSelectableItems(selectedItems)
  }

  const hasSelectableItems = (): boolean => {
    return getSelectableItems().size > 0
  }

  const hasMultipleSelectableItems = (): boolean => {
    return getSelectableItems().size > 1
  }

  const getSelectedNodesShallow = (): LGraphNode[] =>
    uniq(
      [...(canvasStore.canvas?.selectedItems ?? [])].flatMap((item) => {
        if (isLGraphNode(item)) return [item]
        if (isLGraphGroup(item)) return [...item.children].filter(isLGraphNode)
        return []
      }),
    )

  const getSelectedNodes = (): LGraphNode[] => {
    const nodeArray = getSelectedNodesShallow()

    const hasSubgraphs = nodeArray.some(
      (node) => node.isSubgraphNode() && node.subgraph,
    )
    if (!hasSubgraphs) return nodeArray

    return collectFromNodes(nodeArray)
  }

  const areAllSelectedNodesInMode = (mode: LGraphEventMode): boolean => {
    const selectedNodeArray = getSelectedNodesShallow()
    return (
      selectedNodeArray.length > 0 &&
      selectedNodeArray.every((node) => node.mode === mode)
    )
  }

  const toggleSelectedNodesMode = (mode: LGraphEventMode): void => {
    const selectedNodeArray = getSelectedNodesShallow()
    const newModeForSelectedNode = areAllSelectedNodesInMode(mode)
      ? LGraphEventMode.ALWAYS
      : mode

    for (const selectedNode of selectedNodeArray)
      selectedNode.mode = newModeForSelectedNode
  }

  return {
    isIgnoredItem,
    filterSelectableItems,
    getSelectableItems,
    hasSelectableItems,
    hasMultipleSelectableItems,
    getSelectedNodesShallow,
    getSelectedNodes,
    areAllSelectedNodesInMode,
    toggleSelectedNodesMode,
  }
}
