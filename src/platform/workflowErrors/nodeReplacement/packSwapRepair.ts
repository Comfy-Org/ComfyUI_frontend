import { t } from '@/i18n'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useNodeReplacementStore } from '@/platform/workflowErrors/nodeReplacement/nodeReplacementStore'
import { useNodeReplacement } from '@/platform/workflowErrors/nodeReplacement/useNodeReplacement'

const swaps = {
  useCompatibleReplacement(node: LGraphNode) {
    return useNodeReplacementStore().getInstalledPackSwap(node)
  },
  useOriginalNode(node: LGraphNode) {
    return useNodeReplacementStore().getInstalledOriginal(node)
  }
}

/** The Use Compatible Replacement or Use Original Node repair for the nodes that have one. */
export function packSwapRepair(
  nodes: readonly LGraphNode[],
  id: keyof typeof swaps
) {
  const eligible = nodes.filter(swaps[id])
  if (!eligible.length) return undefined
  return {
    id,
    label: t(
      `nodeReplacement.${id}`,
      { count: eligible.length },
      eligible.length
    ),
    action: () =>
      useNodeReplacement().replaceInstalledNodes(eligible, swaps[id])
  }
}
