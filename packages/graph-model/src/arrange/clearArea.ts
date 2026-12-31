import type {
  Bounds,
  Point2D,
  RectEdges,
} from '@comfyorg/shared-frontend-utils/geometry'

function overlaps(a: Bounds, b: Bounds): boolean {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  )
}

function ascending(a: number, b: number): number {
  return a - b
}

function firstIndexAtLeast(sorted: readonly number[], value: number): number {
  let low = 0
  let high = sorted.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (sorted[middle] < value) low = middle + 1
    else high = middle
  }
  return low
}

function coverageCounts(size: number) {
  const added = new Int32Array(4 * size)
  const least = new Int32Array(4 * size)

  function add(
    from: number,
    to: number,
    delta: number,
    node = 1,
    low = 0,
    high = size,
  ): void {
    if (to <= low || high <= from) return
    if (from <= low && high <= to) {
      added[node] += delta
      least[node] += delta
      return
    }
    const middle = (low + high) >> 1
    add(from, to, delta, 2 * node, low, middle)
    add(from, to, delta, 2 * node + 1, middle, high)
    least[node] = added[node] + Math.min(least[2 * node], least[2 * node + 1])
  }

  function nearestUncovered(
    origin: number,
    step: 1 | -1,
    node = 1,
    low = 0,
    high = size,
    addedAbove = 0,
  ): number {
    const reachesPastOrigin = step > 0 ? high > origin : low <= origin
    if (!reachesPastOrigin || least[node] + addedAbove > 0) return -1
    if (high - low === 1) return low
    const middle = (low + high) >> 1
    const addedHere = addedAbove + added[node]
    const lower = 2 * node
    const upper = lower + 1
    if (step > 0) {
      const found = nearestUncovered(
        origin,
        step,
        lower,
        low,
        middle,
        addedHere,
      )
      return found >= 0
        ? found
        : nearestUncovered(origin, step, upper, middle, high, addedHere)
    }
    const found = nearestUncovered(origin, step, upper, middle, high, addedHere)
    return found >= 0
      ? found
      : nearestUncovered(origin, step, lower, low, middle, addedHere)
  }

  return { add, nearestUncovered }
}

function nearestClearRowPerColumn(
  blocked: readonly RectEdges[],
  columns: readonly number[],
): Point2D[] {
  const blocking = blocked.filter(
    ({ left, right, top, bottom }) => left < right && top < bottom,
  )
  const rows = [
    ...new Set([0, ...blocking.flatMap(({ top, bottom }) => [top, bottom])]),
  ].sort(ascending)
  const origin = firstIndexAtLeast(rows, 0)
  const coverage = coverageCounts(rows.length)
  const cover = ({ top, bottom }: RectEdges, delta: number) =>
    coverage.add(
      firstIndexAtLeast(rows, top) + 1,
      firstIndexAtLeast(rows, bottom),
      delta,
    )
  const entering = [...blocking].sort((a, b) => a.left - b.left)
  const leaving = [...blocking].sort((a, b) => a.right - b.right)

  let entered = 0
  let departed = 0
  return [...columns].sort(ascending).map((x) => {
    while (entered < entering.length && entering[entered].left < x)
      cover(entering[entered++], 1)
    while (departed < leaving.length && leaving[departed].right <= x)
      cover(leaving[departed++], -1)
    const down = rows[coverage.nearestUncovered(origin, 1)]
    const up = rows[coverage.nearestUncovered(origin, -1)]
    return { x, y: down <= -up ? down : up }
  })
}

function blockedOffsets(
  area: Bounds,
  obstacle: Bounds,
  gutter: number,
): RectEdges {
  return {
    left: obstacle.x - gutter - (area.x + area.width),
    right: obstacle.x + obstacle.width + gutter - area.x,
    top: obstacle.y - gutter - (area.y + area.height),
    bottom: obstacle.y + obstacle.height + gutter - area.y,
  }
}

function nearestFirstThenRightward(a: number, b: number): number {
  return Math.abs(a) - Math.abs(b) || b - a
}

/**
 * The shortest translation that puts every area at least `gutter` away from
 * every obstacle. Zero when no area overlaps an obstacle.
 */
export function nearestClearOffset(
  areas: readonly Bounds[],
  obstacles: readonly Bounds[],
  gutter: number,
): Point2D {
  const isOverlapped = (area: Bounds) =>
    obstacles.some((obstacle) => overlaps(area, obstacle))
  if (!areas.some(isOverlapped)) return { x: 0, y: 0 }

  const blocked = areas.flatMap((area) =>
    obstacles.map((obstacle) => blockedOffsets(area, obstacle, gutter)),
  )
  const columns = [
    ...new Set([0, ...blocked.flatMap(({ left, right }) => [left, right])]),
  ]
  const candidates = nearestClearRowPerColumn(blocked, columns).sort((a, b) =>
    nearestFirstThenRightward(a.x, b.x),
  )

  let nearest = { x: 0, y: 0, squaredDistance: Infinity }
  for (const { x, y } of candidates) {
    if (x * x >= nearest.squaredDistance) break
    const squaredDistance = x * x + y * y
    if (squaredDistance < nearest.squaredDistance)
      nearest = { x, y, squaredDistance }
  }
  return { x: nearest.x, y: nearest.y }
}
