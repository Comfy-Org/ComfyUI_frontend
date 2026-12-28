import { LGraphEventMode } from '@comfyorg/litegraph/litegraph'

import { useSelectedLiteGraphItems } from '@/composables/canvas/useSelectedLiteGraphItems'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { fitNodeHeight } from '@/renderer/extensions/vueNodes/layout/nodeHeightFit'
import { useApp } from '@/scripts/appInstance'
import { filterOutputNodes } from '@/utils/nodeFilterUtil'

/**
 * Composable for handling node information and utility operations
 */
export function useSelectedNodeActions() {
  const { getSelectedNodes, getSelectedNodesShallow, toggleSelectedNodesMode } =
    useSelectedLiteGraphItems()
  const commandStore = useCommandStore()
  const workflowStore = useWorkflowStore()

  const fitSelectedNodeHeights = () => {
    const changeTracker = workflowStore.activeWorkflow?.changeTracker
    changeTracker?.beforeChange()
    try {
      for (const node of getSelectedNodesShallow()) {
        if (node.pinned || node.flags.collapsed) continue
        if (!fitNodeHeight(node.id))
          node.setSize([node.size[0], node.computeSize()[1]])
      }
    } finally {
      changeTracker?.afterChange()
    }
    useApp().canvas.setDirty(true, true)
  }

  const toggleNodeCollapse = () => {
    const selectedNodes = getSelectedNodes()
    selectedNodes.forEach((node) => {
      node.collapse()
    })

    useApp().canvas.setDirty(true, true)
    workflowStore.activeWorkflow?.changeTracker.captureCanvasState()
  }

  const toggleNodePin = () => {
    const selectedNodes = getSelectedNodes()
    selectedNodes.forEach((node) => {
      node.pin(!node.pinned)
    })

    useApp().canvas.setDirty(true, true)
    workflowStore.activeWorkflow?.changeTracker.captureCanvasState()
  }

  const toggleNodeBypass = () => {
    toggleSelectedNodesMode(LGraphEventMode.BYPASS)
    useApp().canvas.setDirty(true, true)
  }

  const runBranch = async () => {
    const selectedNodes = getSelectedNodes()
    const selectedOutputNodes = filterOutputNodes(selectedNodes)
    if (selectedOutputNodes.length === 0) return
    await commandStore.execute('Comfy.QueueSelectedOutputNodes')
  }

  return {
    fitSelectedNodeHeights,
    toggleNodeCollapse,
    toggleNodePin,
    toggleNodeBypass,
    runBranch,
  }
}
