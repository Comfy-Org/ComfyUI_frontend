import { beforeEach, describe, expect, it, vi } from 'vitest'

import { LGraph } from '@/lib/litegraph/src/litegraph'
import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { cssBackdropStyle } from '@/lib/litegraph/src/canvas/cssBackdrop'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvas
} from '@/utils/__tests__/canvasTestUtils'

const GRID = 'data:image/png;base64,grid'

const view = {
  image: GRID,
  imageSize: [100, 50] as const,
  clearColour: '#222',
  scale: 1,
  offset: [10, -20] as const,
  editorAlpha: 1,
  zoomModifiesAlpha: true
}

function loadedGrid(source: string): HTMLImageElement {
  const image = new Image()
  image.name = source
  Object.defineProperties(image, {
    naturalWidth: { value: 100 },
    naturalHeight: { value: 50 },
    width: { value: 100 }
  })
  return image
}

describe('cssBackdropStyle', () => {
  it.for([
    {
      scale: 1,
      offset: [10, -20],
      size: '100.00px 50.00px',
      at: '10.00px -20.00px'
    },
    {
      scale: 1.25,
      offset: [10, -20],
      size: '125.00px 62.50px',
      at: '12.50px -25.00px'
    },
    {
      scale: 0.75,
      offset: [-400, 0],
      size: '75.00px 37.50px',
      at: '-300.00px 0.00px'
    }
  ] as const)(
    'tiles the grid at $scale zoom where the canvas pattern lands',
    ({ scale, offset, size, at }) => {
      const style = cssBackdropStyle({ ...view, scale, offset })
      expect(style?.backgroundSize).toBe(`auto, ${size}`)
      expect(style?.backgroundPosition).toBe(`0 0, ${at}`)
    }
  )

  it('fades the grid into the clear colour as the canvas does when zooming out', () => {
    expect(cssBackdropStyle({ ...view, scale: 1 })?.backgroundImage).toBe(
      'linear-gradient(color-mix(in srgb, #222 50.0%, transparent), color-mix(in srgb, #222 50.0%, transparent)), url("data:image/png;base64,grid")'
    )
    expect(
      cssBackdropStyle({ ...view, scale: 1, zoomModifiesAlpha: false })
        ?.backgroundImage
    ).toContain('#222 0.0%')
  })

  it('shows only the clear colour once zoomed out past the grid threshold', () => {
    expect(cssBackdropStyle({ ...view, scale: 0.5 })).toMatchObject({
      backgroundColor: '#222',
      backgroundImage: ''
    })
  })

  it('leaves the backdrop to the canvas when CSS cannot reproduce it', () => {
    expect(cssBackdropStyle({ ...view, scale: 1.5 })).toBeUndefined()
    expect(cssBackdropStyle({ ...view, imageSize: undefined })).toBeUndefined()
    expect(
      cssBackdropStyle({ ...view, clearColour: 'transparent' })
    ).toBeUndefined()
  })
})

describe('LGraphCanvas css backdrop', () => {
  let canvas: LGraphCanvas
  let backCtx: CanvasRenderingContext2D

  beforeEach(() => {
    canvas = createTestCanvas(
      new LGraph(),
      createMockCanvasRenderingContext2D()
    )
    backCtx = createMockCanvasRenderingContext2D({
      createPattern: vi.fn().mockReturnValue({}),
      setTransform: vi.fn()
    })
    Object.defineProperty(backCtx, 'canvas', { value: canvas.bgcanvas })
    canvas.bgctx = backCtx
    canvas.background_image = GRID
    canvas.clear_background_color = '#222'
    canvas._bg_img = loadedGrid(GRID)
    canvas.ds.scale = 1
    canvas.ds.offset = [10, -20]
    canvas.ds.computeVisibleArea(undefined)
  })

  it('paints the backdrop with CSS and leaves those pixels of the canvas clear', () => {
    canvas.cssBackdrop = true
    canvas.drawBackCanvas()

    expect(canvas.canvas.style.backgroundImage).toContain(`url("${GRID}")`)
    expect(canvas.canvas.style.backgroundRepeat).toBe('repeat')
    expect(canvas.canvas.style.backgroundColor).not.toBe('')
    expect(backCtx.fillRect).not.toHaveBeenCalled()
  })

  it('fills the backdrop on the canvas and clears its CSS when turned off', () => {
    canvas.cssBackdrop = true
    canvas.drawBackCanvas()
    canvas.cssBackdrop = false
    canvas.drawBackCanvas()

    expect(canvas.canvas.style.backgroundImage).toBe('')
    expect(canvas.canvas.style.backgroundColor).toBe('')
    expect(backCtx.fillRect).toHaveBeenCalled()
  })

  it('draws the grid on the canvas until its image has loaded', () => {
    canvas._bg_img = undefined
    canvas.cssBackdrop = true
    canvas.drawBackCanvas()

    expect(canvas.canvas.style.backgroundImage).toBe('')
    expect(backCtx.fillRect).toHaveBeenCalled()
  })
})
