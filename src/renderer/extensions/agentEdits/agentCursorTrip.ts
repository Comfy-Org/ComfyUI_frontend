import type { NodeId } from '@comfyorg/graph-model/nodeId'

import { easeInOutQuad } from '@/lib/litegraph/src/DragAndScale'
import type { LGraph } from '@/lib/litegraph/src/litegraph'

import type { CanvasView, Point, ScreenRect } from './agentEditGeometry'
import {
  inReadingOrder,
  toCanvasPoint,
  toScreenPoint,
} from './agentEditGeometry'

const MAX_STOPS = 4
const MAX_GLIDE_MS = 450
const MAX_TRIP_MS = 1400
const CORNER_OVERLAP = 8

interface CursorNode {
  nodeId: NodeId
  rect: ScreenRect
}

interface CursorFrame {
  now: number
  graph: LGraph
  camera: CanvasView
  /** Identifies the update; a new one starts a new trip. */
  update: object
  /** Edited nodes in view. */
  nodes: readonly CursorNode[]
  /** True until every node of the update is drawn; the cursor stays put meanwhile. */
  isWaitingForDraw: boolean
  isViewMoving: boolean
  animates: boolean
}

interface CursorTrip {
  id: number
  graph: LGraph
  update: object
  stops: NodeId[]
  restingOn: NodeId | null
  reached: Set<NodeId>
  glideMs: number
  glideStart: number
  from: Point | null
}

export interface CursorView {
  tip: Point | null
  /** Changes with every trip, so a node reached again brightens again. */
  tripId: number
  reached: ReadonlySet<NodeId>
}

/** Moves an agent's cursor between the nodes it edited. Positions are kept on the canvas, so panning carries the cursor along. */
export function createAgentCursor() {
  let trip: CursorTrip | null = null
  let position: Point | null = null
  let tripCount = 0

  function startTrip(
    { now, graph, update }: CursorFrame,
    stops: NodeId[],
  ): CursorTrip {
    const glides = Math.max(1, stops.length)
    return {
      id: ++tripCount,
      graph,
      update,
      stops,
      restingOn: null,
      reached: new Set(),
      glideMs: Math.min(MAX_GLIDE_MS, MAX_TRIP_MS / glides),
      glideStart: now,
      from: position,
    }
  }

  function currentTrip(frame: CursorFrame): CursorTrip | null {
    const { graph, update, nodes, animates } = frame
    if (trip?.graph !== graph) {
      trip = null
      position = null
    }
    if (frame.isWaitingForDraw) return trip
    if (trip?.update !== update)
      return startTrip(frame, tripStops(nodes, animates))

    trip.stops = trip.stops.filter((stop) => isAmong(nodes, stop))
    return frame.isViewMoving || nodes.length === 0 || hasPlace(trip, nodes)
      ? trip
      : startTrip(frame, tripStops(nodes, false))
  }

  /** Follows the trip up to `now`, passing every stop it should have reached. */
  function glide(trip: CursorTrip, frame: CursorFrame): void {
    const { now, camera, nodes, animates } = frame
    while (trip.stops.length > 0) {
      const [nodeId] = trip.stops
      const target = cornerOf(nodes, nodeId, camera)
      if (!target) return
      const glideMs = animates && trip.from ? trip.glideMs : 0
      const progress =
        glideMs > 0 ? Math.min(1, (now - trip.glideStart) / glideMs) : 1
      position = between(trip.from ?? target, target, easeInOutQuad(progress))
      if (progress < 1) return

      trip.stops.shift()
      trip.restingOn = nodeId
      trip.reached.add(nodeId)
      trip.from = target
      trip.glideStart += glideMs
    }
  }

  function advance(frame: CursorFrame): CursorView | null {
    trip = currentTrip(frame)
    if (!trip) return null

    const { camera, nodes } = frame
    glide(trip, frame)
    const { id: tripId, reached, restingOn, stops } = trip
    if (stops.length === 0 && restingOn !== null)
      position = cornerOf(nodes, restingOn, camera) ?? position
    const isShown = frame.isWaitingForDraw || hasPlace(trip, nodes)
    return {
      tip: isShown && position ? toScreenPoint(camera, position) : null,
      tripId,
      reached,
    }
  }

  function clear(): void {
    trip = null
    position = null
  }

  return { advance, clear }
}

/** Up to four nodes in reading order, spread over the whole update and ending on the last one. */
function tripStops(nodes: readonly CursorNode[], visitsAll: boolean): NodeId[] {
  const ordered = inReadingOrder(nodes)
  const count = Math.min(ordered.length, visitsAll ? MAX_STOPS : 1)
  const last = ordered.length - 1
  return Array.from({ length: count }, (_, index) => {
    const share = count > 1 ? index / (count - 1) : 1
    return ordered[Math.round(share * last)].nodeId
  })
}

/** False once the node the cursor rests on has left view or is gone. */
function hasPlace(
  { stops, restingOn }: CursorTrip,
  nodes: readonly CursorNode[],
): boolean {
  return stops.length > 0 || (restingOn !== null && isAmong(nodes, restingOn))
}

function isAmong(nodes: readonly CursorNode[], nodeId: NodeId): boolean {
  return nodes.some((node) => node.nodeId === nodeId)
}

/** Where the tip rests: just inside the node's bottom-right corner, less so on a small node. */
function cornerOf(
  nodes: readonly CursorNode[],
  nodeId: NodeId,
  camera: CanvasView,
): Point | null {
  const rect = nodes.find((node) => node.nodeId === nodeId)?.rect
  if (!rect) return null
  const overlap = CORNER_OVERLAP * Math.min(1, camera.scale)
  return toCanvasPoint(camera, {
    x: rect.x + rect.width - overlap,
    y: rect.y + rect.height - overlap,
  })
}

function between(from: Point, to: Point, progress: number): Point {
  return {
    x: from.x + (to.x - from.x) * progress,
    y: from.y + (to.y - from.y) * progress,
  }
}
