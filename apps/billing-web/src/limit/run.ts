import type { Owner } from '@/limit/owner'
import { matches, nextPlan, savedTerms } from '@/limit/plan'
import type { Plan, Terms } from '@/limit/plan'

export function key(owner: Owner) {
  return 'sb122:limit:jan1:' + owner.fixture
}

export function previewPlan(owner: Owner) {
  return nextPlan(owner, localStorage.getItem(key(owner)))
}

export function sameRead(a: Owner, b: Owner) {
  a.verify()
  b.verify()
  return (
    a.fixture === b.fixture &&
    a.settings.enabled === b.settings.enabled &&
    a.settings.configured === b.settings.configured &&
    a.settings.threshold_credits === b.settings.threshold_credits &&
    a.settings.target_credits === b.settings.target_credits &&
    a.settings.monthly_budget_cents === b.settings.monthly_budget_cents
  )
}

export function needsReconciliation(marker: string | null) {
  return marker === 'pending' || marker === 'disabled'
}

function disableTerms(
  owner: Owner,
  observed: string | null,
  reconciled: boolean,
) {
  const terms = savedTerms(owner.settings)
  if (
    !terms ||
    observed === 'disable-pending' ||
    (needsReconciliation(observed) && !reconciled)
  )
    throw new Error()
  return terms
}

function markPending(
  slot: string,
  observed: string | null,
  disabling: boolean,
) {
  if (localStorage.getItem(slot) !== observed) throw new Error()
  const pending = disabling ? 'disable-pending' : 'pending'
  localStorage.setItem(slot, pending)
  if (localStorage.getItem(slot) !== pending) throw new Error()
}

export async function saveOnce(
  owner: Owner,
  plan: Plan | undefined,
  action: 'save' | 'disable',
  observed: string | null,
  reconciled: boolean,
) {
  const slot = key(owner)
  return navigator.locks.request(slot, { ifAvailable: true }, async (lock) => {
    if (!lock || localStorage.getItem(slot) !== observed) throw new Error()
    const disabling = action === 'disable'
    let terms: Terms
    let receipt: string
    if (disabling) {
      terms = disableTerms(owner, observed, reconciled)
      receipt = 'disabled'
    } else {
      if (!plan) throw new Error()
      const check = await previewPlan(owner)
      if (check.receipt !== plan.receipt || check.digest !== plan.digest)
        throw new Error()
      terms = check.terms
      receipt = check.receipt
    }
    owner.verify()
    markPending(slot, observed, disabling)
    const saved = await owner.save(
      !disabling,
      terms.threshold,
      terms.target,
      terms.budget,
    )
    if (!matches(saved, terms, !disabling)) throw new Error()
    localStorage.setItem(slot, receipt)
    return saved
  })
}
