import {
  decimalPlaces,
  decimalUnit,
  roundToMultiple,
  significantFractionDigits,
} from '@/utils/mathUtil'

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

/** Decimal places a FLOAT spec implies: those of `round`, else of `step`, else of the 0.5 default step. */
export function precisionFor({
  round,
  step,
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

const SIGNIFICANT_DIGITS = 15

/** Snaps a value reached by stepping `step` to `round`, else to the decimals of `precision` and `step`. */
export function snapSteppedValue(
  value: number,
  step: number | undefined,
  { round, precision }: { round?: unknown; precision?: unknown },
): number {
  const declared = precisionOption(precision)
  const grid = positive(round)
  if (grid !== undefined)
    return roundToMultiple(
      value,
      grid,
      Math.max(declared ?? 0, decimalPlaces(grid)),
    )
  const stepSize = positive(step)
  const stepPlaces =
    stepSize === undefined
      ? 0
      : decimalPlaces(Number(stepSize.toPrecision(SIGNIFICANT_DIGITS)))
  if (declared === undefined && stepPlaces === 0) return value
  const places = Math.max(declared ?? 0, stepPlaces)
  const fixed = Number(value.toFixed(places))
  if (fixed === value || !Number.isFinite(value)) return fixed
  // Match toFixed's ties away from zero, using the decimal step result.
  return (
    Math.sign(value) *
    roundToMultiple(Math.abs(value), decimalUnit(places), places)
  )
}

const numberFormats = new Map<string, Intl.NumberFormat>()

let negativeSignDisplay: boolean | undefined

function supportsNegativeSignDisplay(): boolean {
  if (negativeSignDisplay === undefined) {
    try {
      new Intl.NumberFormat('en-US', { signDisplay: 'negative' })
      negativeSignDisplay = true
    } catch {
      negativeSignDisplay = false
    }
  }
  return negativeSignDisplay
}

/** Intl options without -0 where supported that pad to `precision` unless `trimZeros`, and keep any further decimals `value` has. */
export function numericFormatOptions(
  precision?: number,
  { trimZeros = false, value }: { trimZeros?: boolean; value?: number } = {},
): Intl.NumberFormatOptions {
  return {
    minimumFractionDigits: trimZeros ? undefined : precision,
    maximumFractionDigits:
      precision === undefined || value === undefined
        ? precision
        : Math.max(
            precision,
            significantFractionDigits(value, SIGNIFICANT_DIGITS),
          ),
    ...(supportsNegativeSignDisplay() && { signDisplay: 'negative' as const }),
  }
}

/** Formats with at least `precision` decimals (at most 3 when unset), padding unless `trimZeros`. */
export function formatNumericWidgetValue(
  value: unknown,
  precision?: number,
  { locale = 'en-US', useGrouping = false, trimZeros = false } = {},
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
      useGrouping,
    })
    numberFormats.set(key, format)
  }
  if (
    number <= 0 &&
    !supportsNegativeSignDisplay() &&
    format.format(-number) === format.format(0)
  )
    return format.format(0)
  return format.format(number)
}
