import { describe, expect, it } from 'vitest'

import { aboveObstacles, isInView, pinToEdge } from './agentEditGeometry'

const view = { x: 100, y: 100, width: 800, height: 600 }
const half = { width: 130, height: 24 }

function box(x: number, y: number, width = 200, height = 100) {
  return { x, y, width, height }
}

describe(isInView, () => {
  it.for([
    { name: 'fully inside', rect: box(300, 300), inView: true },
    { name: 'just over a third showing', rect: box(-30, 300), inView: true },
    { name: 'under a third showing', rect: box(-50, 300), inView: false },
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

describe(pinToEdge, () => {
  it.for([
    { rect: box(2000, 300), expected: { side: 'right', x: 888, y: 350 } },
    { rect: box(-2000, 300), expected: { side: 'left', x: 112, y: 350 } },
    { rect: box(300, -2000), expected: { side: 'top', x: 400, y: 112 } },
    { rect: box(300, 2000), expected: { side: 'bottom', x: 400, y: 688 } },
    { rect: box(5000, 2000), expected: { side: 'right', x: 888, y: 676 } },
  ])('pins to the $expected.side edge', ({ rect, expected }) => {
    expect(pinToEdge(view, rect, half)).toEqual(expected)
  })

  it('stays centered when the view is narrower than the pointer', () => {
    const narrow = { ...view, width: 200 }
    expect(pinToEdge(narrow, box(150, 2000), half).x).toBe(200)
  })
})

describe(aboveObstacles, () => {
  const minimap = { x: 650, y: 440, width: 250, height: 200 }
  const bar = { x: 300, y: 600, width: 400, height: 70 }

  it.for([
    {
      name: 'a right pointer beside the minimap',
      position: { side: 'right', x: 888, y: 600 },
      y: 416,
    },
    {
      name: 'a right pointer clear of the minimap',
      position: { side: 'right', x: 888, y: 300 },
      y: 300,
    },
    {
      name: 'a bottom pointer behind the bar only',
      position: { side: 'bottom', x: 400, y: 688 },
      y: 600,
    },
    {
      name: 'a bottom pointer behind both',
      position: { side: 'bottom', x: 600, y: 688 },
      y: 440,
    },
    {
      name: 'a left pointer clear of both',
      position: { side: 'left', x: 20, y: 640 },
      y: 640,
    },
  ] as const)('places $name at $y', ({ position, y }) => {
    expect(aboveObstacles(position, half, [minimap, bar])).toEqual({
      ...position,
      y,
    })
  })
})
