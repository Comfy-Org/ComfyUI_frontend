import type {
  BillingSubscriptionStatus,
  TeamCreditStops,
  TeamCreditStopSummary,
} from '@comfyorg/billing-core'
import type { SubscriptionState } from '@comfyorg/ingest-types'
import { useTelemetry } from '@comfyorg/telemetry'
import { TelemetryRegistry } from '@comfyorg/telemetry/TelemetryRegistry'
import type { PaymentIntentSource } from '@comfyorg/telemetry/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, nextTick } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { onBillingRefresh } from '@/platform/billing/billingRefresh'
import { openBillingUrl } from '@/platform/billing/billingTab'
import type { SubscriptionInfo } from '@/platform/billing/composables/types'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useBillingRouting } from '@/platform/billing/composables/useBillingRouting'
import { useBillingUI } from '@/platform/billing/composables/useBillingUI'
import { registerRefreshOnReturn } from '@/platform/billing/refreshOnReturn'
import { useBillingSdkStore } from '@/platform/billing/sdk/billingSdkStore'
import { fakeBillingSdk } from '@/platform/billing/sdk/billingSdkTestUtils'
import type { BillingOperationRecordView } from '@/platform/billing/sdk/operationRecordView'
import { useBillingOperationStore } from '@/platform/billing/stores/billingOperationStore'
import {
  getPendingSubscriptionCheckout,
  savePendingSubscriptionCheckout,
} from '@/platform/billing/utils/pendingSubscriptionCheckout'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { receiveServerFact } from '@/platform/serverFacts/serverFact'
import { DatadogRumTelemetryProvider } from '@/platform/telemetry/providers/cloud/DatadogRumTelemetryProvider'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useDialogService } from '@/services/dialogService'

import { useFreeTierQuota } from './useFreeTierQuota'
import { useSubscriptionDialog } from './useSubscriptionDialog'

vi.mock(
  import('@/platform/billing/components/SubscriptionInactiveMemberDialog.vue'),
  () => ({ default: defineComponent({ setup: () => () => null }) }),
)
vi.mock(
  import('@/platform/billing/components/SubscriptionRequiredDialogContentWorkspace.vue'),
  () => ({ default: defineComponent({ setup: () => () => null }) }),
)
vi.mock(
  import('@/platform/billing/components/SubscriptionRequiredDialogContentUnified.vue'),
  () => ({ default: defineComponent({ setup: () => () => null }) }),
)

const mockShowLayoutDialog = vi.fn()

const mockIsFreeTier = vi.hoisted(() => ({ value: false }))
const mockTier = vi.hoisted<{ value: SubscriptionInfo['tier'] }>(() => ({
  value: 'FREE',
}))
const mockIsCloud = vi.hoisted(() => ({ value: true }))
const mockIsLegacyTeamPlan = vi.hoisted(() => ({ value: false }))
const mockIsTeamPlan = vi.hoisted(() => ({ value: false }))
const mockCurrentPlanSlug = vi.hoisted(() => ({ value: null as string | null }))
const mockStartOperation = vi.hoisted(() => vi.fn())
const mockRumAddAction = vi.hoisted(() => vi.fn())
const mockTeamCreditStops = vi.hoisted(() => ({
  value: null as TeamCreditStops | null,
}))
const mockCurrentTeamCreditStop = vi.hoisted(() => ({
  value: null as TeamCreditStopSummary | null,
}))
const mockSubscription = vi.hoisted(() => ({
  value: null as Pick<SubscriptionInfo, 'duration'> | null,
}))
const mockSubscriptionStatus = vi.hoisted(() => ({
  value: null as BillingSubscriptionStatus | null,
}))
const mockSubscriptionState: { value: SubscriptionState | null } = {
  value: null,
}
vi.mock(import('@/platform/billing/billingTab'), { spy: true })
vi.mock(import('@/platform/billing/refreshOnReturn'), { spy: true })
vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))

vi.mock<unknown>(import('@datadog/browser-rum'), () => ({
  datadogRum: { addAction: mockRumAddAction },
}))

vi.mock(import('@/platform/auth/composables/useCurrentUser'))

vi.mock(import('@/services/dialogService'))

vi.mock(import('@/platform/billing/composables/useBillingRouting'))

vi.mock(import('@/composables/useFeatureFlags'))
// The store is real; only the composition root it builds is faked, so the
// testing Pinia still owns the store and its actions.
const mockCreateBillingSdk = vi.hoisted(() => vi.fn())
vi.mock(import('@comfyorg/billing-core/sdk'), () => ({
  createBillingSdk: mockCreateBillingSdk,
}))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return mockIsCloud.value
  },
  isDesktop: false,
}))

vi.mock(import('@/platform/billing/composables/useBillingContext'))

vi.mock(import('@comfyorg/telemetry'))

vi.mock(import('@/platform/billing/composables/useBillingUI'))

/** A settled operation as the SDK store projects it for a recovery caller. */
function recoveredOperation(
  status: BillingOperationRecordView['status'],
): BillingOperationRecordView {
  return {
    opId: 'op-parked',
    kind: 'subscription',
    workspaceId: 'workspace-1',
    status,
    actionUrl: null,
    phase: null,
    authenticationState: null,
    isAuthenticating: false,
    canRetryAuthentication: false,
    errorMessage: null,
    cancelable: false,
  }
}

beforeEach(() => {
  vi.mocked(useDialogService().showLayoutDialog).mockImplementation(
    mockShowLayoutDialog,
  )
  const billing = useBillingContext()
  billing.isFreeTier = computed(() => mockIsFreeTier.value)
  billing.isLegacyTeamPlan = computed(() => mockIsLegacyTeamPlan.value)
  billing.isTeamPlan = computed(() => mockIsTeamPlan.value)
  billing.currentPlanSlug = computed(() => mockCurrentPlanSlug.value)
  billing.tier = computed(() => mockTier.value)
  billing.teamCreditStops = computed(() => mockTeamCreditStops.value)
  billing.currentTeamCreditStop = computed(
    () => mockCurrentTeamCreditStop.value,
  )
  billing.subscription = computed(() =>
    mockSubscription.value
      ? {
          isActive: true,
          tier: null,
          planSlug: null,
          scheduledChange: null,
          renewalDate: null,
          endDate: null,
          isCancelled: false,
          hasFunds: true,
          agentHasFunds: true,
          ...mockSubscription.value,
        }
      : null,
  )
  billing.subscriptionStatus = computed(() => mockSubscriptionStatus.value)
  billing.subscriptionState = computed(() => mockSubscriptionState.value)
  vi.mocked(useBillingContext).mockReturnValue(billing)
  Object.assign(useAuthStore(), { userId: 'user-1' })
  vi.mocked(useBillingOperationStore().startOperation).mockImplementation(
    mockStartOperation,
  )
  mockCreateBillingSdk.mockReturnValue(fakeBillingSdk().sdk)
})

describe('useSubscriptionDialog', () => {
  beforeEach(() => {
    vi.mocked(openBillingUrl).mockReturnValue(false)
    mockIsCloud.value = true
    Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: true })
    mockIsFreeTier.value = false
    mockTier.value = 'FREE'
    mockIsLegacyTeamPlan.value = false
    mockIsTeamPlan.value = false
    mockCurrentPlanSlug.value = null
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'workspace-1' })
    Object.assign(useAuthStore(), { userId: 'user-1' })
    mockStartOperation.mockResolvedValue({ status: 'succeeded' })
    mockTeamCreditStops.value = null
    mockCurrentTeamCreditStop.value = null
    mockSubscription.value = null
    mockSubscriptionStatus.value = null
    mockSubscriptionState.value = null
    sessionStorage.clear()
  })

  function shownDialogProps() {
    const [{ props }] = mockShowLayoutDialog.mock.calls[0]
    return props
  }

  describe('showPricingTable on the platform Plans page', () => {
    beforeEach(() => {
      vi.mocked(openBillingUrl).mockReturnValue(true)
      vi.mocked(useFeatureFlags().flags).billingNewUxEnabled = true
    })

    function openedUrl(): URL {
      const [url] = vi.mocked(openBillingUrl).mock.calls[0]
      return new URL(url)
    }

    it('opens the Plans page instead of the pricing table', async () => {
      const { showPricingTable } = useSubscriptionDialog()

      await expect(
        showPricingTable({ reason: 'subscribe_to_run' }),
      ).resolves.toBe(true)

      expect(openedUrl().pathname).toBe('/profile/billing/plans')
      expect(mockShowLayoutDialog).not.toHaveBeenCalled()
    })

    it('reports the hand-off with the journey id the link carries', async () => {
      const { showPricingTable } = useSubscriptionDialog()

      await showPricingTable({ reason: 'subscribe_to_run' })

      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: 'platform_handoff',
          target: 'plans',
          correlation_id: openedUrl().searchParams.get('correlation_id'),
        }),
      )
    })

    it('reports the paywall without a modal_opened for a modal that never opened', async () => {
      const { showPricingTable } = useSubscriptionDialog()

      await showPricingTable({ reason: 'subscribe_to_run' })

      expect(useTelemetry()?.trackSubscription).not.toHaveBeenCalled()
      expect(useTelemetry()?.trackBillingEvent).toHaveBeenCalledWith(
        expect.objectContaining({ operation: 'entry', stage: 'paywall_shown' }),
      )
    })

    it('re-reads the account and capabilities when the customer returns from the Plans page', async () => {
      const refreshedScopes: string[] = []
      const stopListening = onBillingRefresh((scope) => {
        refreshedScopes.push(scope)
      })
      const { showPricingTable } = useSubscriptionDialog()

      await showPricingTable({ reason: 'subscribe_to_run' })
      const [refresh] = vi.mocked(registerRefreshOnReturn).mock.calls[0]
      await refresh(new Event('focus'))
      stopListening()

      expect(refreshedScopes).toEqual(['account'])
      expect(useBillingCapabilities().refresh).toHaveBeenCalled()
    })

    it('still shows the read-only member dialog to a member who cannot manage the plan', async () => {
      useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
      useBillingUI().permissions.value.canManageSubscription =
        receiveServerFact('can_manage_subscription', false)
      const { showPricingTable } = useSubscriptionDialog()

      await showPricingTable({ reason: 'subscribe_to_run' })

      expect(openBillingUrl).not.toHaveBeenCalled()
      expect(mockShowLayoutDialog).toHaveBeenCalledOnce()
    })

    it.for([
      { entry: 'refused run', options: { runRefused: true } },
      { entry: 'page load', options: { sameTab: true } },
    ])(
      'keeps the 1.60 Plans hand-off for a $entry when the new UX is off',
      async ({ options }) => {
        vi.mocked(useFeatureFlags().flags).billingNewUxEnabled = false
        const assign = vi
          .spyOn(window.location, 'assign')
          .mockImplementation(() => {})

        await useSubscriptionDialog().showPricingTable(options)

        expect(openedUrl().pathname).toBe('/profile/billing/plans')
        expect(assign).not.toHaveBeenCalled()
        expect(mockShowLayoutDialog).not.toHaveBeenCalled()
      },
    )

    it('keeps the 1.60 pricing table for blocked Plans tabs when the new UX is off', async () => {
      vi.mocked(useFeatureFlags().flags).billingNewUxEnabled = false
      vi.mocked(openBillingUrl).mockReturnValue(false)

      await useSubscriptionDialog().showPricingTable({ runRefused: true })

      expect(openBillingUrl).toHaveBeenCalledOnce()
      expect(shownDialogProps()).not.toHaveProperty('title')
      expect(shownDialogProps()).toHaveProperty('initialPlanMode', 'personal')
    })

    it('explains a blocked tab with a link to the Plans page instead of the pricing table', async () => {
      vi.mocked(openBillingUrl).mockReturnValue(false)
      const { showPricingTable } = useSubscriptionDialog()

      await expect(
        showPricingTable({ reason: 'subscribe_to_run' }),
      ).resolves.toBe(true)

      expect(shownDialogProps()).toMatchObject({
        title: "Plans page didn't open",
        body: 'Your browser blocked the new tab. Open the Plans page to choose a plan.',
        linkLabel: 'Open Plans page',
      })
    })

    it('explains the blocked tab when opening the Plans page throws', async () => {
      vi.mocked(openBillingUrl).mockReset()
      vi.spyOn(window, 'open').mockImplementation(() => {
        throw new Error('The provided callback is no longer runnable.')
      })

      await expect(
        useSubscriptionDialog().showPricingTable({
          reason: 'subscribe_to_run',
        }),
      ).resolves.toBe(true)

      expect(shownDialogProps()).toMatchObject({
        title: "Plans page didn't open",
        linkLabel: 'Open Plans page',
      })
    })

    it.for([
      {
        state: 'never_subscribed',
        remaining: 3,
        allowance: 5,
        body: 'Running workflows on Cloud needs a plan.',
      },
      {
        state: null,
        remaining: 0,
        allowance: 0,
        body: 'Running workflows on Cloud needs a plan.',
      },
      {
        state: 'ended',
        remaining: 0,
        allowance: 5,
        body: 'Your plan has ended. Resubscribe to keep running workflows on Cloud.',
      },
      {
        state: 'never_subscribed',
        remaining: 0,
        allowance: 5,
        body: "You've used all 5 free runs. Subscribe to keep running workflows on Cloud.",
      },
    ] as const)(
      'explains a refused run for a served $state plan with $remaining of $allowance free runs left',
      async ({ state, remaining, allowance, body }) => {
        mockSubscriptionState.value = state
        useRemoteConfigStore().acceptConfig(
          {
            free_tier_balance: {
              allowance,
              used: allowance - remaining,
              remaining,
            },
          },
          false,
        )
        useFreeTierQuota()
        await nextTick()
        const { showPricingTable } = useSubscriptionDialog()

        await showPricingTable({
          reason: 'subscription_required',
          runRefused: true,
        })

        expect(openBillingUrl).not.toHaveBeenCalled()
        expect(shownDialogProps()).toMatchObject({
          title: "Your workflow didn't run",
          body,
          linkLabel: 'Choose a plan',
        })
      },
    )

    it.for([
      {
        refusalType: 'FREE_TIER_EXHAUSTED',
        remaining: 3,
        body: 'You’ve used all your free runs',
      },
      {
        refusalType: 'CLOUD_SUBSCRIPTION_REQUIRED',
        remaining: 0,
        body: 'Running workflows on Cloud needs a plan.',
      },
    ])(
      'prefers $refusalType over cached quota',
      async ({ refusalType, remaining, body }) => {
        mockSubscriptionState.value = 'never_subscribed'
        useRemoteConfigStore().acceptConfig(
          {
            free_tier_balance: { allowance: 5, used: 5 - remaining, remaining },
          },
          false,
        )
        useFreeTierQuota()
        await nextTick()
        await useSubscriptionDialog().showPricingTable({
          runRefused: true,
          refusalType,
        })
        expect(shownDialogProps()).toMatchObject({
          body,
          linkLabel: 'Choose a plan',
        })
      },
    )

    it.for([true, false])(
      'says free runs need Google sign-in for that refusal (new UX %s)',
      async (newUx) => {
        vi.mocked(useFeatureFlags().flags).billingNewUxEnabled = newUx
        const { showPricingTable } = useSubscriptionDialog()

        await expect(
          showPricingTable({
            reason: 'subscription_required',
            runRefused: true,
            googleSignInRequired: true,
          }),
        ).resolves.toBe(true)

        expect(openBillingUrl).not.toHaveBeenCalled()
        expect(shownDialogProps()).toMatchObject({
          title: 'Free runs need Google sign-in',
          body: 'Free Cloud runs are only available to accounts signed in with Google. Sign in with Google, or choose a plan to run workflows on Cloud.',
          linkLabel: 'Choose a plan',
        })
      },
    )

    it('still shows the read-only member dialog for a refused run', async () => {
      useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
      useBillingUI().permissions.value.canManageSubscription =
        receiveServerFact('can_manage_subscription', false)
      const { showPricingTable } = useSubscriptionDialog()

      await showPricingTable({ runRefused: true })

      expect(shownDialogProps()).not.toHaveProperty('title')
    })

    it('leaves for the Plans page in this tab for an entry that opens on page load', async () => {
      const assign = vi
        .spyOn(window.location, 'assign')
        .mockImplementation(() => {})
      const { showPricingTable } = useSubscriptionDialog()

      await showPricingTable({ reason: 'deep_link', sameTab: true })

      const [url] = assign.mock.calls[0]
      expect(new URL(String(url)).pathname).toBe('/profile/billing/plans')
      expect(openBillingUrl).not.toHaveBeenCalled()
      expect(mockShowLayoutDialog).not.toHaveBeenCalled()
    })

    it('opens nothing off Cloud', async () => {
      mockIsCloud.value = false
      const { showPricingTable } = useSubscriptionDialog()

      await expect(showPricingTable()).resolves.toBe(false)

      expect(openBillingUrl).not.toHaveBeenCalled()
    })
  })

  describe('showPricingTable', () => {
    beforeEach(() => {
      vi.mocked(useFeatureFlags().flags).billingNewUxEnabled = false
    })

    it('does not open dialog on non-cloud', async () => {
      mockIsCloud.value = false
      const { showPricingTable } = useSubscriptionDialog()

      expect(await showPricingTable({ resumingCheckout: true })).toBe(false)

      expect(mockShowLayoutDialog).not.toHaveBeenCalled()
    })

    it('opens dialog on cloud', async () => {
      mockIsCloud.value = true
      const { showPricingTable } = useSubscriptionDialog()

      expect(await showPricingTable({ resumingCheckout: true })).toBe(true)

      expect(mockShowLayoutDialog).toHaveBeenCalled()
    })

    it('does not wire onChooseTeam on the unified table (personal subscribes directly)', async () => {
      useBillingRouting().type = computed(() => 'workspace')
      useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
      useBillingRouting().shouldUseUnifiedPricing = computed(() => true)
      Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: true })
      const { showPricingTable } = useSubscriptionDialog()

      await showPricingTable({ resumingCheckout: true })

      expect(mockShowLayoutDialog).toHaveBeenCalledTimes(1)
      const props = mockShowLayoutDialog.mock.calls[0][0].props
      expect(props).not.toHaveProperty('onChooseTeam')
    })

    it('keeps the unified pricing dialog open on an outside click', async () => {
      useBillingRouting().type = computed(() => 'workspace')
      useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
      useBillingRouting().shouldUseUnifiedPricing = computed(() => true)
      Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: true })
      const { showPricingTable } = useSubscriptionDialog()

      await showPricingTable({ resumingCheckout: true })

      const { dialogComponentProps } = mockShowLayoutDialog.mock.calls[0][0]
      expect(dialogComponentProps.dismissOnPointerDownOutside).toBe(false)
    })

    it('defaults to the personal tab in a personal workspace', async () => {
      useBillingRouting().type = computed(() => 'workspace')
      useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
      useBillingRouting().shouldUseUnifiedPricing = computed(() => true)
      Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: true })
      const { showPricingTable } = useSubscriptionDialog()

      await showPricingTable({ resumingCheckout: true })

      const props = mockShowLayoutDialog.mock.calls[0][0].props
      expect(props.initialPlanMode).toBe('personal')
    })

    it('opens the team tab when planMode is forced from a personal workspace', async () => {
      useBillingRouting().type = computed(() => 'workspace')
      useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
      useBillingRouting().shouldUseUnifiedPricing = computed(() => true)
      Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: true })
      mockCurrentPlanSlug.value = 'creator-monthly'
      const { showPricingTable } = useSubscriptionDialog()

      await showPricingTable({ planMode: 'team' })

      const props = mockShowLayoutDialog.mock.calls[0][0].props
      expect(props.initialPlanMode).toBe('team')
    })

    it('passes a deep-linked checkout selection to the unified dialog', async () => {
      useBillingRouting().type = computed(() => 'workspace')
      useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
      useBillingRouting().shouldUseUnifiedPricing = computed(() => true)
      const { showPricingTable } = useSubscriptionDialog()
      const initialCheckout = {
        planMode: 'personal',
        tierKey: 'creator',
        billingCycle: 'monthly',
      } as const

      await showPricingTable({ planMode: 'personal', initialCheckout })

      const props = mockShowLayoutDialog.mock.calls[0][0].props
      expect(props.initialCheckout).toEqual(initialCheckout)
    })

    it('routes a personal deep link through the legacy Team downgrade flow', async () => {
      useBillingRouting().type = computed(() => 'workspace')
      useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
      useBillingRouting().shouldUseUnifiedPricing = computed(() => true)
      Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: false })
      mockIsLegacyTeamPlan.value = true
      const { showPricingTable } = useSubscriptionDialog()
      const initialCheckout = {
        planMode: 'personal',
        tierKey: 'creator',
        billingCycle: 'monthly',
      } as const

      await showPricingTable({ initialCheckout })

      const props = mockShowLayoutDialog.mock.calls[0][0].props
      expect(props).toMatchObject({ isPersonal: true, initialCheckout })
    })

    it('keeps a Team stop deep link table-only for a legacy Team plan', async () => {
      useBillingRouting().type = computed(() => 'workspace')
      useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
      useBillingRouting().shouldUseUnifiedPricing = computed(() => true)
      Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: false })
      mockIsLegacyTeamPlan.value = true
      const { showPricingTable } = useSubscriptionDialog()

      await showPricingTable({
        initialCheckout: {
          planMode: 'team',
          stop: {
            id: 'team_700',
            credits: 147_700,
            usd: 700,
            discountedUsd: 630,
          },
          billingCycle: 'yearly',
        },
      })

      const props = mockShowLayoutDialog.mock.calls[0][0].props
      expect(props).not.toHaveProperty('initialCheckout')
      expect(props).not.toHaveProperty('isPersonal')
    })

    it('defaults to the team tab for a Team plan in a personal workspace', async () => {
      useBillingRouting().type = computed(() => 'workspace')
      useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
      useBillingRouting().shouldUseUnifiedPricing = computed(() => true)
      Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: true })
      mockIsTeamPlan.value = true
      mockCurrentPlanSlug.value = 'team_per_credit_monthly'
      const { showPricingTable } = useSubscriptionDialog()

      await showPricingTable({ resumingCheckout: true })

      const props = mockShowLayoutDialog.mock.calls[0][0].props
      expect(props.initialPlanMode).toBe('team')
    })

    it('defaults to the personal tab for a personal plan in a team workspace', async () => {
      useBillingRouting().type = computed(() => 'workspace')
      useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
      useBillingRouting().shouldUseUnifiedPricing = computed(() => true)
      Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: false })
      mockCurrentPlanSlug.value = 'creator-monthly'
      const { showPricingTable } = useSubscriptionDialog()

      await showPricingTable({ resumingCheckout: true })

      const props = mockShowLayoutDialog.mock.calls[0][0].props
      expect(props.initialPlanMode).toBe('personal')
    })

    it('opens the table once routing resolves for an early click', async () => {
      let resolveRouting!: (known: boolean) => void
      vi.mocked(useBillingContext().whenRoutingKnown).mockReturnValueOnce(
        new Promise((resolve) => {
          resolveRouting = resolve
        }),
      )
      const { showPricingTable } = useSubscriptionDialog()

      const opened = showPricingTable({ reason: 'subscribe_now_button' })
      await Promise.resolve()
      expect(mockShowLayoutDialog).not.toHaveBeenCalled()

      resolveRouting(true)

      await expect(opened).resolves.toBe(true)
      expect(mockShowLayoutDialog).toHaveBeenCalledTimes(1)
    })

    it('opens nothing when routing never resolves', async () => {
      vi.mocked(useBillingContext().whenRoutingKnown).mockResolvedValueOnce(
        false,
      )
      const { showPricingTable } = useSubscriptionDialog()

      await expect(showPricingTable({ resumingCheckout: true })).resolves.toBe(
        false,
      )

      expect(mockShowLayoutDialog).not.toHaveBeenCalled()
    })

    it('uses the unified table in a personal workspace', async () => {
      useBillingRouting().shouldUseUnifiedPricing = computed(() => true)
      Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: true })
      const { showPricingTable } = useSubscriptionDialog()

      await showPricingTable({ resumingCheckout: true })

      const props = mockShowLayoutDialog.mock.calls[0][0].props
      expect(props.initialPlanMode).toBe('personal')
      expect(props).not.toHaveProperty('onChooseTeam')
    })

    it('routes an existing per-member (legacy) team subscriber to the old team table', async () => {
      useBillingRouting().type = computed(() => 'workspace')
      useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
      useBillingRouting().shouldUseUnifiedPricing = computed(() => true)
      Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: false })
      mockIsLegacyTeamPlan.value = true
      const { showPricingTable } = useSubscriptionDialog()

      await showPricingTable({ resumingCheckout: true })

      expect(mockShowLayoutDialog).toHaveBeenCalledTimes(1)
      const props = mockShowLayoutDialog.mock.calls[0][0].props
      expect(props).toHaveProperty('reason')
      expect(props).not.toHaveProperty('initialPlanMode')
      expect(props).not.toHaveProperty('onChooseTeam')
    })

    it('keeps the legacy workspace pricing dialog open on an outside click', async () => {
      useBillingRouting().type = computed(() => 'workspace')
      useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
      useBillingRouting().shouldUseUnifiedPricing = computed(() => true)
      Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: false })
      mockIsLegacyTeamPlan.value = true
      const { showPricingTable } = useSubscriptionDialog()

      await showPricingTable({ resumingCheckout: true })

      const { dialogComponentProps } = mockShowLayoutDialog.mock.calls[0][0]
      expect(dialogComponentProps.dismissOnPointerDownOutside).toBe(false)
    })

    it('defaults an unsubscribed team workspace to the team tab', async () => {
      useBillingRouting().type = computed(() => 'workspace')
      useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
      useBillingRouting().shouldUseUnifiedPricing = computed(() => true)
      Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: false })
      mockIsLegacyTeamPlan.value = false
      const { showPricingTable } = useSubscriptionDialog()

      await showPricingTable({ resumingCheckout: true })

      const props = mockShowLayoutDialog.mock.calls[0][0].props
      expect(props.initialPlanMode).toBe('team')
    })

    it('shows the read-only member dialog in a personal workspace', async () => {
      useBillingRouting().type = computed(() => 'workspace')
      useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
      useBillingRouting().shouldUseUnifiedPricing = computed(() => true)
      Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: true })
      useBillingUI().permissions.value.canManageSubscription =
        receiveServerFact('can_manage_subscription', false)
      const { showPricingTable } = useSubscriptionDialog()

      await showPricingTable({ reason: 'subscribe_to_run' })

      expect(mockShowLayoutDialog).toHaveBeenCalledTimes(1)
      const props = mockShowLayoutDialog.mock.calls[0][0].props
      expect(props).toHaveProperty('onClose')
      expect(props).not.toHaveProperty('reason')
      expect(props).not.toHaveProperty('initialPlanMode')
    })

    it('tracks modal_opened with the caller reason and current tier', async () => {
      mockTier.value = 'STANDARD'
      const { showPricingTable } = useSubscriptionDialog()

      await showPricingTable({ reason: 'upgrade_to_add_credits' })

      expect(useTelemetry()?.trackSubscription).toHaveBeenCalledWith(
        'modal_opened',
        {
          current_tier: 'standard',
          reason: 'upgrade_to_add_credits',
        },
      )
    })

    it('reports the refusal type on modal_opened', async () => {
      await useSubscriptionDialog().showPricingTable({
        reason: 'subscription_required',
        refusalType: 'CLOUD_SUBSCRIPTION_REQUIRED',
      })

      expect(useTelemetry()?.trackSubscription).toHaveBeenCalledWith(
        'modal_opened',
        expect.objectContaining({
          refusal_type: 'CLOUD_SUBSCRIPTION_REQUIRED',
        }),
      )
    })

    it('withholds modal_opened and paywall_shown when the dialog never opens', async () => {
      mockShowLayoutDialog.mockImplementation(() => {
        throw new Error('pricing chunk unavailable')
      })
      const { showPricingTable } = useSubscriptionDialog()

      await expect(
        showPricingTable({ reason: 'upgrade_to_add_credits' }),
      ).resolves.toBe(false)

      expect(useTelemetry()?.trackSubscription).not.toHaveBeenCalled()
      expect(useTelemetry()?.trackBillingEvent).not.toHaveBeenCalled()
    })

    it('tracks modal_opened on the workspace (unified) path too', async () => {
      useBillingRouting().type = computed(() => 'workspace')
      useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
      useBillingRouting().shouldUseUnifiedPricing = computed(() => true)
      const { showPricingTable } = useSubscriptionDialog()

      await showPricingTable({ reason: 'subscribe_to_run' })

      expect(useTelemetry()?.trackSubscription).toHaveBeenCalledWith(
        'modal_opened',
        expect.objectContaining({ reason: 'subscribe_to_run' }),
      )
    })

    it('splits a subscribe-to-run modal_opened by the selected workspace', async () => {
      Object.assign(useTeamWorkspaceStore(), {
        activeWorkspace: {
          id: 'owner-personal-team-plan',
          type: 'personal',
          role: 'member',
          subscription_tier: 'TEAM',
        },
      })
      const { showPricingTable } = useSubscriptionDialog()

      await showPricingTable({ reason: 'subscribe_to_run' })

      expect(useTelemetry()?.trackSubscription).toHaveBeenCalledWith(
        'modal_opened',
        expect.objectContaining({
          reason: 'subscribe_to_run',
          workspace_id: 'owner-personal-team-plan',
          workspace_type: 'personal',
          workspace_role: 'member',
          workspace_tier: 'TEAM',
          auth_rail: 'token',
        }),
      )
    })

    it('does not track modal_opened for the inactive member dialog', async () => {
      useBillingRouting().type = computed(() => 'workspace')
      useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
      useBillingRouting().shouldUseUnifiedPricing = computed(() => true)
      Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: false })
      useBillingUI().permissions.value.canManageSubscription =
        receiveServerFact('can_manage_subscription', false)
      const { showPricingTable } = useSubscriptionDialog()

      await showPricingTable({ reason: 'subscribe_to_run' })

      expect(mockShowLayoutDialog).toHaveBeenCalledTimes(1)
      expect(useTelemetry()?.trackSubscription).not.toHaveBeenCalled()
    })

    it('shows the read-only member dialog for out-of-credits too, not the pricing table', async () => {
      useBillingRouting().type = computed(() => 'workspace')
      useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
      useBillingRouting().shouldUseUnifiedPricing = computed(() => true)
      Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: false })
      useBillingUI().permissions.value.canManageSubscription =
        receiveServerFact('can_manage_subscription', false)
      const { showPricingTable } = useSubscriptionDialog()

      await showPricingTable({ reason: 'out_of_credits' })

      expect(mockShowLayoutDialog).toHaveBeenCalledTimes(1)
      const props = mockShowLayoutDialog.mock.calls[0][0].props
      expect(props).toHaveProperty('onClose')
      expect(props).not.toHaveProperty('reason')
      expect(props).not.toHaveProperty('initialPlanMode')
    })

    it('does not track on non-cloud', async () => {
      mockIsCloud.value = false
      const { showPricingTable } = useSubscriptionDialog()

      await showPricingTable({ reason: 'subscribe_to_run' })

      expect(useTelemetry()?.trackSubscription).not.toHaveBeenCalled()
    })

    describe('payment intent source', () => {
      function contentProps() {
        return mockShowLayoutDialog.mock.calls[0][0].props
      }

      function useUnifiedWorkspaceRouting() {
        useBillingRouting().type = computed(() => 'workspace')
        useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
        useBillingRouting().shouldUseUnifiedPricing = computed(() => true)
      }

      it('carries a surface that differs from the copy reason to the unified table', async () => {
        useUnifiedWorkspaceRouting()
        const { showPricingTable } = useSubscriptionDialog()

        await showPricingTable({
          reason: 'out_of_credits',
          paymentIntentSource: 'agent_paywall',
        })

        expect(contentProps()).toMatchObject({
          reason: 'out_of_credits',
          paymentIntentSource: 'agent_paywall',
        })
      })

      it('carries locked credits to the unified table', async () => {
        useUnifiedWorkspaceRouting()

        await useSubscriptionDialog().showPricingTable({ creditsLocked: true })

        expect(contentProps()).toMatchObject({ creditsLocked: true })
      })

      it('carries it to the legacy team table', async () => {
        useUnifiedWorkspaceRouting()
        mockIsLegacyTeamPlan.value = true
        const { showPricingTable } = useSubscriptionDialog()

        await showPricingTable({
          reason: 'out_of_credits',
          paymentIntentSource: 'agent_paywall',
        })

        expect(contentProps()).toMatchObject({
          reason: 'out_of_credits',
          paymentIntentSource: 'agent_paywall',
        })
      })

      it('carries it to the pricing table', async () => {
        const { showPricingTable } = useSubscriptionDialog()

        await showPricingTable({
          reason: 'out_of_credits',
          paymentIntentSource: 'agent_paywall',
        })

        expect(contentProps()).toMatchObject({
          reason: 'out_of_credits',
          paymentIntentSource: 'agent_paywall',
        })
      })

      it('defaults to the reason so callers that name no surface are unchanged', async () => {
        useUnifiedWorkspaceRouting()
        const { showPricingTable } = useSubscriptionDialog()

        await showPricingTable({ reason: 'settings_billing_panel' })

        expect(contentProps()).toMatchObject({
          reason: 'settings_billing_panel',
          paymentIntentSource: 'settings_billing_panel',
        })
      })
    })
  })

  describe('show', () => {
    it('sends a free-tier personal user straight to the pricing table', async () => {
      mockIsFreeTier.value = true
      Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: true })
      const { show } = useSubscriptionDialog()

      await show()

      expect(mockShowLayoutDialog).toHaveBeenCalledWith(
        expect.objectContaining({ key: 'subscription-required' }),
      )
    })

    it('checks workspace member permission before the personal free-tier path', async () => {
      useBillingRouting().type = computed(() => 'workspace')
      useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
      useBillingRouting().shouldUseUnifiedPricing = computed(() => true)
      mockIsFreeTier.value = true
      Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: true })
      useBillingUI().permissions.value.canManageSubscription =
        receiveServerFact('can_manage_subscription', false)
      const { show } = useSubscriptionDialog()

      await show()

      expect(mockShowLayoutDialog).toHaveBeenCalledWith(
        expect.objectContaining({ key: 'subscription-required' }),
      )
      expect(useTelemetry()?.trackSubscription).not.toHaveBeenCalled()
    })

    it('falls back to the pricing table for a non-free-tier user', async () => {
      mockIsFreeTier.value = false
      const { show } = useSubscriptionDialog()

      await show()

      expect(mockShowLayoutDialog).toHaveBeenCalledWith(
        expect.objectContaining({ key: 'subscription-required' }),
      )
    })

    it('falls back to the pricing table for a free-tier team workspace', async () => {
      mockIsFreeTier.value = true
      Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: false })
      const { show } = useSubscriptionDialog()

      await show()

      expect(mockShowLayoutDialog).toHaveBeenCalledWith(
        expect.objectContaining({ key: 'subscription-required' }),
      )
    })

    it('tracks modal_opened with the reason for the free-tier dialog', async () => {
      mockIsFreeTier.value = true
      Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: true })
      const { show } = useSubscriptionDialog()

      await show({ reason: 'out_of_credits' })

      expect(useTelemetry()?.trackSubscription).toHaveBeenCalledTimes(1)
      expect(useTelemetry()?.trackSubscription).toHaveBeenCalledWith(
        'modal_opened',
        expect.objectContaining({ reason: 'out_of_credits' }),
      )
    })
  })

  describe('paywall impressions reported to Datadog', () => {
    beforeEach(() => {
      const registry = new TelemetryRegistry()
      registry.registerProvider(new DatadogRumTelemetryProvider())
      vi.mocked(useTelemetry).mockReturnValue(registry)
    })

    function useUnifiedWorkspacePricing() {
      useBillingRouting().type = computed(() => 'workspace')
      useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
      useBillingRouting().shouldUseUnifiedPricing = computed(() => true)
    }

    it.for<{
      name: string
      arrange: () => void
      reason: PaymentIntentSource
      tier: SubscriptionInfo['tier']
      reported: { payment_intent_source: string; current_tier?: string }
    }>([
      {
        name: 'the personal pricing table',
        arrange: () => {},
        reason: 'upgrade_to_add_credits',
        tier: 'STANDARD',
        reported: {
          payment_intent_source: 'upgrade_to_add_credits',
          current_tier: 'standard',
        },
      },
      {
        name: 'the unified workspace pricing table',
        arrange: useUnifiedWorkspacePricing,
        reason: 'subscribe_to_run',
        tier: 'FREE',
        reported: {
          payment_intent_source: 'subscribe_to_run',
          current_tier: 'free',
        },
      },
      {
        name: 'the read-only dialog a member without subscription rights sees',
        arrange: () => {
          useUnifiedWorkspacePricing()
          Object.assign(useTeamWorkspaceStore(), {
            isInPersonalWorkspace: false,
          })
          useBillingUI().permissions.value.canManageSubscription =
            receiveServerFact('can_manage_subscription', false)
        },
        reason: 'out_of_credits',
        tier: 'CREATOR',
        reported: {
          payment_intent_source: 'out_of_credits',
          current_tier: 'creator',
        },
      },
    ])('reports the impression of $name once', async (row) => {
      row.arrange()
      mockTier.value = row.tier
      const { showPricingTable } = useSubscriptionDialog()

      await showPricingTable({ reason: row.reason })

      expect(mockRumAddAction).toHaveBeenCalledExactlyOnceWith(
        'billing.entry.paywall_shown',
        {
          operation: 'entry',
          stage: 'paywall_shown',
          outcome: 'pending',
          billing_surface: 'cloud_app',
          ...row.reported,
        },
      )
    })

    it.for<{
      tier: SubscriptionInfo['tier']
      reported: { current_tier?: string }
    }>([
      { tier: 'FOUNDERS_EDITION', reported: { current_tier: 'founder' } },
      { tier: 'TEAM', reported: { current_tier: 'team' } },
      { tier: 'ENTERPRISE', reported: {} },
      { tier: null, reported: {} },
    ])('reports the plan $tier as $reported', async ({ tier, reported }) => {
      mockTier.value = tier
      const { showPricingTable } = useSubscriptionDialog()

      await showPricingTable()

      expect(mockRumAddAction).toHaveBeenCalledExactlyOnceWith(
        'billing.entry.paywall_shown',
        {
          operation: 'entry',
          stage: 'paywall_shown',
          outcome: 'pending',
          billing_surface: 'cloud_app',
          ...reported,
        },
      )
    })

    it('keeps reporting the paywall to the providers that already receive it', async () => {
      const legacyProvider = { trackSubscription: vi.fn() }
      const registry = new TelemetryRegistry()
      registry.registerProvider(new DatadogRumTelemetryProvider())
      registry.registerProvider(legacyProvider)
      vi.mocked(useTelemetry).mockReturnValue(registry)
      const { showPricingTable } = useSubscriptionDialog()

      await showPricingTable({ reason: 'out_of_credits' })

      expect(legacyProvider.trackSubscription).toHaveBeenCalledExactlyOnceWith(
        'modal_opened',
        { current_tier: 'free', reason: 'out_of_credits' },
      )
    })

    it('reports nothing off the cloud', async () => {
      mockIsCloud.value = false
      const { showPricingTable } = useSubscriptionDialog()

      await showPricingTable({ reason: 'subscribe_to_run' })

      expect(mockRumAddAction).not.toHaveBeenCalled()
    })
  })

  describe('resumePendingPricingFlow', () => {
    it('does nothing when no resume intent is stored', async () => {
      const { resumePendingPricingFlow } = useSubscriptionDialog()

      await resumePendingPricingFlow()

      expect(mockShowLayoutDialog).not.toHaveBeenCalled()
    })

    it.for([{ popupsAllowed: false }, { popupsAllowed: true }])(
      'reopens the attempted checkout in the table, not the Plans page (popups allowed: $popupsAllowed)',
      async ({ popupsAllowed }) => {
        vi.mocked(openBillingUrl).mockReturnValue(popupsAllowed)
        useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
        mockStartOperation.mockResolvedValueOnce({ status: 'failed' })
        savePendingSubscriptionCheckout({
          operationId: 'op-alipay',
          workspaceId: 'workspace-1',
          ownerUid: 'user-1',
          selection: {
            planMode: 'personal',
            tierKey: 'creator',
            billingCycle: 'monthly',
          },
          attemptedAt: Date.now(),
        })

        await useSubscriptionDialog().resumePendingPricingFlow()

        expect(openBillingUrl).not.toHaveBeenCalled()
        expect(mockShowLayoutDialog).toHaveBeenCalledOnce()
      },
    )

    describe('with the new billing UX on', () => {
      function resumeFailedCheckout() {
        vi.mocked(useFeatureFlags().flags).billingNewUxEnabled = true
        useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
        mockStartOperation.mockResolvedValueOnce({ status: 'failed' })
        savePendingSubscriptionCheckout({
          operationId: 'op-alipay',
          workspaceId: 'workspace-1',
          ownerUid: 'user-1',
          selection: {
            planMode: 'personal',
            tierKey: 'creator',
            billingCycle: 'monthly',
          },
          attemptedAt: Date.now(),
        })
        return useSubscriptionDialog().resumePendingPricingFlow()
      }

      it('sends a failed checkout to the Plans page instead of the pricing table', async () => {
        vi.mocked(openBillingUrl).mockReturnValue(true)

        await resumeFailedCheckout()

        const [url] = vi.mocked(openBillingUrl).mock.calls[0]
        expect(new URL(url).pathname).toBe('/profile/billing/plans')
        expect(mockShowLayoutDialog).not.toHaveBeenCalled()
      })

      it('says the checkout did not finish when the Plans tab is blocked', async () => {
        vi.mocked(openBillingUrl).mockReturnValue(false)

        await resumeFailedCheckout()

        expect(mockShowLayoutDialog).toHaveBeenCalledOnce()
        expect(shownDialogProps()).toMatchObject({
          title: "Your checkout didn't finish",
          body: 'Open the Plans page to try again. Your browser blocked it from opening on its own.',
          linkLabel: 'Open Plans page',
        })
      })
    })

    it('reconciles a failed redirect and reopens the attempted checkout', async () => {
      useBillingRouting().type = computed(() => 'workspace')
      useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
      useBillingRouting().shouldUseUnifiedPricing = computed(() => true)
      mockStartOperation.mockResolvedValueOnce({ status: 'failed' })
      savePendingSubscriptionCheckout({
        operationId: 'op-alipay',
        workspaceId: 'workspace-1',
        ownerUid: 'user-1',
        selection: {
          planMode: 'personal',
          tierKey: 'creator',
          billingCycle: 'monthly',
        },
        attemptedAt: Date.now(),
      })

      const { resumePendingPricingFlow } = useSubscriptionDialog()
      await resumePendingPricingFlow()

      expect(mockStartOperation).toHaveBeenCalledWith(
        'op-alipay',
        'subscription',
        {
          tier: 'creator',
          cycle: 'monthly',
          attemptStartedAt: expect.any(Number),
        },
      )
      expect(mockShowLayoutDialog).toHaveBeenCalledWith(
        expect.objectContaining({
          props: expect.objectContaining({
            initialPlanMode: 'personal',
            initialCheckout: {
              planMode: 'personal',
              tierKey: 'creator',
              billingCycle: 'monthly',
            },
          }),
        }),
      )
      expect(
        sessionStorage.getItem('comfy:pending-subscription-checkout'),
      ).toBeNull()
    })

    // One behavior, two entry points: a pending checkout is adopted by
    // whichever rail owns the operation. Half-railed recovery is the ambiguity
    // FE-2484 and FE-2483 exist together to remove.
    it.for([
      { rail: 'SDK', railEnabled: true },
      { rail: 'legacy', railEnabled: false },
    ])(
      'resumes a parked checkout on the $rail rail and reopens it on failure',
      async ({ railEnabled }) => {
        const recoverPendingOperationSpy = vi.mocked(
          useBillingSdkStore().recoverPendingOperation,
        )
        vi.mocked(useFeatureFlags().flags).billingSdkRailEnabled = railEnabled
        useBillingRouting().type = computed(() => 'workspace')
        useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
        useBillingRouting().shouldUseUnifiedPricing = computed(() => true)
        mockStartOperation.mockResolvedValueOnce({ status: 'failed' })
        recoverPendingOperationSpy.mockResolvedValueOnce(
          recoveredOperation('failed'),
        )
        savePendingSubscriptionCheckout({
          operationId: 'op-parked',
          workspaceId: 'workspace-1',
          ownerUid: 'user-1',
          selection: {
            planMode: 'personal',
            tierKey: 'creator',
            billingCycle: 'monthly',
          },
          attemptedAt: Date.now(),
        })

        const { resumePendingPricingFlow } = useSubscriptionDialog()
        await resumePendingPricingFlow()

        expect(recoverPendingOperationSpy).toHaveBeenCalledTimes(
          railEnabled ? 1 : 0,
        )
        expect(mockStartOperation).toHaveBeenCalledTimes(railEnabled ? 0 : 1)
        if (railEnabled) {
          expect(recoverPendingOperationSpy).toHaveBeenCalledWith('op-parked')
        }
        // Whichever rail adopted it, the host pointer still restores the
        // tier/cycle the pricing dialog reopens on.
        expect(mockShowLayoutDialog).toHaveBeenCalledWith(
          expect.objectContaining({
            props: expect.objectContaining({
              initialCheckout: {
                planMode: 'personal',
                tierKey: 'creator',
                billingCycle: 'monthly',
              },
            }),
          }),
        )
      },
    )

    it.for([
      {
        plan: 'Standard',
        selection: {
          planMode: 'personal',
          tierKey: 'standard',
          billingCycle: 'yearly',
        },
      },
      {
        plan: 'Team',
        selection: {
          planMode: 'team',
          teamCreditStopId: 'team_700',
          billingCycle: 'yearly',
        },
      },
    ] as const)(
      'reopens a failed $plan checkout once, marked as resuming',
      async ({ selection }) => {
        mockStartOperation.mockResolvedValue({ status: 'failed' })
        savePendingSubscriptionCheckout({
          operationId: 'op-failed',
          workspaceId: 'workspace-1',
          ownerUid: 'user-1',
          selection,
          attemptedAt: Date.now(),
        })

        await useSubscriptionDialog().resumePendingPricingFlow()
        await useSubscriptionDialog().resumePendingPricingFlow()

        expect(mockShowLayoutDialog).toHaveBeenCalledOnce()
        expect(shownDialogProps()).toMatchObject({
          initialPlanMode: selection.planMode,
          resumingCheckout: true,
        })
      },
    )

    it('drops a stale pointer the SDK rail finds nothing to adopt for', async () => {
      const recoverPendingOperationSpy = vi.mocked(
        useBillingSdkStore().recoverPendingOperation,
      )
      vi.mocked(useFeatureFlags().flags).billingSdkRailEnabled = true
      recoverPendingOperationSpy.mockResolvedValueOnce(undefined)
      savePendingSubscriptionCheckout({
        operationId: 'op-stale',
        workspaceId: 'workspace-1',
        ownerUid: 'user-1',
        selection: {
          planMode: 'personal',
          tierKey: 'creator',
          billingCycle: 'monthly',
        },
        attemptedAt: Date.now(),
      })

      const { resumePendingPricingFlow } = useSubscriptionDialog()
      await resumePendingPricingFlow()

      expect(
        sessionStorage.getItem('comfy:pending-subscription-checkout'),
      ).toBeNull()
      expect(mockShowLayoutDialog).not.toHaveBeenCalled()
    })

    it('completes a succeeded redirect silently', async () => {
      useBillingRouting().type = computed(() => 'workspace')
      useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
      useBillingRouting().shouldUseUnifiedPricing = computed(() => true)
      savePendingSubscriptionCheckout({
        operationId: 'op-succeeded',
        workspaceId: 'workspace-1',
        ownerUid: 'user-1',
        selection: {
          planMode: 'personal',
          tierKey: 'creator',
          billingCycle: 'monthly',
        },
        attemptedAt: Date.now(),
      })

      const { resumePendingPricingFlow } = useSubscriptionDialog()
      await resumePendingPricingFlow()

      expect(mockStartOperation).toHaveBeenCalledOnce()
      expect(mockShowLayoutDialog).not.toHaveBeenCalled()
      expect(
        sessionStorage.getItem('comfy:pending-subscription-checkout'),
      ).toBeNull()
    })

    it('does not reopen checkout when reconciliation times out', async () => {
      useBillingRouting().type = computed(() => 'workspace')
      useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
      useBillingRouting().shouldUseUnifiedPricing = computed(() => true)
      mockStartOperation.mockResolvedValueOnce({ status: 'timeout' })
      savePendingSubscriptionCheckout({
        operationId: 'op-timeout',
        workspaceId: 'workspace-1',
        ownerUid: 'user-1',
        selection: {
          planMode: 'personal',
          tierKey: 'creator',
          billingCycle: 'monthly',
        },
        attemptedAt: Date.now(),
      })

      const { resumePendingPricingFlow } = useSubscriptionDialog()
      await resumePendingPricingFlow()

      expect(mockShowLayoutDialog).not.toHaveBeenCalled()
      // A poll giving up says nothing about the server-side operation, which
      // can stay pending for hours awaiting bank authentication.
      expect(getPendingSubscriptionCheckout()?.operationId).toBe('op-timeout')
    })

    it('keeps the pointer for an unfinished operation across repeated resumes', async () => {
      useBillingRouting().type = computed(() => 'workspace')
      useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
      useBillingRouting().shouldUseUnifiedPricing = computed(() => true)
      mockStartOperation.mockResolvedValue({ status: 'timeout' })
      savePendingSubscriptionCheckout({
        operationId: 'op-parked',
        workspaceId: 'workspace-1',
        ownerUid: 'user-1',
        selection: {
          planMode: 'personal',
          tierKey: 'creator',
          billingCycle: 'monthly',
        },
        attemptedAt: Date.now(),
      })

      await useSubscriptionDialog().resumePendingPricingFlow()
      expect(getPendingSubscriptionCheckout()?.operationId).toBe('op-parked')

      await useSubscriptionDialog().resumePendingPricingFlow()
      expect(getPendingSubscriptionCheckout()?.operationId).toBe('op-parked')

      expect(mockStartOperation).toHaveBeenCalledTimes(2)
      expect(mockShowLayoutDialog).not.toHaveBeenCalled()
    })

    it('clears a checkout owned by another user without reconciling it', async () => {
      savePendingSubscriptionCheckout({
        operationId: 'op-other-user',
        workspaceId: 'workspace-1',
        ownerUid: 'user-2',
        selection: {
          planMode: 'personal',
          tierKey: 'standard',
          billingCycle: 'yearly',
        },
        attemptedAt: Date.now(),
      })

      const { resumePendingPricingFlow } = useSubscriptionDialog()
      await resumePendingPricingFlow()

      expect(mockStartOperation).not.toHaveBeenCalled()
      expect(mockShowLayoutDialog).not.toHaveBeenCalled()
      expect(
        sessionStorage.getItem('comfy:pending-subscription-checkout'),
      ).toBeNull()
    })

    it('clears a checkout for another workspace without reconciling it', async () => {
      savePendingSubscriptionCheckout({
        operationId: 'op-other-workspace',
        workspaceId: 'workspace-2',
        ownerUid: 'user-1',
        selection: {
          planMode: 'personal',
          tierKey: 'standard',
          billingCycle: 'yearly',
        },
        attemptedAt: Date.now(),
      })

      const { resumePendingPricingFlow } = useSubscriptionDialog()
      await resumePendingPricingFlow()

      expect(mockStartOperation).not.toHaveBeenCalled()
      expect(mockShowLayoutDialog).not.toHaveBeenCalled()
      expect(
        sessionStorage.getItem('comfy:pending-subscription-checkout'),
      ).toBeNull()
    })

    it('restores a Team plan change from fresh catalog and subscription state', async () => {
      useBillingRouting().type = computed(() => 'workspace')
      useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
      useBillingRouting().shouldUseUnifiedPricing = computed(() => true)
      mockStartOperation.mockResolvedValueOnce({ status: 'failed' })
      vi.mocked(useBillingContext().fetchPlans).mockImplementationOnce(
        async () => {
          mockTeamCreditStops.value = {
            default_stop_index: 0,
            stops: [
              {
                id: 'team_700',
                credits: 147_700,
                monthly: {
                  action: 'subscribe',
                  list_price_cents: 70_000,
                  price_cents: 66_500,
                  period_charge_cents: 66_500,
                },
                yearly: {
                  action: 'subscribe',
                  list_price_cents: 70_000,
                  price_cents: 63_000,
                  period_charge_cents: 756_000,
                },
              },
            ],
          }
        },
      )
      vi.mocked(useBillingContext().fetchStatus).mockImplementationOnce(
        async () => {
          mockCurrentTeamCreditStop.value = {
            id: 'team_400',
            stop_usd: 400,
            credits_monthly: 84_400,
          }
          mockSubscription.value = { duration: 'MONTHLY' }
          mockSubscriptionStatus.value = 'active'
        },
      )
      savePendingSubscriptionCheckout({
        operationId: 'op-team-change',
        workspaceId: 'workspace-1',
        ownerUid: 'user-1',
        selection: {
          planMode: 'team',
          teamCreditStopId: 'team_700',
          billingCycle: 'yearly',
        },
        attemptedAt: Date.now(),
      })

      const { resumePendingPricingFlow } = useSubscriptionDialog()
      await resumePendingPricingFlow()

      expect(mockShowLayoutDialog).toHaveBeenCalledWith(
        expect.objectContaining({
          props: expect.objectContaining({
            initialCheckout: {
              planMode: 'team',
              stop: {
                id: 'team_700',
                credits: 147_700,
                usd: 700,
                discountedUsd: 630,
                periodChargeUsd: { monthly: 665, yearly: 7560 },
              },
              billingCycle: 'yearly',
              isChange: true,
            },
          }),
        }),
      )
    })

    it('falls back to Team pricing when the stop catalog is unavailable', async () => {
      useBillingRouting().type = computed(() => 'workspace')
      useBillingRouting().shouldUseWorkspaceBilling = computed(() => true)
      useBillingRouting().shouldUseUnifiedPricing = computed(() => true)
      mockStartOperation.mockResolvedValueOnce({ status: 'failed' })
      savePendingSubscriptionCheckout({
        operationId: 'op-team-catalog-failure',
        workspaceId: 'workspace-1',
        ownerUid: 'user-1',
        selection: {
          planMode: 'team',
          teamCreditStopId: 'team_700',
          billingCycle: 'yearly',
        },
        attemptedAt: Date.now(),
      })

      const { resumePendingPricingFlow } = useSubscriptionDialog()
      await resumePendingPricingFlow()

      expect(mockShowLayoutDialog).toHaveBeenCalledWith(
        expect.objectContaining({
          props: expect.objectContaining({ initialPlanMode: 'team' }),
        }),
      )
      const props = mockShowLayoutDialog.mock.calls[0][0].props
      expect(props.initialCheckout).toBeUndefined()
    })
  })
})
vi.mock(import('firebase/auth'))
