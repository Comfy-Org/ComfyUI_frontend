import type {
  LGraph,
  LGraphCanvas,
  LGraphGroup,
  LGraphNode,
  LLink,
  Reroute,
  SubgraphInputNode,
  SubgraphOutputNode,
} from '@comfyorg/graph-model/entityRegistry'

import type {
  LinkSegment,
  Positionable,
} from '@comfyorg/graph-model/interfaces'
import type {
  CompassCorners,
  PointTuple as Point,
} from '@comfyorg/shared-frontend-utils/geometry'
import { isInRectangle } from '@/lib/litegraph/src/measure'
import { resizeCornerAt } from '@comfyorg/graph-model/arrange/cornerResize'

import {
  LinkMarkerShape,
  LinkRenderType,
} from '@comfyorg/graph-model/globalEnums'
import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'
import {
  findRerouteAtPoint,
  queryRenderedLinkSegmentsAtPoint,
} from './hitTesting'
import {
  queryHiddenLinkBadgeAtPoint,
  queryHiddenLinkStackAtPoint,
} from './linkBadgeRenderer'
import { queryLinkBadgeHitAtPoint } from './linkBadges'

export type PointerTarget =
  | { kind: 'node'; node: LGraphNode }
  | { kind: 'linkBadge'; link: LLink; side: 'input' | 'output' }
  | {
      kind: 'linkBadgeStack'
      stackKey: string
      links: LLink[]
      side: 'input' | 'output'
    }
  | { kind: 'subgraphIO'; ioNode: SubgraphInputNode | SubgraphOutputNode }
  | { kind: 'reroute'; reroute: Reroute; part: 'body' | 'input' | 'output' }
  | { kind: 'link'; segment: LinkSegment }
  | { kind: 'linkCentre'; segment: LinkSegment }
  | { kind: 'groupResize'; group: LGraphGroup; corner: CompassCorners }
  | { kind: 'groupTitle'; group: LGraphGroup }
  | { kind: 'group'; group: LGraphGroup }
  | { kind: 'empty' }

function findBadgeTarget(
  canvas: LGraphCanvas,
  graph: LGraph,
  point: Point,
): PointerTarget | undefined {
  const side = queryLinkBadgeHitAtPoint(canvas, ...point)?.side
  if (!side) return
  const stack = queryHiddenLinkStackAtPoint(canvas, graph, ...point)
  if (stack) return { kind: 'linkBadgeStack', ...stack, side }
  const link = queryHiddenLinkBadgeAtPoint(canvas, graph, ...point)
  if (link) return { kind: 'linkBadge', link, side }
}

export function resolvePointerTarget(
  canvas: LGraphCanvas,
  graph: LGraph,
  e: CanvasPointerEvent,
  node: LGraphNode | undefined,
): PointerTarget {
  const point: Point = [e.canvasX, e.canvasY]
  const ioNode = canvas.subgraph?.getIoNodeOnPos(point[0], point[1])
  if (ioNode) return { kind: 'subgraphIO', ioNode }

  if (node && (canvas.allow_interaction || node.flags.allow_interaction))
    return { kind: 'node', node }

  const badge = findBadgeTarget(canvas, graph, point)
  if (badge) return badge

  if (canvas.links_render_mode !== LinkRenderType.HIDDEN_LINK) {
    const reroute = findReroute(canvas, graph, point)
    if (reroute) return reroute
  }

  const link = findLinkSegment(canvas, e, point)
  if (link) return link

  const group = graph.getGroupOnPos(point[0], point[1])
  if (!group) return { kind: 'empty' }
  const corner = group.pinned
    ? undefined
    : resizeCornerAt(group.boundingRect, point[0], point[1])
  if (corner) return { kind: 'groupResize', group, corner }
  const inTitle = group.isPointInTitlebar(point[0], point[1])
  return { kind: inTitle ? 'groupTitle' : 'group', group }
}

function findReroute(
  canvas: LGraphCanvas,
  graph: LGraph,
  point: Point,
): PointerTarget | undefined {
  const body = findRerouteAtPoint(
    graph,
    point[0],
    point[1],
    canvas._visibleReroutes,
    canvas.renderedPaths,
  )
  if (body) return { kind: 'reroute', reroute: body, part: 'body' }

  for (const reroute of canvas._visibleReroutes) {
    if (reroute.isOutputHovered)
      return { kind: 'reroute', reroute, part: 'output' }
    if (reroute.isInputHovered)
      return { kind: 'reroute', reroute, part: 'input' }
  }
}

function findLinkSegment(
  canvas: LGraphCanvas,
  e: CanvasPointerEvent,
  [x, y]: Point,
): PointerTarget | undefined {
  const hits = queryRenderedLinkSegmentsAtPoint(canvas, x, y)
  const anyModifier = e.shiftKey || e.altKey
  const oneModifier = e.shiftKey !== e.altKey
  const showsCenter = canvas.linkMarkerShape !== LinkMarkerShape.None

  for (const segment of canvas.renderedPaths) {
    const center = segment._pos

    if (anyModifier && hits.has(segment)) {
      if (oneModifier) return { kind: 'link', segment }
      continue
    }

    if (showsCenter && isInRectangle(x, y, center[0] - 4, center[1] - 4, 8, 8))
      return { kind: 'linkCentre', segment }
  }
}

export function resolveSelectableTarget(
  canvas: LGraphCanvas,
  graph: LGraph,
  x: number,
  y: number,
): Positionable | undefined {
  const ioNode = canvas.subgraph?.getIoNodeOnPos(x, y)
  if (ioNode) return ioNode

  if (canvas.links_render_mode !== LinkRenderType.HIDDEN_LINK) {
    const reroute = findRerouteAtPoint(
      graph,
      x,
      y,
      canvas._visibleReroutes,
      canvas.renderedPaths,
    )
    if (reroute) return reroute
  }

  return graph.getGroupTitlebarOnPos(x, y)
}
