import type {
  AutoReloadPreview,
  AutoReloadSettings,
} from '@comfyorg/account-core/billing'

import { fingerprint } from '@/limit/fixture'
import type { Fixture } from '@/limit/fixture'
import type { Owner } from '@/limit/owner'

export interface Terms {
  threshold: number
  target: number
  budget: number
}

export function savedTerms(s: AutoReloadSettings): Terms | undefined {
  const {
    threshold_credits: threshold,
    target_credits: target,
    monthly_budget_cents: budget,
  } = s
  if (
    !s.configured ||
    !s.enabled ||
    !threshold ||
    threshold < 1 ||
    !target ||
    target <= threshold ||
    !budget ||
    budget < 1
  )
    return
  return { threshold, target, budget }
}

function floorOf(p: AutoReloadPreview) {
  if (
    p.balance_after_credits == null ||
    !p.charge_credits ||
    p.charge_credits < 0 ||
    p.capped !== false
  )
    throw new Error()
  const floor = Number(p.balance_after_credits) - p.charge_credits
  if (!Number.isSafeInteger(floor) || floor < 0 || floor >= 50000)
    throw new Error()
  return floor
}

function termsFor(fixture: Fixture, floor: number, budget: number): Terms {
  return {
    threshold: floor + (fixture === 'Standard' ? 1000 : 1),
    target: floor + 4220,
    budget,
  }
}

export function matches(s: AutoReloadSettings, terms: Terms, enabled: boolean) {
  return (
    s.configured &&
    s.enabled === enabled &&
    s.threshold_credits === terms.threshold &&
    s.target_credits === terms.target &&
    s.reload_credits === terms.target - terms.threshold &&
    s.monthly_budget_cents === terms.budget &&
    !s.monthly_budget_is_default
  )
}

function confirmNet(p: AutoReloadPreview, floor: number, budget: number) {
  if (
    floorOf(p) !== floor ||
    p.charge_credits !== 4220 ||
    p.charge_cents !== 2000 ||
    !p.charges_now ||
    p.not_charging_reason !== null ||
    Number(p.monthly_budget_remaining_cents) !== budget
  )
    throw new Error()
}

function hasNoTerms(s: AutoReloadSettings) {
  return (
    s.threshold_credits === null &&
    s.target_credits === null &&
    s.reload_credits === null &&
    s.monthly_budget_cents === null
  )
}

function isInitial(s: AutoReloadSettings) {
  return (
    !s.configured &&
    !s.enabled &&
    s.status === 'off' &&
    !s.last_skipped_reload &&
    hasNoTerms(s) &&
    !s.paused_by_budget &&
    !s.paused_by_budget_remainder
  )
}

function matchesBudgetState(s: AutoReloadSettings, fixture: Fixture) {
  const paused = fixture === 'Team'
  return (
    s.status === (paused ? 'paused_by_budget' : 'on') &&
    s.paused_by_budget === paused &&
    s.paused_by_budget_remainder === paused &&
    s.reload_amount_cents === (paused ? 2000 : 1527)
  )
}

function isSkipped(s: AutoReloadSettings, fixture: Fixture) {
  const skip = s.last_skipped_reload
  return (
    s.configured &&
    s.enabled &&
    !!s.cycle_resets_at &&
    matchesBudgetState(s, fixture) &&
    skip?.reason === 'monthly_limit' &&
    skip.action === 'change_monthly_limit' &&
    skip.attempted_total_cents === 2173 &&
    skip.remaining_limit_cents === 2172
  )
}

function supportsLimits(s: AutoReloadSettings) {
  return (
    !s.monthly_budget_is_default &&
    s.spent_this_cycle_cents === 0 &&
    s.max_monthly_budget_cents >= 2173 &&
    s.min_reload_credits > 0 &&
    s.max_reload_credits !== null &&
    s.max_reload_credits >= 4220
  )
}

function canEvaluate({ available, setup, settings: s }: Owner) {
  return (
    available === true &&
    setup === 'ready' &&
    s.monthly_limit_includes_tax === true &&
    !s.auto_top_up_conflict &&
    !s.paused_by_decline &&
    !s.disabled_reason &&
    !s.last_failure_at &&
    supportsLimits(s)
  )
}

export async function noticeProof(s: AutoReloadSettings) {
  const skip = s.last_skipped_reload
  if (!skip) return ''
  return fingerprint(
    JSON.stringify([skip.id, skip.skipped_at, s.cycle_resets_at]),
  )
}

type Step = 'C2' | 'C7a' | 'C7b' | 'C3'

function stepAfter(last: string | null): Step {
  if (last === null) return 'C2'
  if (last.startsWith('C2:')) return 'C7a'
  if (last.startsWith('C7a:')) return 'C7b'
  if (last.startsWith('C7b:')) return 'C3'
  throw new Error()
}

function receiptFor(step: Step, floor: number, digest: string) {
  const proof = step === 'C7a' || step === 'C7b' ? ':' + digest : ''
  return step + ':' + floor + proof
}

const previousStep = { C7a: 'C2', C7b: 'C7a', C3: 'C7b' } as const

function probeFloor(probe: AutoReloadPreview) {
  if (
    Number(probe.balance_after_credits) !== 52110 ||
    Number(probe.monthly_budget_remaining_cents) !== 2172 ||
    probe.not_charging_reason === 'paused_by_decline'
  )
    throw new Error()
  return floorOf(probe)
}

export async function nextPlan(owner: Owner, last: string | null) {
  const { settings: s, fixture, preview } = owner
  if (!canEvaluate(owner)) throw new Error()
  const step = stepAfter(last)
  if (step === 'C2' ? !isInitial(s) : !isSkipped(s, fixture)) throw new Error()
  const digest = await noticeProof(s)
  const floor = probeFloor(await preview(50000, 52110, 2172))
  const budget = step === 'C3' ? 2173 : 2172
  const terms = termsFor(fixture, floor, budget)
  if (terms.target - terms.threshold < s.min_reload_credits) throw new Error()
  if (step !== 'C2') {
    const required = receiptFor(previousStep[step], floor, digest)
    if (!matches(s, { ...terms, budget: 2172 }, true) || last !== required)
      throw new Error()
  }
  const quote = await preview(terms.threshold, terms.target, budget)
  confirmNet(quote, floor, budget)
  return {
    step,
    terms,
    floor,
    digest,
    receipt: receiptFor(step, floor, digest),
  } as const
}

export type Plan = Awaited<ReturnType<typeof nextPlan>>
