import { countBy } from 'es-toolkit'

import { useToast } from '@/components/ui/toast/toastStore'
import {
  convertSetGetNodesToNamedLinks,
  countConvertibleSetGetNodes,
  setGetNodesIn,
  setGetSkipReason,
} from '@/core/graph/namedOutputs/setGetMigration'
import type { SetGetSkipReason } from '@/core/graph/namedOutputs/setGetMigration'
import { t } from '@/i18n'
import type {
  LGraph,
  LGraphCanvas,
  LGraphNode,
} from '@/lib/litegraph/src/litegraph'
import { createToastId } from '@/types/toastId'

const conversionToast = createToastId()

function unchangedSummary(unchanged: SetGetSkipReason[]): string | undefined {
  if (!unchanged.length) return undefined
  const reasons = Object.entries(countBy(unchanged, (reason) => reason))
    .map(
      ([reason, count]) =>
        `${t(`setGetConversion.reasons.${reason}`)} (${count})`,
    )
    .join(', ')
  return t(
    'setGetConversion.leftUnchanged',
    { count: unchanged.length, reasons },
    unchanged.length,
  )
}

function reportConversion(converted: number, unchanged: SetGetSkipReason[]) {
  const toast = useToast()
  const description = unchangedSummary(unchanged)
  const options = {
    id: conversionToast,
    description,
    duration: description ? 5000 : 3000,
  }
  if (converted)
    toast.success(
      t('setGetConversion.converted', { count: converted }, converted),
      options,
    )
  else if (description) toast.warning(t('setGetConversion.title'), options)
  else toast.dismiss(conversionToast)
}

/** Converts the workflow's Set/Get nodes, or only the scope nodes' names, in one undo step and reports what changed. */
export function convertSetGetNodes(
  canvas: LGraphCanvas,
  root: LGraph,
  scope?: readonly LGraphNode[],
): void {
  const before = setGetNodesIn(root, scope).length
  convertSetGetNodesToNamedLinks(canvas, root, scope)
  const remaining = setGetNodesIn(root, scope)
  reportConversion(before - remaining.length, remaining.map(setGetSkipReason))
}

function repairItem(
  id: string,
  canvas: LGraphCanvas,
  graph: LGraph,
  label: (count: number) => string,
  scope?: readonly LGraphNode[],
) {
  const root = graph.rootGraph
  const count = countConvertibleSetGetNodes(root, scope)
  if (!count) return undefined
  return {
    id,
    label: label(count),
    action: () => {
      if (
        canvas.graph?.rootGraph !== root ||
        canvas.state.readOnly ||
        canvas.selectOnly
      )
        return
      convertSetGetNodes(canvas, root, scope)
    },
  }
}

export function nodeSetGetRepair(
  canvas: LGraphCanvas,
  graph: LGraph,
  nodes: readonly LGraphNode[],
) {
  return repairItem(
    'convertSetGetNodes',
    canvas,
    graph,
    (count) => t('setGetConversion.convertSelected', { count }, count),
    nodes,
  )
}

export function canvasSetGetRepair(canvas: LGraphCanvas, graph: LGraph) {
  return repairItem('convertAllSetGetNodes', canvas, graph, () =>
    t('setGetConversion.convertAll'),
  )
}
