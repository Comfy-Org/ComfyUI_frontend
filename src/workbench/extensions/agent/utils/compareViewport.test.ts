import { describe, expect, it } from 'vitest'

import {
  MAX_ZOOM,
  dividerInImage,
  fitScale,
  fittedView,
  panBy,
  zoomAt
} from '@/workbench/extensions/agent/utils/compareViewport'

const natural = { width: 2000, height: 1000 }
const viewport = { width: 1000, height: 1000 }

describe('compareViewport', () => {
  it('fits the image and centres it on the short axis', () => {
    expect(fitScale(natural, viewport)).toBe(0.5)
    expect(fittedView(natural, viewport)).toEqual({ zoom: 1, x: 0, y: 250 })
  })

  it('keeps the image point under the cursor still while zooming', () => {
    const start = fittedView(natural, viewport)
    const anchor = { x: 300, y: 500 }
    const zoomed = zoomAt(start, 2, anchor, natural, viewport)
    const scaleBefore = fitScale(natural, viewport) * start.zoom
    const scaleAfter = fitScale(natural, viewport) * zoomed.zoom
    expect((anchor.x - zoomed.x) / scaleAfter).toBeCloseTo(
      (anchor.x - start.x) / scaleBefore
    )
    expect((anchor.y - zoomed.y) / scaleAfter).toBeCloseTo(
      (anchor.y - start.y) / scaleBefore
    )
  })

  it('clamps zoom to 1–8×', () => {
    const start = fittedView(natural, viewport)
    const center = { x: 500, y: 500 }
    expect(zoomAt(start, 50, center, natural, viewport).zoom).toBe(MAX_ZOOM)
    expect(zoomAt(start, 0.1, center, natural, viewport)).toEqual(start)
  })

  it('pans only as far as the image still covers the viewport', () => {
    const zoomed = zoomAt(
      fittedView(natural, viewport),
      4,
      { x: 500, y: 500 },
      natural,
      viewport
    )
    expect(panBy(zoomed, { x: 1e6, y: 1e6 }, natural, viewport)).toMatchObject({
      x: 0,
      y: 0
    })
    expect(
      panBy(zoomed, { x: -1e6, y: -1e6 }, natural, viewport)
    ).toMatchObject({ x: 1000 - 4000, y: 1000 - 2000 })
  })

  it('does not pan a fitted image off centre', () => {
    const start = fittedView(natural, viewport)
    expect(panBy(start, { x: 100, y: 100 }, natural, viewport)).toEqual(start)
  })

  it('maps the screen divider into image pixels at any zoom', () => {
    const start = fittedView(natural, viewport)
    expect(dividerInImage(500, start, natural, viewport)).toBe(1000)
    const zoomed = zoomAt(start, 2, { x: 500, y: 500 }, natural, viewport)
    expect(dividerInImage(500, zoomed, natural, viewport)).toBeCloseTo(1000)
    expect(dividerInImage(0, zoomed, natural, viewport)).toBeCloseTo(500)
    expect(dividerInImage(-50, start, natural, viewport)).toBe(0)
  })
})
