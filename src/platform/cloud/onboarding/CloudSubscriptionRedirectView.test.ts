import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { computed, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { useAuthActions } from '@/platform/auth/composables/useAuthActions'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useBillingUI } from '@/platform/billing/composables/useBillingUI'
import { useSubscriptionDialog } from '@/platform/billing/subscription/composables/useSubscriptionDialog'
import { receiveServerFact } from '@/platform/serverFacts/serverFact'
import type { TeamCreditStops } from '@comfyorg/billing-core'

import CloudSubscriptionRedirectView from './CloudSubscriptionRedirectView.vue'

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0))

// Router mocks
let mockQuery: Record<string, unknown> = {}
const mockRouterPush = vi.fn()
const mockRouterReplace = vi.fn()

vi.mock<unknown>(import('vue-router'), () => ({
  useRoute: () => ({
    query: mockQuery,
  }),
  useRouter: () => ({
    push: mockRouterPush,
    replace: mockRouterReplace,
  }),
}))

// Firebase / subscription mocks
vi.mock(import('@/platform/auth/composables/useAuthActions'))

vi.mock(import('@/composables/useErrorHandling'))

vi.mock(import('@/composables/useFeatureFlags'))

vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))

vi.mock(import('@/platform/billing/composables/useBillingContext'))

vi.mock(import('@/platform/billing/composables/useBillingUI'))

vi.mock(
  import('@/platform/billing/subscription/composables/useSubscriptionDialog'),
)

const TEAM_CREDIT_STOPS = {
  default_stop_index: 0,
  stops: [
    {
      id: 'team_700',
      credits: 147700,
      monthly: {
        action: 'subscribe',
        list_price_cents: 70000,
        price_cents: 69000,
        period_charge_cents: 69000,
      },
      yearly: {
        action: 'subscribe',
        list_price_cents: 70000,
        price_cents: 63000,
        period_charge_cents: 756000,
      },
    },
  ],
} satisfies TeamCreditStops

function installBillingContextFixture() {
  const billing = useBillingContext()
  const canAccessSubscriptionFeatures = ref(false)
  const teamCreditStops = ref<TeamCreditStops | null>(TEAM_CREDIT_STOPS)
  billing.isInitialized = ref(true)
  billing.canAccessSubscriptionFeatures = computed(
    () => canAccessSubscriptionFeatures.value,
  )
  billing.teamCreditStops = computed(() => teamCreditStops.value)
  vi.mocked(useBillingContext).mockReturnValue(billing)
}

const createI18nInstance = () =>
  createI18n({
    legacy: false,
    locale: 'en',
    messages: {
      en: {
        cloudOnboarding: {
          skipToCloudApp: 'Skip to the cloud app',
        },
        g: {
          comfyOrgLogoAlt: 'Comfy org logo',
        },
        subscription: {
          subscribeTo: 'Subscribe to {plan}',
          teamPlan: { name: 'Team Plan' },
          tiers: {
            standard: { name: 'Standard' },
            creator: { name: 'Creator' },
            pro: { name: 'Pro' },
            founder: { name: 'Founder' },
          },
        },
      },
    },
  })

const mountView = async (query: Record<string, unknown>) => {
  mockQuery = query

  const { container } = render(CloudSubscriptionRedirectView, {
    global: {
      plugins: [createI18nInstance()],
    },
  })

  await flushPromises()

  return { container }
}

describe('CloudSubscriptionRedirectView', () => {
  beforeEach(() => {
    mockQuery = {}
    installBillingContextFixture()
  })

  test('redirects to home when subscriptionType is missing', async () => {
    await mountView({})

    expect(mockRouterPush).toHaveBeenCalledWith('/')
  })

  test('redirects to home when subscriptionType is invalid', async () => {
    await mountView({ tier: 'invalid' })

    expect(mockRouterPush).toHaveBeenCalledWith('/')
  })

  test('shows subscription copy when subscriptionType is valid', async () => {
    await mountView({ tier: 'creator' })

    // Should not redirect to home
    expect(mockRouterPush).not.toHaveBeenCalledWith('/')

    // Shows copy under logo
    expect(screen.getByText('Subscribe to Creator')).toBeInTheDocument()

    expect(useSubscriptionDialog().showPricingTable).toHaveBeenCalledWith({
      reason: 'deep_link',
      sameTab: true,
      planMode: 'personal',
      initialCheckout: {
        planMode: 'personal',
        tierKey: 'creator',
        billingCycle: 'monthly',
      },
    })

    // Shows loading affordances
    expect(
      screen.getByRole('link', { name: /skip to the cloud app/i }),
    ).toBeInTheDocument()
  })

  test('opens billing portal when subscription is already active', async () => {
    useBillingContext().canAccessSubscriptionFeatures = computed(() => true)

    await mountView({ tier: 'creator' })

    expect(mockRouterPush).not.toHaveBeenCalledWith('/')
    expect(useBillingContext().manageSubscription).toHaveBeenCalledTimes(1)
    expect(useSubscriptionDialog().showPricingTable).not.toHaveBeenCalled()
  })

  test('uses first value when subscriptionType is an array', async () => {
    await mountView({
      tier: ['creator', 'pro'],
    })

    expect(mockRouterPush).not.toHaveBeenCalledWith('/')
    expect(screen.getByText('Subscribe to Creator')).toBeInTheDocument()
    expect(useSubscriptionDialog().showPricingTable).toHaveBeenCalledWith(
      expect.objectContaining({
        initialCheckout: expect.objectContaining({ tierKey: 'creator' }),
      }),
    )
  })

  test('checks out the team plan via the workspace path with the chosen stop and cycle', async () => {
    await mountView({ tier: 'team', stop: 'team_700', cycle: 'yearly' })

    expect(mockRouterPush).not.toHaveBeenCalledWith('/')
    expect(screen.getByText('Subscribe to Team Plan')).toBeInTheDocument()
    expect(useSubscriptionDialog().showPricingTable).toHaveBeenCalledWith({
      reason: 'deep_link',
      sameTab: true,
      planMode: 'team',
      initialCheckout: {
        planMode: 'team',
        stop: {
          id: 'team_700',
          credits: 147700,
          usd: 700,
          discountedUsd: 630,
          periodChargeUsd: { monthly: 690, yearly: 7560 },
        },
        billingCycle: 'yearly',
      },
    })
  })

  test('opens the generic team pricing table when plan loading fails', async () => {
    useBillingContext().teamCreditStops = computed(() => null)
    const plansError = new Error('plans down')
    vi.mocked(useBillingContext().fetchPlans).mockRejectedValue(plansError)

    await mountView({ tier: 'team', stop: 'team_700', cycle: 'yearly' })

    expect(useAuthActions().reportError).toHaveBeenCalledWith(plansError)
    expect(useSubscriptionDialog().showPricingTable).toHaveBeenCalledWith({
      reason: 'deep_link',
      sameTab: true,
      planMode: 'team',
      initialCheckout: undefined,
    })
    expect(mockRouterPush).not.toHaveBeenCalled()
  })

  test('removes the pre-Vue splash loader on mount', async () => {
    const splashLoader = document.createElement('div')
    splashLoader.id = 'splash-loader'
    document.body.append(splashLoader)

    await mountView({ tier: 'creator' })

    expect(splashLoader).not.toBeInTheDocument()
  })

  test('redirects to home for a team link with no stop', async () => {
    await mountView({ tier: 'team', cycle: 'yearly' })

    expect(mockRouterPush).toHaveBeenCalledWith('/')
    expect(useSubscriptionDialog().showPricingTable).not.toHaveBeenCalled()
  })

  test('routes a personal tier in an active Team workspace to workspace subscription management', async () => {
    useBillingContext().canAccessSubscriptionFeatures = computed(() => true)

    await mountView({ tier: 'creator', cycle: 'yearly' })

    expect(useBillingContext().manageSubscription).toHaveBeenCalledTimes(1)
    expect(useSubscriptionDialog().showPricingTable).not.toHaveBeenCalled()
  })

  test('routes an active founder subscription to facade management', async () => {
    useBillingContext().canAccessSubscriptionFeatures = computed(() => true)

    await mountView({ tier: 'founder' })

    expect(useBillingContext().manageSubscription).toHaveBeenCalledTimes(1)
    expect(mockRouterPush).not.toHaveBeenCalled()
    expect(useSubscriptionDialog().showPricingTable).not.toHaveBeenCalled()
  })

  test('opens personal pricing without unsupported direct checkout for an inactive founder link', async () => {
    await mountView({ tier: 'founder' })

    expect(useSubscriptionDialog().showPricingTable).toHaveBeenCalledWith({
      reason: 'deep_link',
      sameTab: true,
      planMode: 'personal',
    })
  })

  describe('with the new billing UI on', () => {
    beforeEach(() => {
      vi.mocked(useFeatureFlags().flags).billingNewUxEnabled = true
      serveCanOpenPlans(true)
      useBillingCapabilities().hasResolvedCapabilities = computed(() => true)
    })

    function serveCanOpenPlans(granted: boolean) {
      useBillingCapabilities().canOpenPlans = computed(() =>
        receiveServerFact('can_open_plans', granted),
      )
    }

    function serveCanManageSubscription(granted: boolean) {
      const billingUI = useBillingUI()
      billingUI.permissions = computed(() => ({
        canManageSubscription: receiveServerFact(
          'can_manage_subscription',
          granted,
        ),
        canManageSubscriptionLifecycle: receiveServerFact(
          'can_manage_subscription',
          granted,
        ),
        canDowngradeToPersonal: false,
      }))
    }

    test('opens plans only after the capabilities read settles', async () => {
      let settleCapabilitiesRead = () => {}
      vi.mocked(useBillingCapabilities().initialize).mockReturnValue(
        new Promise<void>((resolve) => {
          settleCapabilitiesRead = resolve
        }),
      )

      await mountView({ tier: 'standard' })

      expect(useSubscriptionDialog().showPricingTable).not.toHaveBeenCalled()

      settleCapabilitiesRead()
      await flushPromises()

      expect(useSubscriptionDialog().showPricingTable).toHaveBeenCalledWith(
        expect.objectContaining({ reason: 'deep_link', sameTab: true }),
      )
      expect(mockRouterReplace).not.toHaveBeenCalled()
    })

    test('leaves the redirect screen for the app when the person cannot manage the subscription', async () => {
      serveCanOpenPlans(false)
      serveCanManageSubscription(false)

      await mountView({ tier: 'standard' })

      expect(mockRouterReplace).toHaveBeenCalledWith('/')
      expect(useSubscriptionDialog().showPricingTable).toHaveBeenCalledTimes(1)
    })

    test('takes a person who can manage an active plan to Plans in the same tab', async () => {
      useBillingContext().canAccessSubscriptionFeatures = computed(() => true)

      await mountView({ tier: 'standard' })

      expect(useSubscriptionDialog().showPricingTable).toHaveBeenCalledWith(
        expect.objectContaining({ reason: 'deep_link', sameTab: true }),
      )
      expect(useBillingContext().manageSubscription).not.toHaveBeenCalled()
      expect(mockRouterReplace).not.toHaveBeenCalled()
    })

    test('moves a member of an active workspace to the app without the inactive notice', async () => {
      useBillingContext().canAccessSubscriptionFeatures = computed(() => true)
      serveCanOpenPlans(false)
      serveCanManageSubscription(false)

      await mountView({ tier: 'standard' })

      expect(mockRouterReplace).toHaveBeenCalledWith('/')
      expect(useSubscriptionDialog().showPricingTable).not.toHaveBeenCalled()
      expect(useBillingContext().manageSubscription).not.toHaveBeenCalled()
    })

    test('routes on the second capabilities read when the first brings none', async () => {
      const canOpenPlans = ref(false)
      useBillingCapabilities().hasResolvedCapabilities = computed(() => false)
      useBillingCapabilities().canOpenPlans = computed(() =>
        receiveServerFact('can_open_plans', canOpenPlans.value),
      )
      let settleSecondRead = () => {}
      vi.mocked(useBillingCapabilities().refresh).mockReturnValue(
        new Promise<void>((resolve) => {
          settleSecondRead = () => {
            canOpenPlans.value = true
            resolve()
          }
        }),
      )

      await mountView({ tier: 'standard' })

      expect(mockRouterReplace).not.toHaveBeenCalled()

      settleSecondRead()
      await flushPromises()

      expect(useSubscriptionDialog().showPricingTable).toHaveBeenCalledWith(
        expect.objectContaining({ reason: 'deep_link', sameTab: true }),
      )
      expect(mockRouterReplace).not.toHaveBeenCalled()
    })

    test('does not read capabilities again once they are served', async () => {
      await mountView({ tier: 'standard' })

      expect(useBillingCapabilities().refresh).not.toHaveBeenCalled()
    })

    test.for([
      { workspace: 'an inactive', active: false },
      { workspace: 'an active', active: true },
    ])(
      'moves a person who manages $workspace workspace but cannot open Plans to the app',
      async ({ active }) => {
        useBillingContext().canAccessSubscriptionFeatures = computed(
          () => active,
        )
        serveCanOpenPlans(false)

        await mountView({ tier: 'standard' })

        expect(mockRouterReplace).toHaveBeenCalledWith('/')
        expect(useSubscriptionDialog().showPricingTable).not.toHaveBeenCalled()
        expect(useBillingContext().manageSubscription).not.toHaveBeenCalled()
      },
    )
  })

  test('reads no capabilities and stays on the redirect screen with the new billing UI off', async () => {
    await mountView({ tier: 'standard' })

    expect(useBillingCapabilities().initialize).not.toHaveBeenCalled()
    expect(mockRouterReplace).not.toHaveBeenCalled()
    expect(useSubscriptionDialog().showPricingTable).toHaveBeenCalledTimes(1)
  })
})
