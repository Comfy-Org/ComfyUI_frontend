import { describe, expect, it } from 'vitest'

import { canvasBannerInsets } from './canvasBannerInsets'

const PANEL = new DOMRect(100, 0, 1000, 800)
const MINIMAP = new DOMRect(850, 500, 250, 200)
const HIDDEN = new DOMRect(0, 0, 0, 0)

describe('canvasBannerInsets', () => {
  it.for([
    {
      name: 'keeps the default insets when nothing else sits on the canvas bottom',
      obstacles: {},
      expected: { left: 8, right: 8, bottom: 32 },
    },
    {
      name: 'reserves the minimap column on both sides so the banner stays centered',
      obstacles: { minimap: MINIMAP },
      expected: { left: 258, right: 258, bottom: 32 },
    },
    {
      name: 'ignores a minimap that is not rendered',
      obstacles: { minimap: HIDDEN },
      expected: { left: 8, right: 8, bottom: 32 },
    },
    {
      name: 'sits above a visible bottom toast',
      obstacles: { toastStack: new DOMRect(0, 680, 1400, 96) },
      expected: { left: 8, right: 8, bottom: 128 },
    },
    {
      name: 'ignores an empty toast stack',
      obstacles: { toastStack: new DOMRect(0, 776, 1400, 0) },
      expected: { left: 8, right: 8, bottom: 32 },
    },
    {
      name: 'clears both the minimap and a bottom toast',
      obstacles: {
        minimap: MINIMAP,
        toastStack: new DOMRect(0, 680, 1400, 96),
      },
      expected: { left: 258, right: 258, bottom: 128 },
    },
  ])('$name', ({ obstacles, expected }) => {
    expect(
      canvasBannerInsets({ bannerHeight: 66, panel: PANEL, ...obstacles }),
    ).toEqual(expected)
  })

  it('lifts only when the wrapped banner fits above the stack', () => {
    const panel = new DOMRect(64, 48, 675, 544)
    const toastStack = new DOMRect(320, 190, 400, 386)
    const obstacles = { panel, toastStack }

    expect(canvasBannerInsets({ ...obstacles, bannerHeight: 134 }).bottom).toBe(
      410,
    )
    expect(canvasBannerInsets({ ...obstacles, bannerHeight: 135 }).bottom).toBe(
      32,
    )
  })

  it('gives up centering on a narrow canvas but still clears the minimap', () => {
    const panel = new DOMRect(100, 0, 700, 800)
    const minimap = new DOMRect(550, 500, 250, 200)

    expect(canvasBannerInsets({ bannerHeight: 66, panel, minimap })).toEqual({
      left: 8,
      right: 258,
      bottom: 32,
    })
  })

  it('keeps the banner usable when the minimap would leave it no room', () => {
    const panel = new DOMRect(100, 0, 400, 800)
    const minimap = new DOMRect(250, 500, 250, 200)

    expect(canvasBannerInsets({ bannerHeight: 66, panel, minimap })).toEqual({
      left: 8,
      right: 8,
      bottom: 32,
    })
  })
})
