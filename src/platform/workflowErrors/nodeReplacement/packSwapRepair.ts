import { t } from '@/i18n'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useNodeReplacementStore } from '@/platform/workflowErrors/nodeReplacement/nodeReplacementStore'
import { useNodeReplacement } from '@/platform/workflowErrors/nodeReplacement/useNodeReplacement'

type Store = ReturnType<typeof useNodeReplacementStore>

const swaps = {
  useCompatibleReplacement: (store: Store, node: LGraphNode) =>
    store.getInstalledPackSwap(node, 'compatibility'),
  useOriginalNode: (store: Store, node: LGraphNode) =>
    store.getInstalledOriginal(node)
}

/** The Use Compatible Replacement or Use Original Node repair for the nodes that have one. */
export function packSwapRepair(
  nodes: readonly LGraphNode[],
  id: keyof typeof swaps
) {
  const store = useNodeReplacementStore()
  const swapFor = (node: LGraphNode) => swaps[id](store, node)
  const eligible = nodes.filter(swapFor)
  if (!eligible.length) return undefined
  return {
    id,
    label: t(
      `nodeReplacement.${id}`,
      { count: eligible.length },
      eligible.length
    ),
    action: () => useNodeReplacement().replaceInstalledNodes(eligible, swapFor)
  }
}
