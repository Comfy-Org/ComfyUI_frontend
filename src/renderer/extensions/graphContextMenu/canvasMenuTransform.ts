import { reportError } from '@comfyorg/telemetry/reportError'

import type {
  IContextMenuValue,
  LGraphCanvas
} from '@/lib/litegraph/src/litegraph'
import type { ComfyExtension } from '@/types/comfy'

type CanvasMenu = (IContextMenuValue | string | null)[]

const reportedExtensions = new WeakSet<ComfyExtension>()

function isCanvasMenu(value: unknown): value is CanvasMenu {
  return (
    Array.isArray(value) &&
    value.every((item) => typeof item === 'string' || typeof item === 'object')
  )
}

function reportOnce(extension: ComfyExtension, error: unknown) {
  if (reportedExtensions.has(extension)) return
  reportedExtensions.add(extension)
  reportError(error, {
    surface: 'graph',
    errorType: 'error_running_canvas_menu_transform',
    context: { extension: extension.name }
  })
}

/** The canvas menu after each extension's `transformCanvasMenu`, in order; a hook that fails is reported once and skipped. */
export function transformCanvasMenu(
  extensions: readonly ComfyExtension[],
  canvas: LGraphCanvas,
  items: CanvasMenu
): CanvasMenu {
  return extensions.reduce((menu, extension) => {
    if (typeof extension.transformCanvasMenu !== 'function') return menu
    try {
      const transformed = extension.transformCanvasMenu([...menu], canvas)
      if (isCanvasMenu(transformed)) return transformed
      reportOnce(extension, new TypeError('it returned no menu items'))
    } catch (error) {
      reportOnce(extension, error)
    }
    return menu
  }, items)
}
