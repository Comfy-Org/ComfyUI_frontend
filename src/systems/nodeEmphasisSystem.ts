import { computed, onScopeDispose, shallowReactive, watch } from 'vue'

import { toSelectableKey } from '@/core/selection/selectionState'
import { isSelectedIn } from '@/core/selection/selectionStore'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { registerNodeEmphasisQuery } from '@/lib/litegraph/src/nodeEmphasis'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import type { GraphScope } from '@comfyorg/graph-model/graphScopeId'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'

const referenceSources = shallowReactive(new Set<() => NodeId | undefined>())

const referencedNodeIds = computed(() => {
  const ids = new Set<NodeId>()
  for (const source of referenceSources) {
    const id = source()
    if (id !== undefined) ids.add(id)
  }
  return ids
})

export function useNodeEmphasisSource(source: () => NodeId | undefined): void {
  referenceSources.add(source)
  onScopeDispose(() => referenceSources.delete(source))
}

export function isNodeEmphasized(
  scope: GraphScope | undefined,
  nodeId: NodeId,
): boolean {
  return (
    isSelectedIn(scope, toSelectableKey('node', nodeId)) ||
    referencedNodeIds.value.has(nodeId)
  )
}

function isCanvasNodeEmphasized(node: LGraphNode): boolean {
  return node.graph
    ? isNodeEmphasized(graphScopeOf(node.graph), node.id)
    : node.selected
}

export function useNodeEmphasis(): void {
  const canvasStore = useCanvasStore()
  onScopeDispose(registerNodeEmphasisQuery(isCanvasNodeEmphasized))
  watch(referencedNodeIds, () => canvasStore.canvas?.setDirty(true, false))
}
