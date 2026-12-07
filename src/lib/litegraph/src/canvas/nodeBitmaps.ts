import type {
  LGraphCanvas,
  LGraphNode
} from '@comfyorg/graph-model/entityRegistry'
import { reportError } from '@comfyorg/telemetry/reportError'

import { idleSlices } from '@/lib/litegraph/src/canvas/idleSlices'
import type { IdleSlices } from '@/lib/litegraph/src/canvas/idleSlices'
import { nodeLook } from '@/lib/litegraph/src/canvas/nodeLook'
import { exactZoom } from '@/lib/litegraph/src/canvas/renderSignature'
import { isViewMoving } from '@/lib/litegraph/src/canvas/viewMotion'
import { LiteGraph } from '@/lib/litegraph/src/litegraphInstance'

const MARGIN = 12
let pictureFailureReported = false
const BADGE_ROOM = 32
const MAX_SIDE_PIXELS = 4096
const PIXEL_BUDGET = 48_000_000
const REUSABLE_ZOOM_RATIO = 2

/** The area a node's picture covers, relative to its position: the node, its title, badges and outline. */
export function bitmapBounds(
  size: readonly [number, number],
  titleHeight: number
): [x: number, y: number, width: number, height: number] {
  return [
    -MARGIN,
    -titleHeight - BADGE_ROOM - MARGIN,
    size[0] + 2 * MARGIN,
    size[1] + titleHeight + BADGE_ROOM + 2 * MARGIN
  ]
}

/** Whether a picture drawn at `drawnZoom` is close enough to stand in at `zoom` while the view moves. */
export function reusableAtZoom(drawnZoom: number, zoom: number): boolean {
  const ratio = drawnZoom / zoom
  return ratio <= REUSABLE_ZOOM_RATIO && ratio >= 1 / REUSABLE_ZOOM_RATIO
}

interface NodeBitmap {
  surface: HTMLCanvasElement
  bounds: [number, number, number, number]
  zoom: number
  dpr: number
  look: number
  pixels: number
}

function reportPictureFailure(error: unknown, node: LGraphNode): void {
  if (pictureFailureReported) return
  pictureFailureReported = true
  reportError(error, {
    surface: 'graph',
    errorType: 'node_picture_draw_failed',
    context: { nodeType: node.type }
  })
}

function release(bitmap: NodeBitmap): void {
  bitmap.surface.width = 0
  bitmap.surface.height = 0
}

function drawsLive(lgCanvas: LGraphCanvas, node: LGraphNode): boolean {
  return (
    node.flags.collapsed === true ||
    (node.execute_triggered ?? 0) > 0 ||
    (node.action_triggered ?? 0) > 0 ||
    node.isUploading === true ||
    node.pointerDown != null ||
    lgCanvas.linkConnector.isConnecting
  )
}

class NodeBitmapCache {
  private readonly bitmaps = new Map<LGraphNode, NodeBitmap>()
  private readonly queue = new Set<LGraphNode>()
  private readonly slices: IdleSlices
  private pixels = 0
  private graph: unknown

  constructor(private readonly lgCanvas: LGraphCanvas) {
    this.slices = idleSlices(
      (until) => this.work(until),
      () => !this.lgCanvas.isDragging && !isViewMoving(this.lgCanvas)
    )
  }

  draw(node: LGraphNode, ctx: CanvasRenderingContext2D): boolean {
    const { lgCanvas } = this
    if (lgCanvas.graph !== this.graph) {
      this.clear()
      this.graph = lgCanvas.graph
    }
    const zoom = exactZoom(lgCanvas.ds.scale)
    if (drawsLive(lgCanvas, node)) return false

    const look = nodeLook(lgCanvas, node)
    if (look === undefined) return false
    const bitmap = this.bitmaps.get(node)
    const current = bitmap?.look === look && bitmap.dpr === lgCanvas.dpr
    if (!current || bitmap.zoom !== zoom) {
      this.queue.add(node)
      this.slices.request()
    }
    if (!isViewMoving(lgCanvas)) return false
    if (!current || !reusableAtZoom(bitmap.zoom, zoom)) return false

    this.bitmaps.delete(node)
    this.bitmaps.set(node, bitmap)
    const [x, y, width, height] = bitmap.bounds
    ctx.drawImage(bitmap.surface, x, y, width, height)
    return true
  }

  clear(): void {
    for (const bitmap of this.bitmaps.values()) release(bitmap)
    this.bitmaps.clear()
    this.queue.clear()
    this.slices.cancel()
    this.pixels = 0
  }

  private work(until: number): boolean {
    const { lgCanvas } = this
    for (const node of this.queue) {
      if (performance.now() >= until) break
      this.queue.delete(node)
      if (node.graph !== lgCanvas.graph || drawsLive(lgCanvas, node)) continue
      this.store(node, this.render(node))
    }
    return this.queue.size > 0
  }

  private render(node: LGraphNode): NodeBitmap | undefined {
    const { lgCanvas } = this
    const zoom = exactZoom(lgCanvas.ds.scale)
    const bounds = bitmapBounds(node.renderingSize, LiteGraph.NODE_TITLE_HEIGHT)
    const scale = zoom * lgCanvas.dpr
    const width = Math.ceil(bounds[2] * scale)
    const height = Math.ceil(bounds[3] * scale)
    if (width > MAX_SIDE_PIXELS || height > MAX_SIDE_PIXELS) return undefined

    const look = nodeLook(lgCanvas, node)
    if (look === undefined) return undefined
    const surface = document.createElement('canvas')
    surface.width = Math.max(1, width)
    surface.height = Math.max(1, height)
    const ctx = surface.getContext('2d')
    if (!ctx) return undefined
    ctx.setTransform(scale, 0, 0, scale, -bounds[0] * scale, -bounds[1] * scale)
    try {
      lgCanvas.drawNode(node, ctx)
    } catch (error) {
      reportPictureFailure(error, node)
      surface.width = 0
      surface.height = 0
      return undefined
    }
    return {
      surface,
      bounds,
      zoom,
      dpr: lgCanvas.dpr,
      look,
      pixels: width * height
    }
  }

  private store(node: LGraphNode, bitmap: NodeBitmap | undefined): void {
    const old = this.bitmaps.get(node)
    if (old) {
      release(old)
      this.pixels -= old.pixels
      this.bitmaps.delete(node)
    }
    if (!bitmap) return
    this.bitmaps.set(node, bitmap)
    this.pixels += bitmap.pixels
    for (const [oldest, dropped] of this.bitmaps) {
      if (this.pixels <= PIXEL_BUDGET) break
      release(dropped)
      this.pixels -= dropped.pixels
      this.bitmaps.delete(oldest)
    }
  }
}

const caches = new WeakMap<LGraphCanvas, NodeBitmapCache>()

/**
 * While the view pans or zooms, draws a node from a picture of it made in
 * idle time, when one is current. A still view is drawn live, so it looks
 * exactly as without pictures. A node whose look changed is drawn again in
 * idle time.
 * @returns `false` when the caller must draw the node live this frame.
 */
export function drawNodeBitmap(
  lgCanvas: LGraphCanvas,
  node: LGraphNode,
  ctx: CanvasRenderingContext2D
): boolean {
  let cache = caches.get(lgCanvas)
  if (!cache) {
    cache = new NodeBitmapCache(lgCanvas)
    caches.set(lgCanvas, cache)
  }
  return cache.draw(node, ctx)
}

/** Closes every node picture of a canvas, e.g. when the cache is turned off. */
export function releaseNodeBitmaps(lgCanvas: LGraphCanvas): void {
  caches.get(lgCanvas)?.clear()
  caches.delete(lgCanvas)
}
