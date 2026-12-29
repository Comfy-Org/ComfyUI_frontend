import { vi } from 'vitest'

import type {
  loadTopUpDialogs as realLoadTopUpDialogs,
  useBillingDialogs as realUseBillingDialogs,
} from '@/platform/billing/composables/useBillingDialogs'
import { provideBillingDialogs } from '@/platform/billing/subscription/composables/billingDialogsAccess'

type BillingDialogs = ReturnType<typeof realUseBillingDialogs>

const dialog: ReturnType<BillingDialogs['showBillingComingSoonDialog']> = {
  key: 'test-dialog',
  visible: true,
  component: {},
  contentProps: {},
  dialogComponentProps: {},
  priority: 1,
}

const billingDialogs = vi.mockObject<BillingDialogs>(
  {
    showTopUpCreditsDialog: async () => undefined,
    showSubscriptionRequiredDialog: async () => true,
    showBillingComingSoonDialog: () => dialog,
    showCancelSubscriptionDialog: async () => dialog,
    showCancelSubscriptionFlow: async () => {},
    showDowngradeToPersonalDialog: async () => null,
  },
  { spy: true },
)

export const useBillingDialogs = vi.fn(() => billingDialogs)

export const loadTopUpDialogs = vi.fn<typeof realLoadTopUpDialogs>(() => ({
  memberDialog: Promise.resolve(null),
  addCreditsDialog: Promise.resolve(null),
  workspaceTopUpDialog: Promise.resolve(null),
}))

provideBillingDialogs(useBillingDialogs)
