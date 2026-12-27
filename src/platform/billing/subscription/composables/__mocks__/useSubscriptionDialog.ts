import { vi } from 'vitest'

import { provideSubscriptionDialog } from '@/platform/billing/subscription/composables/subscriptionDialogAccess'
import type { useSubscriptionDialog as realUseSubscriptionDialog } from '@/platform/billing/subscription/composables/useSubscriptionDialog'
import { provideProjectPlans } from '@/platform/workspace/ports/projectPlans'

const subscriptionDialog: ReturnType<typeof realUseSubscriptionDialog> = {
  show: vi.fn(async () => true),
  showPricingTable: vi.fn(async () => true),
  hide: vi.fn(),
  resumePendingPricingFlow: vi.fn(async () => {}),
}

export const useSubscriptionDialog = vi.fn(() => subscriptionDialog)

provideSubscriptionDialog(useSubscriptionDialog)
provideProjectPlans(useSubscriptionDialog)
