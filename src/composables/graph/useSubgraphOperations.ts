import { useToast } from '@/components/ui/toast/toastStore'
import { useSelectedLiteGraphItems } from '@/composables/canvas/useSelectedLiteGraphItems'
import { t } from '@/i18n'
import { SubgraphNode } from '@/lib/litegraph/src/litegraph'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { onceNodeSizesMounted } from '@/renderer/core/layout/store/mountedNodeSizes'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { useSubgraphStore } from '@/stores/subgraphStore'

/**
 * Composable for handling subgraph-related operations
 */
export function useSubgraphOperations() {
  const { getSelectedNodes } = useSelectedLiteGraphItems()
  const canvasStore = useCanvasStore()
  const workflowStore = useWorkflowStore()
  const nodeOutputStore = useNodeOutputStore()
  const subgraphStore = useSubgraphStore()
  const toast = useToast()

  const convertToSubgraph = () => {
    const canvas = canvasStore.getCanvas()
    const graph = canvas.subgraph ?? canvas.graph
    if (!graph) {
      return null
    }
    if (!canvas.selectedItems.size) return

    const { node } = graph.convertToSubgraph(canvas.selectedItems)
    canvas.select(node)
    // Trigger change tracking
    workflowStore.activeWorkflow?.changeTracker.captureCanvasState()
  }

  const doUnpack = (
    subgraphNodes: SubgraphNode[],
    skipMissingNodes: boolean,
  ) => {
    const canvas = canvasStore.getCanvas()
    const graph = canvas.subgraph ?? canvas.graph
    if (!graph) return

    const changeTracker = workflowStore.activeWorkflow?.changeTracker
    let changed = false
    let refused = false
    for (const subgraphNode of subgraphNodes) {
      const unpacked = graph.unpackSubgraph(subgraphNode, {
        skipMissingNodes,
        onceMounted: (unpackedInto, nodeIds, correct) =>
          onceNodeSizesMounted(unpackedInto, nodeIds, () => {
            if (correct()) void changeTracker?.squashState()
          }),
      })
      if (!unpacked) {
        refused = true
        continue
      }
      nodeOutputStore.revokeSubgraphPreviews(subgraphNode, graph)
      changed = true
    }
    if (refused) {
      toast.error(t('g.error'), {
        description: t('g.subgraphUnpackFailed'),
      })
    }
    if (changed) changeTracker?.captureCanvasState()
  }

  const unpackSubgraph = () => {
    const canvas = canvasStore.getCanvas()
    const graph = canvas.subgraph ?? canvas.graph

    if (!graph) {
      return
    }

    const selectedItems = Array.from(canvas.selectedItems)
    const subgraphNodes = selectedItems.filter(
      (item): item is SubgraphNode => item instanceof SubgraphNode,
    )

    if (subgraphNodes.length === 0) {
      return
    }
    doUnpack(subgraphNodes, true)
  }

  const addSubgraphToLibrary = async () => {
    const selectedItems = Array.from(canvasStore.selectedItems)
    const subgraphNodes = selectedItems.filter(
      (item): item is SubgraphNode => item instanceof SubgraphNode,
    )
    if (subgraphNodes.length !== 1) {
      return
    }
    await subgraphStore.publishSubgraph()
  }

  const isSubgraphSelected = (): boolean => {
    const selectedItems = Array.from(canvasStore.selectedItems)
    return selectedItems.some((item) => item instanceof SubgraphNode)
  }

  const hasSelectableNodes = (): boolean => {
    return getSelectedNodes().length > 0
  }

  return {
    convertToSubgraph,
    unpackSubgraph,
    addSubgraphToLibrary,
    isSubgraphSelected,
    hasSelectableNodes,
  }
}
