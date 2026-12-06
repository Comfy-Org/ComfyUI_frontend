import type { Theme } from '@comfyorg/theme-core/resolveTheme'

import { LGraphCanvas, LiteGraph } from '@/lib/litegraph/src/litegraph'

import { applyDocumentTheme, themeWallpaper } from './applyDocumentTheme'

type ThemeTarget = {
  style: CSSStyleDeclaration
  canvas?: LGraphCanvas
  dataTypes?: Iterable<string>
  backgroundImage?: string
}

function applyLiteGraphGlobals(theme: Theme) {
  const { NODE_LIGHTNESS, LINK_STYLE, ...values } =
    theme.preset.colors.litegraph_base
  if (typeof values.NODE_DEFAULT_SHAPE === 'string') {
    console.warn(
      `litegraph_base.NODE_DEFAULT_SHAPE only accepts [${[
        LiteGraph.BOX_SHAPE,
        LiteGraph.ROUND_SHAPE,
        LiteGraph.CARD_SHAPE
      ].join(', ')}] but got ${values.NODE_DEFAULT_SHAPE}`
    )
  }
  Object.assign(LiteGraph, {
    ...values,
    nodeLightness: NODE_LIGHTNESS,
    linkStyle: LINK_STYLE,
    NODE_DEFAULT_SHAPE:
      typeof values.NODE_DEFAULT_SHAPE === 'string'
        ? LiteGraph.ROUND_SHAPE
        : values.NODE_DEFAULT_SHAPE
  })
}

function applyCanvasColors(
  theme: Theme,
  canvas: LGraphCanvas,
  wallpaper: string
) {
  canvas.node_title_color = theme.canvas.nodeTitleColor
  canvas.default_link_color = theme.canvas.linkColor
  canvas.background_image = wallpaper ? '' : theme.canvas.backgroundImage
  canvas.clear_background_color = wallpaper
    ? 'transparent'
    : theme.canvas.clearBackgroundColor
  canvas._pattern = undefined
}

function applyCanvasDataTypeColors(
  theme: Theme,
  canvas: LGraphCanvas,
  dataTypes: readonly string[]
) {
  const colors: Record<string, string> = theme.dataTypeColors
  const reset = Object.fromEntries(dataTypes.map((type) => [type, '']))
  Object.assign(canvas.default_connection_color_byType, reset, colors)
  Object.assign(LGraphCanvas.link_type_colors, reset, colors)
}

export function applyTheme(theme: Theme, target: ThemeTarget) {
  const wallpaper = themeWallpaper(theme, target.backgroundImage)
  const dataTypes = Array.from(
    target.dataTypes ?? Object.keys(theme.dataTypeColors)
  )
  if (target.canvas) {
    applyLiteGraphGlobals(theme)
    applyCanvasColors(theme, target.canvas, wallpaper)
  }
  applyDocumentTheme(theme, target.style, { wallpaper, dataTypes })
  if (target.canvas) {
    applyCanvasDataTypeColors(theme, target.canvas, dataTypes)
    target.canvas.setDirty(true, true)
  }
}
