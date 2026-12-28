import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { useNodeDataStore } from '@comfyorg/graph-state/nodeDataStore'
import {
  getNodeByLocatorId,
  getNodeByState,
} from '@comfyorg/litegraph/utils/graphTraversalUtil'
import { toValue } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

import { useLiveGraphNode } from '@/composables/useLiveGraphNode'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

export function useWidgetHostNode(
  nodeId: MaybeRefOrGetter<NodeId>,
  nodeLocatorId?: MaybeRefOrGetter<NodeLocatorId | undefined>,
) {
  const canvasStore = useCanvasStore()
  const nodeDataStore = useNodeDataStore()
  return useLiveGraphNode(() => {
    const root = canvasStore.currentGraph?.rootGraph
    if (!root) return undefined
    const locatorId = toValue(nodeLocatorId)
    const owner = locatorId && getNodeByLocatorId(root, locatorId)
    if (owner) return owner
    const state = nodeDataStore.getNode(root.id, toValue(nodeId))
    return state && getNodeByState(root, state)
  })
}
