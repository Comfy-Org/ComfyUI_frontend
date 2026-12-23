import { describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useDialogStore } from '@/stores/dialogStore'

vi.mock(import('firebase/auth'))
vi.mock(import('@/i18n'))
vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))
vi.mock(import('@/platform/distribution/types'), () => ({
  isDesktop: false,
  isCloud: true,
}))
vi.mock(
  import('@/platform/billing/components/TopUpCreditsDialogContentWorkspace.vue'),
  () => {
    throw new TypeError('Failed to fetch dynamically imported module')
  },
)
vi.mock(
  import('@/platform/billing/components/InsufficientCreditsMemberDialog.vue'),
  () => {
    throw new TypeError('Failed to fetch dynamically imported module')
  },
)

const { useBillingDialogs } =
  await import('@/platform/billing/composables/useBillingDialogs')

describe('showTopUpCreditsDialog when a dialog chunk fails to load', () => {
  it('tells the user to reload instead of opening nothing silently', async () => {
    await useBillingDialogs().showTopUpCreditsDialog()

    expect(useDialogStore().showDialog).not.toHaveBeenCalled()
    expect(useToast().error).toHaveBeenCalledExactlyOnceWith(
      'credits.topUp.dialogLoadFailed',
    )
  })

  it('still tells a member the workspace is out of credits', async () => {
    useBillingCapabilities().canTopUp = computed(() => false)
    useBillingCapabilities().topUpDenial = computed(() => 'not_workspace_owner')

    await useBillingDialogs().showTopUpCreditsDialog()

    expect(useDialogStore().showDialog).not.toHaveBeenCalled()
    expect(useToast().error).toHaveBeenCalledExactlyOnceWith(
      'credits.insufficient.memberTitle',
      { description: 'credits.insufficient.memberDescription' },
    )
  })
})
