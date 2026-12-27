import type {
  SubscriptionCheckoutTier,
  SubscriptionCheckoutType,
} from '@comfyorg/account-core/billing'
import { useTelemetry } from '@comfyorg/telemetry'
import type { PaymentIntentSource } from '@comfyorg/telemetry/types'

import { useAuthStore } from '@/platform/auth/stores/authStore'
import type { BillingCycle } from '@/platform/billing/subscription/utils/subscriptionTierRank'

interface TrackWorkspaceCheckoutStartedOptions {
  tier: SubscriptionCheckoutTier
  cycle: BillingCycle
  checkoutType: SubscriptionCheckoutType
  billingOpId: string
  paymentIntentSource?: PaymentIntentSource
}

export function trackWorkspaceCheckoutStarted({
  tier,
  cycle,
  checkoutType,
  billingOpId,
  paymentIntentSource,
}: TrackWorkspaceCheckoutStartedOptions) {
  const { userId } = useAuthStore()
  if (!userId) return

  useTelemetry()?.trackBeginCheckout({
    user_id: userId,
    tier,
    cycle,
    checkout_type: checkoutType,
    billing_op_id: billingOpId,
    ...(paymentIntentSource
      ? { payment_intent_source: paymentIntentSource }
      : {}),
  })
}
