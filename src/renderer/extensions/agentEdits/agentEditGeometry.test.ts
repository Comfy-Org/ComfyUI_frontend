import type { ReadOnlyRect } from '@comfyorg/shared-frontend-utils/geometry'
import { describe, expect, it } from 'vitest'

import { createTestDragAndScale } from '@/utils/__tests__/canvasTestUtils'

import { framingFor, isInView } from './agentEditGeometry'

const view = { x: 100, y: 100, width: 800, height: 600 }

function box(x: number, y: number, width = 200, height = 100) {
  return { x, y, width, height }
}

describe(isInView, () => {
  it.for([
    { name: 'fully inside', rect: box(300, 300), inView: true },
    { name: '40px showing', rect: box(-60, 300), inView: true },
    { name: 'a sliver showing', rect: box(-80, 300), inView: false },
    { name: 'a sliver at the bottom', rect: box(300, 680), inView: false },
    {
      name: 'a third of a small node showing',
      rect: box(80, 300, 30, 30),
      inView: true,
    },
    { name: 'beside the view', rect: box(1000, 300), inView: false },
    { name: 'below the view', rect: box(300, 900), inView: false },
    {
      name: 'larger than the view and filling it',
      rect: box(-5000, -5000, 10000, 10000),
      inView: true,
    },
  ])('$name: $inView', ({ rect, inView }) => {
    expect(isInView(rect, view)).toBe(inView)
  })
})

describe(framingFor, () => {
  const viewport = [0, 0, 1000, 800] as const

  function scaleFor(target: ReadOnlyRect) {
    const ds = createTestDragAndScale(1000, 800)
    const { bounds, ...framing } = framingFor(target, viewport)
    ds.fitToBounds(bounds, framing)
    return ds.scale
  }

  it('shows a small node at 100%, not closer', () => {
    expect(scaleFor([3000, 300, 200, 100])).toBe(1)
  })

  it('keeps a small node at 100% in an area under the 300px bounds floor', () => {
    const ds = createTestDragAndScale(400, 240)
    const { bounds, ...framing } = framingFor(
      [3000, 300, 200, 130],
      [0, 0, 400, 240],
    )
    ds.fitToBounds(bounds, framing)
    expect(ds.scale).toBeCloseTo(1)
  })

  it('zooms out until a wide group fits', () => {
    expect(scaleFor([0, 0, 3000, 300])).toBe(0.25)
  })

  it('keeps the target centered', () => {
    const { bounds } = framingFor([3000, 300, 200, 100], viewport)
    expect(bounds).toEqual([2725, 50, 750, 600])
  })
})
