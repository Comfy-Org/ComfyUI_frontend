import type { Theme } from '@comfyorg/theme-core/resolveTheme'
import { usesThemeAliases } from '@comfyorg/theme-core/resolveTheme'
import {
  comfyBaseSchema,
  themeSchema,
} from '@comfyorg/theme-core/themePresetSchema'

import { LGraphCanvas, LiteGraph } from '@/lib/litegraph/src/litegraph'

const THEME_ALIASED_LEGACY_KEYS: ReadonlySet<string> = new Set([
  'fg-color',
  'bg-color',
  'comfy-menu-bg',
  'comfy-menu-secondary-bg',
  'descrip-text',
  'drag-text',
  'error-text',
  'tr-even-bg-color',
  'tr-odd-bg-color',
  'content-bg',
  'content-fg',
  'content-hover-bg',
  'content-hover-fg',
])

const STEPPER_GLYPH_PATHS = {
  minus: 'M5 12h14',
  plus: 'M5 12h14m-7-7v14',
  previous: 'm15 18l-6-6l6-6',
  next: 'm9 18l6-6l-6-6',
}

type ThemeTarget = {
  style: CSSStyleDeclaration
  canvas?: LGraphCanvas
  dataTypes?: Iterable<string>
  backgroundImage?: string
}

function applyCssTokens(theme: Theme, style: CSSStyleDeclaration) {
  for (const key of themeSchema.keyof().options) {
    const value = theme.cssTokens[key]
    if (value) style.setProperty(`--${key}`, value)
    else style.removeProperty(`--${key}`)
  }
  style.setProperty(
    '--node-widget-gap',
    `${theme.preset.colors.litegraph_base.NODE_WIDGET_GAP}px`,
  )
  style.colorScheme = theme.colorScheme
}

function applyStepperGlyphs(color: string, style: CSSStyleDeclaration) {
  for (const [name, path] of Object.entries(STEPPER_GLYPH_PATHS)) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path fill="none" stroke="${color}" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="${path}"/></svg>`
    style.setProperty(
      `--stepper-${name}`,
      `url("data:image/svg+xml,${encodeURIComponent(svg)}")`,
    )
  }
}

function applyLegacyCssVars(theme: Theme, target: ThemeTarget) {
  for (const key of comfyBaseSchema.keyof().options) {
    if (key === 'bg-img') continue
    const value = theme.legacyCss[key]
    if (
      value === undefined ||
      (usesThemeAliases(theme.id) && THEME_ALIASED_LEGACY_KEYS.has(key))
    ) {
      target.style.removeProperty(`--${key}`)
    } else {
      target.style.setProperty(`--${key}`, value)
    }
  }
}

function applyLiteGraphGlobals(theme: Theme) {
  const { NODE_LIGHTNESS, LINK_STYLE, ...values } =
    theme.preset.colors.litegraph_base
  if (typeof values.NODE_DEFAULT_SHAPE === 'string') {
    console.warn(
      `litegraph_base.NODE_DEFAULT_SHAPE only accepts [${[
        LiteGraph.BOX_SHAPE,
        LiteGraph.ROUND_SHAPE,
        LiteGraph.CARD_SHAPE,
      ].join(', ')}] but got ${values.NODE_DEFAULT_SHAPE}`,
    )
  }
  Object.assign(LiteGraph, {
    ...values,
    nodeLightness: NODE_LIGHTNESS,
    linkStyle: LINK_STYLE,
    NODE_DEFAULT_SHAPE:
      typeof values.NODE_DEFAULT_SHAPE === 'string'
        ? LiteGraph.ROUND_SHAPE
        : values.NODE_DEFAULT_SHAPE,
  })
}

function applyCanvasColors(
  theme: Theme,
  canvas: LGraphCanvas,
  wallpaper: string,
) {
  canvas.node_title_color = theme.canvas.nodeTitleColor
  canvas.default_link_color = theme.canvas.linkColor
  canvas.background_image = wallpaper ? '' : theme.canvas.backgroundImage
  canvas.clear_background_color = wallpaper
    ? 'transparent'
    : theme.canvas.clearBackgroundColor
  canvas._pattern = undefined
}

function applyDataTypeColors(theme: Theme, target: ThemeTarget) {
  const colors: Record<string, string> = theme.dataTypeColors
  const types = Array.from(target.dataTypes ?? Object.keys(colors))
  for (const type of types) {
    const value = colors[type]
    if (value) target.style.setProperty(`--color-datatype-${type}`, value)
    else target.style.removeProperty(`--color-datatype-${type}`)
  }
  if (target.canvas) {
    const reset = Object.fromEntries(types.map((type) => [type, '']))
    Object.assign(target.canvas.default_connection_color_byType, reset, colors)
    Object.assign(LGraphCanvas.link_type_colors, reset, colors)
  }
}

export function applyTheme(theme: Theme, target: ThemeTarget) {
  const wallpaper =
    target.backgroundImage ||
    (theme.canvas.backgroundMode === 'cover'
      ? theme.canvas.backgroundImage
      : '')
  if (wallpaper) target.style.setProperty('--bg-img', `url('${wallpaper}')`)
  else target.style.removeProperty('--bg-img')
  if (target.canvas) {
    applyLiteGraphGlobals(theme)
    applyCanvasColors(theme, target.canvas, wallpaper)
  }
  applyCssTokens(theme, target.style)
  applyStepperGlyphs(theme.cssTokens['muted-foreground'] ?? '', target.style)
  applyDataTypeColors(theme, target)
  applyLegacyCssVars(theme, target)
  target.canvas?.setDirty(true, true)
}
