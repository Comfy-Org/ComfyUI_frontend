import type {
  AutoReloadSettings,
  AutoReloadPreview,
} from '@comfyorg/account-core/billing'

import type { Fixture } from './scope'

export const terms = {
  Standard: {
    threshold_credits: 5201,
    target_credits: 8421,
    monthly_budget_cents: 2173,
  },
  Team: {
    threshold_credits: 42201,
    target_credits: 46420,
    monthly_budget_cents: 2173,
  },
} as const

export function quoted(plan: Fixture, p: AutoReloadPreview) {
  return (
    p.charge_credits === 4220 &&
    p.charge_cents === 2000 &&
    p.charges_now &&
    p.not_charging_reason === null &&
    p.capped === false &&
    p.balance_after_credits === BigInt(terms[plan].target_credits) &&
    p.monthly_budget_remaining_cents === 2173n
  )
}

function noFailures(s: AutoReloadSettings) {
  return (
    !s.paused_by_decline &&
    s.declined_payment_method === null &&
    s.disabled_reason === null &&
    s.last_failure_at === null &&
    s.last_failure_reason === null
  )
}

function clean(s: AutoReloadSettings) {
  return (
    s.monthly_limit_includes_tax === true &&
    !s.monthly_budget_is_default &&
    !s.auto_top_up_conflict &&
    s.last_skipped_reload === null &&
    noFailures(s) &&
    !s.paused_by_budget_remainder
  )
}

function neverConfigured(s: AutoReloadSettings) {
  return (
    !s.configured &&
    !s.enabled &&
    s.status === 'off' &&
    s.spent_this_cycle_cents === 0 &&
    s.threshold_credits === null &&
    s.target_credits === null &&
    s.reload_credits === null &&
    s.reload_amount_cents === null &&
    s.monthly_budget_cents === null
  )
}

function fitsLimits(plan: Fixture, s: AutoReloadSettings) {
  const t = terms[plan]
  return (
    s.max_monthly_budget_cents >= 2173 &&
    s.max_reload_credits !== null &&
    s.max_reload_credits >= 4220 &&
    s.min_reload_credits > 0 &&
    s.min_reload_credits <= t.target_credits - t.threshold_credits
  )
}

export function pristine(plan: Fixture, s: AutoReloadSettings) {
  return (
    clean(s) &&
    s.cycle_resets_at === null &&
    s.card_expiring_soon === false &&
    s.card_expiry?.expired === false &&
    neverConfigured(s) &&
    !s.paused_by_budget &&
    fitsLimits(plan, s)
  )
}

function matchesTerms(plan: Fixture, s: AutoReloadSettings) {
  const t = terms[plan]
  return (
    s.threshold_credits === t.threshold_credits &&
    s.target_credits === t.target_credits &&
    s.reload_credits === t.target_credits - t.threshold_credits &&
    s.reload_amount_cents === (plan === 'Standard' ? 1527 : 2000) &&
    s.monthly_budget_cents === 2173
  )
}

function matchesSpend(s: AutoReloadSettings, enabled: boolean) {
  const spent = s.spent_this_cycle_cents
  return (
    (spent === 0 || spent === 2173) &&
    s.paused_by_budget === (enabled && spent === 2173) &&
    s.status === (!enabled ? 'off' : spent === 0 ? 'on' : 'paused_by_budget')
  )
}

export function exact(plan: Fixture, s: AutoReloadSettings, enabled: boolean) {
  return (
    clean(s) &&
    s.cycle_resets_at !== null &&
    Date.parse(s.cycle_resets_at) > Date.now() &&
    s.configured &&
    s.enabled === enabled &&
    matchesTerms(plan, s) &&
    matchesSpend(s, enabled)
  )
}
