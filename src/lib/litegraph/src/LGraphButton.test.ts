import { describe, expect, it, vi } from 'vitest'

import { LGraphButton, Rectangle } from '@/lib/litegraph/src/litegraph'

describe('LGraphButton', () => {
  describe('Constructor', () => {
    it('should create a button with default options', () => {
      const button = new LGraphButton({ text: '' })
      expect(button).toBeInstanceOf(LGraphButton)
      expect(button.name).toBeUndefined()
      expect(button._last_area).toBeInstanceOf(Rectangle)
    })

    it('should create a button with custom name', () => {
      const button = new LGraphButton({ text: '', name: 'test_button' })
      expect(button.name).toBe('test_button')
    })

    it('should inherit badge properties and be visible when text is non-empty', () => {
      const button = new LGraphButton({
        text: 'Test',
        fgColor: '#FF0000',
        bgColor: '#0000FF',
        fontSize: 16,
      })
      expect(button.text).toBe('Test')
      expect(button.fgColor).toBe('#FF0000')
      expect(button.bgColor).toBe('#0000FF')
      expect(button.fontSize).toBe(16)
      expect(button.visible, 'visible derives from non-empty text').toBe(true)
    })
  })

  describe('draw', () => {
    it('should not draw when empty text makes it invisible', () => {
      const button = new LGraphButton({ text: '' })
      const ctx = {
        measureText: vi.fn().mockReturnValue({ width: 100 }),
      } as Partial<CanvasRenderingContext2D> as CanvasRenderingContext2D

      const superDrawSpy = vi.spyOn(
        Object.getPrototypeOf(Object.getPrototypeOf(button)),
        'draw',
      )

      button.draw(ctx, 50, 100)

      expect(superDrawSpy).not.toHaveBeenCalled()
      expect(button._last_area.width).toBe(0)
    })

    it('should draw and update last area when visible', () => {
      const button = new LGraphButton({
        text: 'Click',
        xOffset: 5,
        yOffset: 10,
      })

      const ctx = {
        measureText: vi.fn().mockReturnValue({ width: 60 }),
        fillRect: vi.fn(),
        fillText: vi.fn(),
        beginPath: vi.fn(),
        roundRect: vi.fn(),
        fill: vi.fn(),
        font: '',
        fillStyle: '',
        globalAlpha: 1,
      } as Partial<CanvasRenderingContext2D> as CanvasRenderingContext2D

      const mockGetWidth = vi.fn().mockReturnValue(80)
      button.getWidth = mockGetWidth

      const x = 100
      const y = 50

      button.draw(ctx, x, y)

      expect(button._last_area[0]).toBe(x + button.xOffset)
      expect(button._last_area[1]).toBe(y + button.yOffset)
      expect(button._last_area[2]).toBe(80)
      expect(button._last_area[3]).toBe(button.height)
    })

    it('should calculate last area without offsets', () => {
      const button = new LGraphButton({
        text: 'Test',
      })

      const ctx = {
        measureText: vi.fn().mockReturnValue({ width: 40 }),
        fillRect: vi.fn(),
        fillText: vi.fn(),
        beginPath: vi.fn(),
        roundRect: vi.fn(),
        fill: vi.fn(),
        font: '',
        fillStyle: '',
        globalAlpha: 1,
      } as Partial<CanvasRenderingContext2D> as CanvasRenderingContext2D

      const mockGetWidth = vi.fn().mockReturnValue(50)
      button.getWidth = mockGetWidth

      button.draw(ctx, 200, 100)

      expect(button._last_area[0]).toBe(200)
      expect(button._last_area[1]).toBe(100)
      expect(button._last_area[2]).toBe(50)
    })
  })

  describe('isPointInside', () => {
    it('should return true when point is inside button area', () => {
      const button = new LGraphButton({ text: 'Test' })
      button._last_area[0] = 100
      button._last_area[1] = 50
      button._last_area[2] = 80
      button._last_area[3] = 20

      expect(button.isPointInside(100, 50), 'top-left corner').toBe(true)
      expect(button.isPointInside(179, 69), 'bottom-right corner').toBe(true)
      expect(button.isPointInside(140, 60), 'center').toBe(true)
    })

    it('should return false when point is outside button area', () => {
      const button = new LGraphButton({ text: 'Test' })
      button._last_area[0] = 100
      button._last_area[1] = 50
      button._last_area[2] = 80
      button._last_area[3] = 20

      expect(button.isPointInside(99, 50), 'just left').toBe(false)
      expect(button.isPointInside(181, 50), 'just right').toBe(false)
      expect(button.isPointInside(100, 49), 'just above').toBe(false)
      expect(button.isPointInside(100, 71), 'just below').toBe(false)
      expect(button.isPointInside(0, 0), 'far away').toBe(false)
    })

    it('should work with buttons that have not been drawn yet', () => {
      const button = new LGraphButton({ text: 'Test' })

      expect(button.isPointInside(10, 10)).toBe(false)
      expect(button.isPointInside(0, 0)).toBe(false)
    })
  })

  describe('Integration with LGraphBadge', () => {
    it('draws only its text, without the badge background', () => {
      const button = new LGraphButton({
        text: '→',
        fontSize: 20,
        fgColor: '#FFFFFF',
        bgColor: '#333333',
        xOffset: -10,
        yOffset: 5,
      })

      const ctx = {
        measureText: vi.fn().mockReturnValue({ width: 20 }),
        fillRect: vi.fn(),
        fillText: vi.fn(),
        beginPath: vi.fn(),
        roundRect: vi.fn(),
        fill: vi.fn(),
        font: '',
        fillStyle: '',
        globalAlpha: 1,
      } as Partial<CanvasRenderingContext2D> as CanvasRenderingContext2D

      button.draw(ctx, 100, 50)

      expect(ctx.beginPath).not.toHaveBeenCalled()
      expect(ctx.roundRect).not.toHaveBeenCalled()
      expect(ctx.fill).not.toHaveBeenCalled()
      expect(ctx.fillText).toHaveBeenCalledWith(
        '→',
        expect.any(Number),
        expect.any(Number),
      )
    })
  })
})
