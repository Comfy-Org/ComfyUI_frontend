import type { CreateTopupResponse } from '@comfyorg/ingest-types'

import type { AddCreditsPlanLine } from '#/core/billing/addCredits/addCreditsCopy'

import type {
  BillingCheckoutReceived,
  BillingFailed,
  BillingIntent,
  BillingRequestSent,
  BillingStarted,
  BillingSucceeded,
} from './stages'
import type { PaymentIntentSource } from './vocabulary'

export const TOPUP_AMOUNT_PRESETS_USD = [10, 25, 50, 100] as const

export type TopupAmountPreset =
  | `${(typeof TOPUP_AMOUNT_PRESETS_USD)[number]}`
  | 'custom'

export function getTopupAmountPreset(
  pickedPresetUsd: number | null,
): TopupAmountPreset {
  const preset = TOPUP_AMOUNT_PRESETS_USD.find((usd) => usd === pickedPresetUsd)
  return preset === undefined ? 'custom' : `${preset}`
}

type TopupStarted = BillingStarted & {
  amount_cents?: number
  amount_preset?: TopupAmountPreset
  plan_line?: AddCreditsPlanLine | 'none'
  hosted_checkout_required?: boolean
}

export type TopupBillingEvent = {
  operation: 'topup'
  billing_op_id?: string
  payment_intent_source?: PaymentIntentSource
  duration_ms?: number
} & (
  | BillingIntent
  | BillingCheckoutReceived<CreateTopupResponse['status']>
  | BillingRequestSent
  | TopupStarted
  | BillingSucceeded
  | BillingFailed
)
