import type { BillingStatusBannerKind } from '@comfyorg/account-core/billing'
import type {
  BillingStatus,
  BillingSubscriptionStatus,
  Plan,
  TeamCreditStops,
  TeamCreditStopSummary,
} from '@comfyorg/billing-core'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { fromAny } from '@total-typescript/shoehorn'
import { getActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, nextTick, ref, toRef } from 'vue'
import { createI18n } from 'vue-i18n'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import enMessages from '@/locales/en/main.json'
import SubscriptionPanelContentWorkspace from '@/platform/account/components/SubscriptionPanelContentWorkspace.vue'
import { useWorkspaceDialogs } from '@/platform/account/composables/useWorkspaceDialogs'
import {
  endingNoticeStartsAtFact,
  runDeniedPaymentPastDueFact,
  serveBillingNotices,
} from '@/platform/billing/composables/__mocks__/useBillingCapabilities'
import type {
  BillingType,
  SubscriptionInfo,
} from '@/platform/billing/composables/types'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useBillingDialogs } from '@/platform/billing/composables/useBillingDialogs'
import { useBillingRouting } from '@/platform/billing/composables/useBillingRouting'
import { useBillingUI } from '@/platform/billing/composables/useBillingUI'
import { useSubscriptionPaywall } from '@/platform/billing/composables/useSubscriptionPaywall'
import { useBillingOperationStore } from '@/platform/billing/stores/billingOperationStore'
import { useWorkspaceBillingStateStore } from '@/platform/billing/stores/workspaceBillingStateStore'
import * as tierPricing from '@/platform/billing/subscription/constants/tierPricing'
import { receiveServerFact } from '@/platform/serverFacts/serverFact'
import { useWorkspaceUI } from '@/platform/workspace/composables/useWorkspaceUI'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

const mockDistributionState = vi.hoisted(() => ({ isCloud: true }))
const mockBillingBanner = vi.hoisted(() => ({
  kind: null as BillingStatusBannerKind | null,
  legacyKind: null as BillingStatusBannerKind | null,
}))

vi.mock<unknown>(
  import('@/platform/billing/composables/useBillingBanner'),
  async () => {
    const { computed } = await import('vue')
    return {
      useBillingBanner: () => ({
        kind: computed(() => mockBillingBanner.kind),
        audience: computed(() => null),
        dismiss: vi.fn(),
      }),
    }
  },
)

vi.mock<unknown>(
  import('@/platform/billing/legacy160/platform/billing/composables/useBillingBanner'),
  async () => {
    const { computed } = await import('vue')
    return {
      useBillingBanner: () => ({
        kind: computed(() => mockBillingBanner.legacyKind),
        audience: computed(() => null),
        dismiss: vi.fn(),
      }),
    }
  },
)

vi.mock(import('@/platform/billing/composables/useBillingRouting'))
vi.mock(import('@/composables/useFeatureFlags'))

vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return mockDistributionState.isCloud
  },
}))

const RENEWAL_DATE_ISO = '2026-06-20T12:00:00Z'
const END_DATE_ISO = '2026-01-20T12:00:00Z'

function formatPanelDate(isoDate: string) {
  return new Date(isoDate).toLocaleDateString('en', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

// The panel displays the subscribed credit stop's per-month price; monthly and
// yearly stops are both per-month figures.
const teamCreditStops: TeamCreditStops = {
  default_stop_index: 1,
  stops: [
    {
      id: 'team_700',
      credits: 147700,
      monthly: {
        action: 'subscribe',
        list_price_cents: 70000,
        price_cents: 66500,
        period_charge_cents: 66500,
      },
      yearly: {
        action: 'subscribe',
        list_price_cents: 70000,
        price_cents: 63000,
        period_charge_cents: 756000,
      },
    },
    {
      id: 'team_2500',
      credits: 527500,
      monthly: {
        action: 'subscribe',
        list_price_cents: 250000,
        price_cents: 225000,
        period_charge_cents: 225000,
      },
      yearly: {
        action: 'subscribe',
        list_price_cents: 250000,
        price_cents: 200000,
        period_charge_cents: 2400000,
      },
    },
  ],
}

const mockSubscriptionStatus = ref<BillingSubscriptionStatus>('active')
const mockBillingStatus = ref<BillingStatus>('paid')
const mockBillingType = ref<BillingType>('workspace')
const mockSubscriptionDuration = ref<'MONTHLY' | 'ANNUAL' | null>('MONTHLY')
const mockRenewalDate = ref<string | null>(RENEWAL_DATE_ISO)
const mockEndDate = ref<string | null>(END_DATE_ISO)
const mockScheduledChange = ref<SubscriptionInfo['scheduledChange']>(null)

function scheduledChange(
  planSlug: string,
  effectiveAt: string,
): NonNullable<SubscriptionInfo['scheduledChange']> {
  return {
    plan_slug: planSlug,
    effective_at: effectiveAt,
    team_credit_stop: null,
  }
}
const mockHasSubscription = ref(true)
const mockIsActiveSubscription = ref(true)

const mockCanManageSubscription = ref(true)
const mockCanManageSubscriptionLifecycle = ref(true)

const mockCanReactivatePlan = ref(true)
const mockCanOpenPricingSurface = ref(true)
const mockShouldUseWorkspaceBilling = ref(true)

const mockCanLeaveWorkspace = ref(true)
const mockTeamCreditStops = ref<TeamCreditStops | null>(teamCreditStops)
const mockCurrentTeamCreditStop = ref<TeamCreditStopSummary | null>({
  id: 'team_700',
  credits_monthly: 147700,
  stop_usd: 700,
})

type MenuUiConfig = {
  workspaceMenuAction: 'delete' | null
  workspaceMenuDisabledTooltip: string | null
}

const ownerUiConfig: MenuUiConfig = {
  workspaceMenuAction: 'delete',
  workspaceMenuDisabledTooltip:
    'workspacePanel.menu.deleteWorkspaceDisabledTooltip',
}
const memberUiConfig: MenuUiConfig = {
  workspaceMenuAction: null,
  workspaceMenuDisabledTooltip: null,
}
const personalUiConfig: MenuUiConfig = {
  workspaceMenuAction: null,
  workspaceMenuDisabledTooltip: null,
}
const mockUiConfig = ref<MenuUiConfig>(ownerUiConfig)
const mockCanEditWorkspace = ref(true)

const mockSubscriptionTier = ref<SubscriptionInfo['tier']>('PRO')
const mockPlanSlug = ref('team-monthly')
const mockHasTeamPlan = ref(true)
const mockPlans = ref<Plan[]>([
  {
    slug: 'pro-annual',
    tier: 'PRO',
    duration: 'ANNUAL',
    price_cents: 96000,
    credits_cents: 253200,
    max_seats: 1,
    action: 'subscribe',
    availability: { available: true },
    seat_summary: {
      seat_count: 1,
      total_cost_cents: 96000,
      total_credits_cents: 253200,
    },
  },
])

const mockSubscription = computed<SubscriptionInfo | null>(() =>
  mockHasSubscription.value
    ? {
        isActive: true,
        tier: mockSubscriptionTier.value,
        duration: mockSubscriptionDuration.value,
        planSlug: mockPlanSlug.value,
        scheduledChange: mockScheduledChange.value,
        renewalDate: mockRenewalDate.value,
        endDate: mockEndDate.value,
        isCancelled: mockSubscriptionStatus.value === 'canceled',
        hasFunds: true,
        agentHasFunds: true,
      }
    : null,
)
const mockIsTeamPlan = computed(
  () => mockHasSubscription.value && mockHasTeamPlan.value,
)

const mockIsLoading = ref(false)
const mockError = ref<string | null>(null)

vi.mock(import('@/platform/billing/composables/useBillingContext'))

const mockIsTeamPlanCanceled = computed(
  () => mockHasTeamPlan.value && (mockSubscription.value?.isCancelled ?? false),
)
const mockIsSubscriptionCanceled = computed(
  () => mockSubscription.value?.isCancelled ?? false,
)

vi.mock(import('@/platform/billing/composables/useBillingUI'))
vi.mock(import('@/platform/workspace/composables/useWorkspaceUI'))

vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))

vi.mock(import('@/platform/billing/composables/useBillingDialogs'))

vi.mock(import('@/platform/billing/composables/useSubscriptionPaywall'))
vi.mock(import('@/platform/account/composables/useWorkspaceDialogs'))

vi.mock(
  import('@/platform/billing/subscription/composables/useSubscriptionDialog'),
)

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
})

const CreditsTileStub = {
  props: ['zeroState', 'inactivePlan'],
  template:
    '<div data-testid="credits-tile" :data-zero-state="String(zeroState)" :data-inactive-plan="String(inactivePlan)" />',
}

const SubscriptionFooterLinksStub = {
  props: ['showInvoiceHistory'],
  template:
    '<div data-testid="subscription-footer-links" :data-show-invoice-history="String(showInvoiceHistory)" />',
}

const BadgeStub = {
  props: ['severity'],
  template: '<span :data-severity="severity"><slot /></span>',
}

function renderComponent({ stubFooter = true } = {}) {
  return render(SubscriptionPanelContentWorkspace, {
    global: {
      plugins: [getActivePinia()!, i18n],
      stubs: {
        CreditsTile: CreditsTileStub,
        ...(stubFooter
          ? { SubscriptionFooterLinks: SubscriptionFooterLinksStub }
          : {}),
        Badge: BadgeStub,
      },
    },
  })
}

describe('SubscriptionPanelContentWorkspace', () => {
  beforeEach(() => {
    const billing = useBillingContext()
    billing.type = computed(() => mockBillingType.value)
    billing.canAccessSubscriptionFeatures = computed(
      () => mockIsActiveSubscription.value,
    )
    billing.isFreeTier = computed(() => mockSubscriptionTier.value === 'FREE')
    billing.billingStatus = computed(() => mockBillingStatus.value)
    billing.subscriptionStatus = computed(() => mockSubscriptionStatus.value)
    billing.isTeamPlan = mockIsTeamPlan
    billing.subscription = mockSubscription
    billing.plans = computed(() => mockPlans.value)
    billing.teamCreditStops = computed(() => mockTeamCreditStops.value)
    billing.currentTeamCreditStop = computed(
      () => mockCurrentTeamCreditStop.value,
    )
    billing.isLoading = mockIsLoading
    billing.error = mockError
    vi.mocked(billing.getMaxSeats).mockReturnValue(5)
    vi.mocked(useBillingContext).mockReturnValue(billing)
    const billingRouting = vi.mocked(useBillingRouting())
    billingRouting.shouldUseWorkspaceBilling = computed(
      () => mockShouldUseWorkspaceBilling.value,
    )
    const workspaceUI = vi.mocked(useBillingUI())
    const defaultPermissions = workspaceUI.permissions.value
    workspaceUI.permissions = computed(() => ({
      ...defaultPermissions,
      canManageSubscription: receiveServerFact(
        'can_manage_subscription',
        mockCanManageSubscription.value,
      ),
      canManageSubscriptionLifecycle: receiveServerFact(
        'can_manage_subscription',
        mockCanManageSubscriptionLifecycle.value,
      ),
    }))
    serveBillingNotices(() => ({
      isTeamPlan: mockHasTeamPlan.value,
      tier: mockSubscriptionTier.value,
      isCancelled: mockSubscriptionStatus.value === 'canceled',
      endDate: mockEndDate.value,
    }))
    useBillingCapabilities().canLeaveWorkspace = computed(() =>
      receiveServerFact('can_leave_workspace', mockCanLeaveWorkspace.value),
    )
    useBillingCapabilities().leaveWorkspaceDenial = computed(() =>
      mockCanLeaveWorkspace.value ? undefined : 'personal_workspace_creator',
    )
    useBillingCapabilities().canEditWorkspace = computed(() =>
      receiveServerFact('can_edit_workspace', mockCanEditWorkspace.value),
    )
    workspaceUI.canReactivatePlan = computed(() => mockCanReactivatePlan.value)
    workspaceUI.canOpenPricingSurface = computed(
      () => mockCanOpenPricingSurface.value,
    )
    const membershipUI = useWorkspaceUI()
    const defaultUiConfig = membershipUI.uiConfig.value
    membershipUI.uiConfig = computed(() => ({
      ...defaultUiConfig,
      ...mockUiConfig.value,
    }))
    const isInPersonalWorkspace = toRef(
      useTeamWorkspaceStore(),
      'isInPersonalWorkspace',
    )
    workspaceUI.isInPersonalWorkspace = computed(
      () => isInPersonalWorkspace.value,
    )
    workspaceUI.canAccessSubscriptionFeatures = computed(
      () => mockIsActiveSubscription.value,
    )
    workspaceUI.isSubscriptionCancelled = computed(
      () => mockIsSubscriptionCanceled.value,
    )
    workspaceUI.isTeamPlanCancelled = computed(
      () => mockIsTeamPlanCanceled.value,
    )
    mockDistributionState.isCloud = true
    mockBillingBanner.kind = null
    mockBillingBanner.legacyKind = null
    mockSubscriptionStatus.value = 'active'
    mockBillingStatus.value = 'paid'
    mockBillingType.value = 'workspace'
    mockRenewalDate.value = RENEWAL_DATE_ISO
    mockEndDate.value = END_DATE_ISO
    mockScheduledChange.value = null
    mockHasSubscription.value = true
    mockIsActiveSubscription.value = true
    Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: false })
    Object.assign(useWorkspaceBillingStateStore(), {
      isWorkspaceSubscribed: true,
    })
    mockCanManageSubscription.value = true
    mockCanManageSubscriptionLifecycle.value = true
    useBillingCapabilities().canCancel = computed(() => true)
    useBillingCapabilities().canReactivate = computed(() => true)
    useBillingCapabilities().canChangeSeats = computed(() => true)
    useBillingCapabilities().canSubscribeSelfServe = computed(() => true)
    mockCanReactivatePlan.value = true
    mockShouldUseWorkspaceBilling.value = true
    mockCanOpenPricingSurface.value = true
    mockCanLeaveWorkspace.value = true
    mockUiConfig.value = ownerUiConfig
    mockCanEditWorkspace.value = true
    mockSubscriptionTier.value = 'PRO'
    mockPlanSlug.value = 'team-monthly'
    mockHasTeamPlan.value = true
    mockSubscriptionDuration.value = 'MONTHLY'
    mockTeamCreditStops.value = teamCreditStops
    mockCurrentTeamCreditStop.value = {
      id: 'team_700',
      credits_monthly: 147700,
      stop_usd: 700,
    }
    mockIsLoading.value = false
    mockError.value = null
    Object.assign(useBillingOperationStore(), { isSettingUp: false })
    Object.assign(useBillingOperationStore(), {
      subscriptionActionOperation: undefined,
    })
  })

  it('does not render Activating or Contact sales on the Plan & credits panel', () => {
    mockSubscriptionStatus.value = 'active'
    renderComponent()

    expect(screen.queryByText(/Activating your/)).not.toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: 'Contact sales' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Contact sales' }),
    ).not.toBeInTheDocument()
  })

  it('keeps verification available in settings without exposing its URL', async () => {
    const actionUrl = 'https://verify.example/sensitive-token'
    const open = vi.spyOn(window, 'open').mockReturnValue({} as Window)
    Object.assign(useBillingOperationStore(), { isSettingUp: true })
    Object.assign(useBillingOperationStore(), {
      subscriptionActionOperation: { actionUrl },
    })
    const { container } = renderComponent()

    expect(open).not.toHaveBeenCalled()
    expect(container.innerHTML).not.toContain(actionUrl)
    await userEvent.click(
      screen.getByRole('button', { name: 'Complete verification' }),
    )
    expect(open).toHaveBeenCalledWith(
      actionUrl,
      '_blank',
      'noopener,noreferrer',
    )
  })

  it('hides verification from users without billing permission', () => {
    Object.assign(useBillingOperationStore(), { isSettingUp: true })
    mockCanManageSubscription.value = false
    useBillingCapabilities().canChangeSeats = computed(() => false)
    useBillingCapabilities().canSubscribeSelfServe = computed(() => false)
    Object.assign(useBillingOperationStore(), {
      subscriptionActionOperation: {
        actionUrl: 'https://verify.example/sensitive-token',
      },
    })

    renderComponent()

    expect(
      screen.queryByRole('button', { name: 'Complete verification' }),
    ).not.toBeInTheDocument()
  })

  it('renders the subscribed credit stop price and renewal subtitle', () => {
    renderComponent()

    expect(screen.getByText('Team')).toBeInTheDocument()
    // Monthly subscription on team_700 -> monthly.price_cents 66500 -> $665.
    expect(screen.getByText('$665')).toBeInTheDocument()
    expect(screen.getByText('USD / mo')).toBeInTheDocument()
    expect(screen.queryByText('USD / mo / member')).not.toBeInTheDocument()
    expect(
      screen.getByText(`Renews on ${formatPanelDate(RENEWAL_DATE_ISO)}`),
    ).toBeInTheDocument()
    expect(screen.getByTestId('subscription-footer-links')).toBeInTheDocument()
    expect(screen.getByTestId('subscription-footer-links')).toHaveAttribute(
      'data-show-invoice-history',
      'true',
    )
  })

  describe('sales-managed tiers (FE-1662)', () => {
    const runtimeTier = (tier: string) =>
      fromAny<SubscriptionInfo['tier'], unknown>(tier)

    // Mirrors billing-api hideLifecycleCapabilities: lifecycle actions and the
    // self-serve catalog close, credit top-up stays open.
    function useSalesManagedCapabilities() {
      useBillingCapabilities().canCancel = computed(() => false)
      useBillingCapabilities().canReactivate = computed(() => false)
      useBillingCapabilities().canChangeSeats = computed(() => false)
      useBillingCapabilities().canSubscribeSelfServe = computed(() => false)
      useBillingCapabilities().planKind = computed(() =>
        receiveServerFact('plan_kind', 'sales_managed'),
      )
      mockCanReactivatePlan.value = false
      mockCanOpenPricingSurface.value = false
    }

    function useEnterprisePlan() {
      mockHasTeamPlan.value = false
      mockSubscriptionTier.value = 'ENTERPRISE'
      mockPlanSlug.value = 'enterprise_monthly'
      mockCurrentTeamCreditStop.value = null
      useSalesManagedCapabilities()
    }

    it('renders Enterprise without price, benefits, or a plan-change action', () => {
      useEnterprisePlan()
      renderComponent()

      expect(screen.getByText('Enterprise')).toBeInTheDocument()
      expect(screen.queryByText('$665')).not.toBeInTheDocument()
      expect(screen.queryByText('USD / mo')).not.toBeInTheDocument()
      expect(screen.queryByText('Your plan includes:')).not.toBeInTheDocument()
      expect(
        screen.queryByText('View more details about plans & pricing'),
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: /change plan|upgrade plan/i }),
      ).not.toBeInTheDocument()
      expect(
        screen.getByText(`Renews on ${formatPanelDate(RENEWAL_DATE_ISO)}`),
      ).toBeInTheDocument()
    })

    it('keeps Billing & invoices open on an Enterprise plan', () => {
      useEnterprisePlan()
      renderComponent()

      expect(
        screen.getByRole('button', { name: 'Billing & invoices' }),
      ).toBeInTheDocument()
    })

    it('hides Reactivate for a cancelled Enterprise plan', () => {
      useEnterprisePlan()
      mockSubscriptionStatus.value = 'canceled'
      renderComponent()

      expect(
        screen.queryByRole('button', { name: /resume subscription/i }),
      ).not.toBeInTheDocument()
    })

    it('offers no subscribe or reactivate path for an ended Enterprise plan', () => {
      useEnterprisePlan()
      mockSubscriptionStatus.value = 'ended'
      mockIsActiveSubscription.value = false
      renderComponent()

      expect(screen.getByText('Enterprise')).toBeInTheDocument()
      expect(
        screen.queryByRole('button', {
          name: /subscribe|resume subscription/i,
        }),
      ).not.toBeInTheDocument()
    })

    it('marks an ended Enterprise plan inactive without the state card', () => {
      useEnterprisePlan()
      mockSubscriptionStatus.value = 'ended'
      mockIsActiveSubscription.value = false
      renderComponent()

      expect(screen.getByTestId('plan-status-badge')).toHaveTextContent(
        'Inactive',
      )
      expect(screen.getByTestId('plan-status-badge')).toHaveAttribute(
        'data-severity',
        'secondary',
      )
      expect(
        screen.queryByTestId('subscription-state-card'),
      ).not.toBeInTheDocument()
    })

    it('marks an ended Personal plan inactive when it cannot self-serve', () => {
      Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: true })
      mockIsActiveSubscription.value = false
      mockSubscriptionStatus.value = 'ended'
      mockBillingStatus.value = 'inactive'
      useBillingCapabilities().canSubscribeSelfServe = computed(() => false)
      renderComponent()

      expect(screen.getByTestId('plan-status-badge')).toHaveTextContent(
        'Inactive',
      )
      expect(
        screen.queryByTestId('subscription-state-card'),
      ).not.toBeInTheDocument()
    })

    // FE-2035: an Enterprise end date is an agreed ending set through sales,
    // often months ahead. It must never borrow the self-serve canceled
    // treatment.
    describe('end-dated Enterprise plan still running', () => {
      const NOW = new Date('2026-09-03T12:00:00Z')
      const DAY = 24 * 60 * 60 * 1000

      // The project vitest setup fakes timers for every test, so pinning the
      // clock is just a setSystemTime away.
      beforeEach(() => {
        vi.setSystemTime(NOW)
        useEnterprisePlan()
        mockSubscriptionStatus.value = 'canceled'
      })

      function endInDays(days: number): string {
        const iso = new Date(NOW.getTime() + days * DAY).toISOString()
        mockEndDate.value = iso
        return iso
      }

      it('renders as a plainly active plan outside the ending notice window', () => {
        endInDays(30)
        renderComponent()

        expect(screen.getByText('Enterprise')).toBeInTheDocument()
        expect(screen.queryByText('Canceled')).not.toBeInTheDocument()
        expect(screen.queryByText('Inactive')).not.toBeInTheDocument()
        expect(
          screen.queryByTestId('subscription-state-card'),
        ).not.toBeInTheDocument()
        expect(screen.queryByText(/^Ends on/)).not.toBeInTheDocument()
        // Deliberately no date row at all: Enterprise contracts are billed
        // yearly upfront and an end-dated one will not renew, so "Renews on"
        // would be a false claim (decided with Sonam).
        expect(screen.queryByText(/^Renews on/)).not.toBeInTheDocument()
      })

      it('keeps the quiet treatment inside the window, with only the end date line', () => {
        const iso = endInDays(10)
        renderComponent()

        expect(screen.queryByText('Canceled')).not.toBeInTheDocument()
        expect(
          screen.queryByTestId('subscription-state-card'),
        ).not.toBeInTheDocument()
        expect(
          screen.getByText(`Ends on ${formatPanelDate(iso)}`),
        ).toBeInTheDocument()
      })

      it.for([
        { enabled: true, startsInFuture: true, showsEndDate: false },
        { enabled: false, startsInFuture: true, showsEndDate: false },
        { enabled: true, startsInFuture: false, showsEndDate: true },
        { enabled: false, startsInFuture: false, showsEndDate: true },
      ])(
        'selects notice timing with new UX $enabled and future start $startsInFuture',
        ({ enabled, startsInFuture, showsEndDate }) => {
          vi.mocked(useFeatureFlags().flags).billingNewUxEnabled = enabled
          const iso = endInDays(10)
          useBillingCapabilities().endingNoticeStartsAt = computed(() =>
            receiveServerFact(
              'ending_notice_starts_at',
              startsInFuture
                ? new Date(NOW.getTime() + DAY).toISOString()
                : null,
            ),
          )

          renderComponent()

          expect(
            screen.queryByText(`Ends on ${formatPanelDate(iso)}`) !== null,
          ).toBe(showsEndDate)
        },
      )

      // The capability alone decides Reactivate — the server closes it for
      // sales-managed tiers (hideLifecycleCapabilities), and the client adds
      // no guard of its own on top (settled with the reviewer on #16934).
      it('hides Reactivate while the capability resolves false', () => {
        endInDays(10)
        mockCanReactivatePlan.value = false
        renderComponent()

        expect(
          screen.queryByRole('button', { name: /resume subscription/i }),
        ).not.toBeInTheDocument()
      })

      it('follows the capability if it ever resolves true', () => {
        endInDays(10)
        mockCanReactivatePlan.value = true
        renderComponent()

        expect(
          screen.getByRole('button', { name: /resume subscription/i }),
        ).toBeInTheDocument()
      })

      it('names what stopped once the plan has ended (FE-2886)', () => {
        endInDays(-5)
        mockSubscriptionStatus.value = 'ended'
        renderComponent()

        expect(
          screen.getByText(
            "You can't run workflows or add new members. Contact sales to restore access.",
          ),
        ).toBeInTheDocument()
      })

      it('keeps the subtitle away while the plan still runs', () => {
        endInDays(30)
        renderComponent()

        expect(
          screen.queryByText(
            "You can't run workflows or add new members. Contact sales to restore access.",
          ),
        ).not.toBeInTheDocument()
      })

      it('falls back to the stock cancelled treatment without an end date', () => {
        mockEndDate.value = null
        renderComponent()

        expect(screen.getByText('Canceled')).toBeInTheDocument()
        expect(
          screen.getByTestId('subscription-state-card'),
        ).toBeInTheDocument()
      })

      it('falls back to the stock cancelled treatment on an unreadable end date', () => {
        mockEndDate.value = 'not-a-date'
        renderComponent()

        expect(screen.getByText('Canceled')).toBeInTheDocument()
        expect(
          screen.getByTestId('subscription-state-card'),
        ).toBeInTheDocument()
      })

      it('restores the normal presentation when the end date clears between polls', async () => {
        const iso = endInDays(10)
        renderComponent()

        expect(
          screen.getByText(`Ends on ${formatPanelDate(iso)}`),
        ).toBeInTheDocument()

        // A webhook outage or reordering can clear cancel_at, flipping the
        // workspace back to plainly active with a renewal date. Nothing is
        // latched, so the presentation must follow the data.
        mockSubscriptionStatus.value = 'active'
        mockEndDate.value = null
        mockRenewalDate.value = RENEWAL_DATE_ISO
        await nextTick()

        expect(
          screen.getByText(`Renews on ${formatPanelDate(RENEWAL_DATE_ISO)}`),
        ).toBeInTheDocument()
        expect(screen.queryByText(/^Ends on/)).not.toBeInTheDocument()
        expect(screen.queryByText('Canceled')).not.toBeInTheDocument()
        expect(
          screen.queryByTestId('subscription-state-card'),
        ).not.toBeInTheDocument()
      })

      it.for([
        { enabled: true, showsCancelled: true },
        { enabled: false, showsCancelled: true },
      ])(
        'selects Enterprise treatment with new UX $enabled when no notice start is served',
        ({ enabled, showsCancelled: showsCanceled }) => {
          vi.mocked(useFeatureFlags().flags).billingNewUxEnabled = enabled
          const iso = endInDays(30)
          useBillingCapabilities().endingNoticeStartsAt =
            endingNoticeStartsAtFact(null)
          renderComponent()

          expect(screen.queryByText('Canceled') !== null).toBe(showsCanceled)
          expect(screen.queryByTestId('subscription-state-card') !== null).toBe(
            showsCanceled,
          )
          expect(
            screen.queryByText(`Ends on ${formatPanelDate(iso)}`) !== null,
          ).toBe(showsCanceled)
        },
      )
    })

    it('renders an unrecognized tier as Current plan without catalog content', () => {
      mockHasTeamPlan.value = false
      mockSubscriptionTier.value = runtimeTier('GALACTIC')
      mockPlanSlug.value = 'galactic_monthly'
      mockCurrentTeamCreditStop.value = null
      useSalesManagedCapabilities()
      renderComponent()

      expect(screen.getByText('Current plan')).toBeInTheDocument()
      expect(screen.queryByText('$665')).not.toBeInTheDocument()
      expect(screen.queryByText('USD / mo')).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: /change plan|upgrade plan/i }),
      ).not.toBeInTheDocument()
      expect(
        screen.getByText(`Renews on ${formatPanelDate(RENEWAL_DATE_ISO)}`),
      ).toBeInTheDocument()
    })

    it('labels a scheduled change to Enterprise outside the self-serve catalog', () => {
      mockScheduledChange.value = scheduledChange(
        'enterprise_monthly',
        END_DATE_ISO,
      )
      renderComponent()

      expect(
        screen.getByText(
          `Changes to Enterprise on ${formatPanelDate(END_DATE_ISO)}`,
        ),
      ).toBeInTheDocument()
    })
  })

  it('shows a scheduled plan change instead of the renewal date', () => {
    mockScheduledChange.value = scheduledChange('pro-annual', END_DATE_ISO)
    renderComponent()

    expect(
      screen.getByText(`Changes to Pro on ${formatPanelDate(END_DATE_ISO)}`),
    ).toBeInTheDocument()
    expect(screen.queryByText(/^Renews on/i)).not.toBeInTheDocument()
  })

  it('does not show an incomplete scheduled plan change', () => {
    mockScheduledChange.value = scheduledChange('missing-plan', END_DATE_ISO)
    renderComponent()

    expect(screen.queryByText(/^Changes to/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/^Renews on/i)).not.toBeInTheDocument()
  })

  it.for([null, 'not-a-date', '2026-02-31T12:00:00Z'])(
    'omits renewal copy when the active renewal date is %s',
    (renewalDate) => {
      mockRenewalDate.value = renewalDate
      renderComponent()

      expect(screen.queryByText(/^Renews on/i)).not.toBeInTheDocument()
      expect(screen.queryByText(/Invalid Date/i)).not.toBeInTheDocument()
    },
  )

  it('uses the yearly stop price for an annual subscription, still shown per month', () => {
    mockSubscriptionDuration.value = 'ANNUAL'
    mockCurrentTeamCreditStop.value = {
      id: 'team_2500',
      credits_monthly: 527500,
      stop_usd: 2500,
    }
    renderComponent()

    // team_2500 yearly.price_cents 200000 -> $2,000, labeled per month.
    expect(screen.getByText('$2,000')).toBeInTheDocument()
    expect(screen.getByText('USD / mo')).toBeInTheDocument()
  })

  it('omits the price when the subscription duration is unknown', () => {
    mockSubscriptionDuration.value = null
    mockCurrentTeamCreditStop.value = {
      id: 'team_2500',
      credits_monthly: 527500,
      stop_usd: 2500,
    }
    renderComponent()

    expect(screen.queryByText('$2,250')).not.toBeInTheDocument()
    expect(screen.queryByText('$2,000')).not.toBeInTheDocument()
    expect(screen.queryByText('USD / mo')).not.toBeInTheDocument()
    expect(screen.getByText('Team')).toBeInTheDocument()
    expect(
      screen.getByText(`Renews on ${formatPanelDate(RENEWAL_DATE_ISO)}`),
    ).toBeInTheDocument()
  })

  it('falls back to the per-member tier price until stops resolve', () => {
    mockTeamCreditStops.value = null
    mockCurrentTeamCreditStop.value = null
    renderComponent()

    expect(screen.getByText('$100')).toBeInTheDocument()
    expect(screen.getByText('USD / mo / member')).toBeInTheDocument()
  })

  it('falls back to the per-member price when the subscribed stop id is stale', () => {
    mockCurrentTeamCreditStop.value = {
      id: 'team_unknown',
      credits_monthly: 1,
      stop_usd: 1,
    }
    renderComponent()

    expect(screen.getByText('$100')).toBeInTheDocument()
    expect(screen.getByText('USD / mo / member')).toBeInTheDocument()
    expect(console.warn).toHaveBeenCalledOnce()
  })

  it('shows cents when the subscribed stop price is not a whole dollar', () => {
    mockTeamCreditStops.value = {
      default_stop_index: 0,
      stops: [
        {
          id: 'team_700',
          credits: 147700,
          monthly: {
            action: 'subscribe',
            list_price_cents: 70000,
            price_cents: 66550,
            period_charge_cents: 66550,
          },
          yearly: {
            action: 'subscribe',
            list_price_cents: 70000,
            price_cents: 63000,
            period_charge_cents: 756000,
          },
        },
      ],
    }
    renderComponent()

    expect(screen.getByText('$665.50')).toBeInTheDocument()
  })

  it('wires Billing & invoices and Change plan actions for subscription managers', async () => {
    const user = userEvent.setup()
    renderComponent()

    await user.click(screen.getByRole('button', { name: 'Billing & invoices' }))
    expect(useBillingContext().manageSubscription).toHaveBeenCalledOnce()

    await user.click(screen.getByRole('button', { name: 'Change plan' }))
    expect(
      useSubscriptionPaywall().showSubscriptionDialog,
    ).toHaveBeenCalledOnce()
  })

  it('hides Change plan when the server denies seat changes to a client-side owner', () => {
    mockCanManageSubscription.value = true
    useBillingCapabilities().canChangeSeats = computed(() => false)
    renderComponent()

    expect(
      screen.getByRole('button', { name: 'Billing & invoices' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Change plan' }),
    ).not.toBeInTheDocument()
  })

  it('preserves local Manage billing and Invoice history actions', async () => {
    const user = userEvent.setup()
    mockDistributionState.isCloud = false
    renderComponent({ stubFooter: false })

    expect(
      screen.queryByRole('button', { name: 'Billing & invoices' }),
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Manage billing' }))
    expect(useBillingContext().manageSubscription).toHaveBeenCalledOnce()
    await user.click(screen.getByRole('button', { name: 'Invoice history' }))
    expect(useBillingContext().manageSubscription).toHaveBeenCalledTimes(2)
  })

  it('keeps a Personal workspace Team-plan member view read-only', async () => {
    const user = userEvent.setup()
    Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: true })
    mockCanManageSubscription.value = false
    mockCanManageSubscriptionLifecycle.value = false
    useBillingCapabilities().canCancel = computed(() => false)
    useBillingCapabilities().canReactivate = computed(() => false)
    useBillingCapabilities().canChangeSeats = computed(() => false)
    useBillingCapabilities().canSubscribeSelfServe = computed(() => false)
    mockCanLeaveWorkspace.value = true
    mockUiConfig.value = memberUiConfig
    mockCanEditWorkspace.value = false
    renderComponent()

    expect(screen.getByRole('heading', { name: 'Team' })).toBeInTheDocument()
    expect(screen.getByTestId('credits-tile')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Billing & invoices' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Change plan' }),
    ).not.toBeInTheDocument()
    expect(screen.getByText('Invite members')).toBeInTheDocument()
    expect(screen.getByTestId('subscription-footer-links')).toHaveAttribute(
      'data-show-invoice-history',
      'false',
    )
    await user.click(screen.getByRole('button', { name: 'More Options' }))
    expect(
      screen.queryByRole('menuitem', { name: 'Edit workspace details' }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('menuitem', { name: 'Leave Workspace' }),
    ).toBeInTheDocument()
  })

  it('uses Team-plan change copy in a Personal workspace', () => {
    Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: true })
    renderComponent()

    expect(
      screen.getByRole('button', { name: 'Change plan' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Upgrade plan' }),
    ).not.toBeInTheDocument()
  })

  it('keeps billing access in the ended state for an inactive paid Personal workspace', async () => {
    const user = userEvent.setup()
    mockBillingType.value = 'workspace'
    Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: true })
    mockIsActiveSubscription.value = false
    mockBillingStatus.value = 'inactive'
    renderComponent()

    expect(
      screen.queryByTestId('subscription-state-card'),
    ).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Free' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Billing & invoices' }))
    expect(useBillingContext().manageSubscription).toHaveBeenCalledOnce()
    expect(
      screen.getByRole('button', { name: 'Subscribe' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: 'Team' }),
    ).not.toBeInTheDocument()
  })

  it('shows subscribe prompt for an ended Standard plan in a Team workspace', () => {
    mockSubscriptionStatus.value = 'ended'
    mockSubscriptionTier.value = 'STANDARD'
    mockPlanSlug.value = 'standard-monthly'
    mockHasTeamPlan.value = false
    renderComponent()

    expect(
      screen.getByRole('heading', {
        name: 'This workspace is not on a subscription',
      }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Subscribe' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: 'Standard' }),
    ).not.toBeInTheDocument()
  })

  it.for(['paid', 'payment_failed', 'paused'] as BillingStatus[])(
    'keeps billing access for a non-terminal %s personal plan',
    (billingStatus) => {
      Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: true })
      mockIsActiveSubscription.value = false
      mockBillingStatus.value = billingStatus
      renderComponent()

      expect(screen.getByRole('heading', { name: 'Team' })).toBeInTheDocument()
      expect(
        screen.queryByTestId('subscription-state-card'),
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Subscribe' }),
      ).not.toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Billing & invoices' }),
      ).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Change plan' }),
      ).not.toBeInTheDocument()
    },
  )

  it('shows dated cancellation copy while a cancelled plan remains active', async () => {
    const user = userEvent.setup()
    mockSubscriptionStatus.value = 'canceled'
    mockScheduledChange.value = scheduledChange('pro-annual', RENEWAL_DATE_ISO)
    mockCanLeaveWorkspace.value = false
    renderComponent()

    expect(
      screen.getByText(
        `You won't be charged again. Your features remain active until ${formatPanelDate(END_DATE_ISO)}.`,
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText(`Ends on ${formatPanelDate(END_DATE_ISO)}`),
    ).toBeInTheDocument()
    expect(
      screen.queryByText(`Renews on ${formatPanelDate(RENEWAL_DATE_ISO)}`),
    ).not.toBeInTheDocument()
    expect(screen.queryByText(/^Changes to/i)).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Billing & invoices' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Change plan' }),
    ).not.toBeInTheDocument()

    await user.click(
      screen.getByRole('button', { name: 'Resume subscription' }),
    )
    expect(useBillingContext().resubscribe).toHaveBeenCalledOnce()
    expect(
      useSubscriptionPaywall().showSubscriptionDialog,
    ).not.toHaveBeenCalled()
  })

  it('drops the state card for an inactive ended subscription without a date', () => {
    mockSubscriptionStatus.value = 'ended'
    mockIsActiveSubscription.value = false
    Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: true })
    mockEndDate.value = null
    renderComponent()

    expect(
      screen.queryByTestId('subscription-state-card'),
    ).not.toBeInTheDocument()
    expect(screen.queryByText(/^Ends on/i)).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Subscribe' }),
    ).toBeInTheDocument()
  })

  it('preserves local inactive Team billing and invoice actions', async () => {
    const user = userEvent.setup()
    mockDistributionState.isCloud = false
    mockSubscriptionStatus.value = 'canceled'
    mockIsActiveSubscription.value = false
    Object.assign(useWorkspaceBillingStateStore(), {
      isWorkspaceSubscribed: false,
    })
    renderComponent({ stubFooter: false })

    expect(
      screen.getByRole('heading', { name: 'Inactive team subscription' }),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Billing & invoices' }))
    expect(useBillingContext().manageSubscription).toHaveBeenCalledOnce()
    await user.click(screen.getByRole('button', { name: 'Invoice history' }))
    expect(useBillingContext().manageSubscription).toHaveBeenCalledTimes(2)
  })

  it('renders an ended Team plan for its owner and routes reactivation to checkout', async () => {
    mockSubscriptionStatus.value = 'canceled'
    mockIsActiveSubscription.value = false
    Object.assign(useWorkspaceBillingStateStore(), {
      isWorkspaceSubscribed: false,
    })
    const user = userEvent.setup()
    renderComponent()

    expect(
      screen.queryByTestId('subscription-state-card'),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: 'Inactive team subscription' }),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        'Reactivate your Team plan to add more members and run workflows',
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Billing & invoices' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Resume subscription' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'More Options' }),
    ).toBeInTheDocument()
    expect(screen.getByTestId('credits-tile')).toHaveAttribute(
      'data-zero-state',
      'true',
    )
    expect(screen.getByTestId('credits-tile')).toHaveAttribute(
      'data-inactive-plan',
      'true',
    )
    expect(document.body.textContent).toContain(
      'An active plan features everything in Pro, plus:',
    )
    expect(screen.getByText('Invite members')).toBeInTheDocument()
    expect(
      screen.getByText('Members can run workflows concurrently'),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Shared credit pool for all members'),
    ).toBeInTheDocument()
    expect(screen.getByText('Role-based permissions')).toBeInTheDocument()

    await user.click(
      screen.getByRole('button', { name: 'Resume subscription' }),
    )

    expect(
      useSubscriptionPaywall().showSubscriptionDialog,
    ).toHaveBeenCalledWith({
      reason: 'settings_billing_panel',
    })
    expect(useBillingContext().resubscribe).not.toHaveBeenCalled()
  })

  it.for([
    { kind: null, showsCard: true },
    { kind: 'ending', showsCard: false },
    { kind: 'outOfCredits', showsCard: true },
    { kind: 'planChange', showsCard: true },
  ] as const)(
    'lets the ending banner replace the canceled card (banner: $kind)',
    ({ kind, showsCard }) => {
      vi.mocked(useFeatureFlags().flags).billingNewUxEnabled = true
      mockSubscriptionStatus.value = 'canceled'
      mockBillingBanner.kind = kind
      renderComponent()

      expect(screen.queryByTestId('subscription-state-card') !== null).toBe(
        showsCard,
      )
    },
  )

  it.for([
    { enabled: false, showsCard: true },
    { enabled: true, showsCard: false },
  ])(
    'reads the banner from the 1.60 rules until billing_new_ux_enabled is on (enabled: $enabled)',
    ({ enabled, showsCard }) => {
      vi.mocked(useFeatureFlags().flags).billingNewUxEnabled = enabled
      mockSubscriptionStatus.value = 'canceled'
      mockBillingBanner.kind = 'ending'
      mockBillingBanner.legacyKind = null
      renderComponent()

      expect(screen.queryByTestId('subscription-state-card') !== null).toBe(
        showsCard,
      )
    },
  )

  it('keeps ended Team credits inactive when self-serve capabilities are unavailable', () => {
    mockSubscriptionStatus.value = 'canceled'
    mockIsActiveSubscription.value = false
    Object.assign(useWorkspaceBillingStateStore(), {
      isWorkspaceSubscribed: false,
    })
    useBillingCapabilities().canSubscribeSelfServe = computed(() => false)
    renderComponent()

    expect(screen.getByTestId('credits-tile')).toHaveAttribute(
      'data-inactive-plan',
      'true',
    )
  })

  it('does not show stale renewal copy for an explicitly ended active state', () => {
    mockSubscriptionStatus.value = 'ended'
    renderComponent()

    expect(
      screen.queryByTestId('subscription-state-card'),
    ).not.toBeInTheDocument()
    expect(screen.queryByText(/^Renews on/i)).not.toBeInTheDocument()
  })

  it.for([null, 'not-a-date', '2026-02-31T12:00:00Z'])(
    'uses safe cancellation copy when the active end date is %s',
    (endDate) => {
      mockSubscriptionStatus.value = 'canceled'
      mockEndDate.value = endDate
      renderComponent()

      expect(
        screen.getByText(
          "You won't be charged again. Your features remain active until the end of your billing period.",
        ),
      ).toBeInTheDocument()
      expect(screen.queryByText(/^Ends on/i)).not.toBeInTheDocument()
      expect(screen.queryByText(/Invalid Date/i)).not.toBeInTheDocument()
    },
  )

  it('keeps a cancelled Personal plan in a Team workspace reactivatable', () => {
    mockSubscriptionStatus.value = 'canceled'
    mockHasTeamPlan.value = false
    Object.assign(useWorkspaceBillingStateStore(), {
      isWorkspaceSubscribed: false,
    })
    renderComponent()

    expect(
      screen.getByText(`Ends on ${formatPanelDate(END_DATE_ISO)}`),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Resume subscription' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Subscribe' }),
    ).not.toBeInTheDocument()
  })

  it('hides Resume subscription when the server denies reactivation to a client-side owner', () => {
    mockSubscriptionStatus.value = 'canceled'
    mockHasTeamPlan.value = false
    Object.assign(useWorkspaceBillingStateStore(), {
      isWorkspaceSubscribed: false,
    })
    mockCanManageSubscriptionLifecycle.value = true
    mockCanReactivatePlan.value = false
    renderComponent()

    expect(
      screen.getByText(`Ends on ${formatPanelDate(END_DATE_ISO)}`),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Resume subscription' }),
    ).not.toBeInTheDocument()
  })

  it('keeps a past-due team plan visible to a member, with the real credit balance', () => {
    mockCanManageSubscription.value = false
    mockIsActiveSubscription.value = false
    useBillingCapabilities().canSubscribeSelfServe = computed(() => false)
    useBillingCapabilities().runDeniedPaymentPastDue =
      runDeniedPaymentPastDueFact(true)
    Object.assign(useWorkspaceBillingStateStore(), {
      isWorkspaceSubscribed: false,
    })

    renderComponent()

    expect(
      screen.queryByText('This workspace is not on a subscription'),
    ).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Team' })).toBeInTheDocument()
    expect(screen.getByTestId('credits-tile')).toHaveAttribute(
      'data-zero-state',
      'false',
    )
  })

  it('keeps Billing & invoices available to unsubscribed team owners', async () => {
    const user = userEvent.setup()
    mockIsActiveSubscription.value = false
    Object.assign(useWorkspaceBillingStateStore(), {
      isWorkspaceSubscribed: false,
    })
    mockHasSubscription.value = false
    renderComponent()

    expect(
      screen.getByText('This workspace is not on a subscription'),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Subscribe' }),
    ).toBeInTheDocument()
    expect(screen.getByTestId('credits-tile')).toHaveAttribute(
      'data-zero-state',
      'true',
    )

    await user.click(screen.getByRole('button', { name: 'Billing & invoices' }))
    expect(useBillingContext().manageSubscription).toHaveBeenCalledOnce()
  })

  it('lets a never-subscribed team workspace top up on Local instead of upselling', () => {
    mockDistributionState.isCloud = false
    mockIsActiveSubscription.value = false
    Object.assign(useWorkspaceBillingStateStore(), {
      isWorkspaceSubscribed: false,
    })
    mockHasSubscription.value = false
    renderComponent()

    expect(
      screen.queryByText('This workspace is not on a subscription'),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Subscribe' }),
    ).not.toBeInTheDocument()
    expect(screen.getByTestId('credits-tile')).toHaveAttribute(
      'data-zero-state',
      'false',
    )
  })

  it('shows a loading indicator instead of a false Free plan while billing loads', () => {
    mockHasSubscription.value = false
    mockIsLoading.value = true
    renderComponent()

    expect(screen.getByText('Loading')).toBeInTheDocument()
    expect(screen.queryByText('Free')).not.toBeInTheDocument()
    expect(screen.queryByText('$0')).not.toBeInTheDocument()
  })

  it('shows a retry affordance instead of a false Free plan when billing fails', async () => {
    const user = userEvent.setup()
    mockHasSubscription.value = false
    mockError.value = 'network down'
    renderComponent()

    expect(
      screen.getByText("We couldn't load your plan details."),
    ).toBeInTheDocument()
    expect(screen.queryByText('Free')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(useBillingContext().initialize).toHaveBeenCalledOnce()
  })

  it('hides Subscribe when the server denies self-serve to a client-side owner', () => {
    mockIsActiveSubscription.value = false
    Object.assign(useWorkspaceBillingStateStore(), {
      isWorkspaceSubscribed: false,
    })
    mockHasSubscription.value = false
    mockCanManageSubscription.value = true
    useBillingCapabilities().canSubscribeSelfServe = computed(() => false)
    renderComponent()

    expect(
      screen.queryByRole('button', { name: 'Subscribe' }),
    ).not.toBeInTheDocument()
  })

  it('shows the zero-state contact-owner view to unsubscribed members', () => {
    mockIsActiveSubscription.value = false
    Object.assign(useWorkspaceBillingStateStore(), {
      isWorkspaceSubscribed: false,
    })
    mockHasSubscription.value = false
    mockCanManageSubscription.value = false
    mockCanManageSubscriptionLifecycle.value = false
    useBillingCapabilities().canCancel = computed(() => false)
    useBillingCapabilities().canReactivate = computed(() => false)
    useBillingCapabilities().canChangeSeats = computed(() => false)
    useBillingCapabilities().canSubscribeSelfServe = computed(() => false)
    renderComponent()

    expect(
      screen.getByText('Contact the workspace owner to subscribe'),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Subscribe' }),
    ).not.toBeInTheDocument()
    expect(screen.getByTestId('credits-tile')).toHaveAttribute(
      'data-zero-state',
      'true',
    )
  })

  it('renders the Free plan header with Subscribe CTA for unsubscribed personal workspaces', async () => {
    const user = userEvent.setup()
    Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: true })
    mockIsActiveSubscription.value = false
    mockHasSubscription.value = false
    Object.assign(useWorkspaceBillingStateStore(), {
      isWorkspaceSubscribed: false,
    })
    mockUiConfig.value = personalUiConfig
    mockCanLeaveWorkspace.value = false
    renderComponent()

    expect(screen.getByText('Free')).toBeInTheDocument()
    expect(screen.getByText('$0')).toBeInTheDocument()
    expect(screen.getByText('USD / mo')).toBeInTheDocument()
    expect(screen.getByText("What's included:")).toBeInTheDocument()
    expect(screen.getByText('10 min max runtime')).toBeInTheDocument()
    expect(
      screen.queryByText('RTX 6000 Pro (96GB VRAM)'),
    ).not.toBeInTheDocument()
    expect(screen.getByTestId('credits-tile')).toHaveAttribute(
      'data-zero-state',
      'false',
    )

    await user.click(screen.getByRole('button', { name: 'Billing & invoices' }))
    expect(useBillingContext().manageSubscription).toHaveBeenCalledOnce()

    await user.click(screen.getByRole('button', { name: 'Subscribe' }))
    expect(
      useSubscriptionPaywall().showSubscriptionDialog,
    ).toHaveBeenCalledOnce()
  })

  it.for([
    { state: 'never-subscribed', hasSubscription: false, tier: 'PRO' },
    { state: 'Free', hasSubscription: true, tier: 'FREE' },
  ] as const)(
    'keeps billing access for $state personal workspaces',
    ({ hasSubscription, tier }) => {
      mockBillingType.value = 'workspace'
      mockBillingStatus.value = 'inactive'
      mockSubscriptionTier.value = tier
      Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: true })
      mockIsActiveSubscription.value = false
      mockHasSubscription.value = hasSubscription
      Object.assign(useWorkspaceBillingStateStore(), {
        isWorkspaceSubscribed: false,
      })
      mockUiConfig.value = personalUiConfig
      mockCanLeaveWorkspace.value = false
      renderComponent()

      expect(screen.getByRole('heading', { name: 'Free' })).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Billing & invoices' }),
      ).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Subscribe' }),
      ).toBeInTheDocument()
    },
  )

  it('lets a Free personal workspace only rename itself (no Cancel or Delete)', async () => {
    const user = userEvent.setup()
    Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: true })
    // A Free personal workspace routes to legacy billing, where lifecycle
    // authorization stays on the client.
    mockShouldUseWorkspaceBilling.value = false
    mockIsActiveSubscription.value = false
    mockHasSubscription.value = false
    Object.assign(useWorkspaceBillingStateStore(), {
      isWorkspaceSubscribed: false,
    })
    mockUiConfig.value = personalUiConfig
    mockCanLeaveWorkspace.value = false
    useBillingCapabilities().deleteWorkspaceDenial = computed(
      () => 'personal_workspace',
    )
    renderComponent()

    await user.click(screen.getByRole('button', { name: 'More Options' }))
    expect(
      screen.queryByRole('menuitem', { name: 'Cancel plan' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('menuitem', { name: 'Delete Workspace' }),
    ).not.toBeInTheDocument()

    await user.click(
      screen.getByRole('menuitem', { name: 'Edit workspace details' }),
    )
    expect(useWorkspaceDialogs().showEditWorkspaceDialog).toHaveBeenCalledOnce()
  })

  it('offers a subscribed personal workspace Edit and Cancel without Delete', async () => {
    const user = userEvent.setup()
    Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: true })
    mockIsActiveSubscription.value = true
    mockHasSubscription.value = true
    Object.assign(useWorkspaceBillingStateStore(), {
      isWorkspaceSubscribed: false,
    })
    mockUiConfig.value = personalUiConfig
    mockCanLeaveWorkspace.value = false
    useBillingCapabilities().deleteWorkspaceDenial = computed(
      () => 'personal_workspace',
    )
    renderComponent()

    await user.click(screen.getByRole('button', { name: 'More Options' }))
    expect(
      screen.getByRole('menuitem', { name: 'Edit workspace details' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('menuitem', { name: 'Cancel plan' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('menuitem', { name: 'Delete Workspace' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('menuitem', { name: 'Leave Workspace' }),
    ).not.toBeInTheDocument()
  })

  it('shows the personal plan identity when a team workspace holds a personal subscription', () => {
    const getTierPriceSpy = vi
      .spyOn(tierPricing, 'getTierPrice')
      .mockReturnValue(42)
    mockSubscriptionTier.value = 'STANDARD'
    mockPlanSlug.value = 'standard-annual'
    mockHasTeamPlan.value = false
    mockSubscriptionDuration.value = 'ANNUAL'
    mockCurrentTeamCreditStop.value = null
    renderComponent()

    expect(screen.getByText('Standard Yearly')).toBeInTheDocument()
    expect(screen.queryByText('Team')).not.toBeInTheDocument()
    expect(getTierPriceSpy).toHaveBeenCalledWith('standard', true)
    expect(screen.getByText('$42')).toBeInTheDocument()
    expect(screen.getByText('USD / mo')).toBeInTheDocument()
    expect(screen.queryByText('USD / mo / member')).not.toBeInTheDocument()
    expect(screen.getByText('RTX 6000 Pro (96GB VRAM)')).toBeInTheDocument()
    expect(screen.queryByText('Invite members')).not.toBeInTheDocument()
  })

  it('shows the Team plan identity when a personal workspace holds a Team subscription', () => {
    Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: true })
    renderComponent()

    expect(screen.getByRole('heading', { name: 'Team' })).toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: 'Pro' }),
    ).not.toBeInTheDocument()
    expect(screen.getByText('$665')).toBeInTheDocument()
    expect(screen.getByText('USD / mo')).toBeInTheDocument()
    expect(screen.queryByText('USD / mo / member')).not.toBeInTheDocument()
    expect(screen.getByText('Invite members')).toBeInTheDocument()
    expect(
      screen.queryByText('RTX 6000 Pro (96GB VRAM)'),
    ).not.toBeInTheDocument()
  })

  it('lists the four team perks under the Pro-inclusive heading', () => {
    renderComponent()

    expect(
      screen.getByText(/Your plan includes everything in/),
    ).toBeInTheDocument()
    expect(screen.getByText('Pro')).toBeInTheDocument()
    expect(screen.getByText('Invite members')).toBeInTheDocument()
    expect(
      screen.getByText('Members can run workflows concurrently'),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Shared credit pool for all members'),
    ).toBeInTheDocument()
    expect(screen.getByText('Role-based permissions')).toBeInTheDocument()
    expect(
      screen.queryByText('RTX 6000 Pro (96GB VRAM)'),
    ).not.toBeInTheDocument()
  })

  it('offers members only Leave Workspace in the menu', async () => {
    const user = userEvent.setup()
    mockCanManageSubscription.value = false
    mockCanManageSubscriptionLifecycle.value = false
    useBillingCapabilities().canCancel = computed(() => false)
    useBillingCapabilities().canReactivate = computed(() => false)
    useBillingCapabilities().canChangeSeats = computed(() => false)
    useBillingCapabilities().canSubscribeSelfServe = computed(() => false)
    useBillingCapabilities().deleteWorkspaceDenial = computed(
      () => 'not_workspace_owner',
    )
    mockUiConfig.value = memberUiConfig
    mockCanEditWorkspace.value = false
    renderComponent()

    await user.click(screen.getByRole('button', { name: 'More Options' }))
    expect(
      screen.getByRole('menuitem', { name: 'Leave Workspace' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('menuitem', { name: 'Cancel plan' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('menuitem', { name: 'Edit workspace details' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('menuitem', { name: 'Delete Workspace' }),
    ).not.toBeInTheDocument()
  })

  it('opens the leave-workspace dialog from a member menu', async () => {
    const user = userEvent.setup()
    mockCanManageSubscription.value = false
    mockCanManageSubscriptionLifecycle.value = false
    useBillingCapabilities().canCancel = computed(() => false)
    useBillingCapabilities().canReactivate = computed(() => false)
    useBillingCapabilities().canChangeSeats = computed(() => false)
    useBillingCapabilities().canSubscribeSelfServe = computed(() => false)
    mockUiConfig.value = memberUiConfig
    mockCanEditWorkspace.value = false
    renderComponent()

    await user.click(screen.getByRole('button', { name: 'More Options' }))
    await user.click(screen.getByRole('menuitem', { name: 'Leave Workspace' }))
    expect(
      useWorkspaceDialogs().showLeaveWorkspaceDialog,
    ).toHaveBeenCalledOnce()
  })

  it('offers an additional workspace owner Edit, Cancel, Leave, and locked Delete', async () => {
    const user = userEvent.setup()
    useBillingCapabilities().deleteWorkspaceDenial = computed(
      () => 'plan_not_ended',
    )
    renderComponent()

    await user.click(screen.getByRole('button', { name: 'More Options' }))
    expect(
      screen.getByRole('menuitem', { name: 'Edit workspace details' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('menuitem', { name: 'Leave Workspace' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('menuitem', { name: 'Delete Workspace' }),
    ).toHaveAttribute('aria-disabled', 'true')

    await user.click(screen.getByRole('menuitem', { name: 'Cancel plan' }))
    expect(useBillingDialogs().showCancelSubscriptionFlow).toHaveBeenCalledWith(
      END_DATE_ISO,
    )
  })

  it('enables Delete once the server grants it', async () => {
    const user = userEvent.setup()
    useBillingCapabilities().canDeleteWorkspace = computed(() =>
      receiveServerFact('can_delete_workspace', true),
    )
    renderComponent()

    await user.click(screen.getByRole('button', { name: 'More Options' }))
    expect(
      screen.getByRole('menuitem', { name: 'Delete Workspace' }),
    ).not.toHaveAttribute('aria-disabled', 'true')
  })
})
