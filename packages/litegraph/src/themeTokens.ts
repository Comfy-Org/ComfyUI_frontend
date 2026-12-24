import { DEFAULT_THEME_PRESET } from '@comfyorg/theme-core/builtInThemePresets'
import { resolveTheme } from '@comfyorg/theme-core/resolveTheme'
import type { ThemeTokens } from '@comfyorg/theme-core/themePresetSchema'

type ThemeTokenSource = () => ThemeTokens

let source: ThemeTokenSource | undefined
let defaultTokens: ThemeTokens | undefined

/** Registers the app's active theme tokens for litegraph's geometry. */
export function provideThemeTokens(next: ThemeTokenSource | undefined): void {
  source = next
}

/** The active theme tokens, or the default preset's when no source is registered. */
export function activeThemeTokens(): ThemeTokens {
  if (source) return source()
  defaultTokens ??= resolveTheme(DEFAULT_THEME_PRESET).cssTokens
  return defaultTokens
}
