import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import { LinkRenderType } from '@comfyorg/graph-model/globalEnums'

import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'

import { renderWorkflowImage, snapshotNodeMedia } from './renderWorkflowImage'

const SRC = 'https://storage.example/image.png'

function snapshotTaintedImage() {
  const img = new Image()
  Object.defineProperties(img, {
    naturalWidth: { value: 4 },
    naturalHeight: { value: 4 },
    currentSrc: { value: SRC }
  })
  const ctx: CanvasRenderingContext2D | null = fromPartial({
    drawImage: vi.fn(),
    getImageData: () => {
      throw new DOMException('Tainted', 'SecurityError')
    }
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    (() => ctx) as typeof HTMLCanvasElement.prototype.getContext
  )
  return snapshotNodeMedia({ element: img, x: 0, y: 0, width: 4, height: 4 }, 1)
}

describe('snapshotNodeMedia', () => {
  it('refetches tainted images as a readable bitmap', async () => {
    const bitmap = fromPartial<ImageBitmap>({})
    vi.mocked(fetch).mockResolvedValue(new Response(new Blob()))
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => bitmap)
    )

    const result = await snapshotTaintedImage()

    expect(fetch).toHaveBeenCalledWith(SRC)
    expect(result.ok && result.media[0].image).toBe(bitmap)
  })
})

describe('renderWorkflowImage', () => {
  it('stops the export and redraws the canvas when the droopy links cannot be measured', async () => {
    const cause = new Error('slot position unavailable')
    const scratch: CanvasRenderingContext2D | null = fromPartial({})
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      (() => scratch) as typeof HTMLCanvasElement.prototype.getContext
    )
    const canvas = fromPartial<LGraphCanvas>({
      graph: {
        positionableItems: function* () {
          yield fromPartial({ boundingRect: [0, 0, 100, 50] })
        }
      },
      links_render_mode: LinkRenderType.DROOPY_LINK,
      visible_area: new Float64Array(4),
      drawConnections: () => {
        throw cause
      },
      setDirty: vi.fn()
    })

    await expect(renderWorkflowImage(canvas)).resolves.toEqual({
      ok: false,
      cause
    })
    expect(canvas.setDirty).toHaveBeenCalledWith(true, true)
  })
})
