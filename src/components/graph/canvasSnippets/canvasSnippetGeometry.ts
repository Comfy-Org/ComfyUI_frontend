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
 * Where a badge for these nodes sits on screen: just past the top-right
 * corner of the rightmost node, from bounds `[x, y, width, height]`. It is
 * right of every node in the group and above that node's sockets, and never
 * floats in the gap between scattered nodes.
 */
export function badgePoint(
  bounds: readonly ArrayLike<number>[],
  { scale, offset, origin }: CanvasView,
  size: number,
  gap = 4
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
