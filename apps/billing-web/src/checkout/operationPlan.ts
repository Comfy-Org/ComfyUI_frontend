import type {
  BillingOperationPlan,
  BillingOperationState,
} from '@comfyorg/account-core/billing'
import { formatQuoteMoney } from '@comfyorg/account-ui/billing/checkout'

import type { LedgerContext } from '@/checkout/summaryLedger'

export interface OperationPlanLabel {
  readonly name?: string
  readonly price?: string
  readonly period?: string
}

const CADENCE = {
  MONTHLY: 'checkout.fullPage.summary.cadence.monthly',
  ANNUAL: 'checkout.fullPage.summary.cadence.yearly',
} as const satisfies Record<BillingOperationPlan['duration'], string>

export function operationPlanOf(
  operation: BillingOperationState | undefined,
): BillingOperationPlan | undefined {
  if (operation?.phase === 'pending') return operation.plan
  if (operation?.phase === 'succeeded') return operation.receipt?.plan
  return undefined
}

function perMonthCents(plan: BillingOperationPlan) {
  return plan.duration === 'ANNUAL'
    ? plan.monthly_price_cents
    : plan.price_cents
}

export function operationPlanLabel(
  plan: BillingOperationPlan,
  { t, tierName, locale }: Pick<LedgerContext, 't' | 'tierName' | 'locale'>,
): OperationPlanLabel | undefined {
  const name =
    plan.tier &&
    t('checkout.fullPage.summary.planWithCadence', {
      tier: tierName(plan.tier),
      cadence: t(CADENCE[plan.duration], {}),
    })
  const cents = perMonthCents(plan)
  const priced =
    cents === undefined || plan.currency === undefined
      ? {}
      : {
          price: formatQuoteMoney(cents, plan.currency, locale),
          period: t('checkout.fullPage.ending.perMonth', {
            currency: plan.currency.toUpperCase(),
          }),
        }
  const label = { ...(name ? { name } : {}), ...priced }
  return Object.keys(label).length === 0 ? undefined : label
}
