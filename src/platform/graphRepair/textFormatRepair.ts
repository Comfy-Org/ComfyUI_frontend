import { t } from '@/i18n'
import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { planExpressionFold } from '@/platform/graphRepair/expressionFold'
import type { ExpressionFoldSkipReason } from '@/platform/graphRepair/expressionFold'
import { applyGraphRewrite } from '@/platform/graphRepair/graphRewrite'
import { reportRepair } from '@/platform/graphRepair/repairReport'
import { textFormatFold } from '@/platform/graphRepair/textFormatFold'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'

type UnchangedReason = ExpressionFoldSkipReason | 'failed'

function combineInOneUndoStep(graph: LGraph, nodes: readonly LGraphNode[]) {
  const plan = planExpressionFold(graph, nodes, textFormatFold)
  const changeTracker = useWorkflowStore().activeWorkflow?.changeTracker
  changeTracker?.beforeChange()
  try {
    const combined = plan.rewrites.filter((rewrite) =>
      applyGraphRewrite(graph, rewrite),
    ).length
    if (combined) {
      graph.rootGraph.updateExecutionOrder()
      graph.setDirtyCanvas(true, true)
    }
    const unchanged: UnchangedReason[] = [
      ...plan.skipped.map(({ reason }) => reason),
      ...Array<'failed'>(plan.rewrites.length - combined).fill('failed'),
    ]
    reportRepair({
      namespace: 'textFormatFold',
      changed: combined,
      changedMessage: t(
        'textFormatFold.combined',
        { count: combined },
        combined,
      ),
      unchanged,
    })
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
    label: label(rewrites.length),
    action: () => combineInOneUndoStep(graph, nodes),
  }
}

export function nodeTextFormatRepair(
  graph: LGraph,
  nodes: readonly LGraphNode[],
) {
  return repairItem('combineTextChains', graph, nodes, (count) =>
    t('textFormatFold.combineSelected', { count }, count),
  )
}

export function canvasTextFormatRepair(graph: LGraph) {
  return repairItem('combineAllTextChains', graph, graph.nodes, () =>
    t('textFormatFold.combineAll'),
  )
}
