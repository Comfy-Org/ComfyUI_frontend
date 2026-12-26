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
import {
  convertPrimitiveNodes,
  planPrimitiveNodeConversion,
} from '@/platform/graphRepair/primitiveNodeConversion'
import { reportRepair } from '@/platform/graphRepair/repairReport'
import { textFormatFold } from '@/platform/graphRepair/textFormatFold'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useApp } from '@/scripts/appInstance'

interface RewritePlan {
  sourceCount: number
  skipped: { reason: string }[]
  execute: () => number
}

interface RewriteRepair {
  plan: (graph: LGraph, nodes: readonly LGraphNode[]) => RewritePlan
  namespace:
    | 'primitiveConversion'
    | 'textFormatFold'
    | 'mathExpressionFold'
    | 'load3dSplit'
    | 'load3dMeshSplit'
  id: string
}

const repairs: readonly RewriteRepair[] = [
  {
    plan: (graph, nodes) => {
      const plan = planPrimitiveNodeConversion(graph, nodes)
      return {
        sourceCount: plan.convertible.length,
        skipped: plan.skipped,
        execute: () => {
          const canvas = useApp().canvas
          const selectedSources = plan.convertible
            .map(({ node }) => node)
            .filter((node) => canvas.selectedItems.has(node))
          const selectedIds = new Set(selectedSources.map(({ id }) => id))
          const converted = convertPrimitiveNodes(graph, plan.convertible)
          const selected = converted.filter(({ id }) => selectedIds.has(id))
          if (selected.length) {
            const replacedIds = new Set(selected.map(({ id }) => id))
            for (const node of selectedSources.filter(({ id }) =>
              replacedIds.has(id),
            ))
              canvas.deselect(node)
            canvas.selectItems(selected, true)
          }
          return converted.length
        },
      }
    },
    namespace: 'primitiveConversion',
    id: 'PrimitiveNodes',
  },
  {
    plan: (graph, nodes) =>
      planRewrites(graph, planExpressionFold(graph, nodes, textFormatFold)),
    namespace: 'textFormatFold',
    id: 'ConcatenateText',
  },
  {
    plan: (graph, nodes) =>
      planRewrites(graph, planExpressionFold(graph, nodes, mathExpressionFold)),
    namespace: 'mathExpressionFold',
    id: 'MathNodes',
  },
  {
    plan: (graph, nodes) =>
      planRewrites(graph, planNodeSplit(graph, nodes, load3dSplit)),
    namespace: 'load3dSplit',
    id: 'Load3D',
  },
  {
    plan: (graph, nodes) =>
      planRewrites(graph, planNodeSplit(graph, nodes, load3dMeshSplit)),
    namespace: 'load3dMeshSplit',
    id: 'Load3DRenderMesh',
  },
]

function planRewrites(
  graph: LGraph,
  {
    rewrites,
    skipped,
  }: { rewrites: GraphRewrite[]; skipped: { reason: string }[] },
): RewritePlan {
  return {
    sourceCount: rewrites.reduce(
      (count, rewrite) => count + rewrite.remove.length,
      0,
    ),
    skipped,
    execute: () => {
      const applied = rewrites.filter((rewrite) =>
        applyGraphRewrite(graph, rewrite),
      )
      if (applied.length) {
        graph.rootGraph.updateExecutionOrder()
        graph.setDirtyCanvas(true, true)
      }
      return applied.reduce(
        (count, rewrite) => count + rewrite.remove.length,
        0,
      )
    },
  }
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
    const converted = plan.execute()
    const unchanged = [
      ...plan.skipped.map(({ reason }) => reason),
      ...Array<string>(plan.sourceCount - converted).fill('failed'),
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
  const { sourceCount: count } = repair.plan(graph, nodes)
  if (!count) return undefined
  return {
    id: `${scope}${repair.id}`,
    label:
      scope === 'convert'
        ? t(`${repair.namespace}.convertSelected`, { count }, count)
        : t(`${repair.namespace}.convertAll`),
    action: () => convertInOneUndoStep(repair, graph, nodes),
  }
}

export function nodeRewriteRepairs(
  graph: LGraph,
  nodes: readonly LGraphNode[],
) {
  return repairs.map((repair) => repairItem(repair, graph, nodes, 'convert'))
}

export function canvasRewriteRepairs(graph: LGraph) {
  return repairs.map((repair) =>
    repairItem(repair, graph, graph.nodes, 'convertAll'),
  )
}
