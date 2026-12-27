import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { createSharedComposable } from '@vueuse/core'

import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useCanvasInteractions } from '@/renderer/core/canvas/useCanvasInteractions'
import { useNodeZIndex } from '@/renderer/extensions/vueNodes/composables/useNodeZIndex'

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

  /**
   * Handle node title updates
   * Updates the title in LiteGraph for persistence across sessions
   */
  function handleNodeTitleUpdate(nodeId: NodeId, newTitle: string) {
    if (!shouldHandleNodePointerEvents.value) return

    const node = getNode(nodeId)
    if (!node) return

    // Update the node title in LiteGraph for persistence
    node.title = newTitle

    // If this is a subgraph node, sync the subgraph name for breadcrumb reactivity
    if (node.isSubgraphNode()) {
      node.subgraph.name = newTitle
    }

    // The title is committed from a text input, which the history's key and
    // mouse checkpoints skip, so record it here. Otherwise the next Undo steps
    // over the rename and discards it with the edit before it.
    useWorkflowStore().activeWorkflow?.changeTracker.captureCanvasState()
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
