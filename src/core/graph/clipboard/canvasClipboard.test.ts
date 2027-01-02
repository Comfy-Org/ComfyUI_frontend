import type { LGraphCanvas } from '@comfyorg/graph-model/entityRegistry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromAny } from '@total-typescript/shoehorn'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { pasteFromCanvasClipboard } from './canvasClipboard'
import { CANVAS_CLIPBOARD_KEY } from './clipboardStorage'
import { insertItems } from './graphTransfer'

vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: vi.fn(),
}))
vi.mock(import('./graphTransfer'), () => ({
  insertItems: vi.fn(() => fromAny({ created: [] })),
  serializeItems: vi.fn(),
}))

const canvas = fromAny<LGraphCanvas, unknown>({})

describe('pasteFromCanvasClipboard', () => {
  afterEach(() => {
    window.localStorage.clear()
  })

  it('pastes a stored copy whose slots carry legacy null slot_index', () => {
    const node = {
      id: 1,
      type: 'CheckpointLoaderSimple',
      pos: [0, 0],
      size: [140, 80],
      flags: {},
      order: 0,
      mode: 0,
      properties: {},
      inputs: [{ name: 'model', type: 'MODEL', link: null, slot_index: null }],
      outputs: [
        { name: 'MODEL', type: 'MODEL', links: null, slot_index: null },
        { name: 'CLIP', type: 'CLIP', links: null, slot_index: null },
      ],
    }
    window.localStorage.setItem(
      CANVAS_CLIPBOARD_KEY,
      JSON.stringify({
        nodes: [node],
        groups: [],
        reroutes: [],
        links: [],
        clipboardId: 'legacy-null-slot-index',
      }),
    )

    pasteFromCanvasClipboard(canvas)

    expect(reportError).not.toHaveBeenCalled()
    expect(insertItems).toHaveBeenCalledOnce()
    const [, items] = vi.mocked(insertItems).mock.calls[0]
    const [pasted] = items.nodes ?? []
    expect(pasted.outputs?.map((slot) => 'slot_index' in slot)).toEqual([
      false,
      false,
    ])
    expect(pasted.inputs?.[0]).not.toHaveProperty('slot_index')
  })
})
