import type { SubscribeInput } from '@comfyorg/account-core/billing'

import type { SubscribeOptions } from '@comfyorg/billing-core'

function absentWhenEmptyCredential(
  credential: string | undefined,
): string | undefined {
  return credential || undefined
}

export function subscribeInputFrom(
  planSlug: string,
  options: SubscribeOptions = {},
): SubscribeInput {
  return {
    plan_slug: planSlug,
    confirmation_token: absentWhenEmptyCredential(options.confirmationToken),
    saved_payment_method_id: absentWhenEmptyCredential(
      options.savedPaymentMethodId,
    ),
    promotion_code: options.promotionCode,
    quote_id: options.quoteId,
    quote_version: options.quoteVersion,
    return_url: options.returnUrl,
    cancel_url: options.cancelUrl,
    team_credit_stop_id: options.teamCreditStopId,
    billing_cycle: options.billingCycle,
    confirm_reactivation: options.confirmReactivation,
    proration_at: options.prorationAt,
  }
}
