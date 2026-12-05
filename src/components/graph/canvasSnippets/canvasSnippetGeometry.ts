/** A point on screen, in CSS px. */
export interface ScreenPoint {
  x: number
  y: number
}

/** How the canvas maps to the screen: screen = (canvas + offset) × scale + origin. */
export interface CanvasView {
  scale: number
  offset: readonly [number, number]
  origin: ScreenPoint
}

/**
 * Where a badge for these nodes sits on screen: `gap` px off the top-right
 * corner of the rightmost node on both axes, from bounds `[x, y, width,
 * height]`. It is outside every node in the group, above that node's
 * sockets, and never floats in the gap between scattered nodes.
 */
export function badgePoint(
  bounds: readonly ArrayLike<number>[],
  { scale, offset, origin }: CanvasView,
  size: number,
  gap = 8
): ScreenPoint | undefined {
  if (!bounds.length) return undefined
  const right = Math.max(...bounds.map((b) => b[0] + b[2]))
  const top = Math.min(
    ...bounds.filter((b) => right - (b[0] + b[2]) < 1).map((b) => b[1])
  )
  return {
    x: (right + offset[0]) * scale + origin.x + gap,
    y: (top + offset[1]) * scale + origin.y - gap - size
  }
}

/** A badge placed on screen. */
export interface PlacedBadge {
  id: string
  x: number
  y: number
}

/** Badges close enough to show as one, at the first one's place. */
export interface BadgeCluster {
  ids: string[]
  x: number
  y: number
}

/** Groups badges within `radius` px of a cluster's first badge, for a zoomed-out canvas. */
export function clusterBadges(
  badges: readonly PlacedBadge[],
  radius: number
): BadgeCluster[] {
  const clusters: BadgeCluster[] = []
  for (const badge of badges) {
    const near = clusters.find(
      (cluster) =>
        Math.hypot(cluster.x - badge.x, cluster.y - badge.y) <= radius
    )
    if (near) near.ids.push(badge.id)
    else clusters.push({ ids: [badge.id], x: badge.x, y: badge.y })
  }
  return clusters
}

/** A box on screen, in CSS px. */
export interface ScreenBox {
  x: number
  y: number
  width: number
  height: number
}

/** The screen box around nodes' bounds `[x, y, width, height]`. */
export function groupScreenBox(
  bounds: readonly ArrayLike<number>[],
  { scale, offset, origin }: CanvasView
): ScreenBox | undefined {
  if (!bounds.length) return undefined
  const left = Math.min(...bounds.map((b) => b[0]))
  const top = Math.min(...bounds.map((b) => b[1]))
  const right = Math.max(...bounds.map((b) => b[0] + b[2]))
  const bottom = Math.max(...bounds.map((b) => b[1] + b[3]))
  return {
    x: (left + offset[0]) * scale + origin.x,
    y: (top + offset[1]) * scale + origin.y,
    width: (right - left) * scale,
    height: (bottom - top) * scale
  }
}

/**
 * Where a snippet card sits: centred over its nodes, where the toolbar
 * composer was, with its bottom `gap` px above the badge so it grows upward.
 * It stays inside `room` sideways; `overflow` is how far its top would run
 * above `room`, which the canvas pans to make up.
 */
export function cardAbove(
  nodes: ScreenBox,
  badgeTop: number,
  card: { width: number; height: number },
  room: ScreenBox,
  gap = 8
): { x: number; bottom: number; overflow: number } {
  const centred = nodes.x + nodes.width / 2 - card.width / 2
  const x = Math.min(
    Math.max(centred, room.x + gap),
    room.x + room.width - card.width - gap
  )
  const bottom = badgeTop - gap
  const overflow = Math.max(0, room.y + gap - (bottom - card.height))
  return { x, bottom, overflow }
}

/** Nudges a badge right until it is at least `clearance` px from `obstacle`, such as the selection toolbox. */
export function clearOfBox(
  badge: ScreenBox,
  obstacle: ScreenBox | undefined,
  clearance = 12
): ScreenPoint {
  if (!obstacle) return { x: badge.x, y: badge.y }
  const near =
    badge.x < obstacle.x + obstacle.width + clearance &&
    obstacle.x - clearance < badge.x + badge.width &&
    badge.y < obstacle.y + obstacle.height + clearance &&
    obstacle.y - clearance < badge.y + badge.height
  return near
    ? { x: obstacle.x + obstacle.width + clearance, y: badge.y }
    : { x: badge.x, y: badge.y }
}
