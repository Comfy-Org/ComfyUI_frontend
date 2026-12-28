import { expect, it, vi } from 'vitest'

import { createCanvasPattern } from '@/base/dom/canvasPattern'
import {
  createMockCanvasRenderingContext2D,
  stubCanvasGetContext,
} from '@/utils/__tests__/canvasTestUtils'

function setup() {
  const pattern: CanvasPattern = { setTransform: vi.fn() }
  const createPattern = vi.fn<CanvasRenderingContext2D['createPattern']>(
    () => pattern,
  )
  const ctx = createMockCanvasRenderingContext2D({ createPattern })
  return { createPattern, ctx, pattern }
}

it('builds an image pattern from a canvas of the same size holding the image', () => {
  const { createPattern, ctx, pattern } = setup()
  const tileCtx = createMockCanvasRenderingContext2D()
  stubCanvasGetContext(tileCtx)
  const image = new Image(100, 40)

  expect(createCanvasPattern(ctx, image, 'repeat')).toBe(pattern)

  const [tile, repetition] = createPattern.mock.lastCall ?? []
  expect(tile).toBeInstanceOf(HTMLCanvasElement)
  expect(tile).toMatchObject({ width: 100, height: 40 })
  expect(repetition).toBe('repeat')
  expect(tileCtx.drawImage).toHaveBeenCalledExactlyOnceWith(image, 0, 0)
})

it('builds no pattern when the image cannot be painted onto a tile', () => {
  const { createPattern, ctx } = setup()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)

  expect(createCanvasPattern(ctx, new Image(100, 40), 'repeat')).toBeNull()
  expect(createPattern).not.toHaveBeenCalled()
})

it('builds a canvas pattern from the given canvas itself', () => {
  const { createPattern, ctx, pattern } = setup()
  const canvas = document.createElement('canvas')

  expect(createCanvasPattern(ctx, canvas, 'repeat-x')).toBe(pattern)

  const [source, repetition] = createPattern.mock.lastCall ?? []
  expect(source).toBe(canvas)
  expect(repetition).toBe('repeat-x')
})
