import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import {
  BUILT_IN_THEME_PRESETS,
  DEFAULT_DARK_THEME_PRESET,
  DEFAULT_LIGHT_THEME_PRESET,
  DEFAULT_THEME_PRESET,
} from '@comfyorg/theme-core/builtInThemePresets'
import { resolveTheme } from '@comfyorg/theme-core/resolveTheme'
import { adjustColor } from '@comfyorg/shared-frontend-utils/colorUtil'
import type {
  ThemePreset,
  ThemePresets,
} from '@comfyorg/theme-core/themePresetSchema'

const SELECTABLE_BUILT_IN_PRESET_IDS = [
  DEFAULT_DARK_THEME_PRESET.id,
  DEFAULT_LIGHT_THEME_PRESET.id,
]

export const useThemeStore = defineStore('theme', () => {
  const customPresets = ref<ThemePresets>({})
  const activePresetId = ref<string>(DEFAULT_THEME_PRESET.id)
  const presetsLookup = computed<Partial<ThemePresets>>(() => ({
    ...BUILT_IN_THEME_PRESETS,
    ...customPresets.value,
  }))
  const presets = computed(() =>
    Object.values(presetsLookup.value).filter(
      (preset): preset is ThemePreset =>
        preset !== undefined &&
        (SELECTABLE_BUILT_IN_PRESET_IDS.includes(preset.id) ||
          preset.id in customPresets.value ||
          preset.id === activePresetId.value),
    ),
  )
  const activeTheme = computed(() =>
    resolveTheme(
      presetsLookup.value[activePresetId.value] ?? DEFAULT_THEME_PRESET,
    ),
  )
  const colorScheme = computed(() => activeTheme.value.colorScheme)

  function toNodeColor(color?: string): string {
    if (!color) return ''
    const lightness = activeTheme.value.canvas.nodeLightness
    return lightness ? adjustColor(color, { lightness }) : color
  }

  function addCustomPreset(preset: ThemePreset) {
    if (preset.id in presetsLookup.value) return false
    customPresets.value[preset.id] = preset
    activePresetId.value = preset.id
    return true
  }

  function deleteCustomPreset(id: string) {
    if (!(id in customPresets.value)) return false
    delete customPresets.value[id]
    activePresetId.value = BUILT_IN_THEME_PRESETS.dark.id
    return true
  }

  function isCustomPreset(id: string) {
    return id in customPresets.value
  }

  return {
    customPresets,
    activePresetId,
    presetsLookup,
    presets,
    activeTheme,
    colorScheme,
    toNodeColor,
    isCustomPreset,
    addCustomPreset,
    deleteCustomPreset,
  }
})
