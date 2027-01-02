import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock(import('firebase/auth'))

import type { BillingSdk } from '@comfyorg/billing-core/sdk'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { stubAccountIdentityPort } from '@/platform/auth/__tests__/stubAccountIdentityPort'
import { billingOperation } from '@/platform/billing/composables/billingOperationTestUtils'
import { useSubscriptionOperationView } from '@/platform/billing/composables/useSubscriptionRail'
import {
  fakeBillingSdk,
  pendingSubscription,
} from '@/platform/billing/sdk/billingSdkTestUtils'
import { useBillingOperationStore } from '@/platform/billing/stores/billingOperationStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

vi.mock(import('@/composables/useFeatureFlags'))

vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))
vi.mock(import('@comfyorg/telemetry'))

const mockCreateBillingSdk = vi.hoisted(() => vi.fn<() => BillingSdk>())
vi.mock(import('@comfyorg/billing-core/sdk'), () => ({
  createBillingSdk: mockCreateBillingSdk,
}))

let harness: ReturnType<typeof fakeBillingSdk>

const HOSTED_STEP = 'https://pay.example/verify'

function keepHappyDomFromFetchingTheHostedStepTheStoreOpens() {
  vi.spyOn(window, 'open').mockReturnValue(window)
}

beforeEach(() => {
  stubAccountIdentityPort()
  harness = fakeBillingSdk()
  mockCreateBillingSdk.mockReturnValue(harness.sdk)
  Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-1' })
  keepHappyDomFromFetchingTheHostedStepTheStoreOpens()
})

describe('useSubscriptionOperationView', () => {
  it('reads the poller while the rail is off', () => {
    vi.mocked(useFeatureFlags().flags).billingSdkRailEnabled = false
    Object.assign(useBillingOperationStore(), {
      isSettingUp: true,
      subscriptionActionOperation: billingOperation({
        workspaceId: 'ws-1',
        actionUrl: HOSTED_STEP,
      }),
    })

    const view = useSubscriptionOperationView()

    expect(view.isSettingUp.value).toBe(true)
    expect(view.subscriptionActionUrl.value).toBe(HOSTED_STEP)
    expect(mockCreateBillingSdk).not.toHaveBeenCalled()
  })

  it('reads the SDK lifecycle while the rail is on, and not the poller', () => {
    vi.mocked(useFeatureFlags().flags).billingSdkRailEnabled = true
    Object.assign(useBillingOperationStore(), {
      isSettingUp: false,
      subscriptionActionOperation: undefined,
    })

    const view = useSubscriptionOperationView()
    harness.publish(pendingSubscription({ actionUrl: HOSTED_STEP }))

    expect(view.isSettingUp.value).toBe(true)
    expect(view.subscriptionActionUrl.value).toBe(HOSTED_STEP)
  })

  it('offers no hosted step for another workspace on the SDK rail', () => {
    vi.mocked(useFeatureFlags().flags).billingSdkRailEnabled = true

    const view = useSubscriptionOperationView()
    harness.publish(pendingSubscription({ actionUrl: HOSTED_STEP }))
    expect(view.isSettingUp.value).toBe(true)
    expect(
      view.subscriptionActionUrl.value,
      'pinned before the switch, or a view that always answers null would pass',
    ).toBe(HOSTED_STEP)

    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-other' })

    expect(view.isSettingUp.value).toBe(false)
    expect(view.subscriptionActionUrl.value).toBeNull()
  })

  it('refuses a hosted step that is not https on the SDK rail', () => {
    vi.mocked(useFeatureFlags().flags).billingSdkRailEnabled = true

    const view = useSubscriptionOperationView()
    harness.publish(pendingSubscription({ actionUrl: 'javascript:alert(1)' }))

    expect(view.isSettingUp.value).toBe(true)
    expect(view.subscriptionActionUrl.value).toBeNull()
  })
})
