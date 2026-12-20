import { throwIfAborted } from '@comfyorg/api-client/abortSignal'
import { delay } from 'es-toolkit'

import type { AutoTopUpActivationOutcome } from '@comfyorg/account-core/billing'
import type { HostedTopupCheckout } from '@comfyorg/ingest-types'

import type { TopupPurchaseReceipt } from '@/platform/billing/sdk/topupOperationView'

const READ_ATTEMPTS = 20
const READ_INTERVAL_MS = 1500

export function purchaseActivationOutcome(
  purchase: TopupPurchaseReceipt,
): AutoTopUpActivationOutcome {
  if (purchase.autoTopUpActivation === 'failed')
    return purchase.autoTopUpActivationReason === 'consent_changed'
      ? { status: 'consent_changed' }
      : { status: 'failed' }
  const settings = purchase.autoTopUp
  const limit =
    purchase.effectiveMonthlyBudgetCents ?? settings?.monthly_budget_cents
  if (purchase.autoTopUpActivation !== 'on' || !settings || limit == null)
    return { status: 'unconfirmed' }
  return {
    status: 'on',
    settings: {
      threshold_credits: settings.threshold_credits,
      target_credits: settings.target_credits,
      monthly_budget_cents: limit,
    },
  }
}

export async function waitForPurchaseActivation(
  read: (signal: AbortSignal) => Promise<TopupPurchaseReceipt | undefined>,
  signal: AbortSignal,
): Promise<AutoTopUpActivationOutcome> {
  for (let attempt = 1; attempt < READ_ATTEMPTS; attempt++) {
    await delay(READ_INTERVAL_MS, { signal })
    const receipt = await read(signal).catch(() => undefined)
    throwIfAborted(signal)
    if (receipt?.status !== 'paid') continue
    const outcome = purchaseActivationOutcome(receipt)
    if (outcome.status !== 'unconfirmed') return outcome
  }
  return { status: 'unconfirmed' }
}

function autoTopUpActivationOutcome(
  checkout: HostedTopupCheckout,
): AutoTopUpActivationOutcome | undefined {
  const settings = checkout.auto_top_up
  if (checkout.auto_top_up_activation === 'failed')
    return checkout.auto_top_up_activation_reason === 'consent_changed'
      ? { status: 'consent_changed' }
      : { status: 'failed' }
  if (checkout.auto_top_up_activation !== 'on' || !settings) return undefined
  return {
    status: 'on',
    settings: {
      threshold_credits: settings.threshold_credits,
      target_credits: settings.target_credits,
      monthly_budget_cents: settings.monthly_budget_is_default
        ? null
        : settings.monthly_budget_cents,
    },
  }
}

export async function readAutoTopUpActivation(
  read: (signal: AbortSignal) => Promise<HostedTopupCheckout | undefined>,
  signal: AbortSignal,
): Promise<AutoTopUpActivationOutcome | 'retry' | undefined> {
  let fulfilled = false
  for (let attempt = 0; attempt < READ_ATTEMPTS; attempt++) {
    throwIfAborted(signal)
    const checkout = await read(signal).catch(() => null)
    throwIfAborted(signal)
    if (checkout === undefined && !fulfilled) return 'retry'
    if (checkout?.state === 'fulfilled') {
      fulfilled = true
      if (checkout.auto_top_up_activation !== 'pending')
        return autoTopUpActivationOutcome(checkout)
    }
    await delay(READ_INTERVAL_MS, { signal })
  }
  return fulfilled ? undefined : 'retry'
}
