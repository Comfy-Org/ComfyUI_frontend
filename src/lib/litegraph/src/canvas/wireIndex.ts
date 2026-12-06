import type {
  LGraph,
  LGraphCanvas,
  LGraphNode,
  Subgraph
} from '@comfyorg/graph-model/entityRegistry'
import type { Rect } from '@comfyorg/shared-frontend-utils/geometry'

import { getSelectedLinkIds } from '@/lib/litegraph/src/canvas/linkSelection'
import {
  exactZoom,
  lookSignature
} from '@/lib/litegraph/src/canvas/renderSignature'
import { LiteGraph } from '@/lib/litegraph/src/litegraphInstance'

export const TILE_PIXELS = 1024
const INDEX_CELL = 1024
const LINE_PAD = 20
const CURVE_REACH = 0.25
const MIP_STEPS_PER_DOUBLING = 2

/** For each cell of a fixed world grid, the nodes whose incoming wires may be drawn in it. */
export type WireIndex = Map<string, Set<LGraphNode>>

export interface Tile {
  key: string
  x: number
  y: number
}

/**
 * The zoom tiles are drawn at for a view zoom: the next of a ladder of zooms a
 * factor of √2 apart, so a tile is only ever scaled down, by at most √2, and a
 * zoom gesture reuses the same tiles until it crosses a step.
 */
export function mipLevel(scale: number): number {
  const step =
    Math.ceil(Math.log2(scale) * MIP_STEPS_PER_DOUBLING - 1e-9) /
    MIP_STEPS_PER_DOUBLING
  return exactZoom(2 ** step)
}

/** The world size a tile of {@link TILE_PIXELS} covers at a zoom. */
export function tileWorldSize(zoom: number, dpr: number): number {
  return TILE_PIXELS / (zoom * dpr)
}

/** The tiles of a fixed world grid that cover an area, partly covered edge tiles included. */
export function tilesCovering(area: Readonly<Rect>, worldSize: number): Tile[] {
  const [x, y, width, height] = area
  const tiles: Tile[] = []
  for (
    let row = Math.floor(y / worldSize);
    row * worldSize < y + height;
    row++
  ) {
    for (
      let column = Math.floor(x / worldSize);
      column * worldSize < x + width;
      column++
    ) {
      tiles.push({
        key: `${column},${row}`,
        x: column * worldSize,
        y: row * worldSize
      })
    }
  }
  return tiles
}

/** The box a wire may be drawn in: its ends and reroutes, padded for the line and the reach of its curve. */
export function wireBox(points: readonly (readonly [number, number])[]): Rect {
  const xs = points.map((point) => point[0])
  const ys = points.map((point) => point[1])
  const left = Math.min(...xs)
  const top = Math.min(...ys)
  const width = Math.max(...xs) - left
  const height = Math.max(...ys) - top
  const reach = CURVE_REACH * Math.max(width, height) + LINE_PAD
  return [left - reach, top - reach, width + 2 * reach, height + 2 * reach]
}

const EVERYWHERE = '*'
const MAX_CELLS_PER_WIRE = 1024

function cellCount([x, y, width, height]: Readonly<Rect>, cell: number) {
  const columns = Math.floor((x + width) / cell) - Math.floor(x / cell) + 1
  const rows = Math.floor((y + height) / cell) - Math.floor(y / cell) + 1
  return columns * rows
}

/** For each cell of a fixed grid, the nodes whose incoming wires may be drawn in it; a wire that would cover too many cells is listed everywhere. */
export function indexWires<T>(
  wires: readonly { target: T; box: Readonly<Rect> }[],
  cell: number
): Map<string, Set<T>> {
  const index = new Map<string, Set<T>>()
  for (const { target, box } of wires) {
    const keys =
      cellCount(box, cell) > MAX_CELLS_PER_WIRE
        ? [{ key: EVERYWHERE }]
        : tilesCovering(box, cell)
    for (const { key } of keys) {
      let targets = index.get(key)
      if (!targets) index.set(key, (targets = new Set()))
      targets.add(target)
    }
  }
  return index
}

export type Graph = LGraph | Subgraph

export function nodesOf(graph: Graph): LGraphNode[] {
  return graph._nodes
}

/** Everything the wires' pictures depend on apart from the zoom. */
export function wireScene(lgCanvas: LGraphCanvas, graph: Graph): number {
  const parts: (string | number | boolean | undefined)[] = [
    graph.id,
    LiteGraph.vueNodesMode,
    lgCanvas.links_render_mode,
    lgCanvas.connections_width,
    lgCanvas.render_connections_border,
    lgCanvas.low_quality,
    lgCanvas.highquality_render,
    lgCanvas.linkMarkerShape,
    lgCanvas.render_connection_arrows,
    lgCanvas.render_connections_shadows,
    lgCanvas.default_link_color,
    lgCanvas.editor_alpha,
    JSON.stringify(lgCanvas.default_connection_color_byType)
  ]
  for (const node of nodesOf(graph)) {
    parts.push(
      node.id,
      node.pos[0],
      node.pos[1],
      node.size[0],
      node.size[1],
      node.flags.collapsed,
      node.mode
    )
  }
  for (const link of graph.links.values()) {
    parts.push(
      link.id,
      link.origin_id,
      link.origin_slot,
      link.target_id,
      link.target_slot,
      link.parentId,
      String(link.type),
      String(link.color)
    )
  }
  for (const link of graph.floatingLinks.values()) parts.push(link.id)
  for (const reroute of graph.reroutes.values())
    parts.push(
      reroute.id,
      reroute.parentId,
      reroute.pos[0],
      reroute.pos[1],
      reroute.selected
    )
  for (const id of Object.keys(lgCanvas.highlighted_links)) parts.push('h', id)
  for (const id of getSelectedLinkIds(graph)) parts.push('s', id)
  return lookSignature(parts)
}

export function wireIndex(graph: Graph): WireIndex {
  const wires: { target: LGraphNode; box: Rect }[] = []
  for (const link of graph.links.values()) {
    const origin = graph.getNodeById(link.origin_id)
    const target = graph.getNodeById(link.target_id)
    if (!origin || !target) continue
    const points: [number, number][] = [
      [origin.pos[0], origin.pos[1]],
      [origin.pos[0] + origin.size[0], origin.pos[1] + origin.size[1]],
      [target.pos[0], target.pos[1]],
      [target.pos[0] + target.size[0], target.pos[1] + target.size[1]]
    ]
    let reroute =
      link.parentId == null ? undefined : graph.reroutes.get(link.parentId)
    while (reroute) {
      points.push([reroute.pos[0], reroute.pos[1]])
      reroute =
        reroute.parentId == null
          ? undefined
          : graph.reroutes.get(reroute.parentId)
    }
    wires.push({ target, box: wireBox(points) })
  }
  return indexWires(wires, INDEX_CELL)
}

/** The nodes whose incoming wires may be drawn in an area. */
export function wireTargetsIn(
  index: WireIndex,
  area: Readonly<Rect>
): Set<LGraphNode> {
  const targets = new Set<LGraphNode>(index.get(EVERYWHERE))
  for (const cell of tilesCovering(area, INDEX_CELL)) {
    for (const node of index.get(cell.key) ?? []) targets.add(node)
  }
  return targets
}
