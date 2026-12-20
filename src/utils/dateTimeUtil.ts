const isoFractionalSecondsPattern = /\.(\d+)(?=Z|[+-]\d{2}:?\d{2}|$)/

export function parseIsoDateSafe(
  input: string | null | undefined,
): Date | null {
  if (!input) return null
  const normalized = input.replace(
    isoFractionalSecondsPattern,
    (_, fractionalSeconds: string) =>
      `.${fractionalSeconds.slice(0, 3).padEnd(3, '0')}`,
  )
  const date = new Date(normalized)
  return Number.isNaN(date.getTime()) ? null : date
}

export const dateKey = (ts: number): string => {
  const d = new Date(ts)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export const isToday = (ts: number): boolean => {
  const d = new Date(ts)
  const now = new Date()
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  )
}

export const isYesterday = (ts: number): boolean => {
  const d = new Date(ts)
  const now = new Date()
  const yest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  return (
    d.getFullYear() === yest.getFullYear() &&
    d.getMonth() === yest.getMonth() &&
    d.getDate() === yest.getDate()
  )
}

export const formatShortMonthDay = (ts: number, locale: string): string => {
  const d = new Date(ts)
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
  }).format(d)
}

export const formatClockTime = (
  ts: number,
  locale: string,
  clockPreferenceLocale?: string,
): string => {
  const d = new Date(ts)
  const { hourCycle } = new Intl.DateTimeFormat(clockPreferenceLocale, {
    hour: 'numeric',
  }).resolvedOptions()
  return new Intl.DateTimeFormat(locale, {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hourCycle,
  }).format(d)
}
