import type { Theme } from '@comfyorg/theme-core/resolveTheme'
import { usesThemeAliases } from '@comfyorg/theme-core/resolveTheme'
import {
  comfyBaseSchema,
  themeSchema
} from '@comfyorg/theme-core/themePresetSchema'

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
  'content-hover-fg'
])

interface DocumentThemeOptions {
  wallpaper?: string
  dataTypes?: readonly string[]
}

/** The wallpaper a theme shows behind the page: the configured image, else the theme's own cover image. */
export function themeWallpaper(theme: Theme, backgroundImage?: string): string {
  return (
    backgroundImage ||
    (theme.canvas.backgroundMode === 'cover'
      ? theme.canvas.backgroundImage
      : '')
  )
}

function applyCssTokens(theme: Theme, style: CSSStyleDeclaration) {
  for (const key of themeSchema.keyof().options) {
    const value = theme.cssTokens[key]
    if (value) style.setProperty(`--${key}`, value)
    else style.removeProperty(`--${key}`)
  }
  style.setProperty(
    '--node-widget-gap',
    `${theme.preset.colors.litegraph_base.NODE_WIDGET_GAP}px`
  )
  style.colorScheme = theme.colorScheme
}

function applyLegacyCssVars(theme: Theme, style: CSSStyleDeclaration) {
  for (const key of comfyBaseSchema.keyof().options) {
    if (key === 'bg-img') continue
    const value = theme.legacyCss[key]
    if (
      value === undefined ||
      (usesThemeAliases(theme.id) && THEME_ALIASED_LEGACY_KEYS.has(key))
    ) {
      style.removeProperty(`--${key}`)
    } else {
      style.setProperty(`--${key}`, value)
    }
  }
}

function applyDataTypeCssColors(
  theme: Theme,
  style: CSSStyleDeclaration,
  dataTypes: readonly string[]
) {
  const colors: Record<string, string> = theme.dataTypeColors
  for (const type of dataTypes) {
    const value = colors[type]
    if (value) style.setProperty(`--color-datatype-${type}`, value)
    else style.removeProperty(`--color-datatype-${type}`)
  }
}

/** Writes a theme's CSS variables and color scheme to a style, leaving the graph canvas alone. */
export function applyDocumentTheme(
  theme: Theme,
  style: CSSStyleDeclaration,
  {
    wallpaper = themeWallpaper(theme),
    dataTypes = Object.keys(theme.dataTypeColors)
  }: DocumentThemeOptions = {}
) {
  if (wallpaper) style.setProperty('--bg-img', `url('${wallpaper}')`)
  else style.removeProperty('--bg-img')
  applyCssTokens(theme, style)
  applyDataTypeCssColors(theme, style, dataTypes)
  applyLegacyCssVars(theme, style)
}
