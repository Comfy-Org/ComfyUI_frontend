import { TEAM_TERMS, TIER_CATALOG } from '@comfyorg/account-ui/billing/catalog'

type Translate = (key: string, params?: Record<string, unknown>) => string

const MINUTES_PER_HOUR = 60

function runtimeKeyAndCount(minutes: number): {
  unit: 'hours' | 'minutes'
  count: number
} {
  return minutes % MINUTES_PER_HOUR === 0
    ? { unit: 'hours', count: minutes / MINUTES_PER_HOUR }
    : { unit: 'minutes', count: minutes }
}

/** A max runtime as a short value, such as "30 min" or "2 hr". */
export function formatMaxRuntime(minutes: number, t: Translate): string {
  const { unit, count } = runtimeKeyAndCount(minutes)
  return t(
    unit === 'hours'
      ? 'subscription.duration.hours'
      : 'subscription.duration.minutes',
    { count }
  )
}

/** A max runtime as a plan line, such as "1-hour max runtime per job". */
export function maxRuntimePerJob(minutes: number, t: Translate): string {
  const { unit, count } = runtimeKeyAndCount(minutes)
  return t(
    unit === 'hours'
      ? 'subscription.planTerms.runtimeHours'
      : 'subscription.planTerms.runtimeMinutes',
    { count }
  )
}

/** A dollar amount, with cents only when it has them. */
export function formatUsd(value: number): string {
  const fractionDigits = Number.isInteger(value) ? 0 : 2
  return `$${value.toLocaleString('en-US', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits
  })}`
}

/** The largest yearly saving across the self-serve tiers, as a whole percent. */
export const SELF_SERVE_YEARLY_SAVING_PERCENT = Math.max(
  ...Object.values(TIER_CATALOG).map(({ monthly, yearly }) =>
    Math.round((1 - yearly / monthly) * 100)
  )
)

/** The lines the Team plan adds to Pro, read from the plan catalog. */
export function teamPlanLines(t: Translate): string[] {
  return [
    t('subscription.planTerms.unlimitedMembers'),
    t('subscription.planTerms.workspaceParallelJobs', {
      count: TEAM_TERMS.maxParallelJobsPerWorkspace
    }),
    maxRuntimePerJob(TEAM_TERMS.maxRuntimeMinutes, t),
    t('subscription.planTerms.sharedCreditPool'),
    t('subscription.planTerms.spendControls'),
    t('subscription.planTerms.projects'),
    t('subscription.planTerms.rolePermissions')
  ]
}
