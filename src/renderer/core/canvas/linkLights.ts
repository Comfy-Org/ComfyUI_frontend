import type {
  Bounds,
  Point2D as Point
} from '@comfyorg/shared-frontend-utils/geometry'

const BULB_SPACING = 22
const HALO_RADII = [5.5, 8, 10.5]
const HALO_CENTRE = 8
const BULB_REACH = HALO_CENTRE + Math.max(...HALO_RADII)
const SOCKET_HALF_WIDTH = 1.9
const SOCKET_LENGTH = 3.2
const SOCKET_RIDGES = [1.1, 2.2]
const GLASS_PROFILE: readonly Point[] = [
  { x: 1.5, y: 3.2 },
  { x: 2.5, y: 4.4 },
  { x: 3.1, y: 6 },
  { x: 3.2, y: 7.8 },
  { x: 2.9, y: 9.8 },
  { x: 2.2, y: 11.8 },
  { x: 1.3, y: 13.4 },
  { x: 0.5, y: 14.3 },
  { x: 0, y: 14.5 }
]
const GLASS_OUTLINE: readonly Point[] = [
  ...GLASS_PROFILE,
  ...GLASS_PROFILE.slice(0, -1)
    .reverse()
    .map(({ x, y }) => ({ x: -x, y }))
]
const SOCKET_OUTLINE: readonly Point[] = [
  { x: -SOCKET_HALF_WIDTH, y: -0.4 },
  { x: SOCKET_HALF_WIDTH, y: -0.4 },
  { x: SOCKET_HALF_WIDTH * 0.85, y: SOCKET_LENGTH },
  { x: -SOCKET_HALF_WIDTH * 0.85, y: SOCKET_LENGTH }
]
const SOCKET_COLOUR = '#9aa0a8'
const RIDGE_COLOUR = '#4b5058'
const TILT_TOWARD_GROUND = 0.6
const TWINKLES_PER_SECOND = 4
const DIM_CHANCE = 0.2
const DIM_ALPHA = 0.3
const BULB_COLOURS = ['#ff3b30', '#34c759', '#ffcc00', '#0a84ff', '#ff2d92']

const reducedMotion =
  typeof window === 'undefined'
    ? undefined
    : window.matchMedia('(prefers-reduced-motion: reduce)')

/** Which twinkle pattern the bulbs show at `timeSeconds`; constant when the user prefers reduced motion. */
export function twinkleStep(timeSeconds: number): number {
  if (reducedMotion?.matches) return 0
  return Math.floor(timeSeconds * TWINKLES_PER_SECOND)
}

interface Bulb extends Point {
  dx: number
  dy: number
}

/** Bulbs spaced `spacing` apart along the polyline by arc length, starting half a space in, each with the unit direction of the wire under it. */
export function bulbPositions(
  points: readonly Point[],
  spacing = BULB_SPACING
): Bulb[] {
  const bulbs: Bulb[] = []
  let nextAt = spacing / 2
  let travelled = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    while (length > 0 && nextAt < travelled + length) {
      const t = (nextAt - travelled) / length
      bulbs.push({
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        dx: (b.x - a.x) / length,
        dy: (b.y - a.y) / length
      })
      nextAt += spacing
    }
    travelled += length
  }
  return bulbs
}

function hashString(text: string): number {
  let hash = 2166136261
  for (let i = 0; i < text.length; i++)
    hash = Math.imul(hash ^ text.charCodeAt(i), 16777619)
  return hash >>> 0
}

function isDim(seed: number, bulb: number, step: number): boolean {
  const mixed = Math.imul(seed ^ Math.imul(bulb + 1, 2654435761), step + 1)
  const scrambled = Math.imul(mixed ^ (mixed >>> 15), 2246822519) >>> 0
  return scrambled / 4294967296 < DIM_CHANCE
}

interface BulbFrame {
  x: number
  y: number
  acrossX: number
  acrossY: number
  alongX: number
  alongY: number
}

function bulbFrame({ x, y, dx, dy }: Bulb): BulbFrame {
  const side = dx >= 0 ? 1 : -1
  const normalX = -dy * side
  const normalY = dx * side
  const axisX = normalX
  const axisY = normalY + TILT_TOWARD_GROUND
  const length = Math.hypot(axisX, axisY) || 1
  const alongX = axisX / length
  const alongY = axisY / length
  return { x, y, acrossX: alongY, acrossY: -alongX, alongX, alongY }
}

function place(frame: BulbFrame, { x, y }: Point): Point {
  return {
    x: frame.x + frame.acrossX * x + frame.alongX * y,
    y: frame.y + frame.acrossY * x + frame.alongY * y
  }
}

function addOutline(
  path: Path2D,
  frame: BulbFrame,
  outline: readonly Point[]
): void {
  for (const [i, local] of outline.entries()) {
    const { x, y } = place(frame, local)
    if (i === 0) path.moveTo(x, y)
    else path.lineTo(x, y)
  }
  path.closePath()
}

function addRidges(path: Path2D, frame: BulbFrame): void {
  for (const y of SOCKET_RIDGES) {
    const from = place(frame, { x: -SOCKET_HALF_WIDTH * 0.9, y })
    const to = place(frame, { x: SOCKET_HALF_WIDTH * 0.9, y })
    path.moveTo(from.x, from.y)
    path.lineTo(to.x, to.y)
  }
}

function addHighlight(path: Path2D, frame: BulbFrame): void {
  const { x, y } = place(frame, { x: -1.4, y: 7.2 })
  const rotation = Math.atan2(frame.alongY, frame.alongX)
  path.moveTo(x + Math.cos(rotation) * 2.6, y + Math.sin(rotation) * 2.6)
  path.ellipse(x, y, 2.6, 0.7, rotation, 0, Math.PI * 2)
}

interface StrungBulb {
  frame: BulbFrame
  colour: number
  seed: number
  index: number
}

/** The bulbs on every link of the latest link pass, painted together so a twinkle redraws no link. */
export class LinkLights {
  private bulbs: StrungBulb[] = []
  private sockets = new Path2D()
  private ridges = new Path2D()
  private highlights = new Path2D()
  private passes = 0
  private area: Bounds | undefined

  /** Changes each time the strings are taken down. */
  get revision(): number {
    return this.passes
  }

  /** Takes every string down, ready for a link pass to hang them again; only bulbs that show in `area` are hung. */
  clear(area?: Bounds): void {
    this.area = area
    this.bulbs = []
    this.sockets = new Path2D()
    this.ridges = new Path2D()
    this.highlights = new Path2D()
    this.passes++
  }

  /** Hangs bulbs along one link's polyline; they twinkle on their own schedule keyed by `linkId`. */
  string(points: readonly Point[], linkId: string): void {
    const seed = hashString(linkId)
    for (const [index, at] of bulbPositions(points).entries()) {
      if (!this.shows(at)) continue
      const frame = bulbFrame(at)
      addOutline(this.sockets, frame, SOCKET_OUTLINE)
      addRidges(this.ridges, frame)
      addHighlight(this.highlights, frame)
      this.bulbs.push({
        frame,
        colour: (index + seed) % BULB_COLOURS.length,
        seed,
        index
      })
    }
  }

  private shows({ x, y }: Point): boolean {
    const { area } = this
    if (!area) return true
    return (
      x > area.x - BULB_REACH &&
      x < area.x + area.width + BULB_REACH &&
      y > area.y - BULB_REACH &&
      y < area.y + area.height + BULB_REACH
    )
  }

  /** Paints every bulb in the space the links were drawn in, lit or dim as twinkle `step` has them. */
  paint(ctx: CanvasRenderingContext2D, step: number): void {
    if (!this.bulbs.length) return
    const halos = BULB_COLOURS.map(() => HALO_RADII.map(() => new Path2D()))
    const lit = BULB_COLOURS.map(() => new Path2D())
    const dim = BULB_COLOURS.map(() => new Path2D())
    for (const { frame, colour, seed, index } of this.bulbs) {
      if (isDim(seed, index, step)) {
        addOutline(dim[colour], frame, GLASS_OUTLINE)
        continue
      }
      addOutline(lit[colour], frame, GLASS_OUTLINE)
      const centre = place(frame, { x: 0, y: HALO_CENTRE })
      for (const [ring, radius] of HALO_RADII.entries()) {
        halos[colour][ring].moveTo(centre.x + radius, centre.y)
        halos[colour][ring].arc(centre.x, centre.y, radius, 0, Math.PI * 2)
      }
    }
    ctx.save()
    const alpha = ctx.globalAlpha
    for (const [colour, fill] of BULB_COLOURS.entries()) {
      ctx.fillStyle = fill
      ctx.globalAlpha = alpha * 0.09
      for (const ring of halos[colour]) ctx.fill(ring)
      ctx.globalAlpha = alpha * DIM_ALPHA
      ctx.fill(dim[colour])
      ctx.globalAlpha = alpha
      ctx.fill(lit[colour])
    }
    ctx.fillStyle = '#ffffff'
    ctx.globalAlpha = alpha * 0.45
    ctx.fill(this.highlights)
    ctx.globalAlpha = alpha
    ctx.fillStyle = SOCKET_COLOUR
    ctx.fill(this.sockets)
    ctx.strokeStyle = RIDGE_COLOUR
    ctx.lineWidth = 0.6
    ctx.stroke(this.ridges)
    ctx.restore()
  }
}
