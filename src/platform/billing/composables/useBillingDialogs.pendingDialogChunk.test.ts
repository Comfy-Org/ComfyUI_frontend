import { describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'

import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useSubscriptionDialog } from '@/platform/billing/subscription/composables/useSubscriptionDialog'
import { useDialogStore } from '@/stores/dialogStore'

vi.mock(import('firebase/auth'))
vi.mock(import('@/i18n'))
vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))
vi.mock(
  import('@/platform/billing/subscription/composables/useSubscriptionDialog'),
)
vi.mock(import('@/platform/distribution/types'), () => ({
  isDesktop: false,
  isCloud: true,
}))
vi.mock(
  import('@/platform/billing/components/TopUpCreditsDialogContentWorkspace.vue'),
  () => new Promise<never>(() => {}),
)

const { useBillingDialogs } =
  await import('@/platform/billing/composables/useBillingDialogs')

describe('showTopUpCreditsDialog while the workspace top-up chunk is still loading', () => {
  it('shows the member notice without waiting for it', async () => {
    useBillingCapabilities().canTopUp = computed(() => false)
    useBillingCapabilities().topUpDenial = computed(() => 'not_workspace_owner')

    await useBillingDialogs().showTopUpCreditsDialog()

    expect(useDialogStore().showDialog).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ key: 'insufficient-credits-member' }),
    )
  })

  it('opens plans without waiting for it', async () => {
    useBillingCapabilities().canTopUp = computed(() => false)
    useBillingCapabilities().topUpDenial = computed(() => 'free_plan')

    await useBillingDialogs().showTopUpCreditsDialog()

    expect(useSubscriptionDialog().show).toHaveBeenCalledOnce()
  })
})
