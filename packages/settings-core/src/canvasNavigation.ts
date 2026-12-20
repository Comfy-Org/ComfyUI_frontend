import type { Settings } from './types'

export const CANVAS_NAVIGATION_PRESETS: Record<
  string,
  Partial<Settings> | undefined
> = {
  standard: {
    'Comfy.Canvas.LeftMouseClickBehavior': 'select',
    'Comfy.Canvas.MouseWheelScroll': 'panning',
  },
  legacy: {
    'Comfy.Canvas.LeftMouseClickBehavior': 'panning',
    'Comfy.Canvas.MouseWheelScroll': 'zoom',
  },
}
