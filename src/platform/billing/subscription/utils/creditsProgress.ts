import { clamp } from 'es-toolkit'

interface MonthlyCreditsUsage {
  used: number
  remaining: number
  usedFraction: number
}

export function computeMonthlyUsage(
  monthlyRemaining: number,
  monthlyTotal: number,
): MonthlyCreditsUsage {
  if (monthlyTotal <= 0) {
    return { used: 0, remaining: 0, usedFraction: 0 }
  }

  const remaining = clamp(monthlyRemaining, 0, monthlyTotal)
  const used = monthlyTotal - remaining

  return { used, remaining, usedFraction: used / monthlyTotal }
}
