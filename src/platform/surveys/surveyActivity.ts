interface SurveySwitch {
  enabled?: boolean
  expiresAt?: string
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
  const expiresAt = Date.parse(config.expiresAt)
  return !Number.isNaN(expiresAt) && now < expiresAt
}
