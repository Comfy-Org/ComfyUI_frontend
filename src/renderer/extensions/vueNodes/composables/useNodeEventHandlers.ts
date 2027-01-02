import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { createSharedComposable } from '@vueuse/core'

import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useCanvasInteractions } from '@/renderer/core/canvas/useCanvasInteractions'
import { useNodeZIndex } from '@/renderer/extensions/vueNodes/composables/useNodeZIndex'
import { renameGraphItem } from '@/utils/nodeTitleUtil'

function useNodeEventHandlersIndividual() {
  const canvasStore = useCanvasStore()
  const { shouldHandleNodePointerEvents } = useCanvasInteractions()
  const { bringNodeToFront } = useNodeZIndex()

  function getNode(nodeId: NodeId) {
    return canvasStore.currentGraph?.getNodeById(nodeId) ?? undefined
  }

  /**
   * Handle node collapse/expand state changes
   * Uses LiteGraph's native collapse method for proper state management
   */
  function handleNodeCollapse(nodeId: NodeId, collapsed: boolean) {
    if (!shouldHandleNodePointerEvents.value) return

    const node = getNode(nodeId)
    if (!node) return

    // Use LiteGraph's collapse method if the state needs to change
    const currentCollapsed = node.flags.collapsed ?? false
    if (currentCollapsed !== collapsed) {
      node.collapse()
    }
  }

  function handleNodeTitleUpdate(nodeId: NodeId, newTitle: string) {
    if (!shouldHandleNodePointerEvents.value) return

    const node = getNode(nodeId)
    if (!node) return

    renameGraphItem(node, newTitle)
  }

  /**
   * Handle node right-click context menu events
   * Integrates with LiteGraph's context menu system
   */
  function handleNodeRightClick(event: MouseEvent, nodeId: NodeId) {
    if (!shouldHandleNodePointerEvents.value) return

    if (!canvasStore.canvas) return

    const node = getNode(nodeId)
    if (!node) return

    event.preventDefault()

    const raise = !node.selected && !node.flags.pinned
    canvasStore.canvas.processSelect(node, event, true)
    if (raise) bringNodeToFront(nodeId)
  }

  return {
    handleNodeCollapse,
    handleNodeTitleUpdate,
    handleNodeRightClick,
  }
}

export const useNodeEventHandlers = createSharedComposable(
  useNodeEventHandlersIndividual,
)
