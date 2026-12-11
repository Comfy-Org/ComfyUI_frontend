import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { guardAgainstTaint } from './taintGuard'

const crossOrigin = new Set<object>()

/** Mimics a 2D context: drawing a cross-origin source taints it for good. */
class FakeContext {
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

function guarded() {
  const fake = new FakeContext()
  const ctx = fake as unknown as CanvasRenderingContext2D
  return { fake, ctx, guard: guardAgainstTaint(ctx) }
}

function image(): HTMLImageElement {
  return new Image()
}

describe('guardAgainstTaint', () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      (() =>
        new FakeContext()) as unknown as typeof HTMLCanvasElement.prototype.getContext
    )
  })
  afterEach(() => {
    crossOrigin.clear()
  })

  it('draws same-origin images and skips ones that would taint the export', () => {
    const { fake, ctx, guard } = guarded()
    const local = image()
    const remote = image()
    crossOrigin.add(remote)

    ctx.drawImage(local, 0, 0)
    ctx.drawImage(remote, 0, 0)
    ctx.drawImage(remote, 10, 10)

    expect(fake.drawn).toEqual([local])
    expect(fake.tainted).toBe(false)
    expect(guard.omitted).toBe(1)
  })

  it('refuses patterns made from, or already holding, a cross-origin image', () => {
    const { fake, ctx, guard } = guarded()
    const background = image()
    crossOrigin.add(background)
    const cachedPattern = new FakeContext().createPattern(background)

    expect(ctx.createPattern(background, 'repeat')).toBeNull()
    ctx.fillStyle = cachedPattern as unknown as CanvasPattern
    ctx.fillRect(0, 0, 1, 1)

    expect(ctx.fillStyle).toBe('transparent')
    expect(fake.tainted).toBe(false)
    expect(guard.omitted).toBe(2)
  })

  it('keeps colors and readable patterns', () => {
    const { ctx, guard } = guarded()
    const pattern = ctx.createPattern(image(), 'repeat')

    ctx.fillStyle = '#123456'
    expect(ctx.fillStyle).toBe('#123456')
    ctx.fillStyle = pattern as CanvasPattern
    expect(ctx.fillStyle).toBe(pattern)
    expect(guard.omitted).toBe(0)
  })
})
