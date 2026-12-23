import { onScopeDispose } from 'vue'

import { refreshBillingAccount } from '@/platform/billing/billingAccountRefresh'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { registerRefreshOnReturn } from '@/platform/billing/refreshOnReturn'
import { isCloud } from '@/platform/distribution/types'

export function useRefreshBillingOnReturn({ includeCloud = false } = {}): void {
  if (isCloud && !includeCloud) return
  const billing = useBillingContext()
  onScopeDispose(
    registerRefreshOnReturn(async (returned) => {
      if (!billing.isInitialized.value) return
      await refreshBillingAccount(returned)
    }),
  )
}
