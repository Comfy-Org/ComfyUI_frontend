import type { Axis } from '@comfyorg/graph-model/arrange/arrange'
import type { SmartGuide } from '@comfyorg/graph-model/arrange/snapSolver'
import type { Point2D } from '@comfyorg/shared-frontend-utils/geometry'

import { LiteGraph } from '@/lib/litegraph/src/litegraph'

const GAP_LABEL_FONT_SIZE = 10

type ToScreen = (point: Point2D) => Point2D

const SIZE_GUIDE_OFFSET = 8
const SIZE_TICK = 3

function stroke(
  ctx: CanvasRenderingContext2D,
  from: Point2D,
  to: Point2D,
  lineWidth: number,
) {
  ctx.lineWidth = lineWidth
  ctx.beginPath()
  ctx.moveTo(from.x, from.y)
  ctx.lineTo(to.x, to.y)
  ctx.stroke()
}

function drawGuide(
  ctx: CanvasRenderingContext2D,
  guide: SmartGuide,
  toScreen: ToScreen,
) {
  if (guide.kind === 'wire') {
    ctx.lineCap = 'round'
    stroke(ctx, toScreen(guide.from), toScreen(guide.to), 3)
    ctx.lineCap = 'butt'
    return
  }
  if (guide.kind === 'line') {
    const { axis, at, from, to } = guide
    const [start, end] =
      axis === 'x'
        ? [
            { x: at, y: from },
            { x: at, y: to },
          ]
        : [
            { x: from, y: at },
            { x: to, y: at },
          ]
    stroke(ctx, toScreen(start), toScreen(end), 1)
    return
  }
  const { axis, from, to, cross } = guide
  const outward = guide.kind === 'size' ? -SIZE_GUIDE_OFFSET : 0
  const shift = ({ x, y }: Point2D) =>
    axis === 'x' ? { x, y: y + outward } : { x: x + outward, y }
  const [start, end, middle] = (
    axis === 'x'
      ? [
          { x: from, y: cross },
          { x: to, y: cross },
          { x: (from + to) / 2, y: cross },
        ]
      : [
          { x: cross, y: from },
          { x: cross, y: to },
          { x: cross, y: (from + to) / 2 },
        ]
  ).map((point) => shift(toScreen(point)))
  stroke(ctx, start, end, 1)
  if (guide.kind === 'size') {
    for (const tip of [start, end]) stroke(ctx, ...endTick(axis, tip), 1)
  }
  ctx.textAlign = 'center'
  ctx.fillText(
    String(Math.round(to - from)),
    axis === 'x' ? middle.x : middle.x + (outward < 0 ? -14 : 14),
    axis === 'x' ? middle.y - 4 : middle.y + 4,
  )
}

function endTick(axis: Axis, { x, y }: Point2D): [Point2D, Point2D] {
  return axis === 'x'
    ? [
        { x, y: y - SIZE_TICK },
        { x, y: y + SIZE_TICK },
      ]
    : [
        { x: x - SIZE_TICK, y },
        { x: x + SIZE_TICK, y },
      ]
}

/** Draws `guides` in screen pixels in `color`, with gap labels in the node font. */
export function drawSmartGuides(
  ctx: CanvasRenderingContext2D,
  guides: readonly SmartGuide[],
  toScreen: ToScreen,
  color: string,
) {
  ctx.strokeStyle = ctx.fillStyle = color
  ctx.font = `${GAP_LABEL_FONT_SIZE}px ${LiteGraph.NODE_FONT}`
  for (const guide of guides) drawGuide(ctx, guide, toScreen)
}
