import type { SubscriptionPreview } from '@comfyorg/account-core/billing'
import { resolveRenewalDate } from '@comfyorg/account-ui/billing/checkout'

export function requiresSubscriptionTax(
  preview: SubscriptionPreview | undefined,
) {
  return preview?.automatic_tax === true
}

interface TaxRenewal {
  quote: SubscriptionPreview
  t: (key: string, named: Record<string, string>) => string
  money: (cents: number) => string
  date: (iso: string) => string
}

export function taxRenewalTerms({ quote, t, money, date }: TaxRenewal) {
  const renewsAt = resolveRenewalDate(quote)
  if (quote.renewal_amount_cents === undefined || !quote.currency) {
    return renewsAt
      ? t('checkout.preview.renewalTax', { date: date(renewsAt) })
      : t('checkout.preview.renewalTaxUndated', {})
  }
  const amount = money(quote.renewal_amount_cents)
  return renewsAt
    ? t('checkout.preview.renewalEstimate', { amount, date: date(renewsAt) })
    : t('checkout.preview.renewalEstimateUndated', { amount })
}
