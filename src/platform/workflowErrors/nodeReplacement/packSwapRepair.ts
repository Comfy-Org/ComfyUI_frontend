import { t } from '@/i18n'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useNodeReplacementStore } from '@/platform/workflowErrors/nodeReplacement/nodeReplacementStore'
import type { PackSwapKind } from '@/platform/workflowErrors/nodeReplacement/types'
import { useNodeReplacement } from '@/platform/workflowErrors/nodeReplacement/useNodeReplacement'

const repairIds = {
  compatibility: 'useCompatibleReplacement',
  restore: 'useOriginalNode'
} as const satisfies Record<PackSwapKind, string>

/** The Use Compatible Replacement or Use Original Node repair for the nodes that have one. */
export function packSwapRepair(
  nodes: readonly LGraphNode[],
  kind: PackSwapKind
) {
  const store = useNodeReplacementStore()
  const eligible = nodes.filter((node) =>
    store.getInstalledPackSwap(node, kind)
  )
  if (!eligible.length) return undefined
  return {
    id: repairIds[kind],
    label: t(
      `nodeReplacement.${repairIds[kind]}`,
      { count: eligible.length },
      eligible.length
    ),
    action: () =>
      useNodeReplacement().replaceInstalledNodes(eligible, (node) =>
        store.getInstalledPackSwap(node, kind)
      )
  }
}
