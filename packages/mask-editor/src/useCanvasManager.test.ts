import { useMaskEditorStore } from './maskEditorStore'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { MaskBlendMode } from './types'
import { useCanvasManager } from './useCanvasManager'
import { fromPartial } from '@total-typescript/shoehorn'

let mockStore: ReturnType<typeof useMaskEditorStore>

function createMockImage(width: number, height: number): HTMLImageElement {
  return {
    width,
    height,
  } as HTMLImageElement
}

describe('useCanvasManager', () => {
  let mockImageData: ImageData

  beforeEach(() => {
    mockStore = useMaskEditorStore()
    mockImageData = {
      data: new Uint8ClampedArray(100 * 100 * 4),
      width: 100,
      height: 100,
    } as ImageData

    const partialImgCtx: Partial<CanvasRenderingContext2D> = {
      clearRect: vi.fn(),
      drawImage: vi.fn(),
    }
    mockStore.imgCtx = partialImgCtx as CanvasRenderingContext2D

    const partialMaskCtx: Partial<CanvasRenderingContext2D> = {
      clearRect: vi.fn(),
      drawImage: vi.fn(),
      getImageData: vi.fn(() => mockImageData),
      putImageData: vi.fn(),
      globalCompositeOperation: 'source-over',
      fillStyle: '',
    }
    mockStore.maskCtx = partialMaskCtx as CanvasRenderingContext2D

    const partialRgbCtx: Partial<CanvasRenderingContext2D> = {
      drawImage: vi.fn(),
    }
    mockStore.rgbCtx = partialRgbCtx as CanvasRenderingContext2D

    const partialImgCanvas: Partial<HTMLCanvasElement> = {
      getContext: vi.fn().mockImplementation(() => mockStore.imgCtx),
      width: 0,
      height: 0,
    }
    mockStore.imgCanvas = partialImgCanvas as HTMLCanvasElement

    mockStore.maskCanvas = fromPartial<HTMLCanvasElement>({
      getContext: vi.fn().mockImplementation(() => mockStore.maskCtx),
      width: 0,
      height: 0,
      style: {
        mixBlendMode: '',
        opacity: '',
      },
    })

    mockStore.rgbCanvas = fromPartial<HTMLCanvasElement>({
      getContext: vi.fn().mockImplementation(() => mockStore.rgbCtx),
      width: 0,
      height: 0,
    })

    mockStore.canvasBackground = {
      style: {
        backgroundColor: '',
      } as Pick<CSSStyleDeclaration, 'backgroundColor'>,
    } as HTMLElement

    Object.assign(mockStore, { maskColor: { r: 0, g: 0, b: 0 } })
    mockStore.maskBlendMode = MaskBlendMode.Black
    mockStore.maskOpacity = 0.8
  })

  describe('initializeImages', () => {
    it.for([
      { name: 'with paint', paintImage: new Image(1024, 768), paintCalls: 1 },
      { name: 'without paint', paintImage: null, paintCalls: 0 },
    ])(
      'initializes decoded images $name',
      async ({ paintImage, paintCalls }) => {
        const baseImage = new Image(1024, 768)
        const maskImage = new Image(1024, 768)

        const result = await useCanvasManager().initializeImages(
          baseImage,
          maskImage,
          paintImage,
        )

        expect(result).toBe(baseImage)
        expect(mockStore.image).toBe(baseImage)
        expect(mockStore.imgCtx!.clearRect).toHaveBeenCalledWith(0, 0, 0, 0)
        expect(mockStore.maskCtx!.clearRect).toHaveBeenCalledWith(0, 0, 0, 0)
        expect(
          [mockStore.imgCanvas, mockStore.maskCanvas, mockStore.rgbCanvas].map(
            (canvas) => [canvas?.width, canvas?.height],
          ),
        ).toEqual([
          [1024, 768],
          [1024, 768],
          [1024, 768],
        ])
        expect(mockStore.imgCtx!.drawImage).toHaveBeenCalledWith(
          baseImage,
          0,
          0,
          1024,
          768,
        )
        expect(mockStore.maskCtx!.drawImage).toHaveBeenCalledWith(
          maskImage,
          0,
          0,
          1024,
          768,
        )
        expect(mockStore.rgbCtx!.drawImage).toHaveBeenCalledTimes(paintCalls)
        expect(mockStore.maskCanvas!.style.opacity).toBe('0.8')
      },
    )

    it.for(['imgCanvas', 'imgCtx', 'rgbCtx'] as const)(
      'leaves the image unchanged when initialization lacks %s',
      async (field) => {
        const previousImage = new Image(7, 4)
        mockStore.image = previousImage
        mockStore[field] = null

        await expect(
          useCanvasManager().initializeImages(new Image(3, 2), new Image(3, 2)),
        ).rejects.toThrow('Canvas elements or contexts not available')

        expect(mockStore.image).toBe(previousImage)
        expect(mockStore.maskCanvas?.width).toBe(0)
        expect(mockStore.maskCanvas?.height).toBe(0)
      },
    )
  })

  describe('invalidateCanvas', () => {
    it('should set canvas dimensions', async () => {
      const manager = useCanvasManager()

      const origImage = createMockImage(512, 512)
      const maskImage = createMockImage(512, 512)

      await manager.invalidateCanvas(origImage, maskImage, null)

      expect(mockStore.imgCanvas!.width).toBe(512)
      expect(mockStore.imgCanvas!.height).toBe(512)
      expect(mockStore.maskCanvas!.width).toBe(512)
      expect(mockStore.maskCanvas!.height).toBe(512)
      expect(mockStore.rgbCanvas!.width).toBe(512)
      expect(mockStore.rgbCanvas!.height).toBe(512)
    })

    it('should draw original image', async () => {
      const manager = useCanvasManager()

      const origImage = createMockImage(512, 512)
      const maskImage = createMockImage(512, 512)

      await manager.invalidateCanvas(origImage, maskImage, null)

      expect(mockStore.imgCtx!.drawImage).toHaveBeenCalledWith(
        origImage,
        0,
        0,
        512,
        512,
      )
    })

    it('should draw paint image when provided', async () => {
      const manager = useCanvasManager()

      const origImage = createMockImage(512, 512)
      const maskImage = createMockImage(512, 512)
      const paintImage = createMockImage(512, 512)

      await manager.invalidateCanvas(origImage, maskImage, paintImage)

      expect(mockStore.rgbCtx!.drawImage).toHaveBeenCalledWith(
        paintImage,
        0,
        0,
        512,
        512,
      )
    })

    it('should not draw paint image when null', async () => {
      const manager = useCanvasManager()

      const origImage = createMockImage(512, 512)
      const maskImage = createMockImage(512, 512)

      await manager.invalidateCanvas(origImage, maskImage, null)

      expect(mockStore.rgbCtx!.drawImage).not.toHaveBeenCalled()
    })

    it('should prepare mask', async () => {
      const manager = useCanvasManager()

      const origImage = createMockImage(512, 512)
      const maskImage = createMockImage(512, 512)

      await manager.invalidateCanvas(origImage, maskImage, null)

      expect(mockStore.maskCtx!.drawImage).toHaveBeenCalled()
      expect(mockStore.maskCtx!.getImageData).toHaveBeenCalled()
      expect(mockStore.maskCtx!.putImageData).toHaveBeenCalled()
    })

    it('should throw error when canvas missing', async () => {
      const manager = useCanvasManager()

      mockStore.imgCanvas = null

      const origImage = createMockImage(512, 512)
      const maskImage = createMockImage(512, 512)

      await expect(
        manager.invalidateCanvas(origImage, maskImage, null),
      ).rejects.toThrow('Canvas elements or contexts not available')
    })

    it('should throw error when context missing', async () => {
      const manager = useCanvasManager()

      mockStore.imgCtx = null!

      const origImage = createMockImage(512, 512)
      const maskImage = createMockImage(512, 512)

      await expect(
        manager.invalidateCanvas(origImage, maskImage, null),
      ).rejects.toThrow('Canvas elements or contexts not available')
    })
  })

  describe('updateMaskColor', () => {
    it('should update mask color for black blend mode', async () => {
      const manager = useCanvasManager()

      mockStore.maskBlendMode = MaskBlendMode.Black
      Object.assign(mockStore, { maskColor: { r: 0, g: 0, b: 0 } })

      await manager.updateMaskColor()

      expect(mockStore.maskCtx!.fillStyle).toBe('rgb(0, 0, 0)')
      expect(mockStore.maskCanvas!.style.mixBlendMode).toBe('initial')
      expect(mockStore.maskCanvas!.style.opacity).toBe('0.8')
      expect(mockStore.canvasBackground!.style.backgroundColor).toBe(
        'rgba(0,0,0,1)',
      )
    })

    it('should update mask color for white blend mode', async () => {
      const manager = useCanvasManager()

      mockStore.maskBlendMode = MaskBlendMode.White
      Object.assign(mockStore, { maskColor: { r: 255, g: 255, b: 255 } })

      await manager.updateMaskColor()

      expect(mockStore.maskCtx!.fillStyle).toBe('rgb(255, 255, 255)')
      expect(mockStore.maskCanvas!.style.mixBlendMode).toBe('initial')
      expect(mockStore.canvasBackground!.style.backgroundColor).toBe(
        'rgba(255,255,255,1)',
      )
    })

    it('should update mask color for negative blend mode', async () => {
      const manager = useCanvasManager()

      mockStore.maskBlendMode = MaskBlendMode.Negative
      Object.assign(mockStore, { maskColor: { r: 255, g: 255, b: 255 } })

      await manager.updateMaskColor()

      expect(mockStore.maskCanvas!.style.mixBlendMode).toBe('difference')
      expect(mockStore.maskCanvas!.style.opacity).toBe('1')
      expect(mockStore.canvasBackground!.style.backgroundColor).toBe(
        'rgba(255,255,255,1)',
      )
    })

    it('should update all pixels with mask color', async () => {
      const manager = useCanvasManager()

      Object.assign(mockStore, { maskColor: { r: 128, g: 64, b: 32 } })
      mockStore.maskCanvas!.width = 100
      mockStore.maskCanvas!.height = 100

      await manager.updateMaskColor()

      for (let i = 0; i < mockImageData.data.length; i += 4) {
        expect(mockImageData.data[i]).toBe(128)
        expect(mockImageData.data[i + 1]).toBe(64)
        expect(mockImageData.data[i + 2]).toBe(32)
      }

      expect(mockStore.maskCtx!.putImageData).toHaveBeenCalledWith(
        mockImageData,
        0,
        0,
      )
    })

    it('should return early when canvas missing', async () => {
      const manager = useCanvasManager()

      mockStore.maskCanvas = null

      await manager.updateMaskColor()

      expect(mockStore.maskCtx!.getImageData).not.toHaveBeenCalled()
    })

    it('should return early when context missing', async () => {
      const manager = useCanvasManager()

      mockStore.maskCtx = null!

      await manager.updateMaskColor()

      expect(mockStore.canvasBackground!.style.backgroundColor).toBe('')
    })

    it('should handle different opacity values', async () => {
      const manager = useCanvasManager()

      mockStore.maskOpacity = 0.5

      await manager.updateMaskColor()

      expect(mockStore.maskCanvas!.style.opacity).toBe('0.5')
    })
  })

  describe('prepareMask', () => {
    it('should invert mask alpha', async () => {
      const manager = useCanvasManager()

      for (let i = 0; i < mockImageData.data.length; i += 4) {
        mockImageData.data[i + 3] = 128
      }

      const origImage = createMockImage(100, 100)
      const maskImage = createMockImage(100, 100)

      await manager.invalidateCanvas(origImage, maskImage, null)

      for (let i = 0; i < mockImageData.data.length; i += 4) {
        expect(mockImageData.data[i + 3]).toBe(127)
      }
    })

    it('should apply mask color to all pixels', async () => {
      const manager = useCanvasManager()

      Object.assign(mockStore, { maskColor: { r: 100, g: 150, b: 200 } })

      const origImage = createMockImage(100, 100)
      const maskImage = createMockImage(100, 100)

      await manager.invalidateCanvas(origImage, maskImage, null)

      for (let i = 0; i < mockImageData.data.length; i += 4) {
        expect(mockImageData.data[i]).toBe(100)
        expect(mockImageData.data[i + 1]).toBe(150)
        expect(mockImageData.data[i + 2]).toBe(200)
      }
    })

    it('should set composite operation', async () => {
      const manager = useCanvasManager()

      const origImage = createMockImage(100, 100)
      const maskImage = createMockImage(100, 100)

      await manager.invalidateCanvas(origImage, maskImage, null)

      expect(mockStore.maskCtx!.globalCompositeOperation).toBe('source-over')
    })
  })
})
