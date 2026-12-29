import { render } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { expect, it, vi } from 'vitest'
import { markRaw } from 'vue'

import { runCanvasFramePhase } from '@/lib/litegraph/src/canvas/canvasFrame'
import type { LGraphCanvas } from '@/lib/litegraph/src/LGraphCanvas'

import LinkOverlayCanvas from './LinkOverlayCanvas.vue'

it('requests a repaint when following a canvas resize wipes the overlay', () => {
  const mainCanvas = document.createElement('canvas')
  const setDirty = vi.fn()
  const canvas = markRaw(
    fromPartial<LGraphCanvas>({ canvas: mainCanvas, setDirty }),
  )
  render(LinkOverlayCanvas, { props: { canvas } })
  runCanvasFramePhase(canvas, 'update')
  setDirty.mockClear()

  runCanvasFramePhase(canvas, 'update')
  expect(setDirty).not.toHaveBeenCalled()

  mainCanvas.width += 100
  runCanvasFramePhase(canvas, 'update')
  expect(setDirty).toHaveBeenCalledWith(true)
})
