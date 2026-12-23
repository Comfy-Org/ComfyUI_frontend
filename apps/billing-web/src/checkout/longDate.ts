export function unbrokenDate(formatted: string): string {
  return formatted.replace(/\s/g, ' ')
}

function utcDate(
  iso: string,
  locale: string,
  options: Intl.DateTimeFormatOptions,
): string {
  return unbrokenDate(
    new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(
      new Date(iso),
    ),
  )
}

export function longDate(iso: string, locale: string): string {
  return utcDate(iso, locale, {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  })
}

export function monthDay(iso: string, locale: string): string {
  return utcDate(iso, locale, { month: 'long', day: 'numeric' })
}
