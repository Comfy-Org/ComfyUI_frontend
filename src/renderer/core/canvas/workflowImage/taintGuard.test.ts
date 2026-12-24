import { fromAny } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import { guardAgainstTaint } from './taintGuard'

function setup() {
  const crossOrigin = new Set<object>()

  class TaintTrackingContext {
    tainted = false
    drawn: unknown[] = []
    private _fillStyle: unknown = '#000'
    get fillStyle() {
      return this._fillStyle
    }
    set fillStyle(style: unknown) {
      this._fillStyle = style
    }
    drawImage(source: object) {
      this.drawn.push(source)
      if (crossOrigin.has(source)) this.tainted = true
    }
    createPattern(source: object) {
      const pattern = { source }
      if (crossOrigin.has(source)) crossOrigin.add(pattern)
      return pattern
    }
    fillRect() {
      if (crossOrigin.has(this._fillStyle as object)) this.tainted = true
    }
    getImageData() {
      if (this.tainted) throw new DOMException('Tainted', 'SecurityError')
    }
  }

  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    fromAny<typeof HTMLCanvasElement.prototype.getContext, unknown>(
      () => new TaintTrackingContext(),
    ),
  )
  const output = new TaintTrackingContext()
  const ctx = fromAny<CanvasRenderingContext2D, unknown>(output)
  return {
    crossOrigin,
    output,
    ctx,
    guard: guardAgainstTaint(ctx),
    makePattern: (source: object) =>
      new TaintTrackingContext().createPattern(source),
  }
}

describe('guardAgainstTaint', () => {
  it('draws same-origin images and skips ones that would taint the export', () => {
    const { crossOrigin, output, ctx, guard } = setup()
    const local = new Image()
    const remote = new Image()
    crossOrigin.add(remote)

    ctx.drawImage(local, 0, 0)
    ctx.drawImage(remote, 0, 0)
    ctx.drawImage(remote, 10, 10)

    expect(output.drawn).toEqual([local])
    expect(output.tainted).toBe(false)
    expect(guard.omitted).toBe(1)
  })

  it('re-probes a canvas that became tainted after an earlier clean draw', () => {
    const { crossOrigin, output, ctx, guard } = setup()
    const scratch = document.createElement('canvas')

    ctx.drawImage(scratch, 0, 0)
    crossOrigin.add(scratch)
    ctx.drawImage(scratch, 0, 0)

    expect(output.drawn).toEqual([scratch])
    expect(output.tainted).toBe(false)
    expect(guard.omitted).toBe(1)
  })

  it('refuses patterns made from, or already holding, a cross-origin image', () => {
    const { crossOrigin, output, ctx, guard, makePattern } = setup()
    const background = new Image()
    crossOrigin.add(background)

    expect(ctx.createPattern(background, 'repeat')).toBeNull()
    ctx.fillStyle = fromAny<CanvasPattern, unknown>(makePattern(background))
    ctx.fillRect(0, 0, 1, 1)

    expect(ctx.fillStyle).toBe('transparent')
    expect(output.tainted).toBe(false)
    expect(guard.omitted).toBe(2)
  })

  it('keeps colors and readable patterns', () => {
    const { ctx, guard } = setup()
    const pattern = ctx.createPattern(new Image(), 'repeat')

    ctx.fillStyle = '#123456'
    expect(ctx.fillStyle).toBe('#123456')
    ctx.fillStyle = pattern as CanvasPattern
    expect(ctx.fillStyle).toBe(pattern)
    expect(guard.omitted).toBe(0)
  })

  it('counts sources the caller dropped before drawing', () => {
    const { guard } = setup()

    guard.omit()
    guard.omit(2)

    expect(guard.omitted).toBe(3)
  })
})
