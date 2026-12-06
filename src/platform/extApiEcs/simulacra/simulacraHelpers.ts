import type {
  JsonValue,
  ThemeTokens,
  WidgetValue
} from '@/platform/extApiEcs/types'

export function isPlainRecord(
  value: unknown
): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isJsonObjectValue(
  value: WidgetValue
): value is Readonly<Record<string, JsonValue>> {
  return isPlainRecord(value)
}

export function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function createLabeledControlRow<Tag extends 'label' | 'div'>(
  tag: Tag,
  labelText: string,
  minWidth: string,
  theme: ThemeTokens
): {
  readonly row: HTMLElementTagNameMap[Tag]
  readonly label: HTMLSpanElement
} {
  const row = document.createElement(tag)
  row.style.display = 'flex'
  row.style.alignItems = 'center'
  row.style.gap = '6px'
  row.style.fontSize = '11px'

  const label = document.createElement('span')
  label.textContent = labelText
  label.style.minWidth = minWidth
  label.style.color = theme.textMuted

  return { row, label }
}
