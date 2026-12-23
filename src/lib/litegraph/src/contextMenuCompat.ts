import type { LGraphCanvas } from './LGraphCanvas'

class LegacyMenuCompat {
  private hasWarned = new Set<string>()
  private currentExtension: string | null = null

  /** Names the extension being set up, so a deprecation warning can name it. */
  setCurrentExtension(extensionName: string | null) {
    this.currentExtension = extensionName
  }

  /** Warns once per patch when an extension replaces a canvas menu method. */
  install(prototype: LGraphCanvas, methodName: keyof LGraphCanvas) {
    let currentImpl = prototype[methodName]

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
            'color: inherit',
          )
        }
        currentImpl = newImpl
      },
    })
  }
}

export const legacyMenuCompat = new LegacyMenuCompat()
