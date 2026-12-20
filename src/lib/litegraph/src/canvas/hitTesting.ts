import type {
  LGraph,
  LGraphCanvas,
  LGraphNode,
} from '@comfyorg/graph-model/entityRegistry'
import { getSlotLayoutAtPoint } from '@/renderer/core/canvas/litegraph/slotCalculations'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'

import type { LinkSegment } from '@comfyorg/graph-model/interfaces'

import { litegraph } from '@/lib/litegraph/src/litegraphInstance'
import { Reroute } from '@/lib/litegraph/src/Reroute'

/**
 * Resolves the reroute under a canvas-space point, preferring the layout store
 * and falling back to a geometric hit test over the reroutes on screen.
 */
export function findRerouteAtPoint(
  graph: LGraph,
  x: number,
  y: number,
  visibleReroutes: Iterable<Reroute>,
  renderedPaths: ReadonlySet<LinkSegment>,
): Reroute | undefined {
  const layoutHit = layoutStore.queryRerouteAtPoint(graph.rootGraph.id, {
    x,
    y,
  })
  const layoutReroute = layoutHit ? graph.getReroute(layoutHit.id) : undefined
  return (
    (layoutReroute && renderedPaths.has(layoutReroute)
      ? layoutReroute
      : undefined) ?? graph.getRerouteOnPos(x, y, visibleReroutes)
  )
}

export function queryRenderedLinkSegmentsAtPoint(
  canvas: LGraphCanvas,
  x: number,
  y: number,
): ReadonlySet<LinkSegment> {
  const { ctx, renderedPaths } = canvas
  const { lineWidth } = ctx
  const hits = new Set<LinkSegment>()
  ctx.lineWidth = canvas.connections_width + 7
  try {
    const layoutHit = layoutStore.queryLinkSegmentAtPoint(
      { x, y },
      ctx,
      canvas.dpr,
    )
    const { dpr } = canvas
    for (const segment of renderedPaths) {
      const layoutId =
        segment instanceof Reroute ? layoutHit?.rerouteId : layoutHit?.linkId
      if (
        segment.id === layoutId ||
        (segment.path && ctx.isPointInStroke(segment.path, x * dpr, y * dpr))
      ) {
        hits.add(segment)
      }
    }
    return hits
  } finally {
    ctx.lineWidth = lineWidth
  }
}

export function getNodeOrSlotOwnerOnPos(
  graph: LGraph,
  x: number,
  y: number,
  nodeList?: LGraphNode[],
): LGraphNode | undefined {
  const node = graph.getNodeOnPos(x, y, nodeList)
  if (node || !litegraph().vueNodesMode) return node ?? undefined
  const slot = getSlotLayoutAtPoint(graph, { x, y })
  return graph.getNodeById(slot?.nodeId) ?? undefined
}
