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
 * With no room above it opens below the nodes. When neither side fits it
 * stays above, and `overflow` is how far the canvas pans down to make room.
 * It grows to at most `cap`, then scrolls.
 */
export function cardPlacement(
  nodes: ScreenBox,
  badgeTop: number,
  card: { width: number; height: number },
  room: ScreenBox,
  cap: number,
  gap = 8
): { x: number; y: number; below: boolean; overflow: number } {
  const centred = nodes.x + nodes.width / 2 - card.width / 2
  const x = Math.min(
    Math.max(centred, room.x + gap),
    room.x + room.width - card.width - gap
  )
  const bottom = badgeTop - gap
  const top = nodes.y + nodes.height + gap
  const above = bottom - room.y - gap
  const under = room.y + room.height - gap - top
  const height = Math.min(card.height, cap)
  if (height <= above) return { x, y: bottom, below: false, overflow: 0 }
  if (height <= under) return { x, y: top, below: true, overflow: 0 }
  return { x, y: bottom, below: false, overflow: height - above }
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

/** Lifts a badge above any node it would sit on, `lift` px clear of the node's top, rather than moving it sideways. */
export function aboveNeighbours(
  badge: ScreenBox,
  nodes: readonly ScreenBox[],
  lift = 12
): ScreenPoint {
  const hit = nodes.filter(
    (node) =>
      badge.x < node.x + node.width &&
      node.x < badge.x + badge.width &&
      badge.y < node.y + node.height &&
      node.y < badge.y + badge.height
  )
  const top = Math.min(
    badge.y,
    ...hit.map((node) => node.y - lift - badge.height)
  )
  return { x: badge.x, y: top }
}
