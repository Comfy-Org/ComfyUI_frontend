import { t } from '@/i18n'
import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { planExpressionFold } from '@/platform/graphRepair/expressionFold'
import { applyGraphRewrite } from '@/platform/graphRepair/graphRewrite'
import type { GraphRewrite } from '@/platform/graphRepair/graphRewrite'
import {
  load3dMeshSplit,
  load3dSplit,
} from '@/platform/graphRepair/load3dSplit'
import { mathExpressionFold } from '@/platform/graphRepair/mathExpressionFold'
import { planNodeSplit } from '@/platform/graphRepair/nodeSplit'
import { reportRepair } from '@/platform/graphRepair/repairReport'
import { textFormatFold } from '@/platform/graphRepair/textFormatFold'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'

interface RewritePlan {
  rewrites: GraphRewrite[]
  skipped: { reason: string }[]
}

interface RewriteRepair {
  plan: (graph: LGraph, nodes: readonly LGraphNode[]) => RewritePlan
  namespace:
    | 'textFormatFold'
    | 'mathExpressionFold'
    | 'load3dSplit'
    | 'load3dMeshSplit'
  id: string
}

const repairs: readonly RewriteRepair[] = [
  {
    plan: (graph, nodes) => planExpressionFold(graph, nodes, textFormatFold),
    namespace: 'textFormatFold',
    id: 'ConcatenateText',
  },
  {
    plan: (graph, nodes) =>
      planExpressionFold(graph, nodes, mathExpressionFold),
    namespace: 'mathExpressionFold',
    id: 'MathNodes',
  },
  {
    plan: (graph, nodes) => planNodeSplit(graph, nodes, load3dSplit),
    namespace: 'load3dSplit',
    id: 'Load3D',
  },
  {
    plan: (graph, nodes) => planNodeSplit(graph, nodes, load3dMeshSplit),
    namespace: 'load3dMeshSplit',
    id: 'Load3DRenderMesh',
  },
]

function nodeCount(rewrites: readonly GraphRewrite[]): number {
  return rewrites.reduce((count, rewrite) => count + rewrite.remove.length, 0)
}

function convertInOneUndoStep(
  { plan: planRewrites, namespace }: RewriteRepair,
  graph: LGraph,
  nodes: readonly LGraphNode[],
) {
  const plan = planRewrites(graph, nodes)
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
    const unchanged = [
      ...plan.skipped.map(({ reason }) => reason),
      ...Array<string>(nodeCount(plan.rewrites) - converted).fill('failed'),
    ]
    reportRepair({ namespace, changed: converted, unchanged })
  } finally {
    changeTracker?.afterChange()
  }
}

function repairItem(
  repair: RewriteRepair,
  graph: LGraph,
  nodes: readonly LGraphNode[],
  scope: 'convert' | 'convertAll',
) {
  const { rewrites } = repair.plan(graph, nodes)
  if (!rewrites.length) return undefined
  const count = nodeCount(rewrites)
  return {
    id: `${scope}${repair.id}`,
    label:
      scope === 'convert'
        ? t(`${repair.namespace}.convertSelected`, { count }, count)
        : t(`${repair.namespace}.convertAll`),
    action: () => convertInOneUndoStep(repair, graph, nodes),
  }
}

/** One repair per rewrite rule that can convert at least one of `nodes`. */
export function nodeRewriteRepairs(
  graph: LGraph,
  nodes: readonly LGraphNode[],
) {
  return repairs.map((repair) => repairItem(repair, graph, nodes, 'convert'))
}

/** One repair per rewrite rule that can convert at least one node in the graph. */
export function canvasRewriteRepairs(graph: LGraph) {
  return repairs.map((repair) =>
    repairItem(repair, graph, graph.nodes, 'convertAll'),
  )
}
