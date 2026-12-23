import type { WidgetSizing } from '@comfyorg/graph-model/widgets'

import { useSettingStore } from '@/platform/settings/settingStore'

const TEXTAREA = {
  headerHeight: 24,
  visibleLines: 2,
  lineHeight: 1.5,
  paddingBottom: 8,
} as const

export function textareaMinHeight(): number {
  const fontSize = useSettingStore().get('Comfy.TextareaWidget.FontSize')
  return (
    TEXTAREA.headerHeight +
    TEXTAREA.visibleLines * TEXTAREA.lineHeight * fontSize +
    TEXTAREA.paddingBottom
  )
}

export function withTextareaFloor(
  sizing: WidgetSizing | undefined,
): WidgetSizing | undefined {
  if (sizing?.kind !== 'growable') return sizing
  return {
    ...sizing,
    minHeight: Math.max(sizing.minHeight, textareaMinHeight()),
  }
}
