import { computed } from 'vue'

import { useBillingBanner } from '@/platform/billing/composables/useBillingBanner'

interface PausedBannerCopy {
  muted: boolean
  titleKey: string
  bodyKey: string
  action: 'updatePayment' | null
}

const OWNER_COPY: PausedBannerCopy = {
  muted: false,
  titleKey: 'subscription.paymentRecovery.title',
  bodyKey: 'workspacePanel.billingStatus.paused.body',
  action: 'updatePayment',
}

const MEMBER_COPY: PausedBannerCopy = {
  muted: true,
  titleKey: 'subscription.paymentRecovery.title',
  bodyKey: 'subscription.paymentRecovery.memberDescription',
  action: null,
}

export function pausedBannerCopy(canManageBilling: boolean): PausedBannerCopy {
  return canManageBilling ? OWNER_COPY : MEMBER_COPY
}

export function usePausedBanner() {
  const { kind } = useBillingBanner()
  return { isPaused: computed(() => kind.value === 'paused') }
}
