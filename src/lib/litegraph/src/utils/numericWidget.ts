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

function positive(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : undefined
}

/** The fewest decimal places that represent `value` exactly. */
function decimalPlaces(value: number): number {
  let digits = 0
  while (digits < 20 && Number(value.toFixed(digits)) !== value) digits++
  return digits
}

/** Decimal places a FLOAT spec implies: those of `round`, else of `step`, else of the 0.5 default step. */
export function precisionFor({
  round,
  step
}: {
  round?: unknown
  step?: unknown
}): number {
  return decimalPlaces(positive(round) ?? positive(step) ?? 0.5)
}

/** A `precision` option as a whole number of decimal places, or undefined when it is not a finite number. */
export function precisionOption(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  return Math.min(Math.max(Math.trunc(value), 0), 100)
}

/** The smallest step `places` decimals can show, such as 0.01 for 2. */
export function stepForPrecision(places: number): number {
  return Number((10 ** -places).toFixed(places))
}

/** Snaps `value` to the nearest multiple of `round`, without float error in the last decimal. */
export function snapToRound(
  value: number,
  round: number,
  precision = decimalPlaces(round)
): number {
  return Number((Math.round(value / round) * round).toFixed(precision))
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
