interface SurveySwitch {
  enabled?: boolean
  expiresAt?: string
}

const UTC_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/

/**
 * Reads a UTC expiry such as `2027-03-31T00:00:00Z`. Returns NaN for any other
 * shape, and for impossible dates that `Date.parse` would roll over
 * (`2027-02-30` would otherwise become March 2).
 */
function parseExpiry(expiresAt: string): number {
  if (!UTC_DATE_TIME.test(expiresAt)) return Number.NaN
  const time = Date.parse(expiresAt)
  if (Number.isNaN(time)) return Number.NaN
  const sameDay =
    new Date(time).toISOString().slice(0, 10) === expiresAt.slice(0, 10)
  return sameDay ? time : Number.NaN
}

/**
 * Whether a survey may run at all: it is not switched off and has not passed
 * its `expiresAt`. An expiry that does not parse counts as expired, so a typo
 * turns the survey off instead of leaving it on forever.
 */
export function isSurveyActive(
  config: SurveySwitch,
  now: number = Date.now(),
): boolean {
  if (config.enabled === false) return false
  if (config.expiresAt === undefined) return true
  const expiresAt = parseExpiry(config.expiresAt)
  return !Number.isNaN(expiresAt) && now < expiresAt
}
