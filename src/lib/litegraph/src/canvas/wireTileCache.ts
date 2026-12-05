import type {
  LGraphCanvas,
  LGraphNode
} from '@comfyorg/graph-model/entityRegistry'
import type { Rect } from '@comfyorg/shared-frontend-utils/geometry'
import { reportError } from '@comfyorg/telemetry/reportError'

import { idleSlices } from '@/lib/litegraph/src/canvas/idleSlices'
import type { IdleSlices } from '@/lib/litegraph/src/canvas/idleSlices'
import { isViewMoving } from '@/lib/litegraph/src/canvas/viewMotion'
import {
  mipLevel,
  nodesOf,
  TILE_PIXELS,
  tilesCovering,
  tileWorldSize,
  wireIndex,
  wireScene,
  wireTargetsIn
} from '@/lib/litegraph/src/canvas/wireIndex'
import type {
  Graph,
  Tile,
  WireIndex
} from '@/lib/litegraph/src/canvas/wireIndex'
import { Layer } from '@/lib/litegraph/src/canvas/wireTileLayer'
import type { TilePicture } from '@/lib/litegraph/src/canvas/wireTileLayer'

const LIVE_WIRE_TARGETS = 48

export class WireTileCache {
  private readonly layers = new Map<number, Layer>()
  private readonly slices: IdleSlices
  private queue: { layer: Layer; tile: Tile }[] = []
  private graph: Graph | undefined
  private index: WireIndex | undefined
  private indexScene = 0

  constructor(private readonly lgCanvas: LGraphCanvas) {
    this.slices = idleSlices(
      (until) => this.work(until),
      () => !drawsLive(this.lgCanvas) && !isViewMoving(this.lgCanvas)
    )
  }

  /** @returns `false` when so few wires are in view that drawing them live is cheaper. */
  draw(ctx: CanvasRenderingContext2D, graph: Graph): boolean {
    const { lgCanvas } = this
    if (graph !== this.graph) {
      this.clear()
      this.graph = graph
    }
    const scene = wireScene(lgCanvas, graph)
    if (scene !== this.indexScene) {
      this.indexScene = scene
      this.index = undefined
    }
    this.index ??= wireIndex(graph)
    if (!this.manyWiresIn(lgCanvas.visible_area)) return false

    const level = mipLevel(lgCanvas.ds.scale)
    const layer = this.layer(level, tileWorldSize(level, lgCanvas.dpr))
    if (scene !== layer.scene) layer.restart(scene)

    const visible = tilesCovering(lgCanvas.visible_area, layer.worldSize)
    layer.minimum = visible.length
    this.queueStale(layer, visible)
    if (!isViewMoving(lgCanvas)) return false

    const missing = visible.filter((tile) => !layer.tiles.has(tile.key))
    const shown: TilePicture[] = []
    if (missing.length) shown.push(this.drawLive(ctx, graph, layer, missing))

    for (const tile of visible) {
      const picture = layer.tiles.get(tile.key)
      if (!picture) continue
      layer.touch(tile.key)
      if (picture.surface)
        ctx.drawImage(
          picture.surface,
          tile.x,
          tile.y,
          layer.worldSize,
          layer.worldSize
        )
      shown.push(picture)
    }
    restoreHitAreas(lgCanvas, shown)

    return true
  }

  private queueStale(layer: Layer, visible: Tile[]): void {
    this.queue = visible
      .filter((tile) => !layer.fresh.has(tile.key))
      .map((tile) => ({ layer, tile }))
    if (this.queue.length) this.slices.request()
  }

  private manyWiresIn(area: Readonly<Rect>): boolean {
    return (
      this.index !== undefined &&
      wireTargetsIn(this.index, area).size > LIVE_WIRE_TARGETS
    )
  }

  clear(): void {
    for (const layer of this.layers.values()) layer.clear()
    this.layers.clear()
    this.queue = []
    this.index = undefined
    this.slices.cancel()
  }

  private layer(zoom: number, worldSize: number): Layer {
    const existing = this.layers.get(zoom)
    if (existing?.worldSize === worldSize) return existing
    for (const other of this.layers.values()) other.clear()
    this.layers.clear()
    const layer = new Layer(zoom, worldSize)
    this.layers.set(zoom, layer)
    return layer
  }

  private drawLive(
    ctx: CanvasRenderingContext2D,
    graph: Graph,
    layer: Layer,
    tiles: Tile[]
  ): TilePicture {
    const { lgCanvas } = this
    this.index ??= wireIndex(graph)
    const wanted = new Set<LGraphNode>()
    for (const tile of tiles) {
      for (const node of this.wanted(layer, tile)) wanted.add(node)
    }
    ctx.save()
    ctx.beginPath()
    for (const tile of tiles)
      ctx.rect(tile.x, tile.y, layer.worldSize, layer.worldSize)
    ctx.clip()
    lgCanvas.drawConnections(
      ctx,
      nodesOf(graph).filter((node) => wanted.has(node)),
      graph
    )
    ctx.restore()
    return {
      surface: undefined,
      paths: [...lgCanvas.renderedPaths],
      reroutes: [...lgCanvas._visibleReroutes]
    }
  }

  private work(until: number): boolean {
    const { lgCanvas, graph } = this
    if (!graph || graph !== lgCanvas.graph) return false
    while (this.queue.length && performance.now() < until) {
      const next = this.queue.shift()
      if (!next) break
      const { layer, tile } = next
      if (this.layers.get(layer.zoom) !== layer || layer.fresh.has(tile.key))
        continue
      this.index ??= wireIndex(graph)
      const picture = this.renderOrLive(graph, layer, tile)
      if (picture) layer.keep(tile.key, picture)
      layer.fresh.add(tile.key)
    }
    return this.queue.length > 0
  }

  private renderOrLive(
    graph: Graph,
    layer: Layer,
    tile: Tile
  ): TilePicture | undefined {
    try {
      return this.render(graph, layer, tile)
    } catch (error) {
      reportTileFailure(error)
      return undefined
    }
  }

  private wanted(layer: Layer, tile: Tile): Set<LGraphNode> {
    if (!this.index) return new Set()
    return wireTargetsIn(this.index, [
      tile.x,
      tile.y,
      layer.worldSize,
      layer.worldSize
    ])
  }

  private render(
    graph: Graph,
    layer: Layer,
    tile: Tile
  ): TilePicture | undefined {
    const { lgCanvas } = this
    const wanted = this.wanted(layer, tile)
    const hasSubgraphLinks = lgCanvas.subgraph !== undefined
    if (
      wanted.size === 0 &&
      !hasSubgraphLinks &&
      graph.floatingLinks.size === 0
    )
      return { surface: undefined, paths: [], reroutes: [] }

    const surface = document.createElement('canvas')
    surface.width = TILE_PIXELS
    surface.height = TILE_PIXELS
    const ctx = surface.getContext('2d')
    if (!ctx) return undefined
    const scale = layer.zoom * lgCanvas.dpr
    ctx.setTransform(scale, 0, 0, scale, -tile.x * scale, -tile.y * scale)

    const area = lgCanvas.visible_area
    const savedArea: Rect = [area[0], area[1], area[2], area[3]]
    const savedPaths = [...lgCanvas.renderedPaths]
    const savedReroutes = [...lgCanvas._visibleReroutes]
    area[0] = tile.x
    area[1] = tile.y
    area[2] = layer.worldSize
    area[3] = layer.worldSize
    try {
      if (lgCanvas.render_connections_shadows) {
        ctx.shadowColor = '#000'
        ctx.shadowBlur = 6
      }
      lgCanvas.drawConnections(
        ctx,
        nodesOf(graph).filter((node) => wanted.has(node)),
        graph
      )
      return {
        surface,
        paths: [...lgCanvas.renderedPaths],
        reroutes: [...lgCanvas._visibleReroutes]
      }
    } finally {
      area[0] = savedArea[0]
      area[1] = savedArea[1]
      area[2] = savedArea[2]
      area[3] = savedArea[3]
      lgCanvas.renderedPaths.clear()
      for (const path of savedPaths) lgCanvas.renderedPaths.add(path)
      lgCanvas._visibleReroutes.clear()
      for (const reroute of savedReroutes)
        lgCanvas._visibleReroutes.add(reroute)
    }
  }
}

let tileFailureReported = false

function reportTileFailure(error: unknown): void {
  if (tileFailureReported) return
  tileFailureReported = true
  reportError(error, { surface: 'graph', errorType: 'wire_tile_draw_failed' })
}

function restoreHitAreas(lgCanvas: LGraphCanvas, shown: TilePicture[]): void {
  lgCanvas.renderedPaths.clear()
  lgCanvas._visibleReroutes.clear()
  for (const picture of shown) {
    for (const path of picture.paths) lgCanvas.renderedPaths.add(path)
    for (const reroute of picture.reroutes)
      lgCanvas._visibleReroutes.add(reroute)
  }
}

/** Whether wires must be drawn live this frame: something is being dragged or animated. */
export function drawsLive(lgCanvas: LGraphCanvas): boolean {
  return (
    lgCanvas.isDragging ||
    lgCanvas.linkConnector.isConnecting ||
    lgCanvas.dragging_rectangle != null ||
    (lgCanvas.pointer.isDown && !lgCanvas.dragging_canvas)
  )
}
