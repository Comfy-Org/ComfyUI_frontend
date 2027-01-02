import { t } from '@/i18n'
import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { planExpressionFold } from '@/platform/graphRepair/expressionFold'
import type { ExpressionFoldSkipReason } from '@/platform/graphRepair/expressionFold'
import { applyGraphRewrite } from '@/platform/graphRepair/graphRewrite'
import type { GraphRewrite } from '@/platform/graphRepair/graphRewrite'
import { reportRepair } from '@/platform/graphRepair/repairReport'
import { textFormatFold } from '@/platform/graphRepair/textFormatFold'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'

type UnchangedReason = ExpressionFoldSkipReason | 'failed'

function nodeCount(rewrites: readonly GraphRewrite[]): number {
  return rewrites.reduce((count, rewrite) => count + rewrite.remove.length, 0)
}

function convertInOneUndoStep(graph: LGraph, nodes: readonly LGraphNode[]) {
  const plan = planExpressionFold(graph, nodes, textFormatFold)
  const changeTracker = useWorkflowStore().activeWorkflow?.changeTracker
  changeTracker?.beforeChange()
  try {
    const applied = plan.rewrites.filter((rewrite) =>
      applyGraphRewrite(graph, rewrite),
    )
    if (applied.length) {
      graph.rootGraph.updateExecutionOrder()
      graph.setDirtyCanvas(true, true)
    }
    const converted = nodeCount(applied)
    const unchanged: UnchangedReason[] = [
      ...plan.skipped.map(({ reason }) => reason),
      ...Array<'failed'>(nodeCount(plan.rewrites) - converted).fill('failed'),
    ]
    reportRepair({ namespace: 'textFormatFold', changed: converted, unchanged })
  } finally {
    changeTracker?.afterChange()
  }
}

function repairItem(
  id: string,
  graph: LGraph,
  nodes: readonly LGraphNode[],
  label: (count: number) => string,
) {
  const { rewrites } = planExpressionFold(graph, nodes, textFormatFold)
  if (!rewrites.length) return undefined
  return {
    id,
    label: label(nodeCount(rewrites)),
    action: () => convertInOneUndoStep(graph, nodes),
  }
}

export function nodeTextFormatRepair(
  graph: LGraph,
  nodes: readonly LGraphNode[],
) {
  return repairItem('convertConcatenateText', graph, nodes, (count) =>
    t('textFormatFold.convertSelected', { count }, count),
  )
}

export function canvasTextFormatRepair(graph: LGraph) {
  return repairItem('convertAllConcatenateText', graph, graph.nodes, () =>
    t('textFormatFold.convertAll'),
  )
}
