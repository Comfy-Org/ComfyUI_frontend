import { describe, expect, it, vi } from 'vitest'

import { legacyMenuCompat } from '@/lib/litegraph/src/contextMenuCompat'
import type {
  IContextMenuValue,
  LGraphNode,
} from '@/lib/litegraph/src/litegraph'
import { LGraphCanvas } from '@/lib/litegraph/src/litegraph'

describe('Context Menu Extension Name in Warnings', () => {
  it('should include extension name in deprecation warning', () => {
    legacyMenuCompat.install(LGraphCanvas.prototype, 'getCanvasMenuOptions')

    legacyMenuCompat.setCurrentExtension('MyCustomExtension')

    const original = LGraphCanvas.prototype.getCanvasMenuOptions
    LGraphCanvas.prototype.getCanvasMenuOptions =
      function (): (IContextMenuValue | null)[] {
        const items = original.call(this)
        items.push({ content: 'My Custom Menu Item', callback: () => {} })
        return items
      }

    legacyMenuCompat.setCurrentExtension(null)

    expect(console.warn).toHaveBeenCalled()
    const warningMessage = vi.mocked(console.warn).mock.calls[0][0]

    expect(warningMessage).toContain('[DEPRECATED]')
    expect(warningMessage).toContain('getCanvasMenuOptions')
    expect(warningMessage).toContain('"MyCustomExtension"')

    vi.restoreAllMocks()
  })

  it('should include extension name for node menu patches', () => {
    legacyMenuCompat.install(LGraphCanvas.prototype, 'getNodeMenuOptions')

    legacyMenuCompat.setCurrentExtension('AnotherExtension')

    const original = LGraphCanvas.prototype.getNodeMenuOptions
    LGraphCanvas.prototype.getNodeMenuOptions = function (node: LGraphNode) {
      const items = original.call(this, node)
      items.push({ content: 'My Node Menu Item', callback: () => {} })
      return items
    }

    legacyMenuCompat.setCurrentExtension(null)

    expect(console.warn).toHaveBeenCalled()
    const warningMessage = vi.mocked(console.warn).mock.calls[0][0]

    expect(warningMessage).toContain('[DEPRECATED]')
    expect(warningMessage).toContain('getNodeMenuOptions')
    expect(warningMessage).toContain('"AnotherExtension"')

    vi.restoreAllMocks()
  })
})
