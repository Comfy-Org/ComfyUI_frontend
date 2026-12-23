import { fireEvent, render, screen, waitFor } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import BrushCursor from './BrushCursor.vue'
import { BrushShape } from '#/types'
import { useMaskEditorStore } from '#/maskEditorStore'

let mockStore: ReturnType<typeof useMaskEditorStore>

const styleOf = (el: Element): string => el.getAttribute('style') ?? ''

const renderCursor = (containerRef?: HTMLElement) =>
  render(BrushCursor, {
    props: containerRef ? { containerRef } : {},
  })

const getBrushEl = (): HTMLElement => screen.getByTestId('brush-cursor')

const getGradientEl = (): HTMLElement =>
  screen.getByTestId('brush-cursor-gradient')

describe('BrushCursor', () => {
  beforeEach(() => {
    mockStore = useMaskEditorStore()
    mockStore.$patch({
      brushVisible: true,
      brushPreviewGradientVisible: false,
      brushSettings: {
        type: BrushShape.Arc,
        size: 20,
        opacity: 0.7,
        hardness: 1,
        stepSize: 5,
      },
      zoomRatio: 1,
      cursorPoint: { x: 100, y: 50 },
      panOffset: { x: 0, y: 0 },
    })
  })

  describe('opacity', () => {
    it('should be 1 when brushVisible is true', () => {
      renderCursor()
      expect(styleOf(getBrushEl())).toContain('opacity: 1')
    })

    it('should be 0 when brushVisible is false', () => {
      mockStore.brushVisible = false
      renderCursor()
      expect(styleOf(getBrushEl())).toContain('opacity: 0')
    })
  })

  describe('size and shape', () => {
    it('should compute size as 2 * effectiveBrushSize * zoomRatio', () => {
      mockStore.brushSettings.size = 20
      mockStore.brushSettings.hardness = 1
      mockStore.zoomRatio = 2

      renderCursor()

      const style = styleOf(getBrushEl())
      expect(style).toContain('width: 80px')
      expect(style).toContain('height: 80px')
    })

    it('should grow effective size when hardness drops below 1', () => {
      mockStore.brushSettings.size = 100
      mockStore.brushSettings.hardness = 0
      mockStore.zoomRatio = 1

      renderCursor()

      expect(styleOf(getBrushEl())).toContain('width: 300px')
    })

    it('should use 50% borderRadius for Arc brush', () => {
      mockStore.brushSettings.type = BrushShape.Arc
      renderCursor()
      expect(styleOf(getBrushEl())).toContain('border-radius: 50%')
    })

    it('should use 0% borderRadius for Rect brush', () => {
      mockStore.brushSettings.type = BrushShape.Rect
      renderCursor()
      expect(styleOf(getBrushEl())).toContain('border-radius: 0%')
    })
  })

  describe('position', () => {
    it('should anchor to cursorPoint plus panOffset minus radius (no container)', () => {
      mockStore.cursorPoint = { x: 200, y: 300 }
      mockStore.panOffset = { x: 50, y: 25 }
      mockStore.brushSettings.size = 20
      mockStore.brushSettings.hardness = 1
      mockStore.zoomRatio = 1

      renderCursor()

      const style = styleOf(getBrushEl())
      expect(style).toContain('left: 230px')
      expect(style).toContain('top: 305px')
    })

    it('should subtract container offset when containerRef is provided', async () => {
      mockStore.cursorPoint = { x: 200, y: 300 }
      mockStore.panOffset = { x: 0, y: 0 }
      mockStore.brushSettings.size = 20
      mockStore.brushSettings.hardness = 1
      mockStore.zoomRatio = 1

      const container = document.createElement('div')
      vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(
        DOMRect.fromRect({ x: 30, y: 60 }),
      )

      renderCursor(container)

      await waitFor(() => {
        expect(styleOf(getBrushEl())).toContain('left: 150px')
      })
      const style = styleOf(getBrushEl())
      expect(style).toContain('top: 220px')
    })

    it('should re-read the container offset when the cursor moves', async () => {
      const container = document.createElement('div')
      const getBoundingClientRect = vi
        .spyOn(container, 'getBoundingClientRect')
        .mockReturnValueOnce(DOMRect.fromRect({ x: 30, y: 60 }))
        .mockReturnValue(DOMRect.fromRect({ x: 80, y: 110 }))

      renderCursor(container)
      await waitFor(() => {
        expect(styleOf(getBrushEl())).toContain('left: 50px')
      })

      mockStore.cursorPoint = { x: 101, y: 51 }

      await waitFor(() => {
        expect(styleOf(getBrushEl())).toContain('left: 1px')
      })
      expect(styleOf(getBrushEl())).toContain('top: -79px')
      expect(getBoundingClientRect).toHaveBeenCalledTimes(2)
    })

    it('should read the container rect once per position, not once per axis', async () => {
      const container = document.createElement('div')
      const readRect = vi
        .spyOn(container, 'getBoundingClientRect')
        .mockReturnValue(DOMRect.fromRect({ x: 30, y: 60 }))

      renderCursor(container)
      await waitFor(() => {
        expect(styleOf(getBrushEl())).toContain('left: 50px')
      })

      expect(
        readRect,
        'left and top come from the same rect; reading it twice is two forced layouts per mousemove',
      ).toHaveBeenCalledTimes(1)

      mockStore.cursorPoint = { x: 101, y: 51 }

      await waitFor(() => {
        expect(styleOf(getBrushEl())).toContain('left: 51px')
      })

      expect(
        readRect,
        'a moved cursor re-reads the rect exactly once more, not once per axis',
      ).toHaveBeenCalledTimes(2)
    })

    it('updates when the container moves under a stationary cursor', async () => {
      const container = document.createElement('div')
      vi.spyOn(container, 'getBoundingClientRect')
        .mockReturnValueOnce(DOMRect.fromRect({ x: 30, y: 60 }))
        .mockReturnValue(DOMRect.fromRect({ x: 80, y: 110 }))

      renderCursor(container)
      await waitFor(() => {
        expect(styleOf(getBrushEl())).toContain('left: 50px')
      })

      await fireEvent.scroll(window)

      await waitFor(() => {
        expect(styleOf(getBrushEl())).toContain('left: 0px')
      })
      expect(styleOf(getBrushEl())).toContain('top: -80px')
    })
  })

  describe('gradient preview', () => {
    it('should be hidden by default', () => {
      mockStore.brushPreviewGradientVisible = false
      renderCursor()
      expect(styleOf(getGradientEl())).toContain('display: none')
    })

    it('should be visible when brushPreviewGradientVisible is true', () => {
      mockStore.brushPreviewGradientVisible = true
      renderCursor()
      expect(styleOf(getGradientEl())).toContain('display: block')
    })

    it('should use a flat fill at hardness=1', () => {
      mockStore.brushPreviewGradientVisible = true
      mockStore.brushSettings.hardness = 1
      mockStore.brushSettings.size = 20
      renderCursor()

      const style = styleOf(getGradientEl())
      expect(style).toContain('rgba(255, 0, 0, 0.5)')
      expect(style).not.toContain('radial-gradient')
    })
  })
})
