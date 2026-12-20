import type { LLink } from '@comfyorg/graph-model/entityRegistry'
import { textOnColor } from '@comfyorg/shared-frontend-utils/colorUtil'

import type {
  HasBoundingRect,
  PointTuple as Point,
  ReadOnlyRect,
  Rect,
} from '@comfyorg/shared-frontend-utils/geometry'
import { LGraphBadge } from '@/lib/litegraph/src/LGraphBadge'

import type { LinkId } from '@comfyorg/graph-model/linkId'
import type { LinkPresentation } from '@comfyorg/graph-model/linkPresentation'
import { compareNodeIds } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { overlapBounding } from '@/lib/litegraph/src/measure'
import { slotTypeKey } from '@/lib/litegraph/src/utils/type'

export const BADGE_GAP = 14
const BADGE_HEIGHT = 18
const BADGE_FONT_SIZE = 11
const CONNECTOR_WIDTH = 3
const BADGE_STACK_GAP = 4
export const BADGE_ROW_PITCH = BADGE_HEIGHT + BADGE_STACK_GAP
const BADGE_CONNECT_INSET = 2
const STACK_LAYER_OFFSET = 3
const MAX_STACK_LAYERS = 2
const NAME_TAG_FILL = 'rgba(0, 0, 0, 0.7)'
const NAME_TAG_OUTLINE_WIDTH = 1.5

type BadgeSide = 'input' | 'output'

interface BadgeHitArea extends HasBoundingRect {
  readonly linkIds: readonly LinkId[]
  readonly side: BadgeSide
  readonly stackKey?: string
  readonly boundingRect: Rect
}

/** A named output's tag, drawn at its socket while no hidden link shows the name. */
export interface OutputNameTag {
  nodeId: NodeId
  slot: number
  socket: Point
  label: string
  color: string
}

export interface HiddenLinkBadge {
  link: LLink
  presentation: Readonly<LinkPresentation>
  startPos: Point
  endPos: Point
  color: string
  /** A getter whose name no output holds any more, drawn outlined like a setter without getters. */
  unbound?: boolean
}

interface LinkBadgePair {
  output: BadgeEndpoint
  input: BadgeEndpoint
}

const BADGE_RANK = { unlabelled: 0, labelled: 1 } as const

type BadgeRank = (typeof BADGE_RANK)[keyof typeof BADGE_RANK]

interface BadgeEndpoint {
  nodeId: NodeId
  slot: number
  side: BadgeSide
  rank: BadgeRank
  groupOrder: number
  socket: Point
  badge: LGraphBadge
  color: string
  width: number
  layers: number
  socketKey: string
  memberOfStack?: string
  hitArea: BadgeHitArea
  tip: Point
  outlined: boolean
}

const endpointsByHost = new WeakMap<object, BadgeEndpoint[]>()
const expandedStacksByHost = new WeakMap<object, Set<string>>()
const drawnStackKeysByHost = new WeakMap<object, Set<string>>()
const pendingExpansionsByHost = new WeakMap<
  object,
  Map<string, ReturnType<typeof setTimeout>>
>()

export function clearLinkBadgeHitAreas(host: object): void {
  endpointsByHost.delete(host)
  drawnStackKeysByHost.delete(host)
}

function containsPoint([left, top, width, height]: Rect, x: number, y: number) {
  return x >= left && x <= left + width && y >= top && y <= top + height
}

/** The badge hit area under a canvas point: one link, or a stack of links. */
export function queryLinkBadgeHitAtPoint(
  host: object,
  x: number,
  y: number,
): Readonly<BadgeHitArea> | undefined {
  return endpointsByHost
    .get(host)
    ?.find(
      ({ hitArea }) =>
        hitArea.linkIds.length && containsPoint(hitArea.boundingRect, x, y),
    )?.hitArea
}

export function queryLinkBadgeAtPoint(
  host: object,
  x: number,
  y: number,
): LinkId | undefined {
  const hit = queryLinkBadgeHitAtPoint(host, x, y)
  return hit && !hit.stackKey ? hit.linkIds[0] : undefined
}

export function toggleLinkBadgeStack(host: object, stackKey: string): void {
  const expanded = expandedStacksByHost.get(host) ?? new Set<string>()
  if (!expanded.delete(stackKey)) expanded.add(stackKey)
  expandedStacksByHost.set(host, expanded)
}

export function cancelPendingLinkBadgeStackExpansion(
  host: object,
  stackKey?: string,
): void {
  const pending = pendingExpansionsByHost.get(host)
  if (!pending) return
  for (const [key, timer] of pending) {
    if (stackKey !== undefined && key !== stackKey) continue
    clearTimeout(timer)
    pending.delete(key)
  }
}

export function requestLinkBadgeStackToggle(
  host: object,
  stackKey: string,
  { delay, onChange }: { delay: number; onChange: () => void },
): void {
  cancelPendingLinkBadgeStackExpansion(host, stackKey)
  if (expandedStacksByHost.get(host)?.has(stackKey)) {
    toggleLinkBadgeStack(host, stackKey)
    onChange()
    return
  }
  const pending =
    pendingExpansionsByHost.get(host) ??
    new Map<string, ReturnType<typeof setTimeout>>()
  pending.set(
    stackKey,
    setTimeout(() => {
      pending.delete(stackKey)
      if (
        !endpointsByHost
          .get(host)
          ?.some(({ hitArea }) => hitArea.stackKey === stackKey)
      )
        return
      toggleLinkBadgeStack(host, stackKey)
      onChange()
    }, delay),
  )
  pendingExpansionsByHost.set(host, pending)
}

export function collapseRenamedLinkBadgeStack(
  host: object,
  stackKey: string,
  label: string,
): void {
  const expanded = expandedStacksByHost.get(host)
  expanded?.delete(stackKey)
  const head = endpointsByHost
    .get(host)
    ?.find(({ hitArea }) => hitArea.stackKey === stackKey)
  if (head) expanded?.delete(labeledStackKey(head.socketKey, label.trim()))
}

/** Collapses every expanded stack on the host; returns whether one was on screen. */
export function collapseLinkBadgeStacks(host: object): boolean {
  cancelPendingLinkBadgeStackExpansion(host)
  pendingExpansionsByHost.delete(host)
  const expanded = expandedStacksByHost.get(host)
  expandedStacksByHost.delete(host)
  const drawn = drawnStackKeysByHost.get(host)
  return [...(expanded ?? [])].some((stackKey) => drawn?.has(stackKey))
}

function linkTypeText(type: LLink['type']): string {
  if (typeof type === 'number') return '*'
  return String(slotTypeKey(type) || '*')
}

function stackTypeText(
  linkIds: readonly LinkId[],
  typeTextByLinkId: ReadonlyMap<LinkId, string>,
): string {
  const types = new Set(linkIds.map((linkId) => typeTextByLinkId.get(linkId)))
  const [type] = types
  return types.size === 1 && type ? type : '*'
}

export function linkBadgeText(
  type: LLink['type'],
  presentation: Readonly<LinkPresentation>,
): string {
  return presentation.label?.trim() || linkTypeText(type)
}

function makeBadge({
  text,
  color,
  outlined,
}: Pick<EndpointSpec, 'text' | 'color' | 'outlined'>): LGraphBadge {
  return new LGraphBadge({
    text,
    bgColor: outlined ? NAME_TAG_FILL : color,
    fgColor: outlined ? color : textOnColor(color),
    fontSize: BADGE_FONT_SIZE,
    height: BADGE_HEIGHT,
    cornerRadius: BADGE_HEIGHT / 2,
    centerOnCapHeight: true,
  })
}

function overlapsBadge(
  left: number,
  top: number,
  [width, height]: readonly [number, number],
  area: BadgeHitArea,
): boolean {
  const [areaLeft, areaTop, areaWidth, areaHeight] = area.boundingRect
  return (
    left < areaLeft + areaWidth &&
    left + width > areaLeft &&
    top < areaTop + areaHeight &&
    top + height > areaTop
  )
}

function freeBadgeCenterY(
  hitAreas: readonly BadgeHitArea[],
  left: number,
  desiredCenterY: number,
  size: readonly [number, number],
): number {
  let centerY = desiredCenterY
  let overlappingArea: BadgeHitArea | undefined
  do {
    const top = centerY - BADGE_HEIGHT / 2
    overlappingArea = hitAreas.find((area) =>
      overlapsBadge(left, top, size, area),
    )
    if (overlappingArea) {
      const [, top, , height] = overlappingArea.boundingRect
      centerY = top + height + BADGE_STACK_GAP + BADGE_HEIGHT / 2
    }
  } while (overlappingArea)
  return centerY
}

function socketOf(link: LLink, side: BadgeSide) {
  return side === 'output'
    ? { nodeId: link.origin_id, slot: link.origin_slot }
    : { nodeId: link.target_id, slot: link.target_slot }
}

function socketKeyOf(
  { link }: HiddenLinkBadge,
  side: BadgeSide,
  graphId: string | undefined,
): string {
  const { nodeId, slot } = socketOf(link, side)
  const socketKey = `${side}:${nodeId}:${slot}`
  return graphId ? `${graphId}/${socketKey}` : socketKey
}

function labeledStackKey(socketKey: string, label: string | undefined) {
  return label ? `${socketKey}=${JSON.stringify(label)}` : socketKey
}

function stackKeyOf(
  hidden: HiddenLinkBadge,
  side: BadgeSide,
  graphId: string | undefined,
): string {
  return labeledStackKey(
    socketKeyOf(hidden, side, graphId),
    hidden.presentation.label?.trim(),
  )
}

function isUnlabelled({ presentation }: HiddenLinkBadge): boolean {
  return !presentation.label?.trim()
}

function groupStackedLinks(
  hiddenLinks: readonly HiddenLinkBadge[],
  graphId: string | undefined,
): Map<string, LinkId[]> {
  const groups = new Map<string, LinkId[]>()
  for (const hidden of hiddenLinks) {
    for (const side of ['output', 'input'] as const) {
      const key = stackKeyOf(hidden, side, graphId)
      const group = groups.get(key)
      if (group) group.push(hidden.link.id)
      else groups.set(key, [hidden.link.id])
    }
  }
  for (const [key, linkIds] of groups) {
    if (linkIds.length < 2) groups.delete(key)
    else linkIds.sort((first, second) => first - second)
  }
  return groups
}

interface EndpointSpec {
  nodeId: NodeId
  slot: number
  side: BadgeSide
  rank: BadgeRank
  groupOrder: number
  socket: Point
  text: string
  color: string
  linkIds: readonly LinkId[]
  socketKey: string
  stackKey?: string
  memberOfStack?: string
  layers?: number
  outlined: boolean
}

function createBadgeEndpoint(
  ctx: CanvasRenderingContext2D,
  spec: EndpointSpec,
): BadgeEndpoint {
  const { nodeId, slot, side, rank, socket, color, linkIds, stackKey } = spec
  const { groupOrder, memberOfStack, socketKey, outlined } = spec
  const layers = spec.layers ?? 0
  const badge = makeBadge(spec)
  const width = badge.getWidth(ctx)
  const layerExtent =
    (stackKey ? Math.min(linkIds.length - 1, MAX_STACK_LAYERS) : layers) *
    STACK_LAYER_OFFSET
  const isOutput = side === 'output'
  const left = isOutput
    ? socket[0] + BADGE_GAP
    : socket[0] - BADGE_GAP - width - layerExtent
  return {
    nodeId,
    slot,
    side,
    rank,
    groupOrder,
    socket,
    badge,
    color,
    width,
    layers,
    socketKey,
    memberOfStack,
    outlined,
    hitArea: {
      linkIds,
      side,
      stackKey,
      boundingRect: [
        left,
        socket[1] - BADGE_HEIGHT / 2,
        width + layerExtent,
        BADGE_HEIGHT + layerExtent,
      ],
    },
    tip: [isOutput ? left + width : left, socket[1]],
  }
}

function compareBadgeEndpoints(
  first: BadgeEndpoint,
  second: BadgeEndpoint,
): number {
  const nodeOrder = compareNodeIds(first.nodeId, second.nodeId)
  if (nodeOrder) return nodeOrder
  if (first.side !== second.side) return first.side === 'output' ? -1 : 1
  return (
    first.socket[1] - second.socket[1] ||
    first.slot - second.slot ||
    first.rank - second.rank ||
    first.groupOrder - second.groupOrder ||
    Number(!first.hitArea.stackKey) - Number(!second.hitArea.stackKey) ||
    (first.hitArea.linkIds[0] ?? -1) - (second.hitArea.linkIds[0] ?? -1)
  )
}

export function layoutHiddenLinkBadges(
  host: object,
  ctx: CanvasRenderingContext2D,
  hiddenLinks: readonly HiddenLinkBadge[],
  graphId?: string,
  nameTags: readonly OutputNameTag[] = [],
): Map<LinkId, LinkBadgePair> {
  const stacks = groupStackedLinks(hiddenLinks, graphId)
  const expanded = expandedStacksByHost.get(host)
  for (const stackKey of expanded ?? []) {
    if (!stacks.has(stackKey)) expanded?.delete(stackKey)
  }

  const layouts = new Map<LinkId, LinkBadgePair>()
  const endpoints: BadgeEndpoint[] = []
  const stackHeads = new Map<string, BadgeEndpoint>()
  const typeTextByLinkId = new Map(
    hiddenLinks.map(({ link }) => [link.id, linkTypeText(link.type)]),
  )
  const addEndpoint = (spec: EndpointSpec) => {
    const endpoint = createBadgeEndpoint(ctx, spec)
    endpoints.push(endpoint)
    return endpoint
  }
  const stackText = (spec: EndpointSpec, linkIds: readonly LinkId[]) =>
    spec.rank === BADGE_RANK.labelled
      ? spec.text
      : stackTypeText(linkIds, typeTextByLinkId)
  const stackHead = (spec: EndpointSpec, stackKey: string) => {
    const existing = stackHeads.get(stackKey)
    if (existing) return existing
    const linkIds = stacks.get(stackKey) ?? []
    const head = addEndpoint({
      ...spec,
      text: `${stackText(spec, linkIds)} ×${linkIds.length}`,
      linkIds,
      stackKey,
      layers: expanded?.has(stackKey)
        ? 0
        : Math.min(linkIds.length - 1, MAX_STACK_LAYERS),
    })
    stackHeads.set(stackKey, head)
    return head
  }
  const placeEndpoint = (
    hidden: HiddenLinkBadge,
    side: BadgeSide,
    socket: Point,
  ) => {
    const { link, presentation, color } = hidden
    const stackKey = stackKeyOf(hidden, side, graphId)
    const spec: EndpointSpec = {
      ...socketOf(link, side),
      side,
      socket,
      color,
      rank: isUnlabelled(hidden) ? BADGE_RANK.unlabelled : BADGE_RANK.labelled,
      groupOrder: stacks.get(stackKey)?.[0] ?? link.id,
      text: linkBadgeText(link.type, presentation),
      linkIds: [link.id],
      socketKey: socketKeyOf(hidden, side, graphId),
      outlined: !!hidden.unbound,
    }
    if (!stacks.has(stackKey)) return addEndpoint(spec)
    const head = stackHead(spec, stackKey)
    return expanded?.has(stackKey)
      ? addEndpoint({ ...spec, memberOfStack: stackKey })
      : head
  }

  for (const hidden of hiddenLinks) {
    layouts.set(hidden.link.id, {
      output: placeEndpoint(hidden, 'output', hidden.startPos),
      input: placeEndpoint(hidden, 'input', hidden.endPos),
    })
  }
  for (const { nodeId, slot, socket, label, color } of nameTags)
    addEndpoint({
      nodeId,
      slot,
      side: 'output',
      socket,
      color,
      rank: BADGE_RANK.labelled,
      groupOrder: -1,
      text: label,
      linkIds: [],
      socketKey: `output:${nodeId}:${slot}`,
      outlined: true,
    })
  endpoints.sort(compareBadgeEndpoints)

  const hitAreas: BadgeHitArea[] = []
  let previousEndpoint: BadgeEndpoint | undefined
  for (const endpoint of endpoints) {
    const { hitArea, socket, tip, nodeId, side } = endpoint
    const [left, , width, height] = hitArea.boundingRect
    const desiredCenterY =
      previousEndpoint?.nodeId === nodeId && previousEndpoint.side === side
        ? Math.max(socket[1], previousEndpoint.tip[1])
        : socket[1]
    const centerY = freeBadgeCenterY(hitAreas, left, desiredCenterY, [
      width,
      height,
    ])
    hitArea.boundingRect[1] = centerY - BADGE_HEIGHT / 2
    tip[1] = centerY
    hitAreas.push(hitArea)
    previousEndpoint = endpoint
  }
  endpointsByHost.set(host, endpoints)
  return layouts
}

function getConnectorBounds(socket: Point, area: BadgeHitArea): Rect {
  const [areaLeft, areaTop, width, height] = area.boundingRect
  const left = Math.min(socket[0], areaLeft)
  const top = Math.min(socket[1], areaTop)
  const right = Math.max(socket[0], areaLeft + width)
  const bottom = Math.max(socket[1], areaTop + height)
  return [left, top, right - left, bottom - top]
}

function drawConnector(
  ctx: CanvasRenderingContext2D,
  from: Point,
  to: Point,
  color: string,
): void {
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = CONNECTOR_WIDTH
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(from[0], from[1])
  ctx.lineTo(to[0], to[1])
  ctx.stroke()
  ctx.restore()
}

function scaledAround(
  ctx: CanvasRenderingContext2D,
  [x, y]: Point,
  scale: number,
  draw: () => void,
): void {
  if (scale === 1) return draw()
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(scale, scale)
  ctx.translate(-x, -y)
  draw()
  ctx.restore()
}

function drawStackLayers(
  ctx: CanvasRenderingContext2D,
  { layers, width, color }: BadgeEndpoint,
  left: number,
  top: number,
): void {
  ctx.save()
  const baseAlpha = ctx.globalAlpha
  ctx.fillStyle = color
  ctx.strokeStyle = textOnColor(color)
  ctx.lineWidth = 1
  for (let layer = layers; layer > 0; layer--) {
    const offset = layer * STACK_LAYER_OFFSET
    ctx.globalAlpha = baseAlpha * (1 - layer * 0.25)
    ctx.beginPath()
    ctx.roundRect(left + offset, top + offset, width, BADGE_HEIGHT, [
      BADGE_HEIGHT / 2,
    ])
    ctx.fill()
    ctx.stroke()
  }
  ctx.restore()
}

function drawNameTagOutline(
  ctx: CanvasRenderingContext2D,
  left: number,
  top: number,
  width: number,
  color: string,
): void {
  const inset = NAME_TAG_OUTLINE_WIDTH / 2
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = NAME_TAG_OUTLINE_WIDTH
  ctx.beginPath()
  ctx.roundRect(
    left + inset,
    top + inset,
    width - NAME_TAG_OUTLINE_WIDTH,
    BADGE_HEIGHT - NAME_TAG_OUTLINE_WIDTH,
    BADGE_HEIGHT / 2 - inset,
  )
  ctx.stroke()
  ctx.restore()
}

function drawBadgeEndpoint(
  ctx: CanvasRenderingContext2D,
  endpoint: BadgeEndpoint,
  scale: number,
): void {
  const { side, socket, hitArea, width, badge, color, outlined } = endpoint
  const [left, top] = hitArea.boundingRect
  const connectorX =
    side === 'output'
      ? left + BADGE_CONNECT_INSET
      : left + width - BADGE_CONNECT_INSET
  scaledAround(ctx, socket, scale, () => {
    drawConnector(ctx, socket, [connectorX, top + BADGE_HEIGHT / 2], color)
    drawStackLayers(ctx, endpoint, left, top)
    badge.draw(ctx, left, top)
    if (outlined) drawNameTagOutline(ctx, left, top, width, color)
  })
}

function endpointScale(
  { hitArea }: BadgeEndpoint,
  labelScale: (linkId: LinkId) => number,
): number {
  return hitArea.linkIds.map(labelScale).find((scale) => scale !== 1) ?? 1
}

/** Draws the badges from the host's last layout that touch the visible area, each at its links' label scale. */
export function drawHiddenLinkBadges(
  ctx: CanvasRenderingContext2D,
  host: object,
  visibleArea: ReadOnlyRect,
  labelScale: (linkId: LinkId) => number = () => 1,
): void {
  const drawnStackKeys = new Set<string>()
  for (const endpoint of endpointsByHost.get(host) ?? []) {
    const bounds = getConnectorBounds(endpoint.socket, endpoint.hitArea)
    if (!overlapBounding(bounds, visibleArea)) continue
    drawBadgeEndpoint(ctx, endpoint, endpointScale(endpoint, labelScale))
    const stackKey = endpoint.hitArea.stackKey ?? endpoint.memberOfStack
    if (stackKey) drawnStackKeys.add(stackKey)
  }
  drawnStackKeysByHost.set(host, drawnStackKeys)
}
