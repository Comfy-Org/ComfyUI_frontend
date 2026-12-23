import type { SubscriptionPreview } from '@comfyorg/account-core/billing'

export function requiresSubscriptionTax(
  preview: SubscriptionPreview | undefined,
) {
  return preview?.automatic_tax === true
}
