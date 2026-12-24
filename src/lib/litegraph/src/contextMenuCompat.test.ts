import { afterEach, describe, expect, it } from 'vitest'

import { legacyMenuCompat } from '@/lib/litegraph/src/contextMenuCompat'
import type { IContextMenuValue } from '@/lib/litegraph/src/litegraph'
import { LGraphCanvas } from '@/lib/litegraph/src/litegraph'

describe('contextMenuCompat', () => {
  const originalGetCanvasMenuOptions =
    LGraphCanvas.prototype.getCanvasMenuOptions

  afterEach(() => {
    legacyMenuCompat.setCurrentExtension(null)
    LGraphCanvas.prototype.getCanvasMenuOptions = originalGetCanvasMenuOptions
  })

  it('warns with the extension name when an extension patches a menu method', () => {
    legacyMenuCompat.install(LGraphCanvas.prototype, 'getCanvasMenuOptions')
    legacyMenuCompat.setCurrentExtension('Test Extension')

    const original = LGraphCanvas.prototype.getCanvasMenuOptions
    LGraphCanvas.prototype.getCanvasMenuOptions =
      function (): (IContextMenuValue | null)[] {
        const items = original.call(this)
        items.push({ content: 'Custom Item', callback: () => {} })
        return items
      }

    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('"Test Extension"'),
      expect.any(String),
      expect.any(String),
    )
  })

  it('warns once per unique patch', () => {
    legacyMenuCompat.install(LGraphCanvas.prototype, 'getCanvasMenuOptions')
    legacyMenuCompat.setCurrentExtension('test.extension')

    const patchFunction = function (
      this: LGraphCanvas,
    ): (IContextMenuValue | null)[] {
      const items = originalGetCanvasMenuOptions.call(this)
      items.push({ content: 'Custom', callback: () => {} })
      return items
    }

    LGraphCanvas.prototype.getCanvasMenuOptions = patchFunction
    LGraphCanvas.prototype.getCanvasMenuOptions = patchFunction

    expect(console.warn).toHaveBeenCalledTimes(1)
  })
})
