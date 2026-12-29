import { selectBillingBanners } from '@comfyorg/account-ui/billing'
import type {
  AutoTopUpMemberView,
  BillingBannerKind,
  BillingBannerView,
} from '@comfyorg/account-ui/billing'
import type {
  BillingTopUpDenial,
  Plan,
  RenewalInvoice,
} from '@comfyorg/billing-core'
import type {
  BillingCapabilitiesResponse,
  HostedTopupCheckout,
  SubscriptionPaymentRecovery,
  SubscriptionState,
} from '@comfyorg/ingest-types'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { computed, effectScope, nextTick, reactive, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { i18n } from '@/i18n'
import enMessages from '@/locales/en/main.json'
import BillingTab from '@/platform/account/components/dialogs/settings/BillingTab.vue'
import { activateBillingScope } from '@/platform/billing/__tests__/activateBillingScope'
import { billingApi } from '@/platform/billing/api/billingApi'
import { onBillingRefresh } from '@/platform/billing/billingRefresh'
import {
  servedBillingNoticeAudience,
  servedEndingNoticeStartsAt,
} from '@/platform/billing/composables/__mocks__/servedBillingNotices'
import type {
  BalanceInfo,
  SubscriptionInfo,
} from '@/platform/billing/composables/types'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useBillingDialogs } from '@/platform/billing/composables/useBillingDialogs'
import { usePausedBanner } from '@/platform/billing/composables/usePausedBanner'
import { useSubscriptionPaymentRecovery } from '@/platform/billing/composables/useSubscriptionPaymentRecovery'
import { useSubscriptionPaywall } from '@/platform/billing/composables/useSubscriptionPaywall'
import { openPlatformBillingHandoff } from '@/platform/billing/localBillingHandoff'
import { setLocalBillingWebEnabled } from '@/platform/billing/localBillingWebEnabled'
import { useBillingSdkStore } from '@/platform/billing/sdk/billingSdkStore'
import { useMessageSupport } from '@/platform/billing/subscription/composables/useSubscriptionActions'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { receiveServerFact } from '@/platform/serverFacts/serverFact'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

const distribution = vi.hoisted(() => ({ isCloud: false }))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return distribution.isCloud
  },
  isDesktop: false,
}))
vi.mock(import('firebase/auth'), { spy: true })
vi.mock(import('@/platform/billing/composables/usePausedBanner'), {
  spy: true,
})
vi.mock(import('@/platform/billing/composables/useBillingContext'))
vi.mock(import('@/platform/billing/composables/useBillingDialogs'))
vi.mock(import('@/platform/billing/composables/useSubscriptionPaywall'))
vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))
vi.mock(import('@/platform/billing/composables/useBillingUI'))
vi.mock(import('@/platform/billing/api/billingApi'))
vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/platform/billing/localBillingHandoff'))
vi.mock(
  import('@/platform/billing/subscription/composables/useSubscriptionActions'),
)
vi.mock<unknown>(import('@/platform/workspace/utils/platformLink'), () => ({
  platformLink: (path: string, correlationId?: string) =>
    `https://platform.test${path}?workspace=ws_1&correlation_id=${correlationId}`,
}))

const activeSubscription: SubscriptionInfo = {
  isActive: true,
  tier: 'PRO',
  duration: 'MONTHLY',
  planSlug: 'pro-monthly',
  scheduledChange: null,
  renewalDate: '2026-11-15T00:00:00Z',
  endDate: null,
  isCancelled: false,
  hasFunds: true,
  agentHasFunds: true,
}

interface Scenario {
  subscription?: SubscriptionInfo | null
  subscriptionStatus?: 'active' | 'canceled' | 'ended' | null
  subscriptionState?: SubscriptionState | null
  planKind?: NonNullable<BillingCapabilitiesResponse['plan_kind']> | null
  isInitialized?: boolean
  error?: string | null
  canManageSubscription?: boolean
  canManageBilling?: boolean
  canSubscribeSelfServe?: boolean
  canOpenPlans?: boolean
  canRevertScheduledChange?: boolean
  canReactivate?: boolean
  resubscribe?: () => Promise<void>
  capabilitiesReady?: boolean
  capabilitiesResolved?: boolean
  balance?: BalanceInfo | null
  autoTopUpEnabled?: boolean
  canManageAutoTopUp?: boolean
  canViewAutoTopUp?: boolean
  canViewAutoTopUpMemberNotice?: boolean
  canViewProjectsOwnerNotice?: boolean
  autoTopUpMemberView?: AutoTopUpMemberView
  canTopUp?: boolean
  canViewWorkspaceUsage?: boolean
  topUpDenial?: BillingTopUpDenial
  isPaused?: boolean
  billingStatus?: 'paid' | 'paused'
  renewalInvoice?: RenewalInvoice | null
  hasParkedBillingOperation?: boolean
  renewalDate?: string | null
  nextCreditRefillAt?: string | null
  freeRuns?: { available: number; max: number }
  statusPaymentRecovery?: SubscriptionPaymentRecovery | null
}

function correlationIdOf(link: HTMLElement) {
  return new URL(link.getAttribute('href') ?? '').searchParams.get(
    'correlation_id',
  )
}

const handleMessageSupport = vi.fn(async () => {})

function arrange(scenario: Scenario = {}) {
  activateBillingScope('actor-a', 'workspace-a')
  vi.mocked(useMessageSupport).mockReturnValue({
    isLoadingSupport: ref(false),
    handleMessageSupport,
  })
  const initialize = vi.fn(async () => {})
  const refresh = vi.fn(async () => {})
  const fetchStatus = vi.fn(async () => {})
  const resubscribe = vi.fn(scenario.resubscribe ?? (async () => {}))
  const manageSubscription = vi.fn(async () => ({ ok: true as const }))
  vi.mocked(usePausedBanner).mockReturnValue({
    isPaused: computed(() => scenario.isPaused ?? false),
  })

  vi.mocked(useBillingContext).mockReturnValue(
    fromPartial({
      isInitialized: ref(scenario.isInitialized ?? true),
      isLoading: ref(false),
      error: ref(scenario.error ?? null),
      subscription: computed(() =>
        scenario.subscription === undefined
          ? activeSubscription
          : scenario.subscription,
      ),
      subscriptionStatus: computed(() =>
        scenario.subscriptionStatus === undefined
          ? 'active'
          : scenario.subscriptionStatus,
      ),
      subscriptionState: computed(() => scenario.subscriptionState ?? null),
      billingStatus: computed(() => scenario.billingStatus ?? 'paid'),
      canAccessSubscriptionFeatures: computed(() => true),
      manageSubscription,
      isTeamPlan: computed(() => false),
      plans: computed(() => [
        fromPartial<Plan>({ slug: 'creator-yearly', tier: 'CREATOR' }),
        fromPartial<Plan>({
          slug: 'standard-monthly',
          tier: 'STANDARD',
          duration: 'MONTHLY',
        }),
      ]),
      balance: computed(() => scenario.balance ?? null),
      renewalDate: computed(() => scenario.renewalDate ?? null),
      renewalInvoice: computed(() => scenario.renewalInvoice ?? null),
      currentTeamCreditStop: computed(() => null),
      periodCreditGrant: computed(() => null),
      nextCreditRefillAt: computed(() => scenario.nextCreditRefillAt ?? null),
      subscriptionPaymentRecovery: computed(() => null),
      statusPaymentRecovery: computed(
        () => scenario.statusPaymentRecovery ?? null,
      ),
      initialize,
      fetchStatus,
      resubscribe,
    }),
  )
  function servedNoticePlan() {
    return {
      isTeamPlan: false,
      ...(scenario.subscription === undefined
        ? activeSubscription
        : scenario.subscription),
    }
  }
  vi.mocked(useBillingCapabilities).mockReturnValue(
    fromPartial({
      canSubscribeSelfServe: computed(
        () => scenario.canSubscribeSelfServe ?? true,
      ),
      canOpenPlans: computed(() =>
        receiveServerFact('can_open_plans', scenario.canOpenPlans ?? true),
      ),
      planKind: computed(() =>
        receiveServerFact('plan_kind', scenario.planKind ?? null),
      ),
      canRevertScheduledChange: computed(
        () => scenario.canRevertScheduledChange ?? false,
      ),
      canReactivate: computed(() => scenario.canReactivate ?? false),
      canManageSubscription: computed(() =>
        receiveServerFact(
          'can_manage_subscription',
          scenario.canManageSubscription ?? true,
        ),
      ),
      canManageBilling: computed(() =>
        receiveServerFact(
          'can_manage_billing',
          scenario.canManageBilling ?? true,
        ),
      ),
      paymentRecoveryAvailable: computed(() =>
        receiveServerFact('payment_recovery_available', false),
      ),
      hasParkedBillingOperation: computed(() =>
        receiveServerFact(
          'has_parked_billing_operation',
          scenario.hasParkedBillingOperation ?? false,
        ),
      ),
      runDeniedPaymentPastDue: computed(() =>
        receiveServerFact('denied_reasons.can_run_workflows', false),
      ),
      billingNoticeAudience: computed(() =>
        receiveServerFact(
          'billing_notice_audience',
          servedBillingNoticeAudience(servedNoticePlan()),
        ),
      ),
      endingNoticeStartsAt: computed(() =>
        receiveServerFact(
          'ending_notice_starts_at',
          servedEndingNoticeStartsAt(servedNoticePlan()),
        ),
      ),
      canTopUp: computed(() => scenario.canTopUp ?? true),
      canViewWorkspaceUsage: computed(() =>
        receiveServerFact(
          'can_view_workspace_usage',
          scenario.canViewWorkspaceUsage ?? true,
        ),
      ),
      topUpDenial: computed(() => scenario.topUpDenial),
      canManageAutoTopUp: computed(() =>
        receiveServerFact(
          'can_manage_auto_top_up',
          scenario.canManageAutoTopUp ?? true,
        ),
      ),
      canViewAutoTopUpCard: computed(() =>
        receiveServerFact(
          'can_view_auto_top_up',
          scenario.canViewAutoTopUp ?? true,
        ),
      ),
      canViewAutoTopUpMemberNotice: computed(() =>
        receiveServerFact(
          'can_view_auto_top_up_member_notice',
          scenario.canViewAutoTopUpMemberNotice ?? false,
        ),
      ),
      canViewProjectsOwnerNotice: computed(() =>
        receiveServerFact(
          'can_view_projects_owner_notice',
          scenario.canViewProjectsOwnerNotice ?? false,
        ),
      ),
      autoTopUpEnabled: computed(() =>
        receiveServerFact(
          'auto_top_up_enabled',
          scenario.autoTopUpEnabled ?? true,
        ),
      ),
      autoTopUpSetup: computed(() => null),
      autoTopUpMemberView: computed(() =>
        receiveServerFact(
          'auto_top_up_member_view',
          scenario.autoTopUpMemberView ?? null,
        ),
      ),
      isReady: computed(() => scenario.capabilitiesReady ?? true),
      hasResolvedCapabilities: computed(
        () => scenario.capabilitiesResolved ?? true,
      ),
      initialize: vi.fn(async () => {}),
      refresh,
    }),
  )
  if (scenario.freeRuns) {
    const { available, max } = scenario.freeRuns
    useRemoteConfigStore().acceptConfig(
      {
        free_tier_balance: {
          allowance: max,
          remaining: available,
          used: max - available,
        },
      },
      false,
    )
  }

  const { unmount } = mountBillingTab()

  return {
    initialize,
    refresh,
    fetchStatus,
    resubscribe,
    manageSubscription,
    unmount,
  }
}

function mountBillingTab() {
  return render(BillingTab, {
    global: {
      plugins: [
        createI18n({
          legacy: false,
          locale: 'en',
          messages: { en: enMessages },
        }),
      ],
    },
  })
}

describe('BillingTab', () => {
  describe('Subscription paused banner', () => {
    it.for([
      {
        name: 'an owner',
        canManageBilling: true,
        body: "This workspace's subscription is paused. Update payment to resume.",
        buttons: ['Update payment'],
      },
      {
        name: 'a member',
        canManageBilling: false,
        body: "Ask your workspace owner to restore the workspace's subscription.",
        buttons: [],
      },
    ])(
      'shows $name the paused banner at the top of the tab',
      ({ canManageBilling, body, buttons }) => {
        arrange({ isPaused: true, canManageBilling })

        const banner = screen.getByTestId('billing-banner-paused')
        expect(banner).toHaveTextContent('Subscription paused')
        expect(banner).toHaveTextContent(body)
        expect(
          within(banner)
            .queryAllByRole('button')
            .map((button) => button.textContent.trim()),
        ).toEqual(buttons)
        expect(within(banner).getByRole('status')).toHaveClass(
          'rounded-xl',
          'p-3',
        )
        expect(useTelemetry()?.trackPaymentRecoveryShown).toHaveBeenCalledWith({
          surface: 'billing_tab_banner',
          workspace_id: 'workspace-a',
          can_manage_billing: canManageBilling,
          renewal_invoice_available: false,
        })
      },
    )

    it('uses md sizing for the owner action', () => {
      arrange({ isPaused: true, canManageBilling: true })

      expect(
        within(screen.getByTestId('billing-banner-paused')).getByRole(
          'button',
          { name: 'Update payment' },
        ),
      ).toHaveClass('h-8')
    })

    it('opens the billing portal from Update payment', async () => {
      const { manageSubscription } = arrange({ isPaused: true })

      await userEvent.click(
        within(screen.getByTestId('billing-banner-paused')).getByRole(
          'button',
          { name: 'Update payment' },
        ),
      )

      expect(manageSubscription).toHaveBeenCalledOnce()
      expect(
        useTelemetry()?.trackPaymentRecoveryClicked,
      ).toHaveBeenCalledExactlyOnceWith({
        surface: 'billing_tab_banner',
        workspace_id: 'workspace-a',
        action: 'update_payment',
      })
    })

    it('shows no paused banner when the workspace is not paused', () => {
      arrange()

      expect(
        screen.queryByTestId('billing-banner-paused'),
      ).not.toBeInTheDocument()
      expect(useTelemetry()?.trackPaymentRecoveryShown).not.toHaveBeenCalled()
    })

    describe('with a served renewal invoice', () => {
      const renewalInvoice: RenewalInvoice = {
        amount_due: 66500,
        currency: 'usd',
      }

      function bannerButtons() {
        return within(screen.getByTestId('billing-banner-paused'))
          .queryAllByRole('button')
          .map((button) => button.textContent.trim())
      }

      it.for([
        {
          name: 'an owner',
          canManageBilling: true,
          body: "This workspace's subscription is paused. Pay the $665.00 invoice to resume, or update your payment method.",
          buttons: ['Update payment', 'Pay invoice'],
        },
        {
          name: 'a member',
          canManageBilling: false,
          body: "Ask your workspace owner to restore the workspace's subscription.",
          buttons: [],
        },
      ])(
        'shows $name the invoice offer the paused banner allows',
        ({ canManageBilling, body, buttons }) => {
          vi.mocked(useFeatureFlags().flags).v1PaymentRecovery = true
          arrange({ isPaused: true, canManageBilling, renewalInvoice })

          expect(screen.getByTestId('billing-banner-paused')).toHaveTextContent(
            body,
          )
          expect(bannerButtons()).toEqual(buttons)
        },
      )

      it('leads with Pay invoice at the banner action size', () => {
        vi.mocked(useFeatureFlags().flags).v1PaymentRecovery = true
        arrange({ isPaused: true, renewalInvoice })

        const banner = screen.getByTestId('billing-banner-paused')
        const payInvoice = within(banner).getByRole('button', {
          name: 'Pay invoice',
        })
        expect(payInvoice).toHaveAttribute('data-variant', 'inverted')
        expect(payInvoice).toHaveClass('h-8')
        expect(
          within(banner).getByRole('button', { name: 'Update payment' }),
        ).toHaveAttribute('data-variant', 'secondary')
      })

      it('opens the billing portal from Pay invoice', async () => {
        vi.mocked(useFeatureFlags().flags).v1PaymentRecovery = true
        const { manageSubscription } = arrange({
          isPaused: true,
          renewalInvoice,
        })

        await userEvent.click(
          within(screen.getByTestId('billing-banner-paused')).getByRole(
            'button',
            { name: 'Pay invoice' },
          ),
        )

        expect(manageSubscription).toHaveBeenCalledOnce()
        expect(
          useTelemetry()?.trackPaymentRecoveryClicked,
        ).toHaveBeenCalledExactlyOnceWith({
          surface: 'billing_tab_banner',
          workspace_id: 'workspace-a',
          action: 'pay_invoice',
        })
      })

      it('keeps the single Update payment while v1_payment_recovery is off', () => {
        arrange({ isPaused: true, renewalInvoice })

        expect(screen.getByTestId('billing-banner-paused')).toHaveTextContent(
          "This workspace's subscription is paused. Update payment to resume.",
        )
        expect(bannerButtons()).toEqual(['Update payment'])
      })
    })
  })

  describe('parked payment banner', () => {
    it.for([
      { name: 'an owner', canManageBilling: true, shown: true },
      { name: 'a member', canManageBilling: false, shown: false },
    ])(
      'shows $name the parked banner: $shown',
      ({ canManageBilling, shown }) => {
        arrange({ hasParkedBillingOperation: true, canManageBilling })

        expect(screen.queryByTestId('billing-banner-parked') !== null).toBe(
          shown,
        )
      },
    )

    it('shows Contact support when a payment is parked', () => {
      arrange({ hasParkedBillingOperation: true })

      const banner = screen.getByTestId('billing-banner-parked')
      expect(banner).toHaveTextContent(
        'Something went wrong with a recent payment',
      )
      expect(banner).toHaveTextContent('Contact support so we can fix it.')
      expect(
        within(banner).getByRole('link', { name: 'Contact support' }),
      ).toHaveAttribute(
        'href',
        'https://comfy.org/contact/?utm_source=comfyui_local&utm_medium=product&utm_campaign=billing_banner',
      )
    })

    it('hides the parked banner when the fact is absent', () => {
      arrange()

      expect(
        screen.queryByTestId('billing-banner-parked'),
      ).not.toBeInTheDocument()
    })
  })

  it('shows out of credits on the local Billing tab when unified billing settings is on', () => {
    vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled = true
    arrange({
      subscription: { ...activeSubscription, hasFunds: false },
    })

    const banner = screen.getByTestId('billing-banner-credit')
    expect(banner).toHaveTextContent('Out of credits')
    expect(banner).toHaveTextContent(
      "You've used all your credits. Add more credits.",
    )
    expect(
      screen.queryByTestId('billing-banner-paused'),
    ).not.toBeInTheDocument()
    expect(banner).not.toHaveTextContent('Subscription paused')
    expect(banner).not.toHaveTextContent('plan ends')
  })

  it.for([
    { amountMicros: 0, hasFunds: false },
    { amountMicros: 500, hasFunds: true },
  ])(
    'shows free runs and hides credit warnings for a never-subscribed workspace with $amountMicros cents',
    ({ amountMicros, hasFunds }) => {
      distribution.isCloud = true
      onTestFinished(() => {
        distribution.isCloud = false
      })
      vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled = true
      vi.mocked(useFeatureFlags().flags).billingControlEnabled = true
      arrange({
        subscription: {
          ...activeSubscription,
          tier: 'FREE',
          planSlug: null,
          renewalDate: null,
          hasFunds,
        },
        subscriptionState: 'never_subscribed',
        freeRuns: { available: 5, max: 5 },
        balance: { amountMicros, currency: 'usd', lowBalance: true },
      })

      expect(screen.getByTestId('billing-plan-row')).toHaveTextContent(
        'You have 5 of 5 free runs left.',
      )
      expect(screen.getByRole('link', { name: 'Subscribe' })).toHaveAttribute(
        'data-variant',
        'inverted',
      )
      expect(screen.queryByText('Out of credits')).not.toBeInTheDocument()
      expect(screen.queryByText('Credits are low')).not.toBeInTheDocument()
    },
  )

  it('warns a subscribed Cloud workspace when its credit balance is low', () => {
    distribution.isCloud = true
    onTestFinished(() => {
      distribution.isCloud = false
    })
    vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled = true
    vi.mocked(useFeatureFlags().flags).billingControlEnabled = true
    arrange({
      balance: { amountMicros: 500, currency: 'usd', lowBalance: true },
    })

    const banner = screen.getByTestId('billing-banner-credit')
    expect(banner).toHaveTextContent('Credits are low')
    expect(banner).toHaveTextContent('1,055')
    expect(
      within(banner).getByRole('button', { name: 'Dismiss' }),
    ).toBeVisible()
    expect(
      within(banner).getByRole('button', { name: 'Add credits' }),
    ).toBeVisible()
  })

  it('hides local credit banners when unified billing settings is off', () => {
    arrange({
      subscription: { ...activeSubscription, hasFunds: false },
      balance: {
        amountMicros: 500,
        currency: 'usd',
        lowBalance: true,
      },
    })

    expect(
      screen.queryByTestId('billing-banner-credit'),
    ).not.toBeInTheDocument()
  })

  it('shows a skeleton and no plan row while billing loads', () => {
    arrange({ isInitialized: false })

    expect(screen.getByTestId('billing-plan-skeleton')).toBeInTheDocument()
    expect(
      within(screen.getByTestId('billing-plan-section')).getByRole('heading', {
        name: 'Plan',
      }),
    ).toBeInTheDocument()
    expect(screen.queryByTestId('billing-plan-row')).not.toBeInTheDocument()
  })

  it.for([
    {
      surface: 'local ComfyUI',
      isCloud: false,
      message:
        "We couldn't load your billing details. Check your connection, then try again.",
    },
    { surface: 'Cloud', isCloud: true, message: "We couldn't load your plan." },
  ])(
    'replaces the plan on $surface with one error that retries both reads',
    async ({ isCloud, message }) => {
      distribution.isCloud = isCloud
      onTestFinished(() => {
        distribution.isCloud = false
      })
      const { initialize, refresh } = arrange({ error: 'boom' })

      const alert = screen.getByRole('alert')
      expect(within(alert).getByText(message)).toBeInTheDocument()
      expect(screen.queryByTestId('billing-plan-row')).not.toBeInTheDocument()

      await userEvent.click(
        within(alert).getByRole('button', { name: 'Try again' }),
      )

      expect(initialize).toHaveBeenCalled()
      expect(refresh).toHaveBeenCalled()
    },
  )

  it.for([
    {
      surface: 'local ComfyUI',
      isCloud: false,
      line: 'Subscribe for monthly credits. You can also add credits any time.',
    },
    {
      surface: 'Cloud',
      isCloud: true,
      line: 'Subscribe to run workflows on Cloud.',
    },
  ])('words the no-plan line for $surface', ({ isCloud, line }) => {
    distribution.isCloud = isCloud
    onTestFinished(() => {
      distribution.isCloud = false
    })
    arrange({ subscription: null, subscriptionStatus: null })

    expect(screen.getByTestId('billing-plan-line').textContent.trim()).toBe(
      line,
    )
  })

  it('shows the error when capabilities settle without a snapshot', () => {
    arrange({ capabilitiesResolved: false })

    expect(screen.getByRole('alert')).toBeInTheDocument()
  })

  it('shows the error instead of loading forever when the workspace failed to load', async () => {
    const workspaceStore = useTeamWorkspaceStore()
    const reloadWorkspace = vi
      .spyOn(workspaceStore, 'initialize')
      .mockResolvedValue(undefined)
    const { initialize, refresh } = arrange({ capabilitiesReady: false })
    workspaceStore.initState = 'error'
    await nextTick()

    expect(screen.getByRole('alert')).toHaveTextContent(
      "We couldn't load your billing details. Check your connection, then try again.",
    )
    expect(
      screen.queryByTestId('billing-plan-skeleton'),
    ).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(reloadWorkspace).toHaveBeenCalled()
    expect(initialize).toHaveBeenCalled()
    expect(refresh).toHaveBeenCalled()
  })

  it('reads Activating while subscription_state is activating', () => {
    arrange({ subscriptionState: 'activating' })

    expect(screen.getByRole('heading', { name: 'Pro' })).toBeInTheDocument()
    expect(screen.getByTestId('billing-plan-line')).toHaveTextContent(
      'Activating your Pro plan…',
    )
    expect(screen.getByRole('link', { name: 'Manage' })).toBeInTheDocument()
  })

  it('heads the owner handoff card that opens billing', () => {
    arrange()

    const handoff = screen.getByTestId('billing-handoff')
    expect(
      within(handoff).getByRole('heading', {
        name: 'Payment methods, invoices, and usage',
      }),
    ).toBeInTheDocument()
    expect(
      within(handoff).getByRole('link', { name: 'Open billing' }),
    ).toContainHTML('icon-[lucide--arrow-up-right]')
  })

  it('returns to the served status when subscription_state is no longer activating', () => {
    arrange({ subscriptionState: 'active' })

    expect(screen.getByTestId('billing-plan-line')).toHaveTextContent(
      'Billed monthly. Next invoice November 15.',
    )
    expect(screen.queryByText(/Activating your/)).not.toBeInTheDocument()
  })

  it('replaces Manage with Contact sales when plan_kind is sales_managed', () => {
    arrange({ planKind: 'sales_managed', canOpenPlans: false })

    const link = screen.getByRole('link', { name: 'Contact sales' })
    expect(link).toHaveAttribute(
      'href',
      'https://comfy.org/contact/?utm_source=comfyui_local&utm_medium=product&utm_campaign=billing_plan_row',
    )
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener')
    expect(link).toHaveClass('no-underline')
    expect(
      screen.queryByRole('link', { name: 'Manage' }),
    ).not.toBeInTheDocument()
  })

  it.for([
    { subscriptionStatus: 'ended' as const, variant: 'inverted' },
    { subscriptionStatus: 'canceled' as const, variant: 'secondary' },
    { subscriptionStatus: 'active' as const, variant: 'secondary' },
  ])(
    'renders Contact sales as $variant when subscription_status is $subscriptionStatus',
    ({ subscriptionStatus, variant }) => {
      arrange({ planKind: 'sales_managed', subscriptionStatus })

      expect(
        screen.getByRole('link', { name: 'Contact sales' }),
      ).toHaveAttribute('data-variant', variant)
    },
  )

  it.for([
    {
      case: 'a served renewal date',
      renewalDate: '2027-10-28T00:00:00Z',
      line: 'Billed by contract. Renews October 28, 2027.',
    },
    {
      case: 'no renewal date',
      renewalDate: null,
      line: 'Billed by contract.',
    },
  ])(
    'shows an active sales-managed plan as Enterprise with $case',
    ({ renewalDate, line }) => {
      arrange({
        planKind: 'sales_managed',
        canOpenPlans: false,
        subscription: {
          ...activeSubscription,
          tier: 'ENTERPRISE',
          duration: 'ANNUAL',
          renewalDate,
        },
      })

      expect(
        screen.getByRole('heading', { name: 'Enterprise' }),
      ).toBeInTheDocument()
      expect(screen.getByTestId('billing-plan-line').textContent.trim()).toBe(
        line,
      )
      expect(
        screen.getByRole('link', { name: 'Contact sales' }),
      ).toHaveAttribute(
        'href',
        'https://comfy.org/contact/?utm_source=comfyui_local&utm_medium=product&utm_campaign=billing_plan_row',
      )
    },
  )

  it('picks the contract-billing row by plan_kind and keeps the served plan name on a PRO tier', () => {
    arrange({ planKind: 'sales_managed', canOpenPlans: false })

    expect(screen.getByRole('heading', { name: 'Pro' })).toBeInTheDocument()
    expect(screen.getByTestId('billing-plan-line').textContent.trim()).toBe(
      'Billed by contract. Renews November 15.',
    )
  })

  it.for([
    { name: 'Manage', scenario: {} },
    {
      name: 'Subscribe',
      scenario: { subscription: null, subscriptionStatus: null },
    },
    {
      name: 'Choose a plan',
      scenario: {
        subscription: {
          ...activeSubscription,
          isActive: false,
          endDate: '2026-09-01T00:00:00Z',
        },
        subscriptionStatus: 'ended',
      },
    },
  ] satisfies { name: string; scenario: Scenario }[])(
    'opens $name on the billing site Plans page in a new tab',
    async ({ name, scenario }) => {
      arrange(scenario)

      const link = screen.getByRole('link', { name })
      expect(link).toHaveAttribute(
        'href',
        expect.stringMatching(
          /^https:\/\/platform\.test\/profile\/billing\/plans\?workspace=ws_1&correlation_id=.+$/,
        ),
      )
      expect(link).toHaveAttribute('target', '_blank')
      expect(link).toContainHTML('icon-[lucide--arrow-up-right]')
      link.addEventListener('click', (event) => event.preventDefault())

      await userEvent.click(link)

      expect(vi.mocked(useTelemetry)()?.trackBillingEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: 'platform_handoff',
          target: 'plans',
        }),
      )
      expect(
        useSubscriptionPaywall().showSubscriptionDialog,
      ).not.toHaveBeenCalled()
    },
  )

  it('hides the plan action when the server does not grant it', () => {
    arrange({ canOpenPlans: false })

    expect(
      screen.queryByRole('link', { name: 'Manage' }),
    ).not.toBeInTheDocument()
  })

  it("keeps a member's usage link hidden once billing opens through a local handoff, which only reaches Platform billing", async () => {
    onTestFinished(() => setLocalBillingWebEnabled(false))
    arrange({
      canManageSubscription: false,
      canManageBilling: false,
      canOpenPlans: false,
    })
    expect(screen.getByRole('link', { name: 'View usage' })).toBeVisible()

    setLocalBillingWebEnabled(true)
    await nextTick()

    expect(screen.queryByTestId('billing-handoff')).toBeNull()
  })

  it('gives a member usage instead of billing and no plan action', () => {
    arrange({
      canManageSubscription: false,
      canManageBilling: false,
      canOpenPlans: false,
    })

    expect(screen.getByTestId('billing-plan-line')).toHaveTextContent(
      'Managed by the workspace owner.',
    )
    const usage = screen.getByRole('link', { name: 'View usage' })
    expect(usage).toHaveAttribute(
      'href',
      expect.stringMatching(
        /^https:\/\/platform\.test\/profile\/usage\?workspace=ws_1&correlation_id=.+$/,
      ),
    )
    expect(usage).toContainHTML('icon-[lucide--arrow-up-right]')
    expect(
      screen.queryByRole('link', { name: 'Open billing' }),
    ).not.toBeInTheDocument()
  })

  it.for([
    {
      canManageSubscription: true,
      line: 'Billed monthly. Next invoice November 15.',
    },
    {
      canManageSubscription: false,
      line: 'Billed monthly. Next invoice November 15. Managed by the workspace owner.',
    },
  ])(
    'renders the plan line from can_manage_subscription $canManageSubscription',
    ({ canManageSubscription, line }) => {
      arrange({ canManageSubscription, canManageBilling: true })

      expect(screen.getByTestId('billing-plan-line').textContent.trim()).toBe(
        line,
      )
    },
  )

  it.for([
    { canManageBilling: true, link: 'Open billing', path: '/profile/billing' },
    { canManageBilling: false, link: 'View usage', path: '/profile/usage' },
  ])(
    'hands off to $link when can_manage_billing is $canManageBilling',
    ({ canManageBilling, link, path }) => {
      arrange({ canManageSubscription: true, canManageBilling })

      expect(screen.getByRole('link', { name: link })).toHaveAttribute(
        'href',
        expect.stringContaining(`https://platform.test${path}?workspace=ws_1`),
      )
    },
  )

  it('tells an owner the rest of billing lives on the linked platform.comfy.org', () => {
    arrange({ canManageBilling: true })

    const card = screen.getByTestId('billing-handoff-card')
    expect(
      within(card).getByText(/Manage everything else about billing on/),
    ).toBeInTheDocument()
    const platformLink = within(card).getByRole('link', {
      name: 'platform.comfy.org',
    })
    expect(platformLink).toHaveClass('underline')
    expect(platformLink).toHaveAttribute(
      'href',
      expect.stringContaining('https://platform.test/profile/billing?'),
    )
  })

  it('gives a member no platform.comfy.org line or link', () => {
    arrange({ canManageBilling: false })

    const card = screen.getByTestId('billing-handoff-card')
    expect(
      within(card).queryByText(/Manage everything else about billing on/),
    ).not.toBeInTheDocument()
    expect(
      within(card).queryByRole('link', { name: 'platform.comfy.org' }),
    ).not.toBeInTheDocument()
  })

  it('links Partner Nodes pricing to the docs and messages support from the footer', async () => {
    const previousLocale = i18n.global.locale.value
    i18n.global.locale.value = 'en'
    onTestFinished(() => {
      i18n.global.locale.value = previousLocale
    })
    arrange()
    const footer = screen.getByTestId('billing-footer')

    expect(
      within(footer).getByRole('link', { name: 'Partner Nodes pricing' }),
    ).toHaveAttribute(
      'href',
      'https://docs.comfy.org/tutorials/partner-nodes/pricing?utm_source=comfyui_local&utm_medium=product&utm_campaign=billing_settings',
    )
    await userEvent.click(
      within(footer).getByRole('button', { name: 'Message support' }),
    )
    expect(handleMessageSupport).toHaveBeenCalledOnce()
  })

  it.for([
    {
      name: 'the owner handoff',
      scenario: { canManageBilling: true },
      link: 'Open billing',
      destination: { target: 'open_billing' },
    },
    {
      name: 'the member handoff',
      scenario: {
        canManageBilling: false,
        canManageSubscription: false,
        canOpenPlans: false,
      },
      link: 'View usage',
      destination: { target: 'usage' },
    },
  ] as const)(
    'reports a click on $name with the journey its link carried, then rotates it',
    async ({ scenario, link: name, destination }) => {
      arrange(scenario)
      const link = screen.getByRole('link', { name })
      const clickedId = correlationIdOf(link)
      link.addEventListener('click', (event) => event.preventDefault())

      await userEvent.click(link)

      expect(vi.mocked(useTelemetry)()?.trackBillingEvent).toHaveBeenCalledWith(
        {
          operation: 'platform_handoff',
          stage: 'opened',
          outcome: 'pending',
          correlation_id: clickedId,
          ...destination,
        },
      )
      await vi.waitFor(() => expect(correlationIdOf(link)).not.toBe(clickedId))
    },
  )

  describe('Stay on plan', () => {
    const scheduledChange: SubscriptionInfo = {
      ...activeSubscription,
      scheduledChange: {
        plan_slug: 'creator-yearly',
        effective_at: '2026-10-28T00:00:00Z',
        team_credit_stop: null,
      },
    }

    async function openStay(scenario: Scenario = {}) {
      const arranged = arrange({
        subscription: scheduledChange,
        canRevertScheduledChange: true,
        ...scenario,
      })
      await userEvent.click(screen.getByRole('button', { name: 'Stay on Pro' }))
      return arranged
    }

    it.for([
      {
        served: 'a renewal date',
        effectiveAt: '2026-10-28T00:00:00Z',
        body: "You'll stay on Pro, which renews on October 28, 2026. You can schedule a change again anytime.",
      },
      {
        served: 'no renewal date',
        effectiveAt: '',
        body: "You'll stay on Pro. You can schedule a change again anytime.",
      },
    ])(
      'confirms that the current plan stays, with no amount, when $served is served',
      async ({ effectiveAt, body }) => {
        await openStay({
          subscription: {
            ...scheduledChange,
            scheduledChange: {
              plan_slug: 'creator-yearly',
              effective_at: effectiveAt,
              team_credit_stop: null,
            },
          },
        })

        const dialog = screen.getByRole('dialog', {
          name: 'Cancel your change to Creator?',
        })
        expect(dialog).toHaveTextContent(body)
        expect(dialog).not.toHaveTextContent('$')
      },
    )

    describe('when only the billing period changes', () => {
      const yearlyToMonthly: SubscriptionInfo = {
        ...activeSubscription,
        tier: 'STANDARD',
        duration: 'ANNUAL',
        planSlug: 'standard-annual',
        scheduledChange: {
          plan_slug: 'standard-monthly',
          effective_at: '2027-11-17T00:00:00Z',
          team_credit_stop: null,
        },
      }

      it('names the period on the plan row', () => {
        arrange({ subscription: yearlyToMonthly })

        expect(
          screen.getByText(
            /Changes to Standard monthly on November 17, 2027\./,
          ),
        ).toBeInTheDocument()
      })

      it('names the period when confirming Stay', async () => {
        arrange({
          subscription: yearlyToMonthly,
          canRevertScheduledChange: true,
        })
        await userEvent.click(
          screen.getByRole('button', { name: 'Stay on Standard' }),
        )

        expect(
          screen.getByRole('dialog', {
            name: 'Cancel your change to Standard monthly?',
          }),
        ).toBeInTheDocument()
      })
    })

    it('reverts the scheduled change and rereads status when confirmed', async () => {
      const { fetchStatus, refresh } = await openStay()
      fetchStatus.mockClear()

      await userEvent.click(screen.getByRole('button', { name: 'Stay on Pro' }))

      expect(billingApi.revertScheduledChange).toHaveBeenCalledOnce()
      expect(fetchStatus).toHaveBeenCalled()
      expect(refresh).toHaveBeenCalled()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    describe('when the server accepts the revert as pending', () => {
      beforeEach(() => {
        vi.useFakeTimers({ shouldAdvanceTime: true })
        vi.mocked(billingApi.revertScheduledChange).mockResolvedValueOnce({
          billing_op_id: 'op-revert',
          status: 'pending',
        })
      })

      async function confirmStay() {
        const user = userEvent.setup({
          advanceTimers: vi.advanceTimersByTime,
        })
        await user.click(screen.getByRole('button', { name: 'Stay on Pro' }))
      }

      it('waits for the operation to succeed before rereading status and closing', async () => {
        vi.mocked(billingApi.getBillingOpStatus)
          .mockResolvedValueOnce({
            id: 'op-revert',
            started_at: '2026-10-17T00:00:00Z',
            status: 'pending',
          })
          .mockResolvedValueOnce({
            id: 'op-revert',
            started_at: '2026-10-17T00:00:00Z',
            status: 'succeeded',
          })
        const { fetchStatus } = await openStay()
        fetchStatus.mockClear()

        await confirmStay()
        await vi.advanceTimersByTimeAsync(1500)

        expect(fetchStatus).not.toHaveBeenCalled()
        expect(screen.getByRole('dialog')).toBeInTheDocument()

        await vi.advanceTimersByTimeAsync(1500)

        expect(billingApi.getBillingOpStatus).toHaveBeenCalledWith('op-revert')
        expect(fetchStatus).toHaveBeenCalled()
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      })

      const pollRejection = new WorkspaceApiError('Gateway timeout', 504)

      it.for([
        {
          outcome: 'the operation fails',
          arrangePoll: () =>
            vi.mocked(billingApi.getBillingOpStatus).mockResolvedValueOnce({
              id: 'op-revert',
              started_at: '2026-10-17T00:00:00Z',
              status: 'failed',
              error_message: 'Stripe rejected the update',
            }),
          reported: 'Stripe rejected the update',
        },
        {
          outcome: 'the status read fails',
          arrangePoll: () =>
            vi
              .mocked(billingApi.getBillingOpStatus)
              .mockRejectedValueOnce(pollRejection),
          reported: pollRejection,
        },
      ])(
        'keeps the dialog open with generic copy and rereads status when $outcome',
        async ({ arrangePoll, reported }) => {
          arrangePoll()
          const { fetchStatus } = await openStay()
          fetchStatus.mockClear()

          await confirmStay()
          await vi.advanceTimersByTimeAsync(1500)

          expect(screen.getByRole('alert')).toHaveTextContent(
            "We couldn't make this change. Try again.",
          )
          expect(screen.getByRole('dialog')).toBeInTheDocument()
          expect(fetchStatus).toHaveBeenCalled()
          expect(reportError).toHaveBeenCalledWith(
            reported,
            expect.objectContaining({
              errorType: 'failure_reverting_scheduled_plan_change',
            }),
          )
        },
      )
    })

    it('shows the server message when the server refuses', async () => {
      vi.mocked(billingApi.revertScheduledChange).mockRejectedValueOnce(
        new WorkspaceApiError(
          'Only the original owner can change this plan.',
          403,
          'NOT_ORIGINAL_OWNER',
        ),
      )
      const { fetchStatus } = await openStay()
      fetchStatus.mockClear()

      await userEvent.click(screen.getByRole('button', { name: 'Stay on Pro' }))

      expect(screen.getByRole('alert')).toHaveTextContent(
        'Only the original owner can change this plan.',
      )
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      expect(fetchStatus).not.toHaveBeenCalled()
      expect(reportError).not.toHaveBeenCalled()
    })

    it('reports an uncoded failure and shows generic copy', async () => {
      vi.mocked(billingApi.revertScheduledChange).mockRejectedValueOnce(
        new Error('Network Error'),
      )
      await openStay()

      await userEvent.click(screen.getByRole('button', { name: 'Stay on Pro' }))

      expect(screen.getByRole('alert')).toHaveTextContent(
        "We couldn't make this change. Try again.",
      )
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'failure_reverting_scheduled_plan_change',
        }),
      )
    })

    it('hides Stay when the server withholds can_revert_scheduled_change', () => {
      arrange({
        subscription: scheduledChange,
        canRevertScheduledChange: false,
      })

      expect(
        screen.queryByRole('button', { name: 'Stay on Pro' }),
      ).not.toBeInTheDocument()
    })
  })

  describe('Resume plan', () => {
    const ending: Scenario = {
      subscription: {
        ...activeSubscription,
        isCancelled: true,
        endDate: '2026-10-28T00:00:00Z',
      },
      subscriptionStatus: 'canceled',
      canReactivate: true,
    }

    async function openResume(scenario: Scenario = {}) {
      const arranged = arrange({ ...ending, ...scenario })
      await userEvent.click(screen.getByRole('button', { name: 'Resume plan' }))
      return arranged
    }

    it('confirms renewal on the date the plan ends, and no amount', async () => {
      await openResume()

      const dialog = screen.getByRole('dialog', {
        name: 'Resume your Pro plan?',
      })
      expect(dialog).toHaveTextContent(
        'Your plan will renew on October 28, 2026. You can cancel again anytime.',
      )
      expect(dialog).not.toHaveTextContent('$')
    })

    it('resumes the plan and closes when confirmed', async () => {
      const { resubscribe } = await openResume()

      await userEvent.click(screen.getByRole('button', { name: 'Resume plan' }))

      expect(resubscribe).toHaveBeenCalledOnce()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('shows the server message when the server refuses', async () => {
      await openResume({
        resubscribe: async () => {
          throw new WorkspaceApiError(
            'Only the original owner can resume this plan.',
            403,
            'NOT_ORIGINAL_OWNER',
          )
        },
      })

      await userEvent.click(screen.getByRole('button', { name: 'Resume plan' }))

      expect(screen.getByRole('alert')).toHaveTextContent(
        'Only the original owner can resume this plan.',
      )
      expect(screen.getByRole('dialog')).toBeInTheDocument()
    })

    it('offers Manage on the billing site after Resume plan', () => {
      arrange(ending)

      const row = screen.getByTestId('billing-plan-row')
      const resume = within(row).getByRole('button', { name: 'Resume plan' })
      const manage = within(row).getByRole('link', { name: 'Manage' })
      expect(manage).toHaveAttribute(
        'href',
        expect.stringContaining(
          'https://platform.test/profile/billing/plans?workspace=ws_1',
        ),
      )
      expect(
        resume.compareDocumentPosition(manage) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    })

    it('offers no plan button to a member of an ending plan', () => {
      arrange({
        ...ending,
        canReactivate: false,
        canOpenPlans: false,
        canManageSubscription: false,
        canManageBilling: false,
      })

      expect(
        within(screen.getByTestId('billing-plan-row')).queryAllByRole('link'),
      ).toEqual([])
      expect(
        within(screen.getByTestId('billing-plan-row')).queryAllByRole('button'),
      ).toEqual([])
    })

    describe('plan lifecycle banner on Cloud', () => {
      beforeEach(() => {
        distribution.isCloud = true
      })
      afterEach(() => {
        distribution.isCloud = false
      })

      function arrangeOnCloud(scenario: Scenario) {
        vi.mocked(useFeatureFlags().flags).billingControlEnabled = true
        arrange(scenario)
      }

      it('shows Plan ending with Resume plan on both the banner and the plan row', () => {
        arrangeOnCloud(ending)

        const banner = screen.getByRole('status')
        expect(banner).toHaveTextContent(
          'Your Pro plan ends on October 28, 2026',
        )
        expect(
          within(banner)
            .queryAllByRole('button')
            .map((button) => button.textContent.trim()),
        ).toEqual(['Resume plan'])
        expect(
          screen.getAllByRole('button', { name: 'Resume plan' }),
        ).toHaveLength(2)
      })

      const ended: Scenario = {
        subscription: {
          ...activeSubscription,
          isActive: false,
          endDate: '2026-09-01T00:00:00Z',
        },
        subscriptionStatus: 'ended',
      }

      it.for([
        {
          planKind: 'sales_managed',
          body: "Buying credits doesn't restart your plan. Contact sales to renew it.",
          choosePlan: false,
        },
        {
          planKind: 'self_serve',
          body: "Buying credits doesn't restart your plan.",
          choosePlan: true,
        },
      ] as const)(
        'tells an ended $planKind workspace how its plan comes back under the credit balance',
        ({ planKind, body, choosePlan }) => {
          vi.mocked(useFeatureFlags().flags).billingNewUxEnabled = true
          arrangeOnCloud({ ...ended, subscriptionState: 'ended', planKind })

          const note = screen.getByTestId('billing-credits-plan-note')
          expect(note.textContent.trim()).toMatch(
            /^You need an active Cloud plan to run workflows on Cloud/,
          )
          expect(note).toHaveTextContent(body)
          expect(
            within(note).queryByRole('link', { name: 'Choose a plan' }) !==
              null,
          ).toBe(choosePlan)
        },
      )

      it('links Choose a plan under the credit balance to the Plans page', () => {
        vi.mocked(useFeatureFlags().flags).billingNewUxEnabled = true
        arrangeOnCloud({
          ...ended,
          subscriptionState: 'ended',
          planKind: 'self_serve',
        })

        const note = screen.getByTestId('billing-credits-plan-note')
        expect(
          within(note).getByRole('link', { name: 'Choose a plan' }),
        ).toHaveAttribute(
          'href',
          expect.stringContaining(
            'https://platform.test/profile/billing/plans?workspace=ws_1',
          ),
        )
      })

      it('offers no Choose a plan under the credit balance when plans cannot open', () => {
        vi.mocked(useFeatureFlags().flags).billingNewUxEnabled = true
        arrangeOnCloud({
          ...ended,
          subscriptionState: 'ended',
          planKind: 'self_serve',
          canOpenPlans: false,
        })

        const note = screen.getByTestId('billing-credits-plan-note')
        expect(note).toHaveTextContent(
          'You need an active Cloud plan to run workflows on Cloud',
        )
        expect(
          within(note).queryByRole('link', { name: 'Choose a plan' }),
        ).toBeNull()
        expect(
          within(note).queryByRole('button', { name: 'Choose a plan' }),
        ).toBeNull()
      })

      it('shows Plan ended with Choose a plan as the white button on both the banner and the plan row', async () => {
        arrangeOnCloud(ended)

        const bannerLink = within(screen.getByRole('status')).getByRole(
          'link',
          { name: 'Choose a plan' },
        )
        const plansLink = {
          variant: 'inverted',
          href: expect.stringMatching(
            /^https:\/\/platform\.test\/profile\/billing\/plans\?workspace=ws_1&correlation_id=.+$/,
          ),
        }
        expect(
          screen
            .getAllByRole('link', { name: 'Choose a plan' })
            .map((link) => ({
              variant: link.dataset.variant,
              href: link.getAttribute('href'),
            })),
        ).toEqual([plansLink, plansLink])
        bannerLink.addEventListener('click', (event) => event.preventDefault())

        await userEvent.click(bannerLink)

        expect(
          vi.mocked(useTelemetry)()?.trackBillingEvent,
        ).toHaveBeenCalledWith(
          expect.objectContaining({
            operation: 'platform_handoff',
            target: 'plans',
          }),
        )
      })

      it('shows Plan ended without Choose a plan when the server withholds can_open_plans', () => {
        arrangeOnCloud({ ...ended, canOpenPlans: false })

        expect(screen.getByRole('status')).toBeInTheDocument()
        expect(
          screen.queryByRole('link', { name: 'Choose a plan' }),
        ).not.toBeInTheDocument()
      })

      it('shows no lifecycle banner on an active plan', () => {
        arrangeOnCloud({})

        expect(screen.queryByRole('status')).not.toBeInTheDocument()
      })
    })

    it('hides Resume when the server withholds can_reactivate', () => {
      arrange({ ...ending, canReactivate: false })

      expect(
        screen.queryByRole('button', { name: 'Resume plan' }),
      ).not.toBeInTheDocument()
    })
  })

  it('shows a paused plan by name with the paused line', () => {
    arrange({ billingStatus: 'paused' })

    expect(screen.getByRole('heading', { name: 'Pro' })).toBeInTheDocument()
    expect(screen.getByTestId('billing-plan-line')).toHaveTextContent(
      "Paused. The renewal payment didn't go through.",
    )
  })

  it.for([
    {
      case: 'a served end date',
      endDate: '2026-09-01T00:00:00Z',
      line: 'Ended September 1.',
    },
    { case: 'no end date', endDate: null, line: 'This plan has ended.' },
  ])('reads an ended plan with $case as "$line"', ({ endDate, line }) => {
    arrange({
      subscriptionStatus: 'ended',
      subscription: { ...activeSubscription, isActive: false, endDate },
    })

    expect(screen.getByTestId('billing-plan-line').textContent.trim()).toBe(
      line,
    )
    expect(
      screen.getByRole('link', { name: 'Choose a plan' }),
    ).toBeInTheDocument()
  })

  it('titles an ended plan with no served plan name as Your plan', () => {
    arrange({
      subscriptionStatus: null,
      subscriptionState: 'ended',
      subscription: { ...activeSubscription, isActive: false, tier: null },
    })

    expect(
      screen.getByRole('heading', { name: 'Your plan' }),
    ).toBeInTheDocument()
    expect(screen.getByTestId('billing-plan-line').textContent.trim()).toBe(
      'This plan has ended.',
    )
  })

  it('renders an unrecognised plan as Your plan', () => {
    arrange({ subscription: { ...activeSubscription, tier: null } })

    expect(
      screen.getByRole('heading', { name: 'Your plan' }),
    ).toBeInTheDocument()
    expect(screen.queryByTestId('billing-plan-line')).not.toBeInTheDocument()
  })

  it.for([
    {
      planKind: 'self_serve',
      billingStatus: 'paid',
      nextCreditRefillAt: '2026-12-01T00:00:00Z',
      date: 'Refills December 1, 2026',
    },
    {
      planKind: 'sales_managed',
      billingStatus: 'paid',
      nextCreditRefillAt: '2026-12-01T00:00:00Z',
      date: 'Refills December 1, 2026',
    },
    {
      planKind: 'self_serve',
      billingStatus: 'paid',
      nextCreditRefillAt: null,
      date: null,
    },
    {
      planKind: 'sales_managed',
      billingStatus: 'paid',
      nextCreditRefillAt: null,
      date: null,
    },
    {
      planKind: 'sales_managed',
      billingStatus: 'paused',
      nextCreditRefillAt: '2026-12-01T00:00:00Z',
      date: 'Refills when the payment goes through',
    },
  ] as const)(
    'shows the refill line for a $billingStatus $planKind plan (served: $nextCreditRefillAt), never the renewal date',
    ({ planKind, billingStatus, nextCreditRefillAt, date }) => {
      arrange({
        planKind,
        billingStatus,
        subscription: { ...activeSubscription, tier: 'ENTERPRISE' },
        renewalDate: '2026-11-15T00:00:00Z',
        nextCreditRefillAt,
        balance: {
          amountMicros: 1000,
          currency: 'usd',
          effectiveBalanceMicros: 1000,
          effectiveBalanceAuthoritative: true,
          prepaidBalanceMicros: 0,
          cloudCreditBalanceMicros: 1000,
        },
      })

      expect(
        screen.queryByTestId('billing-credits-plan-date')?.textContent.trim() ??
          null,
      ).toBe(date)
    },
  )

  it('shows the served balance under the plan and opens top-up from Add credits', async () => {
    arrange({
      balance: {
        amountMicros: 1000,
        currency: 'usd',
        effectiveBalanceMicros: 1000,
        effectiveBalanceAuthoritative: true,
        prepaidBalanceMicros: 1000,
        cloudCreditBalanceMicros: 0,
      },
    })

    expect(screen.getByTestId('billing-credits-available')).toHaveTextContent(
      '2,110',
    )

    await userEvent.click(screen.getByRole('button', { name: 'Add credits' }))

    expect(
      vi.mocked(useTelemetry)()?.trackAddApiCreditButtonClicked,
    ).toHaveBeenCalledExactlyOnceWith({ source: 'credits_panel' })
    expect(useBillingDialogs().showTopUpCreditsDialog).toHaveBeenCalledWith({
      source: 'settings_billing_panel',
    })
  })

  describe('Top-up checkout banner', () => {
    function servedCheckouts(...checkouts: HostedTopupCheckout[]) {
      vi.mocked(billingApi.listTopupCheckouts).mockResolvedValue({
        checkouts: checkouts.map(({ session_id, amount_cents }) => ({
          session_id,
          amount_cents,
          created_at: '2026-10-20T00:00:00Z',
        })),
        next_cursor: null,
      })
      vi.mocked(billingApi.getTopupCheckout).mockImplementation(
        async (sessionId) => {
          const served = checkouts.find(
            ({ session_id }) => session_id === sessionId,
          )
          if (!served) throw new WorkspaceApiError('Not found', 404)
          return served
        },
      )
    }

    function checkout(
      state: HostedTopupCheckout['state'],
      overrides: Partial<HostedTopupCheckout> = {},
    ): HostedTopupCheckout {
      return {
        session_id: `cs_${state}`,
        amount_cents: 2500,
        payment_amount_cents: 2500,
        state,
        ...overrides,
      }
    }

    it.for([
      {
        state: 'payment_processing',
        text: "Payment processingYour bank is confirming the payment. Credits are added once it clears, so you don't need to pay again.",
      },
      {
        state: 'credits_applying',
        text: "Payment receivedYour credits are being added. You won't be charged again.",
      },
    ] as const)(
      'renders a $state checkout as received, with only Dismiss',
      async ({ state, text }) => {
        servedCheckouts(checkout(state))
        arrange()

        const banner = await screen.findByTestId('billing-banner-topupCheckout')
        expect(banner).toHaveTextContent(text)
        expect(
          within(banner)
            .getAllByRole('button')
            .map((button) => button.textContent.trim()),
        ).toEqual(['Dismiss'])
      },
    )

    it.for([
      { paymentAmountCents: 2500, title: "Your $25 top-up didn't go through" },
      { paymentAmountCents: null, title: "Your top-up didn't go through" },
    ])(
      'titles a failed top-up "$title" from payment_amount_cents $paymentAmountCents and offers Add credits',
      async ({ paymentAmountCents, title }) => {
        servedCheckouts(
          checkout('failed', { payment_amount_cents: paymentAmountCents }),
        )
        arrange()

        const banner = await screen.findByTestId('billing-banner-topupCheckout')
        expect(banner).toHaveTextContent(title)
        expect(banner).toHaveTextContent(
          'No credits were added. Try again or use a different payment method.',
        )
        await userEvent.click(
          within(banner).getByRole('button', { name: 'Add credits' }),
        )
        expect(
          vi.mocked(useTelemetry)()?.trackAddApiCreditButtonClicked,
        ).toHaveBeenCalledExactlyOnceWith({
          source: 'settings_billing_panel',
        })
        expect(useBillingDialogs().showTopUpCreditsDialog).toHaveBeenCalledWith(
          { source: 'settings_billing_panel' },
        )
      },
    )

    const zeroBalance: BalanceInfo = {
      amountMicros: 0,
      currency: 'usd',
      effectiveBalanceMicros: 0,
      effectiveBalanceAuthoritative: true,
      prepaidBalanceMicros: 0,
      cloudCreditBalanceMicros: 0,
    }

    it('turns both Add credits buttons white when Available is 0 and the top-up failed', async () => {
      servedCheckouts(checkout('failed'))
      arrange({ balance: zeroBalance })

      const banner = await screen.findByTestId('billing-banner-topupCheckout')
      expect(
        [
          within(banner).getByRole('button', { name: 'Add credits' }),
          within(screen.getByTestId('billing-credits-card')).getByRole(
            'button',
            { name: 'Add credits' },
          ),
        ].map((button) => button.getAttribute('data-variant')),
      ).toEqual(['inverted', 'inverted'])
    })

    function addCreditsVariants() {
      return screen
        .getAllByRole('button', { name: 'Add credits' })
        .map((button) => button.getAttribute('data-variant'))
    }

    it('turns Add credits white in the out-of-credits banner and the Credits card when auto top-up is off', async () => {
      vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled = true
      arrange({
        balance: zeroBalance,
        subscription: { ...activeSubscription, hasFunds: false },
      })

      await screen.findByTestId('billing-auto-top-up-status')
      expect(
        within(screen.getByTestId('billing-banner-credit')).getByRole(
          'button',
          { name: 'Add credits' },
        ),
      ).toHaveAttribute('data-variant', 'inverted')
      expect(addCreditsVariants()).toEqual(['inverted', 'inverted'])
    })

    it.for([
      { signal: 'subscription_status', subscriptionStatus: 'ended' as const },
      { signal: 'subscription_state', subscriptionState: 'ended' as const },
    ])(
      'keeps the Credits card the one white Add credits on local ComfyUI when $signal is ended and out of credits',
      async (scenario) => {
        vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled = true
        arrange({
          ...scenario,
          balance: zeroBalance,
          subscription: {
            ...activeSubscription,
            isActive: false,
            hasFunds: false,
          },
        })

        await screen.findByTestId('billing-auto-top-up-status')
        expect(
          within(screen.getByTestId('billing-banner-credit')).getByRole(
            'button',
            { name: 'Add credits' },
          ),
        ).toHaveAttribute('data-variant', 'secondary')
        expect(
          within(screen.getByTestId('billing-credits-card')).getByRole(
            'button',
            { name: 'Add credits' },
          ),
        ).toHaveAttribute('data-variant', 'inverted')
        expect(
          [
            ...screen.queryAllByRole('button'),
            ...screen.queryAllByRole('link'),
          ].filter((el) => el.dataset.variant === 'inverted'),
        ).toHaveLength(1)
      },
    )

    it('turns Add credits white at 0 while a top-up payment is processing and auto top-up is off', async () => {
      servedCheckouts(checkout('payment_processing'))
      arrange({ balance: zeroBalance })

      await screen.findByTestId('billing-banner-topupCheckout')
      await screen.findByTestId('billing-auto-top-up-status')
      expect(
        within(screen.getByTestId('billing-credits-card')).getByRole('button', {
          name: 'Add credits',
        }),
      ).toHaveAttribute('data-variant', 'inverted')
    })

    it('keeps Add credits grey at 0 when the served auto top-up status will refill', async () => {
      const served = await billingApi.getBillingAutoReload()
      vi.mocked(billingApi.getBillingAutoReload).mockResolvedValue({
        ...served,
        configured: true,
        enabled: true,
        status: 'on',
      })
      vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled = true
      arrange({
        balance: zeroBalance,
        subscription: { ...activeSubscription, hasFunds: false },
      })

      await screen.findByTestId('billing-auto-top-up-status')
      expect(addCreditsVariants()).toEqual(['secondary', 'secondary'])
    })

    it('keeps Subscribe the one white button with no plan at 0', () => {
      arrange({
        balance: zeroBalance,
        subscription: null,
        subscriptionStatus: null,
      })

      expect(screen.getByRole('link', { name: 'Subscribe' })).toHaveAttribute(
        'data-variant',
        'inverted',
      )
      expect(addCreditsVariants()).toEqual(['secondary'])
    })

    it('keeps Contact sales the one white plan action on an ended Enterprise plan at 0', () => {
      arrange({
        planKind: 'sales_managed',
        canTopUp: true,
        balance: zeroBalance,
        subscriptionStatus: 'ended',
        subscription: { ...activeSubscription, isActive: false },
      })

      expect(
        screen.getByRole('link', { name: 'Contact sales' }),
      ).toHaveAttribute('data-variant', 'inverted')
      expect(addCreditsVariants()).not.toContain('inverted')
    })

    it.for([
      {
        surface: 'Cloud',
        isCloud: true,
        choosePlan: 'inverted',
        addCredits: 'secondary',
        planEndedBanners: 1,
        choosePlanLinks: 2,
        whiteActions: 2,
      },
      {
        surface: 'local ComfyUI',
        isCloud: false,
        choosePlan: 'secondary',
        addCredits: 'inverted',
        planEndedBanners: 0,
        choosePlanLinks: 1,
        whiteActions: 1,
      },
    ])(
      'keeps one white action on $surface when an ended plan is out of credits',
      async ({
        isCloud,
        choosePlan,
        addCredits,
        planEndedBanners,
        choosePlanLinks,
        whiteActions,
      }) => {
        distribution.isCloud = isCloud
        onTestFinished(() => {
          distribution.isCloud = false
        })
        arrange({
          balance: zeroBalance,
          subscriptionStatus: 'ended',
          subscription: { ...activeSubscription, isActive: false },
        })

        await screen.findByTestId('billing-auto-top-up-status')
        const choosePlanVariants = screen
          .getAllByRole('link', { name: 'Choose a plan' })
          .map((link) => link.dataset.variant)
        expect(choosePlanVariants).toEqual(
          Array(choosePlanLinks).fill(choosePlan),
        )
        expect(addCreditsVariants()).toEqual([addCredits])
        expect(screen.queryAllByText(/^Your .*plan has ended$/)).toHaveLength(
          planEndedBanners,
        )
        expect(
          [
            ...screen.queryAllByRole('button'),
            ...screen.queryAllByRole('link'),
          ].filter((el) => el.dataset.variant === 'inverted'),
        ).toHaveLength(whiteActions)
      },
    )

    it('offers no Add credits on a failed top-up when the server withholds can_top_up', async () => {
      servedCheckouts(checkout('failed'))
      arrange({ canTopUp: false })

      const banner = await screen.findByTestId('billing-banner-topupCheckout')
      expect(
        within(banner).queryByRole('button', { name: 'Add credits' }),
      ).not.toBeInTheDocument()
    })

    it('disables the top-up row Add credits while the server pauses purchases', async () => {
      arrange({
        planKind: 'self_serve',
        canTopUp: false,
        topUpDenial: 'topup_purchases_paused',
        balance: {
          amountMicros: 0,
          currency: 'usd',
          effectiveBalanceMicros: 0,
          effectiveBalanceAuthoritative: true,
          prepaidBalanceMicros: 0,
          cloudCreditBalanceMicros: 0,
        },
      })

      const card = await screen.findByTestId('billing-credits-card')
      expect(
        within(card).getByRole('button', { name: 'Add credits' }),
      ).toBeDisabled()
      expect(card).toHaveTextContent(
        "Buying credits isn't available right now. Try again later.",
      )
    })

    it('reveals the processing payment once the failed top-up is dismissed', async () => {
      servedCheckouts(checkout('failed'), checkout('payment_processing'))
      arrange()

      const banner = await screen.findByTestId('billing-banner-topupCheckout')
      await userEvent.click(
        within(banner).getByRole('button', { name: 'Dismiss' }),
      )

      expect(
        screen.getByTestId('billing-banner-topupCheckout'),
      ).toHaveTextContent('Payment processing')
    })

    it('clears the credits banner when a fulfilled read is still in flight at the next refresh', async () => {
      vi.mocked(billingApi.listTopupCheckouts).mockResolvedValue({
        checkouts: [
          {
            session_id: 'cs_1',
            amount_cents: 2500,
            created_at: '2026-10-20T00:00:00Z',
          },
        ],
        next_cursor: null,
      })
      const settleDetail: Array<(checkout: HostedTopupCheckout) => void> = []
      vi.mocked(billingApi.getTopupCheckout).mockImplementation(
        () =>
          new Promise((resolve) => {
            settleDetail.push(resolve)
          }),
      )
      arrange({ autoTopUpEnabled: false })

      await vi.waitFor(() => expect(settleDetail).toHaveLength(1))
      settleDetail[0](checkout('credits_applying', { session_id: 'cs_1' }))
      await screen.findByTestId('billing-banner-topupCheckout')

      await vi.advanceTimersByTimeAsync(5_000)
      await vi.waitFor(() => expect(settleDetail).toHaveLength(2))

      const visibility = vi.spyOn(document, 'visibilityState', 'get')
      visibility.mockReturnValue('hidden')
      document.dispatchEvent(new Event('visibilitychange'))
      await nextTick()
      visibility.mockReturnValue('visible')
      document.dispatchEvent(new Event('visibilitychange'))
      await nextTick()
      await vi.advanceTimersByTimeAsync(5_000)

      expect(settleDetail).toHaveLength(2)
      settleDetail[1](checkout('fulfilled', { session_id: 'cs_1' }))

      await vi.waitFor(() =>
        expect(
          screen.queryByTestId('billing-banner-topupCheckout'),
        ).not.toBeInTheDocument(),
      )
    })

    it('refetches once a pending read settles when the tab becomes visible meanwhile', async () => {
      vi.mocked(billingApi.listTopupCheckouts).mockResolvedValue({
        checkouts: [
          {
            session_id: 'cs_1',
            amount_cents: 2500,
            created_at: '2026-10-20T00:00:00Z',
          },
        ],
        next_cursor: null,
      })
      const settleDetail: Array<(checkout: HostedTopupCheckout) => void> = []
      vi.mocked(billingApi.getTopupCheckout).mockImplementation(
        () =>
          new Promise((resolve) => {
            settleDetail.push(resolve)
          }),
      )
      arrange({ autoTopUpEnabled: false })
      await vi.waitFor(() => expect(settleDetail).toHaveLength(1))

      const visibility = vi.spyOn(document, 'visibilityState', 'get')
      visibility.mockReturnValue('hidden')
      document.dispatchEvent(new Event('visibilitychange'))
      await nextTick()
      visibility.mockReturnValue('visible')
      document.dispatchEvent(new Event('visibilitychange'))
      await nextTick()
      expect(settleDetail).toHaveLength(1)

      settleDetail[0](checkout('payment_processing', { session_id: 'cs_1' }))
      await screen.findByTestId('billing-banner-topupCheckout')
      await vi.waitFor(() => expect(settleDetail).toHaveLength(2))
      settleDetail[1](checkout('fulfilled', { session_id: 'cs_1' }))

      await vi.waitFor(() =>
        expect(
          screen.queryByTestId('billing-banner-topupCheckout'),
        ).not.toBeInTheDocument(),
      )
    })

    it('clears the credits banner on its own once the server reports fulfilled', async () => {
      servedCheckouts(checkout('credits_applying', { session_id: 'cs_1' }))
      arrange()
      await screen.findByTestId('billing-banner-topupCheckout')

      servedCheckouts(checkout('fulfilled', { session_id: 'cs_1' }))
      await vi.advanceTimersByTimeAsync(5_000)

      await vi.waitFor(() =>
        expect(
          screen.queryByTestId('billing-banner-topupCheckout'),
        ).not.toBeInTheDocument(),
      )
    })

    it('keeps other checkouts visible when one session read fails', async () => {
      const unavailable = new WorkspaceApiError('Bad gateway', 502)
      vi.mocked(billingApi.listTopupCheckouts).mockResolvedValue({
        checkouts: [
          {
            session_id: 'cs_unreadable',
            amount_cents: 500,
            created_at: '2026-10-20T00:00:00Z',
          },
          {
            session_id: 'cs_payment_processing',
            amount_cents: 2500,
            created_at: '2026-10-19T00:00:00Z',
          },
        ],
        next_cursor: null,
      })
      vi.mocked(billingApi.getTopupCheckout).mockImplementation(
        async (sessionId) => {
          if (sessionId === 'cs_unreadable') throw unavailable
          return checkout('payment_processing')
        },
      )
      arrange()

      expect(
        await screen.findByTestId('billing-banner-topupCheckout'),
      ).toHaveTextContent('Payment processing')
      expect(reportError).toHaveBeenCalledWith(
        unavailable,
        expect.objectContaining({ errorType: 'topup_checkout_read_failed' }),
      )
    })

    it('keeps Payment received and keeps polling when a credits_applying read fails once', async () => {
      servedCheckouts(checkout('credits_applying', { session_id: 'cs_1' }))
      arrange()
      await screen.findByTestId('billing-banner-topupCheckout')

      vi.mocked(billingApi.getTopupCheckout).mockRejectedValueOnce(
        new WorkspaceApiError('Bad gateway', 502),
      )
      await vi.advanceTimersByTimeAsync(5_000)
      await vi.waitFor(() => expect(reportError).toHaveBeenCalledOnce())
      vi.mocked(billingApi.getTopupCheckout).mockClear()
      await vi.advanceTimersByTimeAsync(5_000)

      await vi.waitFor(() =>
        expect(billingApi.getTopupCheckout).toHaveBeenCalledWith('cs_1'),
      )
      expect(
        screen.getByTestId('billing-banner-topupCheckout'),
      ).toHaveTextContent('Payment received')
    })

    it('drops a checkout read that started in the previous workspace', async () => {
      vi.mocked(billingApi.listTopupCheckouts).mockResolvedValue({
        checkouts: [
          {
            session_id: 'cs_a',
            amount_cents: 2500,
            created_at: '2026-10-20T00:00:00Z',
          },
        ],
        next_cursor: null,
      })
      const settleDetail: Array<(checkout: HostedTopupCheckout) => void> = []
      vi.mocked(billingApi.getTopupCheckout).mockImplementation(
        () =>
          new Promise((resolve) => {
            settleDetail.push(resolve)
          }),
      )
      arrange({ autoTopUpEnabled: false })
      await vi.waitFor(() => expect(settleDetail).toHaveLength(1))

      vi.mocked(billingApi.listTopupCheckouts).mockClear()
      let settleWorkspaceBList: (
        listed: Awaited<ReturnType<typeof billingApi.listTopupCheckouts>>,
      ) => void = () => {}
      vi.mocked(billingApi.listTopupCheckouts).mockReturnValueOnce(
        new Promise((resolve) => {
          settleWorkspaceBList = resolve
        }),
      )
      activateBillingScope('actor-a', 'workspace-b')
      await nextTick()

      settleDetail[0](checkout('failed', { session_id: 'cs_a' }))
      await vi.waitFor(() =>
        expect(billingApi.listTopupCheckouts).toHaveBeenCalledOnce(),
      )
      await vi.advanceTimersByTimeAsync(0)
      expect(
        screen.queryByTestId('billing-banner-topupCheckout'),
      ).not.toBeInTheDocument()

      vi.mocked(billingApi.getTopupCheckout).mockResolvedValue(
        checkout('payment_processing', { session_id: 'cs_b' }),
      )
      settleWorkspaceBList({
        checkouts: [
          {
            session_id: 'cs_b',
            amount_cents: 2500,
            created_at: '2026-10-21T00:00:00Z',
          },
        ],
        next_cursor: null,
      })
      expect(
        await screen.findByTestId('billing-banner-topupCheckout'),
      ).toHaveTextContent('Payment processing')
    })

    it("clears the previous workspace's checkout banner on a workspace switch", async () => {
      servedCheckouts(checkout('payment_processing'))
      arrange()
      await screen.findByTestId('billing-banner-topupCheckout')

      vi.mocked(billingApi.listTopupCheckouts).mockResolvedValue({
        checkouts: [],
        next_cursor: null,
      })
      activateBillingScope('actor-a', 'workspace-b')

      await vi.waitFor(() =>
        expect(
          screen.queryByTestId('billing-banner-topupCheckout'),
        ).not.toBeInTheDocument(),
      )
    })

    it('reports a failed checkout list and shows no banner', async () => {
      const unavailable = new WorkspaceApiError('Unavailable', 503)
      vi.mocked(billingApi.listTopupCheckouts).mockRejectedValue(unavailable)
      arrange()

      await vi.waitFor(() =>
        expect(reportError).toHaveBeenCalledWith(
          unavailable,
          expect.objectContaining({ errorType: 'topup_checkout_read_failed' }),
        ),
      )
      expect(
        screen.queryByTestId('billing-banner-topupCheckout'),
      ).not.toBeInTheDocument()
    })

    it('keeps polling credits_applying after a newer failure takes the banner', async () => {
      servedCheckouts(
        checkout('failed', { session_id: 'cs_failed' }),
        checkout('credits_applying', { session_id: 'cs_applying' }),
      )
      arrange()

      expect(
        await screen.findByTestId('billing-banner-topupCheckout'),
      ).toHaveTextContent("Your $25 top-up didn't go through")
      vi.mocked(billingApi.getTopupCheckout).mockClear()

      await vi.advanceTimersByTimeAsync(5_000)

      await vi.waitFor(() =>
        expect(billingApi.getTopupCheckout).toHaveBeenCalledWith('cs_applying'),
      )
    })

    it('reports one unreadable session once while credits are still applying', async () => {
      const unavailable = new WorkspaceApiError('Bad gateway', 502)
      vi.mocked(billingApi.listTopupCheckouts).mockResolvedValue({
        checkouts: [
          {
            session_id: 'cs_unreadable',
            amount_cents: 500,
            created_at: '2026-10-20T00:00:00Z',
          },
          {
            session_id: 'cs_applying',
            amount_cents: 2500,
            created_at: '2026-10-19T00:00:00Z',
          },
        ],
        next_cursor: null,
      })
      vi.mocked(billingApi.getTopupCheckout).mockImplementation(
        async (sessionId) => {
          if (sessionId === 'cs_unreadable') throw unavailable
          return checkout('credits_applying', { session_id: 'cs_applying' })
        },
      )
      arrange()

      await screen.findByTestId('billing-banner-topupCheckout')
      expect(reportError).toHaveBeenCalledTimes(1)
      vi.mocked(reportError).mockClear()
      vi.mocked(billingApi.getTopupCheckout).mockClear()

      await vi.advanceTimersByTimeAsync(5_000)

      await vi.waitFor(() =>
        expect(billingApi.getTopupCheckout).toHaveBeenCalledWith(
          'cs_unreadable',
        ),
      )
      expect(reportError).not.toHaveBeenCalled()
    })

    it('reports a checkout list failure once until a later read succeeds', async () => {
      servedCheckouts(checkout('credits_applying', { session_id: 'cs_1' }))
      arrange()
      await screen.findByTestId('billing-banner-topupCheckout')

      const unavailable = new WorkspaceApiError('Unavailable', 503)
      vi.mocked(billingApi.listTopupCheckouts).mockRejectedValue(unavailable)
      vi.mocked(reportError).mockClear()

      await vi.advanceTimersByTimeAsync(5_000)
      await vi.waitFor(() => expect(reportError).toHaveBeenCalledTimes(1))
      await vi.advanceTimersByTimeAsync(5_000)
      expect(reportError).toHaveBeenCalledTimes(1)

      servedCheckouts(checkout('credits_applying', { session_id: 'cs_1' }))
      vi.mocked(billingApi.getTopupCheckout).mockClear()
      await vi.advanceTimersByTimeAsync(5_000)
      await vi.waitFor(() =>
        expect(billingApi.getTopupCheckout).toHaveBeenCalled(),
      )

      vi.mocked(billingApi.listTopupCheckouts).mockRejectedValue(unavailable)
      await vi.advanceTimersByTimeAsync(5_000)
      await vi.waitFor(() => expect(reportError).toHaveBeenCalledTimes(2))
    })

    it('never reads checkouts for a member without can_manage_billing', () => {
      servedCheckouts(checkout('payment_processing'))
      arrange({ canManageBilling: false })

      expect(billingApi.listTopupCheckouts).not.toHaveBeenCalled()
      expect(
        screen.queryByTestId('billing-banner-topupCheckout'),
      ).not.toBeInTheDocument()
    })
  })

  describe('credit balance for members', () => {
    it('shows a member the note, a View usage link in the Credits header, and no auto top-up or handoff block', () => {
      arrange({
        canViewWorkspaceUsage: false,
        canManageBilling: false,
        canManageSubscription: false,
        canOpenPlans: false,
        canViewAutoTopUp: false,
        canViewAutoTopUpMemberNotice: false,
        autoTopUpEnabled: true,
      })

      const credits = screen.getByTestId('billing-credits-section')
      expect(
        within(credits).getByTestId('billing-credits-hidden'),
      ).toHaveTextContent(
        'Only workspace owners and workspace admins can see the credit balance.',
      )
      expect(
        within(credits).getByRole('link', { name: 'View usage' }),
      ).toHaveAttribute(
        'href',
        expect.stringMatching(
          /^https:\/\/platform\.test\/profile\/usage\?workspace=ws_1&correlation_id=.+$/,
        ),
      )
      expect(
        within(credits).queryByTestId('billing-credits-card'),
      ).not.toBeInTheDocument()
      expect(
        within(credits).queryByTestId('billing-auto-top-up-card'),
      ).not.toBeInTheDocument()
      expect(
        within(credits).queryByTestId('billing-auto-top-up-member-card'),
      ).not.toBeInTheDocument()
      expect(screen.queryByTestId('billing-handoff')).not.toBeInTheDocument()
    })

    it('still shows the member auto top-up block when the notice fact is granted alongside a hidden balance', () => {
      arrange({
        canViewWorkspaceUsage: false,
        canManageBilling: false,
        canManageSubscription: false,
        canOpenPlans: false,
        canViewAutoTopUp: false,
        canViewAutoTopUpMemberNotice: true,
        autoTopUpEnabled: true,
      })

      const credits = screen.getByTestId('billing-credits-section')
      expect(
        within(credits).getByTestId('billing-credits-hidden'),
      ).toBeVisible()
      expect(
        within(credits).getByTestId('billing-auto-top-up-member-card'),
      ).toBeVisible()
    })

    it('keeps the member balance card, auto top-up block, and usage handoff when the balance is visible', () => {
      arrange({
        canViewWorkspaceUsage: true,
        canManageBilling: false,
        canManageSubscription: false,
        canOpenPlans: false,
        canViewAutoTopUp: false,
        canViewAutoTopUpMemberNotice: true,
        autoTopUpEnabled: true,
      })

      const credits = screen.getByTestId('billing-credits-section')
      expect(within(credits).getByTestId('billing-credits-card')).toBeVisible()
      expect(
        within(credits).queryByTestId('billing-credits-hidden'),
      ).not.toBeInTheDocument()
      expect(
        within(credits).getByTestId('billing-auto-top-up-member-card'),
      ).toBeVisible()
      expect(screen.getByTestId('billing-handoff')).toBeVisible()
    })

    it('shows neither the balance nor the hidden note until the capability is known', () => {
      arrange({ canViewWorkspaceUsage: false, capabilitiesResolved: false })

      expect(
        screen.queryByTestId('billing-credits-hidden'),
      ).not.toBeInTheDocument()
      expect(
        screen.queryByTestId('billing-credits-card'),
      ).not.toBeInTheDocument()
    })

    it('shows the balance to someone who may see it', () => {
      arrange()

      const credits = screen.getByTestId('billing-credits-section')
      expect(within(credits).getByTestId('billing-credits-card')).toBeVisible()
      expect(
        within(credits).queryByTestId('billing-credits-hidden'),
      ).not.toBeInTheDocument()
    })
  })

  describe('Auto top-up card', () => {
    it('shows the card when the flag is on and the server grants both facts', async () => {
      arrange()

      const credits = screen.getByTestId('billing-credits-section')
      expect(credits).toHaveClass('gap-3')
      expect(
        await within(credits).findByTestId('billing-auto-top-up-status'),
      ).toHaveTextContent('Off')
    })

    it.for<{ case: string; scenario: Scenario; reads: number }>([
      {
        case: 'the flag is off',
        scenario: { autoTopUpEnabled: false },
        reads: 0,
      },
      {
        case: 'a member without can_view_auto_top_up',
        scenario: { canManageAutoTopUp: false, canViewAutoTopUp: false },
        reads: 0,
      },
      {
        case: 'top-up is paused (can_view_auto_top_up false)',
        scenario: { canTopUp: false, canViewAutoTopUp: false },
        reads: 1,
      },
      {
        case: 'the server withholds can_view_auto_top_up from an owner who can manage and top up',
        scenario: { canViewAutoTopUp: false },
        reads: 1,
      },
    ])('hides the card when $case', ({ scenario, reads }) => {
      arrange(scenario)

      expect(
        screen.queryByTestId('billing-auto-top-up-card'),
      ).not.toBeInTheDocument()
      expect(billingApi.getBillingAutoReload).toHaveBeenCalledTimes(reads)
    })

    describe('member block', () => {
      const member: Scenario = {
        canManageAutoTopUp: false,
        canViewAutoTopUp: false,
        canViewAutoTopUpMemberNotice: true,
        canTopUp: false,
      }

      it('shows a member the served auto top-up status, still without an action or a settings read', () => {
        arrange({
          ...member,
          autoTopUpMemberView: {
            status: 'paused_by_budget',
            threshold_credits: 1000,
            target_credits: 6275,
            cycle_resets_at: null,
            monthly_budget_is_default: true,
          },
        })

        const block = screen.getByTestId('billing-auto-top-up-member-card')
        expect(
          within(block).getByTestId('billing-auto-top-up-status'),
        ).toHaveTextContent('Maximum reached')
        expect(block).toHaveTextContent(
          'Monthly maximum reached. Contact a workspace owner to manage this.',
        )
        expect(within(block).queryByRole('button')).not.toBeInTheDocument()
        expect(within(block).queryByRole('link')).not.toBeInTheDocument()
        expect(billingApi.getBillingAutoReload).not.toHaveBeenCalled()
      })

      it.for<{ case: string; scenario: Scenario }>([
        {
          case: 'the flag is off',
          scenario: { ...member, autoTopUpEnabled: false },
        },
        {
          case: 'the workspace is paused (can_view_auto_top_up_member_notice false)',
          scenario: { ...member, canViewAutoTopUpMemberNotice: false },
        },
        { case: 'the actor is an owner', scenario: {} },
      ])('hides the member block when $case', ({ scenario }) => {
        arrange(scenario)

        expect(
          screen.queryByTestId('billing-auto-top-up-member-card'),
        ).not.toBeInTheDocument()
      })
    })

    it('turns the Platform billing and Plans links into buttons that open through a handoff once billing opens through a local handoff', async () => {
      onTestFinished(() => setLocalBillingWebEnabled(false))
      arrange()
      const credits = screen.getByTestId('billing-credits-section')
      const plan = screen.getByTestId('billing-plan-section')
      expect(
        await within(credits).findByTestId('billing-auto-top-up-status'),
      ).toHaveTextContent('Off')
      expect(
        within(credits).getByRole('link', { name: /Turn on/ }),
      ).toBeInTheDocument()
      expect(
        within(plan).getByRole('link', { name: 'Manage' }),
      ).toBeInTheDocument()
      expect(screen.getByTestId('billing-handoff')).toBeInTheDocument()

      setLocalBillingWebEnabled(true)
      await nextTick()

      expect(
        within(credits).getByTestId('billing-auto-top-up-status'),
      ).toHaveTextContent('Off')
      expect(within(plan).queryByRole('link', { name: 'Manage' })).toBeNull()
      const handoff = screen.getByTestId('billing-handoff')
      expect(within(credits).queryByRole('link')).toBeNull()
      expect(within(handoff).queryByRole('link')).toBeNull()
      expect(screen.getByTestId('billing-tab').innerHTML).not.toContain(
        '/profile/',
      )

      await userEvent.click(
        within(credits).getByRole('button', { name: /Turn on/ }),
      )
      await userEvent.click(
        within(handoff).getByRole('button', { name: 'platform.comfy.org' }),
      )
      await userEvent.click(
        within(handoff).getByRole('button', { name: 'Open billing' }),
      )
      await userEvent.click(
        within(plan).getByRole('button', { name: 'Manage' }),
      )

      const correlationId = expect.any(String)
      expect(vi.mocked(openPlatformBillingHandoff).mock.calls).toEqual([
        [{ target: 'auto_top_up', correlationId }, undefined],
        [{ target: 'open_billing', correlationId }, undefined],
        [{ target: 'open_billing', correlationId }, undefined],
        [{ target: 'plans', correlationId }, 'plans'],
      ])
    })

    it('reads the saved cards for the Add credits checkbox before Add credits is clicked', () => {
      vi.mocked(useFeatureFlags().flags).billingAutoTopUpAtCheckoutEnabled =
        true
      arrange({})

      expect(useBillingSdkStore().readPaymentMethods).toHaveBeenCalledOnce()
    })

    it('reads the auto top-up settings once for the card and the banner', async () => {
      arrange({})
      await screen.findByTestId('billing-auto-top-up-status')

      expect(billingApi.getBillingAutoReload).toHaveBeenCalledTimes(1)
    })
  })
})

describe('BillingTab banner stack parity with selectBillingBanners', () => {
  const BANNER_KINDS: Record<string, BillingBannerKind> = {
    'billing-banner-paused': 'paused',
    'billing-banner-planCheckout': 'planCheckout',
    'billing-banner-planNotStarted': 'planNotStarted',
    'billing-banner-topupCheckout': 'topupCheckout',
    'billing-banner-parked': 'parked',
    'billing-banner-autoTopUp': 'autoTopUp',
    'billing-banner-credit': 'credit',
  }

  const text = { title: '', body: '' }
  const VIEWS: Record<BillingBannerKind, BillingBannerView> = {
    paused: { kind: 'paused', ...text, muted: false, action: null },
    planCheckout: {
      kind: 'planCheckout',
      ...text,
      muted: true,
      action: null,
      href: null,
      dismissKey: null,
    },
    planNotStarted: {
      kind: 'planNotStarted',
      ...text,
      action: 'finishPayment',
      href: null,
    },
    topupCheckout: {
      kind: 'topupCheckout',
      ...text,
      action: null,
      dismissKey: 'cs_processing:processing',
    },
    parked: {
      kind: 'parked',
      ...text,
      action: 'contactSupport',
      href: 'https://comfy.org/contact/',
    },
    billingAddress: {
      kind: 'billingAddress',
      ...text,
      action: 'updateBillingAddress',
    },
    planStatus: { kind: 'planStatus', ...text, action: null, href: null },
    autoTopUp: {
      kind: 'autoTopUp',
      ...text,
      action: 'updatePayment',
      href: 'https://platform.test/profile/billing',
    },
    autoTopUpSkipped: {
      kind: 'autoTopUpSkipped',
      ...text,
      action: 'changeMonthlyLimit',
      href: null,
    },
    credit: {
      kind: 'credit',
      ...text,
      action: null,
      dismissKey: 'outOfCredits',
    },
  }

  function shownStack() {
    return screen
      .queryAllByTestId(
        new RegExp(`^(${Object.keys(BANNER_KINDS).join('|')})$`),
      )
      .map((banner) => BANNER_KINDS[banner.dataset.testid ?? ''])
  }

  function serveProcessingTopup() {
    vi.mocked(billingApi.listTopupCheckouts).mockResolvedValue({
      checkouts: [
        {
          session_id: 'cs_processing',
          amount_cents: 2500,
          created_at: '2026-10-20T00:00:00Z',
        },
      ],
      next_cursor: null,
    })
    vi.mocked(billingApi.getTopupCheckout).mockResolvedValue({
      session_id: 'cs_processing',
      amount_cents: 2500,
      payment_amount_cents: 2500,
      state: 'payment_processing',
    })
  }

  it('stacks an unfinished first plan payment while out of credits like the tab on Cloud', async () => {
    distribution.isCloud = true
    onTestFinished(() => {
      distribution.isCloud = false
    })
    vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled = true
    arrange({
      subscription: { ...activeSubscription, hasFunds: false },
      statusPaymentRecovery: SIGNUP_RECOVERY,
    })
    await screen.findByTestId('billing-banner-planNotStarted')

    expect(shownStack()).toEqual(
      selectBillingBanners([VIEWS.planNotStarted, VIEWS.credit]).map(
        ({ kind }) => kind,
      ),
    )
  })

  it.for<{
    case: string
    scenario: Scenario
    topupProcessing?: boolean
    candidates: BillingBannerKind[]
  }>([
    {
      case: 'out of credits alone',
      scenario: {},
      candidates: ['credit'],
    },
    {
      case: 'paused while out of credits',
      scenario: { isPaused: true },
      candidates: ['paused', 'credit'],
    },
    {
      case: 'parked while out of credits',
      scenario: { hasParkedBillingOperation: true },
      candidates: ['parked', 'credit'],
    },
    {
      case: 'a processing top-up while out of credits',
      scenario: {},
      topupProcessing: true,
      candidates: ['topupCheckout', 'credit'],
    },
    {
      case: 'paused and parked while out of credits',
      scenario: { isPaused: true, hasParkedBillingOperation: true },
      candidates: ['paused', 'parked', 'credit'],
    },
  ])(
    'stacks $case like the tab',
    async ({ scenario, topupProcessing, candidates }) => {
      vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled = true
      if (topupProcessing) serveProcessingTopup()
      arrange({
        ...scenario,
        subscription: { ...activeSubscription, hasFunds: false },
      })
      if (topupProcessing) {
        await screen.findByTestId('billing-banner-topupCheckout')
      }

      expect(shownStack()).toEqual(
        selectBillingBanners(candidates.map((kind) => VIEWS[kind])).map(
          ({ kind }) => kind,
        ),
      )
    },
  )
})

const SIGNUP_RECOVERY: SubscriptionPaymentRecovery = {
  billing_op_id: 'op-signup',
  reason: 'payment_required',
}

describe('BillingTab plan not started banner', () => {
  function serveSignupOperation(
    paymentAction: Pick<
      Awaited<ReturnType<typeof billingApi.getBillingOpStatus>>,
      'action_url' | 'payment_intent_client_secret'
    > = { action_url: 'https://invoice.stripe.example/i/signup' },
  ) {
    vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
      id: 'op-signup',
      started_at: '2026-11-05T17:15:54Z',
      status: 'pending',
      plan: { slug: 'creator-monthly', duration: 'MONTHLY', tier: 'CREATOR' },
      ...paymentAction,
    })
  }

  it('names the plan whose first payment billing status says is unfinished on Cloud', async () => {
    distribution.isCloud = true
    onTestFinished(() => {
      distribution.isCloud = false
    })
    serveSignupOperation()
    arrange({ statusPaymentRecovery: SIGNUP_RECOVERY })

    await screen.findByText('Your Creator plan hasn’t started')
    const banner = screen.getByTestId('billing-banner-planNotStarted')
    expect(banner).toHaveTextContent('Finish paying to start it.')
    expect(
      within(banner).getByRole('button', { name: 'Finish payment' }),
    ).toBeVisible()
  })

  it('links Complete verification to billing-web checkout for the served plan when the operation serves only a client secret', async () => {
    distribution.isCloud = true
    onTestFinished(() => {
      distribution.isCloud = false
    })
    vi.mocked(useFeatureFlags().flags).hostedBillingDestination = 'billing_web'
    useRemoteConfigStore().acceptConfig(
      { billing_web_url: 'https://billing.comfy.org' },
      false,
    )
    serveSignupOperation({ payment_intent_client_secret: 'pi_signup_secret' })
    arrange({ statusPaymentRecovery: SIGNUP_RECOVERY })

    await screen.findByText('Your Creator plan hasn’t started')
    const banner = screen.getByTestId('billing-banner-planNotStarted')
    expect(banner).toHaveTextContent('Finish paying to start it.')
    expect(
      within(banner).getByRole('link', { name: 'Complete verification' }),
    ).toHaveAttribute(
      'href',
      'https://billing.comfy.org/v1/checkout?product=comfyui&return_to=comfyui_workspace&plan=creator-monthly&workspace=workspace-a&operation=op-signup',
    )
    expect(
      within(banner).queryByRole('button', { name: 'Finish payment' }),
    ).not.toBeInTheDocument()
  })

  function serveSignupVerification(
    recovery: SubscriptionPaymentRecovery = SIGNUP_RECOVERY,
  ) {
    distribution.isCloud = true
    onTestFinished(() => {
      distribution.isCloud = false
    })
    vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled = true
    vi.mocked(billingApi.getBillingStatus).mockResolvedValue(
      fromPartial({
        latest_subscription_op_id: recovery.billing_op_id,
        subscription_payment_recovery: recovery,
      }),
    )
    const operation = {
      id: recovery.billing_op_id,
      started_at: '2026-11-05T17:15:54Z',
      status: 'pending',
      checkout_state: 'verify_payment',
      cancelable: true,
      action_url: 'https://invoice.stripe.example/i/signup',
      plan: { slug: 'creator-monthly', duration: 'MONTHLY', tier: 'CREATOR' },
    } as const
    vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue(operation)
    return operation
  }

  it('waits for the exact signup read before offering verification or cancel in Billing', async () => {
    serveSignupVerification()
    const scenario = reactive<Scenario>({ statusPaymentRecovery: null })
    arrange(scenario)

    const banner = within(
      await screen.findByTestId('billing-banner-planCheckout'),
    )
    expect(banner.queryByText('Complete verification')).not.toBeInTheDocument()

    scenario.statusPaymentRecovery = SIGNUP_RECOVERY
    expect(
      await banner.findByRole('button', { name: 'Complete verification' }),
    ).toBeEnabled()
    expect(banner.getByRole('button', { name: 'Cancel payment' })).toBeEnabled()
  })

  it('keeps verification locked and offers Refresh after leaving Plans during cancellation', async () => {
    const recovery = { ...SIGNUP_RECOVERY, billing_op_id: 'op-cross-surface' }
    const operation = serveSignupVerification(recovery)
    const { unmount } = arrange({ statusPaymentRecovery: recovery })
    unmount()
    const billing = useBillingContext()
    vi.mocked(useBillingContext).mockReturnValue({
      ...billing,
      subscriptionPaymentRecovery: computed(() => recovery),
      fetchPlans: vi.fn(async () => {}),
      fetchStatusFresh: vi.fn(async () => true),
    })
    vi.mocked(billingApi.cancelBillingOp).mockImplementation(
      (_, signal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          })
        }),
    )
    const plans = effectScope()
    onTestFinished(() => plans.stop())
    const payment = plans.run(() => useSubscriptionPaymentRecovery('plans'))!
    await vi.waitFor(() => expect(payment.canCancel.value).toBe(true))
    const cancel = payment.cancelPayment()
    await vi.waitFor(() =>
      expect(billingApi.cancelBillingOp).toHaveBeenCalledWith(
        recovery.billing_op_id,
        expect.any(AbortSignal),
      ),
    )
    plans.stop()
    await cancel

    vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
      ...operation,
      cancelable: false,
    })
    mountBillingTab()
    const banner = within(
      await screen.findByTestId('billing-banner-planCheckout'),
    )
    const refresh = await banner.findByRole('button', { name: 'Refresh' })
    expect(banner.queryByText('Complete verification')).not.toBeInTheDocument()
    expect(
      banner.queryByRole('button', { name: 'Cancel payment' }),
    ).not.toBeInTheDocument()

    vi.mocked(billingApi.getBillingOpStatus).mockResolvedValue({
      ...operation,
      status: 'failed',
      checkout_state: 'failed',
      cancelable: false,
    })
    await userEvent.click(refresh)
    await vi.waitFor(() => expect(refresh).not.toBeInTheDocument())
  })

  it('shows no banner while the operation read is in flight', async () => {
    distribution.isCloud = true
    onTestFinished(() => {
      distribution.isCloud = false
    })
    vi.mocked(billingApi.getBillingOpStatus).mockReturnValue(
      new Promise(() => {}),
    )
    arrange({ statusPaymentRecovery: SIGNUP_RECOVERY })
    await nextTick()

    expect(billingApi.getBillingOpStatus).toHaveBeenCalledWith('op-signup')
    expect(
      screen.queryByTestId('billing-banner-planNotStarted'),
    ).not.toBeInTheDocument()
  })

  it('offers View on Plans with no payment link when reading the operation fails', async () => {
    distribution.isCloud = true
    onTestFinished(() => {
      distribution.isCloud = false
    })
    vi.mocked(billingApi.getBillingOpStatus).mockRejectedValue(
      new Error('network down'),
    )
    arrange({ statusPaymentRecovery: SIGNUP_RECOVERY })

    const banner = await screen.findByTestId('billing-banner-planNotStarted')
    expect(banner).toHaveTextContent('Your plan hasn’t started')
    expect(banner).toHaveTextContent(
      'Your plan starts once the payment goes through.',
    )
    expect(
      within(banner).getByRole('link', { name: 'View on Plans' }),
    ).toHaveAttribute(
      'href',
      expect.stringContaining(
        'https://platform.test/profile/billing/plans?workspace=ws_1',
      ),
    )
    expect(
      within(banner).queryByRole('button', { name: 'Finish payment' }),
    ).not.toBeInTheDocument()
  })

  it('shows nothing on local ComfyUI even when the fact is served', () => {
    serveSignupOperation()
    arrange({ statusPaymentRecovery: SIGNUP_RECOVERY })

    expect(
      screen.queryByTestId('billing-banner-planNotStarted'),
    ).not.toBeInTheDocument()
  })

  it('shows nothing on Cloud when billing status serves no recovery', () => {
    distribution.isCloud = true
    onTestFinished(() => {
      distribution.isCloud = false
    })
    arrange()

    expect(
      screen.queryByTestId('billing-banner-planNotStarted'),
    ).not.toBeInTheDocument()
  })
})

describe('BillingTab refresh on return', () => {
  it('re-reads capabilities when the user returns to the tab on local', () => {
    const { refresh } = arrange()

    window.dispatchEvent(new Event('blur'))
    window.dispatchEvent(new Event('focus'))

    expect(refresh).toHaveBeenCalledOnce()
  })

  it('re-reads plan, balance and capabilities once when the user returns to the tab on Cloud', () => {
    distribution.isCloud = true
    onTestFinished(() => {
      distribution.isCloud = false
    })
    const { refresh } = arrange()
    const readAccount = vi.fn()
    onTestFinished(onBillingRefresh(readAccount))

    window.dispatchEvent(new Event('blur'))
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))

    expect(readAccount).toHaveBeenCalledExactlyOnceWith('account')
    expect(refresh).toHaveBeenCalledOnce()
  })

  it('reads nothing on a return to the Cloud tab before billing has initialized', () => {
    distribution.isCloud = true
    onTestFinished(() => {
      distribution.isCloud = false
    })
    const readAccount = vi.fn()
    onTestFinished(onBillingRefresh(readAccount))
    const { refresh } = arrange({ isInitialized: false })

    window.dispatchEvent(new Event('blur'))
    window.dispatchEvent(new Event('focus'))

    expect(readAccount).not.toHaveBeenCalled()
    expect(refresh).not.toHaveBeenCalled()
  })
})

describe('BillingTab reopened on Cloud after the plan changed elsewhere', () => {
  const yearly: SubscriptionInfo = {
    ...activeSubscription,
    duration: 'ANNUAL',
    planSlug: 'pro-yearly',
  }

  function openThenClose(changedElsewhere: Scenario) {
    distribution.isCloud = true
    onTestFinished(() => {
      distribution.isCloud = false
    })
    vi.mocked(useFeatureFlags().flags).billingControlEnabled = true
    const served = reactive<Scenario>({
      subscription: yearly,
      canReactivate: true,
      canRevertScheduledChange: true,
    })
    const { unmount } = arrange(served)
    unmount()
    const settles: Array<(read: 'served' | 'failed') => void> = []
    onTestFinished(
      onBillingRefresh(
        () =>
          new Promise<void>((resolve, reject) => {
            settles.push((read) => {
              if (read === 'failed') return reject(new Error('offline'))
              Object.assign(served, changedElsewhere)
              resolve()
            })
          }),
      ),
    )
    const settleRead = async (read: 'served' | 'failed') => {
      settles.forEach((settle) => settle(read))
      await nextTick()
      await nextTick()
    }
    return { settleRead }
  }

  const cancelScheduled: Scenario = {
    subscription: {
      ...yearly,
      isCancelled: true,
      endDate: '2026-10-28T00:00:00Z',
    },
    subscriptionStatus: 'canceled',
  }

  it('shows the plan ending with Resume plan on the banner and the plan row once the re-read lands', async () => {
    const { settleRead } = openThenClose(cancelScheduled)

    mountBillingTab()
    await settleRead('served')

    expect(screen.getByRole('status')).toHaveTextContent(
      'Your Pro plan ends on October 28, 2026',
    )
    expect(screen.getAllByRole('button', { name: 'Resume plan' })).toHaveLength(
      2,
    )
  })

  it('shows a change scheduled elsewhere with Stay on plan', async () => {
    const { settleRead } = openThenClose({
      subscription: {
        ...yearly,
        scheduledChange: {
          plan_slug: 'creator-yearly',
          effective_at: '2026-10-28T00:00:00Z',
          team_credit_stop: null,
        },
      },
    })

    mountBillingTab()
    await settleRead('served')

    expect(
      within(screen.getByTestId('billing-plan-row')).getByRole('button', {
        name: 'Stay on Pro',
      }),
    ).toBeVisible()
  })

  it.for(['pending', 'failed'] as const)(
    'keeps the plan it already showed while the re-read is %s',
    async (read) => {
      const { settleRead } = openThenClose(cancelScheduled)

      mountBillingTab()
      await (read === 'failed' ? settleRead('failed') : nextTick())

      expect(
        within(screen.getByTestId('billing-plan-row')).getByRole('link', {
          name: 'Manage',
        }),
      ).toBeVisible()
      expect(
        screen.queryByTestId('billing-plan-skeleton'),
      ).not.toBeInTheDocument()
      expect(screen.queryByTestId('billing-load-error')).not.toBeInTheDocument()
    },
  )
})

describe('BillingTab projects owner notice', () => {
  it('shows the notice above the Plan section when can_view_projects_owner_notice is true', () => {
    localStorage.clear()
    onTestFinished(() => localStorage.clear())
    arrange({ canViewProjectsOwnerNotice: true })

    const notice = screen.getByTestId('billing-projects-owner-notice')
    expect(notice).toBeVisible()
    expect(notice).toHaveTextContent(
      'Members will stop seeing the credit balance',
    )
    expect(notice).toHaveTextContent(
      'When Projects turns on for this workspace, only owners and workspace admins will see the credit balance and workspace spend. Members keep their own usage. Nothing to do on your end.',
    )
    expect(notice).not.toHaveTextContent('alert if credits run out')
    expect(
      within(notice).getByRole('button', { name: 'Dismiss' }),
    ).toBeVisible()

    const planSection = screen.getByTestId('billing-plan-section')
    expect(
      notice.compareDocumentPosition(planSection) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0)
  })

  it.for([
    { label: 'false', canViewProjectsOwnerNotice: false },
    { label: 'absent', canViewProjectsOwnerNotice: undefined },
  ])(
    'hides the notice when can_view_projects_owner_notice is $label',
    ({ canViewProjectsOwnerNotice }) => {
      localStorage.clear()
      onTestFinished(() => localStorage.clear())
      arrange({ canViewProjectsOwnerNotice })

      expect(
        screen.queryByTestId('billing-projects-owner-notice'),
      ).not.toBeInTheDocument()
    },
  )

  it('hides on Dismiss and persists across remount for the same workspace, not another', async () => {
    localStorage.clear()
    onTestFinished(() => localStorage.clear())
    const user = userEvent.setup()
    const first = arrange({ canViewProjectsOwnerNotice: true })

    const notice = screen.getByTestId('billing-projects-owner-notice')
    await user.click(within(notice).getByRole('button', { name: 'Dismiss' }))

    expect(
      screen.queryByTestId('billing-projects-owner-notice'),
    ).not.toBeInTheDocument()

    first.unmount()
    const second = mountBillingTab()
    expect(
      screen.queryByTestId('billing-projects-owner-notice'),
    ).not.toBeInTheDocument()

    second.unmount()
    activateBillingScope('actor-a', 'workspace-b')
    mountBillingTab()
    expect(screen.getByTestId('billing-projects-owner-notice')).toBeVisible()
  })
})
