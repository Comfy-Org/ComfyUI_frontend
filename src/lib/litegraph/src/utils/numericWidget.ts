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

/** Snaps a value reached by stepping `step` to `round`, else to the decimals of `precision` and `step`. */
export function snapSteppedValue(
  value: number,
  step: number | undefined,
  { round, precision }: { round?: unknown; precision?: unknown }
): number {
  if (!Number.isFinite(value)) return value
  const stepPlaces = positive(step) === undefined ? 0 : decimalPlaces(step!)
  const places = Math.max(precisionOption(precision) ?? 0, stepPlaces)
  const grid = positive(round)
  if (grid !== undefined)
    return snapToRound(value, grid, Math.max(places, decimalPlaces(grid)))
  if (precisionOption(precision) === undefined && stepPlaces === 0) return value
  return Number(value.toFixed(places))
}

const SIGNIFICANT_DIGITS = 15

/** Decimals that show `value` to 15 significant digits: every typed digit, but no float error. */
function fractionDigitsOf(value: number): number {
  const magnitude =
    Number.isFinite(value) && value !== 0
      ? Math.floor(Math.log10(Math.abs(value)))
      : 0
  return Math.min(Math.max(SIGNIFICANT_DIGITS - 1 - magnitude, 0), 100)
}

const numberFormats = new Map<string, Intl.NumberFormat>()

/** Intl options without -0 that pad to `precision` unless `trimZeros`, and keep any further decimals `value` has. */
export function numericFormatOptions(
  precision?: number,
  { trimZeros = false, value }: { trimZeros?: boolean; value?: number } = {}
): Intl.NumberFormatOptions {
  return {
    minimumFractionDigits: trimZeros ? undefined : precision,
    maximumFractionDigits:
      precision === undefined || value === undefined
        ? precision
        : Math.max(precision, fractionDigitsOf(value)),
    signDisplay: 'negative'
  }
}

/** Formats with at least `precision` decimals (at most 3 when unset), padding unless `trimZeros`. */
export function formatNumericWidgetValue(
  value: unknown,
  precision?: number,
  { locale = 'en-US', useGrouping = false, trimZeros = false } = {}
): string {
  const number = coerceNumericWidgetValue(value)
  if (!Number.isFinite(number)) return String(number)
  const options = numericFormatOptions(precision, { trimZeros, value: number })
  const maximumFractionDigits = options.maximumFractionDigits ?? 3
  const key = `${locale}|${precision}|${maximumFractionDigits}|${useGrouping}|${trimZeros}`
  let format = numberFormats.get(key)
  if (!format) {
    format = new Intl.NumberFormat(locale, {
      ...options,
      maximumFractionDigits,
      useGrouping
    })
    numberFormats.set(key, format)
  }
  return format.format(number)
}
