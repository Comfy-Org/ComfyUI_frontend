import { showNodeOptions } from '@/composables/graph/useMoreOptionsMenu'
import { useNodeEventHandlers } from '@/renderer/extensions/vueNodes/composables/useNodeEventHandlers'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { SlotDirection } from '@comfyorg/graph-model/slotId'

/** Opens the node options menu for a right-clicked slot, with that slot's actions. */
export function useSlotContextMenu({
  nodeId,
  index,
  direction
}: {
  nodeId?: NodeId
  index: number
  direction: SlotDirection
}) {
  const { handleNodeRightClick } = useNodeEventHandlers()

  function onContextMenu(event: MouseEvent) {
    if (nodeId === undefined) return
    event.preventDefault()
    event.stopPropagation()
    handleNodeRightClick(event, nodeId)
    showNodeOptions(event, { nodeId, slot: { direction, index } })
  }

  return { onContextMenu }
}
