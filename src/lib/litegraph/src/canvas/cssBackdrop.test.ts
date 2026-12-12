import { beforeEach, describe, expect, it, vi } from 'vitest'

import { LGraph, LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import type { Rect } from '@comfyorg/shared-frontend-utils/geometry'
import { cssBackdropStyle } from '@/lib/litegraph/src/canvas/cssBackdrop'
import { backgroundImageOf } from '@/lib/litegraph/src/canvas/drawGraphBackground'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvasElement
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

  it.for([
    { clearColour: 'rgba(0, 0, 0, 0.5)', css: false },
    { clearColour: '#0008', css: false },
    { clearColour: 'hsl(0 0% 10% / 50%)', css: false },
    { clearColour: 'currentColor', css: false },
    { clearColour: '#222', css: true },
    { clearColour: '#141414ff', css: true },
    { clearColour: 'rgb(20, 20, 20)', css: true },
    { clearColour: 'black', css: true }
  ])(
    'fades the grid with CSS over $clearColour only when it is opaque: $css',
    ({ clearColour, css }) => {
      expect(cssBackdropStyle({ ...view, clearColour }) !== undefined).toBe(css)
    }
  )

  it('quotes the grid image so a source with quotes stays one CSS string', () => {
    const image = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>'

    expect(cssBackdropStyle({ ...view, image })?.backgroundImage).toContain(
      String.raw`url("data:image/svg+xml,<svg xmlns=\"http://www.w3.org/2000/svg\"/>")`
    )
  })
})

describe('LGraphCanvas css backdrop', () => {
  let canvas: LGraphCanvas
  let backCtx: CanvasRenderingContext2D

  function setUpCanvas(viewport?: Rect) {
    canvas = new LGraphCanvas(
      createTestCanvasElement({
        ctx: createMockCanvasRenderingContext2D(),
        cssSize: [800, 600]
      }),
      new LGraph(),
      { skip_render: true, skip_events: true, viewport }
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
  }

  beforeEach(() => setUpCanvas())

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

  it('keeps the backdrop on the canvas when drawing is limited to a viewport', () => {
    setUpCanvas([100, 100, 300, 200])
    canvas.cssBackdrop = true
    canvas.drawBackCanvas()

    expect(canvas.canvas.style.backgroundImage).toBe('')
    expect(backCtx.fillRect).toHaveBeenCalled()
  })

  it('still makes the pattern disabled links are drawn with while CSS paints the grid', () => {
    canvas.cssBackdrop = true
    canvas.drawBackCanvas()

    expect(canvas.canvas.style.backgroundImage).not.toBe('')
    expect(canvas._pattern).toBeDefined()
  })

  it('leaves a canvas without a graph clear instead of showing the grid', () => {
    canvas.graph = null
    canvas.cssBackdrop = true
    canvas.drawBackCanvas()

    expect(canvas.canvas.style.backgroundImage).toBe('')
    expect(canvas.canvas.style.backgroundColor).toBe('')
  })

  it('moves the grid to CSS once its image has loaded', () => {
    canvas._bg_img = undefined
    canvas.cssBackdrop = true
    canvas.drawBackCanvas()
    const image = backgroundImageOf(canvas, GRID)
    Object.defineProperties(image, {
      naturalWidth: { value: 100 },
      naturalHeight: { value: 50 },
      width: { value: 100 }
    })
    const draw = vi.spyOn(canvas, 'draw').mockImplementation(() => {})

    image.dispatchEvent(new Event('load'))
    canvas.drawBackCanvas()

    expect(draw).toHaveBeenCalled()
    expect(canvas.canvas.style.backgroundImage).toContain(`url("${GRID}")`)
  })

  it('rebuilds the pattern disabled links use when the background image changes', () => {
    canvas.cssBackdrop = true
    canvas.drawBackCanvas()
    const first = canvas._pattern
    canvas.background_image = 'data:image/png;base64,other'
    canvas._bg_img = loadedGrid('data:image/png;base64,other')
    canvas.drawBackCanvas()

    expect(canvas._pattern_img).toBe(canvas._bg_img)
    expect(first).toBeDefined()
  })
})
