import { clamp } from 'es-toolkit/math'

export const clampPercentInt = (value?: number): number => {
  const v = Math.round(value ?? 0)
  return clamp(v, 0, 100)
}

export const formatPercent0 = (locale: string, value0to100: number): string => {
  const v = clampPercentInt(value0to100)
  return new Intl.NumberFormat(locale, {
    style: 'percent',
    maximumFractionDigits: 0,
  }).format((v || 0) / 100)
}

export const formatCurrencyCents = (
  locale: string,
  cents: number,
  currency: string,
): string => {
  const hasFractionalCents = cents % 100 !== 0
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: currency.toUpperCase(),
    minimumFractionDigits: hasFractionalCents ? 2 : 0,
    maximumFractionDigits: hasFractionalCents ? 2 : 0,
  }).format(cents / 100)
}

export const formatUsdCents = (locale: string, cents: number): string =>
  formatCurrencyCents(locale, cents, 'USD')
