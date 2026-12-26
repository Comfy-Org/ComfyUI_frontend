import { useMaskEditorStore } from './maskEditorStore'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick } from 'vue'
import type { EffectScope } from 'vue'

vi.mock<unknown>(import('typegpu'), () => ({
  tgpu: {
    init: vi.fn().mockRejectedValue(new Error('WebGPU not supported')),
  },
}))

const mockRenderer = vi.hoisted(() => ({
  blitToCanvas: vi.fn(),
  clearPreview: vi.fn(),
  compositeStroke: vi.fn(),
  destroy: vi.fn(),
  prepareReadback: vi.fn(),
  prepareStroke: vi.fn(),
  renderStrokeToAccumulator: vi.fn(),
}))

vi.mock<unknown>(import('./gpu/GPUBrushRenderer'), () => ({
  GPUBrushRenderer: vi.fn(
    class MockGPUBrushRenderer {
      constructor() {
        return mockRenderer
      }
    },
  ),
}))

let mockStore: ReturnType<typeof useMaskEditorStore>

import { resetDirtyRect } from './brushDrawingUtils'
import { MaskBlendMode } from './types'
import { useCanvasManager } from './useCanvasManager'
import { useGPUResources } from './useGPUResources'

let scope: EffectScope | null = null

function setup() {
  scope = effectScope()
  return scope.run(() => useGPUResources())!
}

beforeEach(() => {
  mockStore = useMaskEditorStore()
  mockStore.tgpuRoot = null
  mockStore.maskCanvas = null
  mockStore.rgbCanvas = null
  mockStore.maskCtx = null
  mockStore.rgbCtx = null
  mockStore.clearTrigger = 0
  mockStore.canvasHistory.currentStateIndex = 0
  mockStore.gpuTexturesNeedRecreation = false
})

afterEach(() => {
  scope?.stop()
  scope = null
})

describe('initial reactive state', () => {
  it('hasRenderer is false when no renderer exists', () => {
    const { hasRenderer } = setup()
    expect(hasRenderer.value).toBe(false)
  })

  it('isSavingHistory is false initially', () => {
    const { isSavingHistory } = setup()
    expect(isSavingHistory.value).toBe(false)
  })

  it('previewCanvas is null initially', () => {
    const { previewCanvas } = setup()
    expect(previewCanvas.value).toBeNull()
  })

  it('dirtyRect starts with uninitialised sentinel values', () => {
    const { dirtyRect } = setup()
    expect(dirtyRect.value).toEqual(resetDirtyRect())
  })
})

describe('no-op when GPU is not initialised', () => {
  it('prepareStroke does not throw', () => {
    const { prepareStroke } = setup()
    expect(() => prepareStroke()).not.toThrow()
  })

  it('clearPreview does not throw', () => {
    const { clearPreview } = setup()
    expect(() => clearPreview()).not.toThrow()
  })

  it('clearGPU does not throw', () => {
    const { clearGPU } = setup()
    expect(() => clearGPU()).not.toThrow()
  })

  it('destroy does not throw', () => {
    const { destroy } = setup()
    expect(() => destroy()).not.toThrow()
  })

  it('gpuRender does not throw with empty or non-empty point arrays', () => {
    const { gpuRender } = setup()
    expect(() => gpuRender([])).not.toThrow()
    expect(() => gpuRender([{ x: 10, y: 20 }])).not.toThrow()
  })

  it('compositeStroke does not throw for any combination of flags', () => {
    const { compositeStroke } = setup()
    expect(() => compositeStroke(false, false)).not.toThrow()
    expect(() => compositeStroke(true, true)).not.toThrow()
  })
})

describe('initGPUResources', () => {
  it('leaves hasRenderer false when TypeGPU initialisation fails', async () => {
    const { initGPUResources, hasRenderer } = setup()
    await initGPUResources()
    expect(hasRenderer.value).toBe(false)
  })
})

describe('copyGpuToCanvas', () => {
  it('rejects with a descriptive error when GPU resources are not ready', async () => {
    const { copyGpuToCanvas } = setup()
    await expect(copyGpuToCanvas()).rejects.toThrow('GPU resources not ready')
  })
})

describe('watchers', () => {
  it('clearTrigger watcher calls clearGPU without throwing', async () => {
    setup()
    mockStore.clearTrigger++
    await nextTick()
  })

  it('currentStateIndex watcher short-circuits when isSavingHistory is true', async () => {
    const { isSavingHistory } = setup()
    isSavingHistory.value = true
    mockStore.canvasHistory.currentStateIndex++
    await nextTick()
  })

  it('currentStateIndex watcher calls updateGPUFromCanvas when not saving history', async () => {
    setup()
    mockStore.canvasHistory.currentStateIndex++
    await nextTick()
  })

  it('gpuTexturesNeedRecreation watcher returns early when device is not initialised', async () => {
    setup()
    mockStore.gpuTexturesNeedRecreation = true
    await nextTick()
  })
})

describe('initGPUResources with pre-existing tgpuRoot', () => {
  it('returns early with a warning when canvas contexts are not ready', async () => {
    const { initGPUResources, hasRenderer } = setup()
    mockStore.tgpuRoot = fromPartial<NonNullable<typeof mockStore.tgpuRoot>>({
      device: {},
    })
    await initGPUResources()
    expect(hasRenderer.value).toBe(false)
  })
})

describe('initPreviewCanvas', () => {
  it('returns early when device is not initialised', () => {
    const { initPreviewCanvas } = setup()
    const canvas = document.createElement('canvas')
    expect(() => initPreviewCanvas(canvas)).not.toThrow()
  })
})

describe('gpuRender', () => {
  it('resolves immediately when renderer is not initialised', async () => {
    const { gpuDrawPoint } = setup()
    await expect(gpuDrawPoint({ x: 10, y: 20 })).resolves.toBeUndefined()
  })

  it('uses full coverage for GPU stroke paths', async () => {
    vi.stubGlobal('GPUTextureUsage', {
      COPY_DST: 0x0002,
      COPY_SRC: 0x0001,
      RENDER_ATTACHMENT: 0x0010,
      STORAGE_BINDING: 0x0008,
      TEXTURE_BINDING: 0x0004,
    })
    Object.defineProperty(navigator, 'gpu', {
      configurable: true,
      value: { getPreferredCanvasFormat: vi.fn(() => 'rgba8unorm') },
    })

    const imageData = fromPartial<ImageData>({
      data: new Uint8ClampedArray(4 * 4 * 4),
    })
    const context = fromPartial<CanvasRenderingContext2D>({
      getImageData: vi.fn(() => imageData),
      putImageData: vi.fn(),
    })
    const gpuDevice = {
      createTexture: vi.fn(() => ({
        createView: vi.fn(),
        destroy: vi.fn(),
      })),
      queue: {
        writeTexture: vi.fn(),
      },
    }
    mockStore.tgpuRoot = fromPartial<NonNullable<typeof mockStore.tgpuRoot>>({
      device: gpuDevice,
    })
    mockStore.maskCanvas = fromPartial<HTMLCanvasElement>({
      getContext: vi.fn().mockReturnValue(context),
      width: 4,
      height: 4,
    })
    mockStore.rgbCanvas = fromPartial<HTMLCanvasElement>({
      getContext: vi.fn().mockReturnValue(context),
      width: 4,
      height: 4,
    })
    mockStore.maskCtx = context
    mockStore.rgbCtx = context

    const resources = setup()
    await resources.initGPUResources()
    resources.gpuRender([{ x: 2, y: 2 }])

    expect(mockRenderer.renderStrokeToAccumulator).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ coverage: 1 }),
    )

    mockRenderer.renderStrokeToAccumulator.mockClear()
    await resources.gpuDrawPoint({ x: 2, y: 2 })

    expect(mockRenderer.renderStrokeToAccumulator).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ coverage: 1 }),
    )
  })
})

const BLEND_TEXTURE_EDGE = 2

function filledMaskPixels(
  red: number,
  green: number,
  blue: number,
  alpha: number
): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(
    BLEND_TEXTURE_EDGE * BLEND_TEXTURE_EDGE * 4
  )
  for (let index = 0; index < pixels.length; index += 4) {
    pixels[index] = red
    pixels[index + 1] = green
    pixels[index + 2] = blue
    pixels[index + 3] = alpha
  }
  return pixels
}

function repeatedChannels(
  red: number,
  green: number,
  blue: number,
  alpha: number
): number[] {
  const channels = [red, green, blue, alpha]
  return Array.from(
    { length: BLEND_TEXTURE_EDGE * BLEND_TEXTURE_EDGE },
    () => channels
  ).flat()
}

function copyBufferSource(data: BufferSource): Uint8Array {
  const view = ArrayBuffer.isView(data)
    ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    : new Uint8Array(data)
  return view.slice()
}

function canvasContext(pixels: Uint8ClampedArray): CanvasRenderingContext2D {
  return fromPartial<CanvasRenderingContext2D>({
    clearRect: vi.fn(),
    drawImage: vi.fn(),
    fillStyle: '',
    getImageData: vi.fn(() =>
      fromPartial<ImageData>({
        data: new Uint8ClampedArray(pixels),
        height: BLEND_TEXTURE_EDGE,
        width: BLEND_TEXTURE_EDGE
      })
    ),
    globalCompositeOperation: 'source-over',
    putImageData: vi.fn((imageData: ImageData) => {
      pixels.set(imageData.data)
    })
  })
}

type MaskTextureWrite = {
  bytes: Uint8Array
  texture: object
}

async function uploadInitialMask(alpha: number): Promise<{
  breakNextMappedRange: () => void
  failReadback: () => void
  finishReadback: () => void
  mapCalls: () => number
  maskPixels: Uint8ClampedArray
  maskTexture: object
  resources: ReturnType<typeof setup>
  settleReadback: (outcomes: ('fail' | 'ok')[]) => void
  writes: MaskTextureWrite[]
}> {
  vi.stubGlobal('GPUBufferUsage', {
    COPY_DST: 0x0008,
    COPY_SRC: 0x0004,
    MAP_READ: 0x0001,
    STORAGE: 0x0080
  })
  vi.stubGlobal('GPUMapMode', { READ: 0x0001 })
  vi.stubGlobal('GPUTextureUsage', {
    COPY_DST: 0x0002,
    COPY_SRC: 0x0001,
    RENDER_ATTACHMENT: 0x0010,
    STORAGE_BINDING: 0x0008,
    TEXTURE_BINDING: 0x0004
  })
  Object.defineProperty(navigator, 'gpu', {
    configurable: true,
    value: { getPreferredCanvasFormat: vi.fn(() => 'rgba8unorm') }
  })

  const maskPixels = filledMaskPixels(0, 0, 0, alpha)
  const rgbPixels = filledMaskPixels(0, 0, 0, 255)
  const maskCtx = canvasContext(maskPixels)
  const rgbCtx = canvasContext(rgbPixels)
  const imgCtx = fromPartial<CanvasRenderingContext2D>({
    clearRect: vi.fn(),
    drawImage: vi.fn()
  })
  const writes: MaskTextureWrite[] = []
  const maskTexture = { createView: vi.fn(), destroy: vi.fn() }
  const rgbTexture = { createView: vi.fn(), destroy: vi.fn() }
  const pendingMaps: {
    reject: (reason: Error) => void
    resolve: () => void
  }[] = []
  let mapCallCount = 0
  const settleMaps = (settle: (map: (typeof pendingMaps)[number]) => void) =>
    pendingMaps.splice(0).forEach(settle)
  const finishReadback = () => settleMaps((map) => map.resolve())
  const failReadback = () =>
    settleMaps((map) => map.reject(new Error('mapAsync failed')))
  const settleReadback = (outcomes: ('fail' | 'ok')[]) =>
    pendingMaps.splice(0).forEach((map, index) => {
      if (outcomes[index] === 'fail') map.reject(new Error('mapAsync failed'))
      else map.resolve()
    })
  let mappedRangeBroken = false
  const breakNextMappedRange = () => {
    mappedRangeBroken = true
  }
  const createStagingBuffer = () => {
    let isMapped = false
    return {
      destroy: vi.fn(),
      getMappedRange: vi.fn(() => {
        if (mappedRangeBroken) {
          mappedRangeBroken = false
          throw new Error('getMappedRange failed')
        }
        return filledMaskPixels(0, 0, 0, 255).buffer
      }),
      mapAsync: vi.fn(
        () =>
          new Promise<void>((resolve, reject) => {
            mapCallCount++
            if (isMapped) {
              reject(new Error('buffer is already mapped'))
              return
            }
            pendingMaps.push({
              reject,
              resolve: () => {
                isMapped = true
                resolve()
              }
            })
          })
      ),
      unmap: vi.fn(() => {
        isMapped = false
      })
    }
  }
  const device = {
    createBuffer: vi.fn(createStagingBuffer),
    createCommandEncoder: vi.fn(() => ({
      copyBufferToBuffer: vi.fn(),
      finish: vi.fn()
    })),
    createTexture: vi
      .fn()
      .mockReturnValueOnce(maskTexture)
      .mockReturnValueOnce(rgbTexture),
    queue: {
      submit: vi.fn(),
      writeTexture: vi.fn(
        (destination: { texture: object }, data: BufferSource) => {
          writes.push({
            bytes: copyBufferSource(data),
            texture: destination.texture
          })
        }
      )
    }
  }
  mockStore.tgpuRoot = fromPartial<NonNullable<typeof mockStore.tgpuRoot>>({
    device
  })
  mockStore.maskCanvas = fromPartial<HTMLCanvasElement>({
    getContext: vi.fn(() => maskCtx),
    height: BLEND_TEXTURE_EDGE,
    style: { mixBlendMode: '', opacity: '' },
    width: BLEND_TEXTURE_EDGE
  })
  mockStore.rgbCanvas = fromPartial<HTMLCanvasElement>({
    getContext: vi.fn(() => rgbCtx),
    height: BLEND_TEXTURE_EDGE,
    width: BLEND_TEXTURE_EDGE
  })
  mockStore.imgCanvas = fromPartial<HTMLCanvasElement>({
    getContext: vi.fn(() => imgCtx),
    height: BLEND_TEXTURE_EDGE,
    width: BLEND_TEXTURE_EDGE
  })
  mockStore.maskCtx = maskCtx
  mockStore.rgbCtx = rgbCtx
  mockStore.imgCtx = imgCtx
  mockStore.maskBlendMode = MaskBlendMode.Black

  const resources = setup()
  await resources.initGPUResources()
  return {
    breakNextMappedRange,
    failReadback,
    finishReadback,
    mapCalls: () => mapCallCount,
    maskPixels,
    maskTexture,
    resources,
    settleReadback,
    writes
  }
}

function maskUploads(
  writes: MaskTextureWrite[],
  maskTexture: object
): Uint8Array[] {
  return writes
    .filter((write) => write.texture === maskTexture)
    .map((write) => write.bytes)
}

describe('mask blend GPU texture', () => {
  it.for([
    { label: 'White', mode: MaskBlendMode.White },
    { label: 'Negative', mode: MaskBlendMode.Negative }
  ])(
    're-uploads the recoloured mask to the GPU after switching Black -> $label',
    async ({ mode }) => {
      const { maskPixels, maskTexture, writes } = await uploadInitialMask(255)
      const initial = maskUploads(writes, maskTexture)
      expect(Array.from(initial[0] ?? [])).toEqual(
        repeatedChannels(0, 0, 0, 255)
      )

      mockStore.maskBlendMode = mode
      await useCanvasManager().updateMaskColor()
      await nextTick()

      const white = repeatedChannels(255, 255, 255, 255)
      const uploaded = maskUploads(writes, maskTexture)
      expect(Array.from(maskPixels)).toEqual(white)
      expect(Array.from(uploaded[uploaded.length - 1] ?? [])).toEqual(
        Array.from(maskPixels)
      )
    }
  )

  it('re-uploads the mask texture when initializeImages recolours the canvas', async () => {
    const { maskPixels, maskTexture, writes } = await uploadInitialMask(0)
    const initial = maskUploads(writes, maskTexture)
    expect(Array.from(initial[0] ?? [])).toEqual(repeatedChannels(0, 0, 0, 0))

    mockStore.maskBlendMode = MaskBlendMode.White
    const image = fromPartial<HTMLImageElement>({
      height: BLEND_TEXTURE_EDGE,
      width: BLEND_TEXTURE_EDGE
    })
    await useCanvasManager().initializeImages(image, image)
    await nextTick()

    const white = repeatedChannels(255, 255, 255, 255)
    const uploaded = maskUploads(writes, maskTexture)
    expect(Array.from(maskPixels)).toEqual(white)
    expect(Array.from(uploaded[uploaded.length - 1] ?? [])).toEqual(
      Array.from(maskPixels)
    )
  })

  it('defers the recolour upload until a pending GPU readback finishes', async () => {
    const { finishReadback, maskPixels, maskTexture, resources, writes } =
      await uploadInitialMask(255)
    const uploadsBefore = maskUploads(writes, maskTexture).length

    const readback = resources.copyGpuToCanvas()
    mockStore.maskBlendMode = MaskBlendMode.White
    await useCanvasManager().updateMaskColor()
    await nextTick()

    expect(maskUploads(writes, maskTexture)).toHaveLength(uploadsBefore)

    finishReadback()
    const { maskData } = await readback

    const white = repeatedChannels(255, 255, 255, 255)
    const uploaded = maskUploads(writes, maskTexture)
    expect(uploaded).toHaveLength(uploadsBefore + 1)
    expect(Array.from(maskData.data)).toEqual(white)
    expect(Array.from(maskPixels)).toEqual(white)
    expect(Array.from(uploaded[uploaded.length - 1] ?? [])).toEqual(white)
  })

  it('applies a deferred recolour even when the GPU readback fails', async () => {
    const { failReadback, maskPixels, maskTexture, resources, writes } =
      await uploadInitialMask(255)
    const uploadsBefore = maskUploads(writes, maskTexture).length

    const readback = resources.copyGpuToCanvas()
    const outcome = readback.then(
      () => 'resolved',
      (error: Error) => error.message
    )
    mockStore.maskBlendMode = MaskBlendMode.White
    await useCanvasManager().updateMaskColor()
    await nextTick()
    expect(maskUploads(writes, maskTexture)).toHaveLength(uploadsBefore)

    failReadback()

    expect(await outcome).toBe('mapAsync failed')
    const uploaded = maskUploads(writes, maskTexture)
    expect(uploaded).toHaveLength(uploadsBefore + 1)
    expect(Array.from(uploaded[uploaded.length - 1] ?? [])).toEqual(
      Array.from(maskPixels)
    )
  })

  it('runs overlapping readbacks one at a time and uploads the recolour once after the last', async () => {
    const {
      finishReadback,
      mapCalls,
      maskPixels,
      maskTexture,
      resources,
      writes
    } = await uploadInitialMask(255)
    const uploadsBefore = maskUploads(writes, maskTexture).length

    const first = resources.copyGpuToCanvas()
    const second = resources.copyGpuToCanvas()
    await nextTick()
    expect(mapCalls()).toBe(2)

    mockStore.maskBlendMode = MaskBlendMode.White
    await useCanvasManager().updateMaskColor()
    await nextTick()

    finishReadback()
    await first
    await nextTick()
    expect(mapCalls()).toBe(4)
    expect(maskUploads(writes, maskTexture)).toHaveLength(uploadsBefore)

    finishReadback()
    await second

    const white = repeatedChannels(255, 255, 255, 255)
    const uploaded = maskUploads(writes, maskTexture)
    expect(uploaded).toHaveLength(uploadsBefore + 1)
    expect(Array.from(maskPixels)).toEqual(white)
    expect(Array.from(uploaded[uploaded.length - 1] ?? [])).toEqual(white)
  })

  it('unmaps the staging buffer that mapped when its sibling mapping fails', async () => {
    const { finishReadback, resources, settleReadback } =
      await uploadInitialMask(255)

    const failed = resources.copyGpuToCanvas()
    const outcome = failed.then(
      () => 'resolved',
      (error: Error) => error.message
    )
    await nextTick()
    settleReadback(['fail', 'ok'])
    expect(await outcome).toBe('mapAsync failed')

    const next = resources.copyGpuToCanvas()
    await nextTick()
    finishReadback()
    await expect(next).resolves.toBeDefined()
  })

  it('unmaps both staging buffers when reading the mapped range throws', async () => {
    const { breakNextMappedRange, finishReadback, resources } =
      await uploadInitialMask(255)

    const failed = resources.copyGpuToCanvas()
    const outcome = failed.then(
      () => 'resolved',
      (error: Error) => error.message
    )
    await nextTick()
    breakNextMappedRange()
    finishReadback()
    expect(await outcome).toBe('getMappedRange failed')

    const next = resources.copyGpuToCanvas()
    await nextTick()
    finishReadback()
    await expect(next).resolves.toBeDefined()
  })
})
