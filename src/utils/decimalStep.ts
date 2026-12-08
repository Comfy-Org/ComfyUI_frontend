/**
 * Represent a finite number's shortest round-trip decimal spelling as an
 * integer coefficient times a power of ten (including scientific notation).
 */
function decimalParts(value: number) {
  const [mantissa = '', exponent = '0'] = value.toString().split('e')
  const [whole = '', fraction = ''] = mantissa.split('.')
  return {
    coefficient: BigInt(whole + fraction),
    exponent: Number(exponent) - fraction.length
  }
}

/** Convert a legacy 10× step to its decimal increment without binary division. */
export function divideDecimalByTen(value: number): number {
  if (!Number.isFinite(value) || value === 0) return value / 10
  const [mantissa, exponent = '0'] = value.toString().split('e')
  return Number(`${mantissa}e${Number(exponent) - 1}`)
}

/**
 * Add a relative widget step without introducing binary floating-point residue.
 *
 * Use decimal arithmetic for the value, step and step count, then convert the
 * result to a Number once. This preserves manually entered off-grid precision
 * instead of rounding to the display precision or snapping to a step grid.
 */
export function addDecimalSteps(
  value: number,
  step: number,
  count: number
): number {
  // Retain native arithmetic for unsafe integer values (such as seeds).
  // Their shortest decimal spelling need not equal the represented integer,
  // so interpreting it as exact can change the result of a fractional drag.
  // Keep the existing integer fast path and non-finite handling as well.
  if (
    !Number.isFinite(value) ||
    !Number.isFinite(step) ||
    !Number.isFinite(count) ||
    Math.abs(value) > Number.MAX_SAFE_INTEGER ||
    (Number.isInteger(value) &&
      Number.isInteger(step) &&
      Number.isInteger(count))
  ) {
    return value + step * count
  }
  if (step === 0 || count === 0) return value

  const a = decimalParts(value)
  const b = decimalParts(step)
  const c = decimalParts(count)
  const offsetExponent = b.exponent + c.exponent
  const exponent = Math.min(a.exponent, offsetExponent)
  const sum =
    a.coefficient * 10n ** BigInt(a.exponent - exponent) +
    b.coefficient * c.coefficient * 10n ** BigInt(offsetExponent - exponent)

  return Number(`${sum}e${exponent}`)
}
