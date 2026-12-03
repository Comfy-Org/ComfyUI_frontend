import type { LGraphNode } from '@comfyorg/graph-model/entityRegistry'

import type { IBaseWidget, IWidgetOptions } from '@comfyorg/graph-model/widgets'
import type {
  WidgetRenderer,
  WidgetRenderState
} from '@/stores/widgetValueStore'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import { parseWidgetId, widgetId } from '@comfyorg/graph-model/widgetId'
import type { UUID } from '@/utils/uuid'

import { IS_CONTROL_WIDGET } from '@/core/graph/widgets/controlWidgetMarker'
import { evaluateMathExpression } from '@/lib/litegraph/src/utils/mathParser'

/**
 * The step value for numeric widgets.
 * Use {@link IWidgetOptions.step2} if available, otherwise fallback to
 * {@link IWidgetOptions.step} which is scaled up by 10x in the legacy frontend logic.
 */
export function getWidgetStep(options: IWidgetOptions): number {
  return options.step2 || (options.step || 10) * 0.1
}

/**
 * Coerces a numeric widget value for legacy canvas rendering.
 *
 * Persisted workflows and extension-provided widgets can contain values that do
 * not match the current numeric widget type. Keep coercion at this runtime
 * boundary so an invalid value cannot throw and stop the canvas render loop.
 */
export function coerceNumericWidgetValue(value: unknown): number {
  try {
    return Number(value)
  } catch {
    return Number.NaN
  }
}

const numberFormats = new Map<string, Intl.NumberFormat>()

/** Intl options for at most `precision` decimals, without trailing zeros or -0. */
export function numericFormatOptions(
  precision?: number
): Intl.NumberFormatOptions {
  return { maximumFractionDigits: precision, signDisplay: 'negative' }
}

/** Formats to at most `precision` decimals without trailing zeros. */
export function formatNumericWidgetValue(
  value: unknown,
  precision = 3,
  { locale = 'en-US', useGrouping = false } = {}
): string {
  const number = coerceNumericWidgetValue(value)
  if (!Number.isFinite(number)) return String(number)
  const key = `${locale}|${precision}|${useGrouping}`
  let format = numberFormats.get(key)
  if (!format) {
    format = new Intl.NumberFormat(locale, {
      ...numericFormatOptions(precision),
      useGrouping
    })
    numberFormats.set(key, format)
  }
  return format.format(number)
}

/** The fewest decimal places that represent `value` exactly. */
export function decimalPlaces(value: number): number {
  let digits = 0
  while (digits < 20 && Number(value.toFixed(digits)) !== value) digits++
  return digits
}

function localeNumberSymbols(locale: string) {
  const format = new Intl.NumberFormat(locale)
  const parts = format.formatToParts(-1111111.1)
  const symbol = (type: Intl.NumberFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value
  return {
    digits: Array.from({ length: 10 }, (_, digit) => format.format(digit)),
    decimal: symbol('decimal') ?? '.',
    group: symbol('group'),
    minusSign: symbol('minusSign') ?? '-',
    bidiMarks: parts
      .filter((part) => part.type === 'literal')
      .map((part) => part.value)
  }
}

function escapeForCharacterClass(chars: string) {
  return chars.replace(/[\\\]^-]/g, '\\$&')
}

function resolveSeparators(
  numberToken: string,
  decimals: ReadonlySet<string>,
  groups: ReadonlySet<string>
) {
  const chars = Array.from(numberToken)
  const decimalIndex = chars.findLastIndex(
    (char) =>
      decimals.has(char) && chars.indexOf(char) === chars.lastIndexOf(char)
  )
  return chars
    .map((char, index) =>
      index === decimalIndex ? '.' : groups.has(char) ? '' : char
    )
    .join('')
}

function toAsciiNumber(input: string, locales: readonly string[]) {
  const symbols = locales.map(localeNumberSymbols)
  const decimals = new Set(['.', ...symbols.map(({ decimal }) => decimal)])
  const groups = new Set(
    symbols.flatMap(({ group }) => (group === undefined ? [] : [group]))
  )
  const replacements = new Map(
    symbols.flatMap(({ digits, minusSign, bidiMarks }) => [
      ...digits.map<[string, string]>((digit, value) => [digit, `${value}`]),
      ...bidiMarks.map<[string, string]>((mark) => [mark, '']),
      [minusSign, '-'] satisfies [string, string]
    ])
  )
  const separators = escapeForCharacterClass([...decimals, ...groups].join(''))
  return Array.from(input, (char) => replacements.get(char) ?? char)
    .join('')
    .replace(new RegExp(`[\\d${separators}]+`, 'gu'), (numberToken) =>
      resolveSeparators(numberToken, decimals, groups)
    )
}

/**
 * Parses a typed number or arithmetic expression, also accepting the digits,
 * decimal and group separators, and minus sign of each of `locales`. In each
 * number, the last decimal separator that appears only once is the decimal
 * point and group separators are removed; any other separator is invalid.
 */
export function evaluateInput(
  rawInput: string,
  locales: readonly string[] = navigator.languages
): number | undefined {
  const input = toAsciiNumber(rawInput, locales)
  if (input.trim() === '' && rawInput.trim() !== '') return undefined
  const result = evaluateMathExpression(input)
  if (result !== undefined) {
    if (!isFinite(result)) return undefined
    return result
  }
  const newValue = Number(input)
  if (!isFinite(newValue)) return undefined
  return newValue
}

export function findComboValueIndex(
  values: readonly (string | number)[],
  currentValue: string | number
): number {
  const exactIndex = values.indexOf(currentValue)
  return exactIndex === -1
    ? values.findIndex((value) => String(value) === String(currentValue))
    : exactIndex
}

export function getWidgetIds(
  widgets: readonly { readonly widgetId?: WidgetId }[]
): WidgetId[] {
  return widgets
    .map((widget) => widget.widgetId)
    .filter((id): id is WidgetId => id !== undefined)
}

function isDOMBackedWidget(widget: Readonly<IBaseWidget>): boolean {
  if ('isDOMWidget' in widget && typeof widget.isDOMWidget === 'boolean') {
    return widget.isDOMWidget
  }
  return (
    ('element' in widget && !!widget.element) ||
    ('component' in widget && !!widget.component)
  )
}

function prefersDOMElement(widget: Readonly<IBaseWidget>): boolean {
  return (
    isDOMBackedWidget(widget) &&
    'element' in widget &&
    !!widget.element &&
    !(
      'vueNodeRenderer' in widget.options &&
      widget.options.vueNodeRenderer === 'native'
    )
  )
}

/** The renderer a live widget demands over the one registered for its type, if any. */
export function widgetRenderer(
  widget: Readonly<IBaseWidget>
): WidgetRenderer | undefined {
  if (prefersDOMElement(widget)) return 'dom'
  if (!isDOMBackedWidget(widget) && typeof widget.draw === 'function')
    return 'legacy'
  return undefined
}

/** The id of the control-after-generate widget linked to a widget, if any. */
export function controlWidgetId(
  widget: Readonly<IBaseWidget>,
  id: WidgetId | undefined
): WidgetId | undefined {
  const control = widget.linkedWidgets?.find(
    (linked) => linked[IS_CONTROL_WIDGET]
  )
  if (!control || !id) return undefined
  const { graphId, nodeId } = parseWidgetId(id)
  return widgetId(graphId, nodeId, control.name)
}

export function deriveWidgetRenderState(
  widget: Readonly<IBaseWidget>,
  id: WidgetId | undefined
): WidgetRenderState {
  return {
    control: controlWidgetId(widget, id),
    isDOMWidget: isDOMBackedWidget(widget),
    renderer: widgetRenderer(widget),
    tooltip: widget.tooltip
  }
}

export function resolveNodeRootGraphId(
  node: Pick<LGraphNode, 'graph'>,
  fallbackGraphId: UUID
): UUID
export function resolveNodeRootGraphId(
  node: Pick<LGraphNode, 'graph'>,
  fallbackGraphId?: UUID
): UUID | undefined
export function resolveNodeRootGraphId(
  node: Pick<LGraphNode, 'graph'>,
  fallbackGraphId?: UUID
): UUID | undefined {
  return node.graph?.rootGraph.id ?? fallbackGraphId
}
