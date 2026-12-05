import { t } from '@/i18n'
import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { planExpressionFold } from '@/platform/graphRepair/expressionFold'
import type {
  ExpressionFoldRule,
  ExpressionFoldSkipReason,
} from '@/platform/graphRepair/expressionFold'
import { applyGraphRewrite } from '@/platform/graphRepair/graphRewrite'
import type { GraphRewrite } from '@/platform/graphRepair/graphRewrite'
import { mathExpressionFold } from '@/platform/graphRepair/mathExpressionFold'
import { reportRepair } from '@/platform/graphRepair/repairReport'
import { textFormatFold } from '@/platform/graphRepair/textFormatFold'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'

type UnchangedReason = ExpressionFoldSkipReason | 'failed'

interface Fold {
  rule: ExpressionFoldRule
  namespace: 'textFormatFold' | 'mathExpressionFold'
  id: string
}

const folds: readonly Fold[] = [
  { rule: textFormatFold, namespace: 'textFormatFold', id: 'ConcatenateText' },
  {
    rule: mathExpressionFold,
    namespace: 'mathExpressionFold',
    id: 'MathNodes',
  },
]

function nodeCount(rewrites: readonly GraphRewrite[]): number {
  return rewrites.reduce((count, rewrite) => count + rewrite.remove.length, 0)
}

function convertInOneUndoStep(
  { rule, namespace }: Fold,
  graph: LGraph,
  nodes: readonly LGraphNode[],
) {
  const plan = planExpressionFold(graph, nodes, rule)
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
    reportRepair({ namespace, changed: converted, unchanged })
  } finally {
    changeTracker?.afterChange()
  }
}

function repairItem(
  fold: Fold,
  graph: LGraph,
  nodes: readonly LGraphNode[],
  scope: 'convert' | 'convertAll',
) {
  const { rewrites } = planExpressionFold(graph, nodes, fold.rule)
  if (!rewrites.length) return undefined
  const count = nodeCount(rewrites)
  return {
    id: `${scope}${fold.id}`,
    label:
      scope === 'convert'
        ? t(`${fold.namespace}.convertSelected`, { count }, count)
        : t(`${fold.namespace}.convertAll`),
    action: () => convertInOneUndoStep(fold, graph, nodes),
  }
}

/** One repair per fold rule that can convert at least one of `nodes`. */
export function nodeExpressionFoldRepairs(
  graph: LGraph,
  nodes: readonly LGraphNode[],
) {
  return folds.map((fold) => repairItem(fold, graph, nodes, 'convert'))
}

/** One repair per fold rule that can convert at least one node in the graph. */
export function canvasExpressionFoldRepairs(graph: LGraph) {
  return folds.map((fold) => repairItem(fold, graph, graph.nodes, 'convertAll'))
}
