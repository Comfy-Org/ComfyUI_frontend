import { t } from '@/i18n'
import type {
  IContextMenuValue,
  LGraphCanvas,
} from '@/lib/litegraph/src/litegraph'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  canvasRerouteRepair,
  nodeRerouteRepair,
} from '@/platform/graphRepair/rerouteNodeRepair'
import { canvasSetGetRepair } from '@/platform/graphRepair/setGetRepair'

export interface RepairMenuItem {
  id: string
  label: string
  action: () => void
}

function compact(items: (RepairMenuItem | undefined)[]): RepairMenuItem[] {
  return items.filter((item): item is RepairMenuItem => item !== undefined)
}

export function getNodeRepairItems(
  canvas: LGraphCanvas,
  node: LGraphNode,
): RepairMenuItem[] {
  const graph = canvas.graph
  if (!graph || canvas.state.readOnly || node.graph !== graph) return []
  const nodes = canvas.selectedItems.has(node)
    ? [...canvas.selectedItems].filter((item) => item instanceof LGraphNode)
    : [node]
  return compact([nodeRerouteRepair(graph, nodes)])
}

export function getCanvasRepairItems(canvas: LGraphCanvas): RepairMenuItem[] {
  const graph = canvas.graph
  if (!graph || canvas.state.readOnly) return []
  return compact([
    canvasRerouteRepair(graph),
    canvasSetGetRepair(canvas, graph),
  ])
}

export function toLitegraphRepairSection(
  items: readonly RepairMenuItem[],
): (IContextMenuValue | null)[] {
  if (!items.length) return []
  return [
    null,
    { content: t('contextMenu.Repair'), disabled: true },
    ...items.map((item) => ({ content: item.label, callback: item.action })),
  ]
}
