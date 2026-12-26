import type {
  LGraph,
  LGraphNode,
  Subgraph,
} from '@comfyorg/graph-model/entityRegistry'
import { reportError } from '@comfyorg/telemetry/reportError'

import { findOrphanedSubgraphs } from './subgraphUtils'

type GraphView = NonNullable<LGraph['list_of_graphcanvas']>[number]

/** Moves one view to the root graph, reporting the first failure and
 * retrying once. Returns the graph the view is left showing. */
function moveViewToRoot(
  canvas: GraphView,
  rootGraph: LGraph,
): GraphView['graph'] {
  const { graph } = canvas
  for (let attempt = 0; attempt < 2 && canvas.graph === graph; attempt++) {
    try {
      canvas.setGraph(rootGraph)
    } catch (error) {
      if (attempt > 0) continue
      reportError(error, {
        surface: 'graph',
        errorType: 'error_moving_canvas_off_released_subgraph',
        context: { subgraphId: graph?.id },
      })
    }
  }
  return canvas.graph
}

/**
 * Moves every view of a released definition to the root graph, retrying each
 * view once. Returns false when a view is still inside a released definition,
 * so the caller can refuse the removal before changing anything.
 */
export function moveCanvasesOffReleasedSubgraphs(
  rootGraph: LGraph,
  subgraphs: readonly Subgraph[],
): boolean {
  const released = new Set<LGraph>(subgraphs)
  const canvases = new Set(
    subgraphs.flatMap((subgraph) => subgraph.list_of_graphcanvas ?? []),
  )
  for (const canvas of canvases) {
    if (!canvas.graph || !released.has(canvas.graph)) continue
    const shown = moveViewToRoot(canvas, rootGraph)
    if (shown && released.has(shown)) return false
  }
  return true
}

/**
 * Moves the views of every definition that removing `nodes` from `graph`
 * would release, before the caller changes links or materializes nodes.
 * Returns false when a view cannot leave, and the removal must be refused.
 */
export function prepareSubgraphRemoval(
  graph: LGraph,
  nodes: readonly LGraphNode[],
): boolean {
  const releasing = findOrphanedSubgraphs(graph.rootGraph, nodes)
  return moveCanvasesOffReleasedSubgraphs(graph.rootGraph, releasing)
}
