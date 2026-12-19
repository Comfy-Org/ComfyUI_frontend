import type { SubscriptionDialogOptions } from '@/platform/billing/composables/types'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useBillingDialogsAccess } from '@/platform/billing/subscription/composables/billingDialogsAccess'
import { useSubscriptionDialogAccess } from '@/platform/billing/subscription/composables/subscriptionDialogAccess'

export function useSubscriptionPaywall() {
  const { type, whenRoutingKnown } = useBillingContext()
  const { showSubscriptionRequiredDialog } = useBillingDialogsAccess()
  const subscriptionDialog = useSubscriptionDialogAccess()

  function showForRail(options?: SubscriptionDialogOptions): void {
    if (type.value === 'workspace') void subscriptionDialog.show(options)
    else void showSubscriptionRequiredDialog(options)
  }

  function showSubscriptionDialog(options?: SubscriptionDialogOptions): void {
    if (type.value !== 'unknown') return showForRail(options)
    void whenRoutingKnown().then((known) => {
      if (known) showForRail(options)
    })
  }

  return { showSubscriptionDialog }
}
