import type {
  Bounds,
  Point2D as Point
} from '@comfyorg/shared-frontend-utils/geometry'

const SEGMENTS = 20
const GRAVITY = 0.3
const DAMPING = 0.9
const CONSTRAINT_ITERATIONS = 8
const SLACK = 1.1
const FRAME_MS = 1000 / 60
const MAX_STEP_FRAMES = 2
const CALM_SHIFT = 1.5
const SLEEP_FRAMES = 30
const CLEARANCE = 4
const CORNER_RADIUS = 16
const LIFT_TOLERANCE = 24
const SAG_PER_SPAN = Math.sqrt((3 * (SLACK - 1)) / 8)
const FORGET_AFTER_SWEEPS = 600
const GRAVITY_STRETCH = 8

interface Particle {
  x: number
  y: number
  oldX: number
  oldY: number
}

interface Rope {
  particles: Particle[]
  steppedAt: number
  pendingFrames: number
  calmFrames: number
  surroundings: number[]
  missedSweeps: number
  overreach: number
}

/** How far a rope hanging between `start` and `end` can stray from the straight line between them, unless a node lifts it. */
export function ropeReach(start: Point, end: Point): number {
  const span = Math.hypot(end.x - start.x, end.y - start.y)
  return (span * Math.sqrt(SLACK ** 2 - 1)) / 2 + GRAVITY_STRETCH
}

function distanceToLine(point: Point, start: Point, end: Point): number {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const lengthSquared = dx * dx + dy * dy
  const along =
    lengthSquared === 0
      ? 0
      : ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared
  const t = Math.max(0, Math.min(1, along))
  return Math.hypot(point.x - start.x - t * dx, point.y - start.y - t * dy)
}

function overreachOf(
  particles: readonly Point[],
  start: Point,
  end: Point
): number {
  const farthest = particles.reduce(
    (found, particle) => Math.max(found, distanceToLine(particle, start, end)),
    0
  )
  return Math.max(0, farthest - ropeReach(start, end))
}

function slackLength(start: Point, end: Point): number {
  return Math.hypot(end.x - start.x, end.y - start.y) * SLACK
}

function hangingParticles(start: Point, end: Point): Particle[] {
  const sag = Math.hypot(end.x - start.x, end.y - start.y) * SAG_PER_SPAN
  return Array.from({ length: SEGMENTS + 1 }, (_, i) => {
    const t = i / SEGMENTS
    const x = start.x + (end.x - start.x) * t
    const y = start.y + (end.y - start.y) * t + 4 * sag * t * (1 - t)
    return { x, y, oldX: x, oldY: y }
  })
}

function hangingRope(
  start: Point,
  end: Point,
  now: number,
  obstacles: readonly Bounds[]
): Rope {
  const particles = hangingParticles(start, end)
  const nearby = obstaclesInReach(obstacles, start, end)
  for (const [i, particle] of particles.entries()) {
    const t = i / SEGMENTS
    const chord = {
      x: start.x + (end.x - start.x) * t,
      y: start.y + (end.y - start.y) * t
    }
    for (const obstacle of nearby) {
      const surface = surfaceAt(particle.x, obstacle)
      if (surface === undefined || !landsOn(chord, obstacle)) continue
      particle.y = particle.oldY = Math.min(particle.y, surface)
    }
  }
  return {
    particles,
    steppedAt: now,
    pendingFrames: 0,
    calmFrames: 0,
    surroundings: [],
    missedSweeps: 0,
    overreach: overreachOf(particles, start, end)
  }
}

function integrate(particles: Particle[]): void {
  for (const particle of particles) {
    const velX = (particle.x - particle.oldX) * DAMPING
    const velY = (particle.y - particle.oldY) * DAMPING
    particle.oldX = particle.x
    particle.oldY = particle.y
    particle.x += velX
    particle.y += velY + GRAVITY
  }
}

function surfaceAt(px: number, { x, y, width }: Bounds) {
  const overhang = Math.max(x - px, px - (x + width), 0)
  if (overhang >= CORNER_RADIUS) return
  return (
    y -
    CLEARANCE +
    CORNER_RADIUS -
    Math.sqrt(CORNER_RADIUS ** 2 - overhang ** 2)
  )
}

function pushOntoCorner(
  particle: Particle,
  cornerX: number,
  top: number
): void {
  const centerY = top + CORNER_RADIUS
  const dx = particle.x - cornerX
  const dy = particle.y - centerY
  const distance = Math.hypot(dx, dy)
  if (dy >= 0 || distance >= CORNER_RADIUS || distance === 0) return
  particle.x = cornerX + (dx / distance) * CORNER_RADIUS
  particle.y = centerY + (dy / distance) * CORNER_RADIUS
}

function landsOn(before: Point, obstacle: Bounds): boolean {
  const surface = surfaceAt(before.x, obstacle)
  return surface !== undefined && before.y <= surface + LIFT_TOLERANCE
}

function restOnTop(particle: Particle, { x, y, width, height }: Bounds): void {
  const top = y - CLEARANCE
  if (particle.x < x) pushOntoCorner(particle, x, top)
  else if (particle.x > x + width) pushOntoCorner(particle, x + width, top)
  else if (particle.y > top && particle.y < y + height) particle.y = top
}

function holds(point: Point, { x, y, width, height }: Bounds): boolean {
  return (
    point.x > x - CORNER_RADIUS &&
    point.x < x + width + CORNER_RADIUS &&
    point.y > y - CORNER_RADIUS &&
    point.y < y + height + CORNER_RADIUS
  )
}

function obstaclesInReach(
  obstacles: readonly Bounds[],
  start: Point,
  end: Point
): Bounds[] {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const span = Math.hypot(dx, dy)
  const semiMajor = (span * SLACK) / 2
  const semiMinor = Math.sqrt(semiMajor ** 2 - (span / 2) ** 2)
  const cos = span === 0 ? 1 : dx / span
  const sin = span === 0 ? 0 : dy / span
  const halfWidth = Math.hypot(semiMajor * cos, semiMinor * sin) + CORNER_RADIUS
  const halfHeight =
    Math.hypot(semiMajor * sin, semiMinor * cos) + CORNER_RADIUS
  const centerX = (start.x + end.x) / 2
  const centerY = (start.y + end.y) / 2
  const inReach: Bounds[] = []
  for (const obstacle of obstacles) {
    const { x, y, width, height } = obstacle
    const overlaps =
      x < centerX + halfWidth &&
      x + width > centerX - halfWidth &&
      y < centerY + halfHeight &&
      y + height > centerY - halfHeight
    if (overlaps && !holds(start, obstacle) && !holds(end, obstacle))
      inReach.push(obstacle)
  }
  return inReach
}

function satisfyConstraints(
  particles: Particle[],
  start: Point,
  end: Point,
  segmentLength: number,
  obstacles: readonly Bounds[],
  before: Point[]
): void {
  const first = particles[0]
  const last = particles[particles.length - 1]
  const landings: [Particle, Bounds][] = []
  for (const obstacle of obstacles)
    for (let i = 1; i < particles.length - 1; i++)
      if (landsOn(before[i], obstacle)) landings.push([particles[i], obstacle])
  for (let iteration = 0; iteration < CONSTRAINT_ITERATIONS; iteration++) {
    first.x = start.x
    first.y = start.y
    last.x = end.x
    last.y = end.y
    for (let i = 0; i < particles.length - 1; i++) {
      const a = particles[i]
      const b = particles[i + 1]
      const dx = b.x - a.x
      const dy = b.y - a.y
      const distance = Math.sqrt(dx * dx + dy * dy)
      if (distance === 0) continue
      const correction = ((segmentLength - distance) / distance) * 0.5
      a.x -= dx * correction
      a.y -= dy * correction
      b.x += dx * correction
      b.y += dy * correction
    }
    for (const [particle, obstacle] of landings) restOnTop(particle, obstacle)
  }
  first.x = start.x
  first.y = start.y
  last.x = end.x
  last.y = end.y
}

function largestShift(before: Point[], after: Particle[]): number {
  return Math.max(
    ...after.map((p, i) =>
      Math.max(Math.abs(p.x - before[i].x), Math.abs(p.y - before[i].y))
    )
  )
}

function isAsleep(rope: Rope): boolean {
  return rope.calmFrames >= SLEEP_FRAMES
}

function describeSurroundings(
  start: Point,
  end: Point,
  obstacles: readonly Bounds[]
): number[] {
  const numbers = [start.x, start.y, end.x, end.y]
  for (const { x, y, width, height } of obstacles)
    numbers.push(x, y, width, height)
  return numbers
}

function sameNumbers(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i])
}

function positionsOf(particles: Particle[]): Point[] {
  return particles.map(({ x, y }) => ({ x, y }))
}

function step(
  rope: Rope,
  start: Point,
  end: Point,
  now: number,
  obstacles: readonly Bounds[]
): void {
  const elapsed =
    rope.pendingFrames +
    Math.min((now - rope.steppedAt) / FRAME_MS, MAX_STEP_FRAMES)
  const ticks = Math.floor(elapsed)
  rope.steppedAt = now
  rope.pendingFrames = elapsed - ticks
  const segmentLength = slackLength(start, end) / SEGMENTS
  if (ticks === 0) {
    const current = positionsOf(rope.particles)
    satisfyConstraints(
      rope.particles,
      start,
      end,
      segmentLength,
      obstacles,
      current
    )
    return
  }
  for (let tick = 0; tick < ticks; tick++) {
    const before = positionsOf(rope.particles)
    integrate(rope.particles)
    satisfyConstraints(
      rope.particles,
      start,
      end,
      segmentLength,
      obstacles,
      before
    )
    rope.calmFrames =
      largestShift(before, rope.particles) < CALM_SHIFT
        ? rope.calmFrames + 1
        : 0
  }
}

/** Verlet ropes that hang between link endpoints, swing when the endpoints move, and rest on top of obstacles. */
export class DroopyRopes {
  private readonly ropes = new Map<string, Rope>()
  private farthestOverreach = 0

  /** How far beyond its `ropeReach` a node has lifted any rope still remembered at the latest `isSwinging` call. */
  get overreach(): number {
    return this.farthestOverreach
  }

  /** Advances the rope named by `key` to `now` with its ends at `start` and `end`, resting on `obstacles`, and returns its points. */
  pointsFor(
    key: string,
    start: Point,
    end: Point,
    now: number,
    obstacles: readonly Bounds[] = []
  ): Point[] {
    const rope = this.ropes.get(key) ?? hangingRope(start, end, now, obstacles)
    this.ropes.set(key, rope)
    rope.missedSweeps = 0
    const nearby = obstaclesInReach(obstacles, start, end)
    const surroundings = describeSurroundings(start, end, nearby)
    if (!sameNumbers(surroundings, rope.surroundings)) rope.calmFrames = 0
    rope.surroundings = surroundings
    if (isAsleep(rope)) rope.steppedAt = now
    else if (now > rope.steppedAt) {
      step(rope, start, end, now, nearby)
      rope.overreach = overreachOf(rope.particles, start, end)
    }
    return rope.particles.map(({ x, y }) => ({ x, y }))
  }

  /** Whether any rope drawn since the last call is still swinging rather than asleep; forgets ropes left undrawn for many calls. */
  isSwinging(): boolean {
    let swinging = false
    let overreach = 0
    for (const [key, rope] of this.ropes) {
      if (rope.missedSweeps === 0) swinging ||= !isAsleep(rope)
      rope.missedSweeps++
      if (rope.missedSweeps > FORGET_AFTER_SWEEPS) this.ropes.delete(key)
      else overreach = Math.max(overreach, rope.overreach)
    }
    this.farthestOverreach = overreach
    return swinging
  }

  /** The box around the ropes drawn before the latest `isSwinging` call and after the one before it. */
  extent(): Bounds | undefined {
    const drawn = [...this.ropes.values()]
      .filter((rope) => rope.missedSweeps === 1)
      .flatMap((rope) => rope.particles)
    if (drawn.length === 0) return undefined
    const edge = (pick: (...values: number[]) => number, axis: 'x' | 'y') =>
      drawn.reduce(
        (found, particle) => pick(found, particle[axis]),
        drawn[0][axis]
      )
    const left = edge(Math.min, 'x')
    const top = edge(Math.min, 'y')
    return {
      x: left,
      y: top,
      width: edge(Math.max, 'x') - left,
      height: edge(Math.max, 'y') - top
    }
  }
}
