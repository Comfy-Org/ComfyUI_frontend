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
 * Where a snippet badge sits on screen, level with the selection toolbox: its
 * bottom `lift` px above the box around all the nodes `[x, y, width, height]`
 * its message referenced, and `gap` px right of their right edge.
 */
export function badgePoint(
  bounds: readonly ArrayLike<number>[],
  { scale, offset, origin }: CanvasView,
  size: number,
  gap = 8,
  lift = 12
): ScreenPoint | undefined {
  if (!bounds.length) return undefined
  const right = Math.max(...bounds.map((b) => b[0] + b[2]))
  const top = Math.min(...bounds.map((b) => b[1]))
  return {
    x: (right + offset[0]) * scale + origin.x + gap,
    y: (top + offset[1]) * scale + origin.y - lift - size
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

/** Moves a badge `gap` px past the selection toolbox's right end, level with it, when the toolbox would cover it. */
export function besideToolbox(
  badge: ScreenBox,
  toolbox: ScreenBox | undefined,
  gap = 8
): ScreenPoint {
  const covered =
    toolbox &&
    badge.x < toolbox.x + toolbox.width + gap &&
    toolbox.x < badge.x + badge.width &&
    badge.y < toolbox.y + toolbox.height &&
    toolbox.y < badge.y + badge.height
  return covered
    ? { x: toolbox.x + toolbox.width + gap, y: toolbox.y }
    : { x: badge.x, y: badge.y }
}
