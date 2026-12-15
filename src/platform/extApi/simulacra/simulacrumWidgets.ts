import type {
  JsonValue,
  ThemeTokens,
  WidgetBinding
} from '@/platform/extApi/types'

/** Narrows a widget value to a JSON object. */
export function isJsonObject(
  value: JsonValue | undefined
): value is Readonly<Record<string, JsonValue>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The word typed after the last `trigger` before `cursor`, lower-cased, with where the trigger starts; `undefined` if there is no trigger. */
export function completionQuery(
  text: string,
  cursor: number,
  trigger: string
): { readonly triggerIndex: number; readonly needle: string } | undefined {
  const before = text.slice(0, cursor)
  const triggerIndex = before.lastIndexOf(trigger)
  if (triggerIndex < 0) return undefined
  const needle = before
    .slice(triggerIndex + trigger.length)
    .trim()
    .toLowerCase()
  return { triggerIndex, needle }
}

/** A flex row of `tag` holding a muted label `labelWidth` wide. */
export function createLabelledRow(
  tag: 'div' | 'label',
  labelText: string,
  labelWidth: string,
  theme: ThemeTokens
): { readonly row: HTMLElement; readonly label: HTMLSpanElement } {
  const row = document.createElement(tag)
  row.style.display = 'flex'
  row.style.alignItems = 'center'
  row.style.gap = '6px'
  row.style.fontSize = '11px'

  const label = document.createElement('span')
  label.textContent = labelText
  label.style.minWidth = labelWidth
  label.style.color = theme.textMuted
  return { row, label }
}

/** Calls `onValue` and `onTheme` on each change of the binding until `signal` aborts, then removes `root`. */
export function followBinding(
  binding: WidgetBinding,
  signal: AbortSignal,
  root: Element,
  onValue: (next: JsonValue | undefined) => void,
  onTheme: (theme: ThemeTokens) => void
): void {
  const stopChange = binding.onChange(onValue)
  const stopTheme = binding.onThemeChange(onTheme)
  signal.addEventListener(
    'abort',
    () => {
      stopChange()
      stopTheme()
      root.remove()
    },
    { once: true }
  )
}
