import type { NodeId } from '@comfyorg/graph-model/nodeId'

import { easeInOutQuad } from '@/lib/litegraph/src/DragAndScale'
import type { LGraph } from '@/lib/litegraph/src/litegraph'

import type {
  CanvasView,
  CursorCrossing,
  Point,
  ScreenRect,
} from './agentEditGeometry'
import {
  centerOf,
  containsPoint,
  inReadingOrder,
  pointPastEdge,
  toCanvasPoint,
  toScreenPoint,
} from './agentEditGeometry'

const MAX_STOPS = 4
const MAX_GLIDE_MS = 450
const MAX_TRIP_MS = 1400

export interface CursorNode {
  nodeId: NodeId
  rect: ScreenRect
  /** Where the tip rests on it, on screen. */
  seat: Point
}

interface CursorFrame {
  now: number
  graph: LGraph
  camera: CanvasView
  /** Identifies the update; a new one starts a new trip. */
  update: object
  /** Edited nodes in view with room for the cursor. */
  nodes: readonly CursorNode[]
  /** The latest edited node out of view, when none is in view. */
  awayNode: ScreenRect | null
  /** The uncovered part of the canvas, which the cursor leaves and enters. */
  canvasArea: ScreenRect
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
  reached: ReadonlySet<NodeId>
  glideMs: number
  glideStart: number
  from: Point | null
  /** Set while the cursor leaves for a node out of view. */
  exit: CursorExit | null
  /** True while the cursor passes the edge of the canvas. */
  isCrossing: boolean
}

interface CursorExit {
  from: Point
  to: Point
  node: Point
  /** False when the cursor turned back while still coming in. */
  startsInside: boolean
}

export interface CursorView {
  tip: Point | null
  crossing: CursorCrossing | null
  /** Changes with every trip, so a node reached again brightens again. */
  tripId: number
  reached: ReadonlySet<NodeId>
}

/** Moves an agent's cursor between the nodes it edited. Positions are kept on the canvas, so panning carries the cursor along. */
export function createAgentCursor() {
  let trip: CursorTrip | null = null
  /** Where the cursor is, or the node it left for. */
  let position: Point | null = null
  let isShown = false
  let tripCount = 0

  function startTrip(
    frame: CursorFrame,
    stops: NodeId[],
    exit: CursorExit | null = null,
  ): CursorTrip {
    const { now, graph, update } = frame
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
      ...(exit
        ? { from: position, isCrossing: true }
        : startOf(frame, stops[0])),
      exit,
    }
  }

  /** A cursor out of view comes in from the edge on its side. */
  function startOf(
    { camera, canvasArea, nodes }: CursorFrame,
    firstStop: NodeId | undefined,
  ): Pick<CursorTrip, 'from' | 'isCrossing'> {
    if (isShown)
      return { from: position, isCrossing: trip?.isCrossing ?? false }
    const target = firstStop !== undefined && seatOf(nodes, firstStop, camera)
    const hiddenAt = position && toScreenPoint(camera, position)
    if (!target || !hiddenAt || containsPoint(canvasArea, hiddenAt))
      return { from: position, isCrossing: false }
    const edge = pointPastEdge(
      canvasArea,
      toScreenPoint(camera, target),
      hiddenAt,
    )
    return { from: toCanvasPoint(camera, edge), isCrossing: true }
  }

  /** Leaves in a straight line toward a node out of view. A cursor that is already leaving carries on. */
  function leaveFor(awayNode: ScreenRect, frame: CursorFrame): CursorTrip {
    const { camera, canvasArea, update, animates } = frame
    const center = centerOf(awayNode)
    const node = toCanvasPoint(camera, center)
    if (trip?.exit) {
      trip.exit.node = node
      trip.update = update
      return trip
    }
    if (!position || !isShown || !animates) {
      position &&= node
      return startTrip(frame, [])
    }
    const edge = pointPastEdge(
      canvasArea,
      toScreenPoint(camera, position),
      center,
    )
    return startTrip(frame, [], {
      from: position,
      to: toCanvasPoint(camera, edge),
      node,
      startsInside: !trip?.isCrossing,
    })
  }

  function currentTrip(frame: CursorFrame): CursorTrip | null {
    const { graph, update, nodes, awayNode, animates } = frame
    if (trip?.graph !== graph) clear()
    if (frame.isWaitingForDraw) return trip
    if (trip?.update !== update)
      return awayNode
        ? leaveFor(awayNode, frame)
        : startTrip(frame, tripStops(nodes, animates))
    return trip.exit ? trip : stayInView(trip, frame)
  }

  /** Keeps to the trip, or takes another node once the one the cursor was on has left view. */
  function stayInView(trip: CursorTrip, frame: CursorFrame): CursorTrip {
    const { nodes } = frame
    trip.stops = trip.stops.filter((stop) => isAmong(nodes, stop))
    if (frame.isViewMoving || nodes.length === 0 || hasPlace(trip, nodes))
      return trip
    if (!isShown) position = null
    return startTrip(frame, tripStops(nodes, false))
  }

  function leave(
    trip: CursorTrip,
    { from, to, node }: CursorExit,
    { now, animates }: CursorFrame,
  ): void {
    const progress = animates ? progressOf(trip, now) : 1
    if (progress < 1) {
      position = between(from, to, eased(trip, progress))
      return
    }
    position = node
    trip.exit = null
    trip.isCrossing = false
  }

  /** Follows the trip up to `now`, passing every stop it should have reached. */
  function glide(trip: CursorTrip, frame: CursorFrame): void {
    const { now, camera, nodes } = frame
    while (trip.stops.length > 0) {
      const [nodeId] = trip.stops
      const target = seatOf(nodes, nodeId, camera)
      if (!target) return
      const glides = frame.animates && trip.from !== null
      const progress = glides ? progressOf(trip, now) : 1
      position = between(trip.from, target, eased(trip, progress))
      if (progress < 1) return

      trip.stops.shift()
      trip.restingOn = nodeId
      trip.reached = new Set([...trip.reached, nodeId])
      trip.from = target
      trip.isCrossing = false
      if (glides) trip.glideStart += trip.glideMs
    }
    if (trip.restingOn !== null)
      position = seatOf(nodes, trip.restingOn, camera) ?? position
  }

  /** How the cursor's place at the inner end of a crossing carries over to the way there. */
  function crossingOf(
    trip: CursorTrip,
    { now, camera, nodes }: CursorFrame,
  ): CursorCrossing | null {
    if (!trip.isCrossing) return null
    const { exit, stops } = trip
    const progress = eased(trip, progressOf(trip, now))
    if (exit)
      return {
        inner: toScreenPoint(camera, exit.from),
        pull: exit.startsInside ? 1 - progress : 0,
      }
    const inner = seatOf(nodes, stops[0], camera)
    return inner
      ? { inner: toScreenPoint(camera, inner), pull: progress }
      : { inner: { x: 0, y: 0 }, pull: 0 }
  }

  function advance(frame: CursorFrame): CursorView | null {
    trip = currentTrip(frame)
    if (!trip) return null

    if (trip.exit) leave(trip, trip.exit, frame)
    else glide(trip, frame)
    const isPlaced = trip.exit !== null || hasPlace(trip, frame.nodes)
    isShown = isPlaced || (frame.isWaitingForDraw && isShown)
    return {
      tip: isShown && position ? toScreenPoint(frame.camera, position) : null,
      crossing: crossingOf(trip, frame),
      tripId: trip.id,
      reached: trip.reached,
    }
  }

  /** True for the node the cursor is on, or on its way to. */
  function isAt(nodeId: NodeId): boolean {
    return (
      isShown &&
      trip !== null &&
      (trip.restingOn === nodeId || trip.stops.includes(nodeId))
    )
  }

  function clear(): void {
    trip = null
    position = null
    isShown = false
  }

  return { advance, clear, isAt }
}

function progressOf({ glideStart, glideMs }: CursorTrip, now: number): number {
  return Math.min(1, (now - glideStart) / glideMs)
}

/** Speeds up on the way out and slows down on the way in, so the cursor never lingers at the edge. */
function eased({ exit, isCrossing }: CursorTrip, progress: number): number {
  if (exit) return progress ** 2
  return isCrossing ? 1 - (1 - progress) ** 2 : easeInOutQuad(progress)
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

function seatOf(
  nodes: readonly CursorNode[],
  nodeId: NodeId,
  camera: CanvasView,
): Point | null {
  const node = nodes.find((node) => node.nodeId === nodeId)
  return node ? toCanvasPoint(camera, node.seat) : null
}

function between(from: Point | null, to: Point, progress: number): Point {
  if (!from) return to
  return {
    x: from.x + (to.x - from.x) * progress,
    y: from.y + (to.y - from.y) * progress,
  }
}
