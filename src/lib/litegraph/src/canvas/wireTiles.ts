import type { LGraphCanvas } from '@comfyorg/graph-model/entityRegistry'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'

import { layoutGraphLinkBadges } from '@/lib/litegraph/src/canvas/linkBadgeRenderer'
import { hasLinkHideTransitions } from '@/lib/litegraph/src/canvas/linkHideTransition'
import type { Graph } from '@/lib/litegraph/src/canvas/wireIndex'
import {
  drawsLive,
  WireTileCache
} from '@/lib/litegraph/src/canvas/wireTileCache'
import { LiteGraph } from '@/lib/litegraph/src/litegraphInstance'

const caches = new WeakMap<LGraphCanvas, WireTileCache>()

/**
 * Draws the graph's wires from tiles drawn in idle time at the view's mip
 * level, and live where no tile is drawn yet. With few wires in view, or a
 * still view, they are drawn live.
 * @returns `false` when the caller must draw the wires live this frame.
 */
export function drawWireTiles(
  lgCanvas: LGraphCanvas,
  ctx: CanvasRenderingContext2D,
  graph: Graph | null
): boolean {
  if (!graph || graph !== lgCanvas.graph || drawsLive(lgCanvas)) return false
  const scope = graphScopeOf(graph)
  if (hasLinkHideTransitions(scope.rootGraphId, LiteGraph.getTime()))
    return false
  if (
    layoutGraphLinkBadges(lgCanvas, ctx, graph, {}, lgCanvas.default_link_color)
      .size > 0
  )
    return false

  let cache = caches.get(lgCanvas)
  if (!cache) {
    cache = new WireTileCache(lgCanvas)
    caches.set(lgCanvas, cache)
  }
  return cache.draw(ctx, graph)
}

/** Closes every wire tile of a canvas, e.g. when the cache is turned off. */
export function releaseWireTiles(lgCanvas: LGraphCanvas): void {
  caches.get(lgCanvas)?.clear()
  caches.delete(lgCanvas)
}
