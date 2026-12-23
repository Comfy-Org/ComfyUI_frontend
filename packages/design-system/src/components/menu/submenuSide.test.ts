import { describe, expect, it } from 'vitest'

import { chooseSubmenuSide } from './submenuSide'

const viewportWidth = 1000
const width = 200
const gap = 2

describe(chooseSubmenuSide, () => {
  it.for([
    {
      name: 'keeps opening right while it fits',
      parent: { left: 300, right: 500 },
      ancestors: [{ left: 100, right: 300 }],
      parentSide: 'right',
      expected: 'right',
    },
    {
      name: 'keeps a leftward cascade left even when right has room',
      parent: { left: 500, right: 700 },
      ancestors: [{ left: 700, right: 900 }],
      parentSide: 'left',
      expected: 'left',
    },
    {
      name: 'flips left at the right edge when the left side is clear',
      parent: { left: 700, right: 900 },
      ancestors: [],
      parentSide: 'right',
      expected: 'left',
    },
    {
      name: 'flips left over a grandparent rather than cover its parent at the right edge',
      parent: { left: 700, right: 900 },
      ancestors: [{ left: 500, right: 700 }],
      parentSide: 'right',
      expected: 'left',
    },
    {
      name: 'opens right and shifts in when neither side is inside the viewport',
      parent: { left: 100, right: 900 },
      ancestors: [],
      parentSide: 'left',
      expected: 'right',
    },
    {
      name: 'flips right when a leftward cascade reaches the left edge',
      parent: { left: 100, right: 300 },
      ancestors: [{ left: 600, right: 800 }],
      parentSide: 'left',
      expected: 'right',
    },
  ] as const)('$name', ({ parent, ancestors, parentSide, expected }) => {
    expect(
      chooseSubmenuSide({
        parent,
        ancestors: [...ancestors],
        parentSide,
        width,
        gap,
        viewportWidth,
      }),
    ).toBe(expected)
  })
})
