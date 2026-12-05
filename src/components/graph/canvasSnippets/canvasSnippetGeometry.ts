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

const overlaps = (a: ScreenBox, b: ScreenBox) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height

/**
 * Where a snippet card goes next to its badge: right of it, else below it,
 * left of it, then above it, taking the first place inside `viewport` that
 * covers the fewest other badges.
 */
export function placeCard(
  badge: ScreenBox,
  card: { width: number; height: number },
  viewport: ScreenBox,
  otherBadges: readonly ScreenBox[],
  gap = 8
): ScreenPoint {
  const candidates: ScreenPoint[] = [
    { x: badge.x + badge.width + gap, y: badge.y },
    { x: badge.x + badge.width - card.width, y: badge.y + badge.height + gap },
    { x: badge.x - card.width - gap, y: badge.y },
    { x: badge.x + badge.width - card.width, y: badge.y - gap - card.height }
  ]
  const onScreen = (p: ScreenPoint) =>
    p.x >= viewport.x + gap &&
    p.y >= viewport.y + gap &&
    p.x + card.width <= viewport.x + viewport.width - gap &&
    p.y + card.height <= viewport.y + viewport.height - gap
  const covered = (p: ScreenPoint) =>
    otherBadges.filter((other) => overlaps({ ...p, ...card }, other)).length
  const fitting = candidates.filter(onScreen)
  return (
    fitting.reduce<ScreenPoint | undefined>(
      (best, p) => (best && covered(best) <= covered(p) ? best : p),
      undefined
    ) ?? candidates[0]
  )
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
