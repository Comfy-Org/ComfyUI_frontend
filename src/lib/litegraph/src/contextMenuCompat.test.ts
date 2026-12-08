import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { legacyMenuCompat } from '@/lib/litegraph/src/contextMenuCompat'
import type { IContextMenuValue } from '@/lib/litegraph/src/litegraph'
import { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { createMockCanvas } from '@/utils/__tests__/canvasTestUtils'

describe('contextMenuCompat', () => {
  let originalGetCanvasMenuOptions: typeof LGraphCanvas.prototype.getCanvasMenuOptions
  let mockCanvas: LGraphCanvas

  beforeEach(() => {
    originalGetCanvasMenuOptions = LGraphCanvas.prototype.getCanvasMenuOptions

    mockCanvas = createMockCanvas({
      constructor: {
        prototype: LGraphCanvas.prototype
      } as typeof LGraphCanvas
    })
  })

  afterEach(() => {
    LGraphCanvas.prototype.getCanvasMenuOptions = originalGetCanvasMenuOptions
  })

  describe('install', () => {
    it('should install compatibility layer on prototype', () => {
      const methodName = 'getCanvasMenuOptions'

      legacyMenuCompat.install(LGraphCanvas.prototype, methodName)

      expect(typeof LGraphCanvas.prototype.getCanvasMenuOptions).toBe(
        'function'
      )
    })

    it('should detect monkey patches and warn', () => {
      const methodName = 'getCanvasMenuOptions'

      legacyMenuCompat.install(LGraphCanvas.prototype, methodName)

      legacyMenuCompat.setCurrentExtension('Test Extension')

      const original = LGraphCanvas.prototype.getCanvasMenuOptions
      LGraphCanvas.prototype.getCanvasMenuOptions =
        function (): (IContextMenuValue | null)[] {
          const items = original.call(this)
          items.push({ content: 'Custom Item', callback: () => {} })
          return items
        }

      expect(console.warn).toHaveBeenCalledWith(
        expect.stringContaining('[DEPRECATED]'),
        expect.any(String),
        expect.any(String)
      )
      expect(console.warn).toHaveBeenCalledWith(
        expect.stringContaining('"Test Extension"'),
        expect.any(String),
        expect.any(String)
      )

      legacyMenuCompat.setCurrentExtension(null)
    })

    it('should only warn once per unique function', () => {
      const methodName = 'getCanvasMenuOptions'

      legacyMenuCompat.install(LGraphCanvas.prototype, methodName)
      legacyMenuCompat.setCurrentExtension('test.extension')

      const patchFunction = function (
        this: LGraphCanvas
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

  describe('extractLegacyItems', () => {
    const baseItem1 = { content: 'Item 1', callback: () => {} }
    const baseItem2 = { content: 'Item 2', callback: () => {} }

    beforeEach(() => {
      LGraphCanvas.prototype.getCanvasMenuOptions = function () {
        return [baseItem1, baseItem2]
      }

      legacyMenuCompat.install(LGraphCanvas.prototype, 'getCanvasMenuOptions')
    })

    it('should extract items added by monkey patches', () => {
      const original = LGraphCanvas.prototype.getCanvasMenuOptions
      LGraphCanvas.prototype.getCanvasMenuOptions =
        function (): (IContextMenuValue | null)[] {
          const items = original.apply(this)
          items.push({ content: 'Custom Item 1', callback: () => {} })
          items.push({ content: 'Custom Item 2', callback: () => {} })
          return items
        }

      const legacyItems = legacyMenuCompat.extractLegacyItems(
        'getCanvasMenuOptions',
        mockCanvas
      )

      expect(legacyItems).toHaveLength(2)
      expect(legacyItems[0]).toMatchObject({ content: 'Custom Item 1' })
      expect(legacyItems[1]).toMatchObject({ content: 'Custom Item 2' })
    })

    it('should return empty array when no items added', () => {
      const legacyItems = legacyMenuCompat.extractLegacyItems(
        'getCanvasMenuOptions',
        mockCanvas
      )

      expect(legacyItems).toHaveLength(0)
    })

    it('should detect replaced items as additions and warn about removed items', () => {
      LGraphCanvas.prototype.getCanvasMenuOptions = function () {
        return [
          { content: 'Replaced 1', callback: () => {} },
          { content: 'Replaced 2', callback: () => {} }
        ]
      }

      const legacyItems = legacyMenuCompat.extractLegacyItems(
        'getCanvasMenuOptions',
        mockCanvas
      )

      expect(legacyItems).toHaveLength(2)
      expect(legacyItems[0]).toMatchObject({ content: 'Replaced 1' })
      expect(legacyItems[1]).toMatchObject({ content: 'Replaced 2' })

      expect(console.warn).toHaveBeenCalledWith(
        expect.stringContaining('removed')
      )
    })

    it('should handle errors gracefully', () => {
      LGraphCanvas.prototype.getCanvasMenuOptions = function () {
        throw new Error('Test error')
      }

      const legacyItems = legacyMenuCompat.extractLegacyItems(
        'getCanvasMenuOptions',
        mockCanvas
      )

      expect(legacyItems).toHaveLength(0)
      expect(console.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to extract legacy items'),
        expect.any(Error)
      )
    })

    it('extracts an added undefined-content item without collapsing it into existing undefined-content items', () => {
      LGraphCanvas.prototype.getCanvasMenuOptions = function () {
        return [
          { content: undefined, title: 'Separator 1' },
          { content: undefined, title: 'Separator 2' },
          { content: 'Item 1', callback: () => {} }
        ]
      }

      legacyMenuCompat.install(LGraphCanvas.prototype, 'getCanvasMenuOptions')

      const original = LGraphCanvas.prototype.getCanvasMenuOptions
      LGraphCanvas.prototype.getCanvasMenuOptions =
        function (): (IContextMenuValue | null)[] {
          const items = original.apply(this)
          items.push({ content: undefined, title: 'Separator 3' })
          return items
        }

      const legacyItems = legacyMenuCompat.extractLegacyItems(
        'getCanvasMenuOptions',
        mockCanvas
      )

      expect(legacyItems).toHaveLength(1)
      expect(legacyItems[0]).toMatchObject({
        content: undefined,
        title: 'Separator 3'
      })
    })
  })

  describe('integration', () => {
    const integrationBaseItem = { content: 'Base Item', callback: () => {} }
    const integrationBaseItem1 = { content: 'Base Item 1', callback: () => {} }
    const integrationBaseItem2 = { content: 'Base Item 2', callback: () => {} }

    it('should work with multiple extensions patching', () => {
      LGraphCanvas.prototype.getCanvasMenuOptions = function () {
        return [integrationBaseItem]
      }

      legacyMenuCompat.install(LGraphCanvas.prototype, 'getCanvasMenuOptions')

      const original1 = LGraphCanvas.prototype.getCanvasMenuOptions
      LGraphCanvas.prototype.getCanvasMenuOptions =
        function (): (IContextMenuValue | null)[] {
          const items = original1.apply(this)
          items.push({ content: 'Extension 1 Item', callback: () => {} })
          return items
        }

      const original2 = LGraphCanvas.prototype.getCanvasMenuOptions
      LGraphCanvas.prototype.getCanvasMenuOptions =
        function (): (IContextMenuValue | null)[] {
          const items = original2.apply(this)
          items.push({ content: 'Extension 2 Item', callback: () => {} })
          return items
        }

      const legacyItems = legacyMenuCompat.extractLegacyItems(
        'getCanvasMenuOptions',
        mockCanvas
      )

      expect(legacyItems).toHaveLength(2)
      expect(legacyItems[0]).toMatchObject({ content: 'Extension 1 Item' })
      expect(legacyItems[1]).toMatchObject({ content: 'Extension 2 Item' })
    })

    it('returns the same legacy items on every extraction without accumulating them', () => {
      LGraphCanvas.prototype.getCanvasMenuOptions = function () {
        return [integrationBaseItem1, integrationBaseItem2]
      }

      legacyMenuCompat.install(LGraphCanvas.prototype, 'getCanvasMenuOptions')

      const original = LGraphCanvas.prototype.getCanvasMenuOptions
      LGraphCanvas.prototype.getCanvasMenuOptions =
        function (): (IContextMenuValue | null)[] {
          const items = original.apply(this)
          items.push({ content: 'Legacy Item 1', callback: () => {} })
          items.push({ content: 'Legacy Item 2', callback: () => {} })
          return items
        }

      const legacyItems1 = legacyMenuCompat.extractLegacyItems(
        'getCanvasMenuOptions',
        mockCanvas
      )
      const legacyItems2 = legacyMenuCompat.extractLegacyItems(
        'getCanvasMenuOptions',
        mockCanvas
      )
      const legacyItems3 = legacyMenuCompat.extractLegacyItems(
        'getCanvasMenuOptions',
        mockCanvas
      )

      expect(legacyItems1).toHaveLength(2)
      expect(legacyItems2).toHaveLength(2)
      expect(legacyItems3).toHaveLength(2)

      expect(legacyItems1[0]).toMatchObject({ content: 'Legacy Item 1' })
      expect(legacyItems1[1]).toMatchObject({ content: 'Legacy Item 2' })

      expect(legacyItems2[0]).toMatchObject({ content: 'Legacy Item 1' })
      expect(legacyItems2[1]).toMatchObject({ content: 'Legacy Item 2' })

      expect(legacyItems3[0]).toMatchObject({ content: 'Legacy Item 1' })
      expect(legacyItems3[1]).toMatchObject({ content: 'Legacy Item 2' })
    })

    it('should not extract items from registered wrapper methods', () => {
      LGraphCanvas.prototype.getCanvasMenuOptions = function () {
        return [integrationBaseItem]
      }

      legacyMenuCompat.install(LGraphCanvas.prototype, 'getCanvasMenuOptions')

      const originalMethod = LGraphCanvas.prototype.getCanvasMenuOptions
      const wrapperMethod = function (
        this: LGraphCanvas
      ): (IContextMenuValue | null)[] {
        const items = originalMethod.apply(this)
        items.push({ content: 'New API Item 1', callback: () => {} })
        items.push({ content: 'New API Item 2', callback: () => {} })
        return items
      }

      LGraphCanvas.prototype.getCanvasMenuOptions = wrapperMethod

      legacyMenuCompat.registerWrapper(
        'getCanvasMenuOptions',
        wrapperMethod,
        originalMethod,
        LGraphCanvas.prototype
      )

      const legacyItems = legacyMenuCompat.extractLegacyItems(
        'getCanvasMenuOptions',
        mockCanvas
      )

      expect(legacyItems).toHaveLength(0)
    })

    it('should extract legacy items even when a wrapper is registered but not active', () => {
      LGraphCanvas.prototype.getCanvasMenuOptions = function () {
        return [integrationBaseItem]
      }

      legacyMenuCompat.install(LGraphCanvas.prototype, 'getCanvasMenuOptions')

      const originalMethod = LGraphCanvas.prototype.getCanvasMenuOptions
      const wrapperMethod = function (): (IContextMenuValue | null)[] {
        return [{ content: 'Wrapper Item', callback: () => {} }]
      }
      legacyMenuCompat.registerWrapper(
        'getCanvasMenuOptions',
        wrapperMethod,
        originalMethod
      )

      const original = LGraphCanvas.prototype.getCanvasMenuOptions
      LGraphCanvas.prototype.getCanvasMenuOptions =
        function (): (IContextMenuValue | null)[] {
          const items = original.apply(this)
          items.push({ content: 'Legacy Item', callback: () => {} })
          return items
        }

      const legacyItems = legacyMenuCompat.extractLegacyItems(
        'getCanvasMenuOptions',
        mockCanvas
      )

      expect(legacyItems).toHaveLength(1)
      expect(legacyItems[0]).toMatchObject({ content: 'Legacy Item' })
    })
  })
})
