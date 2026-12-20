import { showNodeOptions } from '@/renderer/extensions/graphContextMenu/useMoreOptionsMenu'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useNodeEventHandlers } from '@/renderer/extensions/vueNodes/composables/useNodeEventHandlers'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { SlotDirection } from '@comfyorg/graph-model/slotId'

export function useSlotContextMenu({
  nodeId,
  index,
  direction,
}: {
  nodeId?: NodeId
  index: number
  direction: SlotDirection
}) {
  const { handleNodeRightClick } = useNodeEventHandlers()
  const canvasStore = useCanvasStore()

  function onContextMenu(event: MouseEvent) {
    const graph = canvasStore.currentGraph
    if (nodeId === undefined || !graph) return
    event.preventDefault()
    event.stopPropagation()
    handleNodeRightClick(event, nodeId)
    showNodeOptions(event, {
      nodeId,
      slot: { graphId: graph.id, direction, index },
    })
  }

  return { onContextMenu }
}
