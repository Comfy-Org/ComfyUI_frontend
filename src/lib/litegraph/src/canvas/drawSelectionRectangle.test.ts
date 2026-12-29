import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { LGraphCanvas } from '@/lib/litegraph/src/LGraphCanvas'
import { createMockCanvasRenderingContext2D } from '@/utils/__tests__/canvasTestUtils'

import { drawSelectionRectangle } from './drawSelectionRectangle'

type Point = [number, number]

function marquee(
  [downX, downY]: Point,
  [moveX, moveY]: Point,
  dpr = 1,
): LGraphCanvas {
  return fromPartial<LGraphCanvas>({
    dpr,
    dragging_rectangle: [0, 0, 1, 1],
    pointer: {
      eDown: { safeOffsetX: downX, safeOffsetY: downY },
      eMove: { safeOffsetX: moveX, safeOffsetY: moveY },
    },
  })
}

describe(drawSelectionRectangle, () => {
  let ctx: CanvasRenderingContext2D
  let painted: unknown[]

  beforeEach(() => {
    const canvas = document.createElement('canvas')
    canvas.style.setProperty('--color-blue-400', 'rgb(1, 2, 3)')
    canvas.style.setProperty('--color-blue-500', 'rgb(4, 5, 6)')
    document.body.append(canvas)
    painted = []
    ctx = createMockCanvasRenderingContext2D({
      canvas,
      fillRect: vi.fn((...rect) => {
        painted.push({ fill: ctx.fillStyle, alpha: ctx.globalAlpha, rect })
      }),
      strokeRect: vi.fn((...rect) => {
        painted.push({
          stroke: ctx.strokeStyle,
          alpha: ctx.globalAlpha,
          lineWidth: ctx.lineWidth,
          rect,
        })
      }),
    })
  })

  it.for<{ direction: string; from: Point; to: Point }>([
    { direction: 'down-right', from: [100, 50], to: [800, 400] },
    { direction: 'up-left', from: [800, 400], to: [100, 50] },
    { direction: 'up-right', from: [100, 400], to: [800, 50] },
    { direction: 'down-left', from: [800, 50], to: [100, 400] },
  ])(
    'fills the drag and borders its inner edge when dragged $direction',
    ({ from, to }) => {
      drawSelectionRectangle(ctx, marquee(from, to))

      expect(painted).toEqual([
        { fill: 'rgb(4, 5, 6)', alpha: 0.2, rect: [100, 50, 700, 350] },
        {
          stroke: 'rgb(1, 2, 3)',
          alpha: 1,
          lineWidth: 1,
          rect: [100.5, 50.5, 699, 349],
        },
      ])
    },
  )

  it.for([
    { dpr: 1.75, lineWidth: 1, rect: [18.5, 35.5, 175, 87] },
    { dpr: 2, lineWidth: 2, rect: [21, 41, 200, 98] },
  ])(
    'keeps whole device pixels at a device pixel ratio of $dpr',
    ({ dpr, lineWidth, rect }) => {
      drawSelectionRectangle(ctx, marquee([10, 20], [111, 70], dpr))

      expect(painted).toContainEqual(
        expect.objectContaining({ stroke: 'rgb(1, 2, 3)', lineWidth, rect }),
      )
    },
  )
})
