import type { LGraphCanvas } from './LGraphCanvas'
import type { IContextMenuValue } from './types/contextMenu'

type ContextMenuValueProvider = (
  ...args: unknown[]
) => (IContextMenuValue | null)[]

class LegacyMenuCompat {
  private originalMethods = new Map<string, ContextMenuValueProvider>()
  private hasWarned = new Set<string>()
  private currentExtension: string | null = null
  private isExtracting = false
  private readonly wrapperMethods = new Map<string, ContextMenuValueProvider>()
  private readonly preWrapperMethods = new Map<
    string,
    ContextMenuValueProvider
  >()
  private readonly wrapperInstalled = new Map<string, boolean>()

  setCurrentExtension(extensionName: string | null) {
    this.currentExtension = extensionName
  }

  registerWrapper<K extends keyof LGraphCanvas>(
    methodName: K,
    wrapperFn: LGraphCanvas[K],
    preWrapperFn: LGraphCanvas[K],
    prototype?: LGraphCanvas
  ) {
    this.wrapperMethods.set(
      methodName,
      wrapperFn as unknown as ContextMenuValueProvider
    )
    this.preWrapperMethods.set(
      methodName,
      preWrapperFn as unknown as ContextMenuValueProvider
    )
    const isInstalled = prototype && prototype[methodName] === wrapperFn
    this.wrapperInstalled.set(methodName, !!isInstalled)
  }

  install(prototype: LGraphCanvas, methodName: keyof LGraphCanvas) {
    const originalMethod = prototype[methodName]
    this.originalMethods.set(
      methodName,
      originalMethod as unknown as ContextMenuValueProvider
    )

    let currentImpl = originalMethod

    Object.defineProperty(prototype, methodName, {
      get() {
        return currentImpl
      },
      set: (newImpl: LGraphCanvas[keyof LGraphCanvas]) => {
        if (!newImpl) return
        const fnKey = `${methodName as string}:${newImpl.toString().slice(0, 100)}`
        if (!this.hasWarned.has(fnKey) && this.currentExtension) {
          this.hasWarned.add(fnKey)

          console.warn(
            `%c[DEPRECATED]%c Monkey-patching ${methodName as string} is deprecated. (Extension: "${this.currentExtension}")\n` +
              `Please use the new context menu API instead.\n\n` +
              `See: https://docs.comfy.org/custom-nodes/js/context-menu-migration`,
            'color: orange; font-weight: bold',
            'color: inherit'
          )
        }
        currentImpl = newImpl
      }
    })
  }

  extractLegacyItems(
    methodName: keyof LGraphCanvas,
    context: LGraphCanvas,
    ...args: unknown[]
  ): (IContextMenuValue | null)[] {
    if (this.isExtracting) return []

    const originalMethod = this.originalMethods.get(methodName)
    if (!originalMethod) return []

    try {
      this.isExtracting = true

      const originalItems = originalMethod.apply(context, args) as
        | (IContextMenuValue | null)[]
        | undefined
      if (!originalItems) return []

      const currentMethod = context.constructor.prototype[methodName]
      if (!currentMethod || currentMethod === originalMethod) return []

      const registeredWrapper = this.wrapperMethods.get(methodName)
      if (registeredWrapper && currentMethod === registeredWrapper) return []

      const preWrapperMethod = this.preWrapperMethods.get(methodName)
      const wrapperWasInstalled = this.wrapperInstalled.get(methodName)

      const shouldSkipWrapper =
        preWrapperMethod &&
        wrapperWasInstalled &&
        currentMethod !== preWrapperMethod

      const methodToCall = shouldSkipWrapper ? preWrapperMethod : currentMethod

      const patchedItems = methodToCall.apply(context, args) as
        | (IContextMenuValue | null)[]
        | undefined
      if (!patchedItems) {
        return []
      }
      const compositeContentKey = (item: IContextMenuValue): string => {
        const parts = [
          item.content ?? '',
          item.title ?? '',
          item.className ?? '',
          item.property ?? '',
          item.type ?? ''
        ]
        return parts.join('|')
      }

      const originalKeys = new Set(
        originalItems
          .filter(
            (item): item is IContextMenuValue =>
              item !== null && typeof item === 'object' && 'content' in item
          )
          .map(compositeContentKey)
      )
      const addedItems = patchedItems.filter((item) => {
        if (item === null) return false
        if (typeof item !== 'object' || !('content' in item)) return false
        return !originalKeys.has(compositeContentKey(item))
      })

      const patchedKeys = new Set(
        patchedItems
          .filter(
            (item): item is IContextMenuValue =>
              item !== null && typeof item === 'object' && 'content' in item
          )
          .map(compositeContentKey)
      )
      const removedCount = [...originalKeys].filter(
        (key) => !patchedKeys.has(key)
      ).length
      if (removedCount > 0) {
        console.warn(
          `[Context Menu Compat] Monkey patch for ${methodName} removed ${removedCount} original menu item(s). ` +
            `This may cause unexpected behavior.`
        )
      }

      return addedItems
    } catch (e) {
      console.error('[Context Menu Compat] Failed to extract legacy items:', e)
      return []
    } finally {
      this.isExtracting = false
    }
  }
}

export const legacyMenuCompat = new LegacyMenuCompat()
