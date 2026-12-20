import { useTelemetry } from '@comfyorg/telemetry'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingDialogs } from '@/platform/billing/composables/useBillingDialogs'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import {
  canManageBillingFact,
  runDeniedPaymentPastDueFact,
  serveBillingNotices,
} from '@/platform/billing/composables/__mocks__/useBillingCapabilities'
import { receiveServerFact } from '@/platform/serverFacts/serverFact'
import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import type {
  BillingPortalOutcome,
  SubscriptionInfo,
} from '@/platform/billing/composables/types'
import type {
  BillingStatus,
  BillingTopUpDenial,
  RenewalInvoice,
} from '@comfyorg/billing-core'
import type { WorkspaceWithRole } from '@comfyorg/ingest-types'
import type { PlanCommandOutcome } from '@comfyorg/account-core/billing'
import BillingStatusBanner from '@/platform/billing/components/settings/BillingStatusBanner.vue'

interface Subscription {
  hasFunds: boolean
  isCancelled: boolean
  endDate: string | null
  endedAt?: string | null
  tier?: SubscriptionInfo['tier']
  duration?: SubscriptionInfo['duration']
  scheduledChange?: SubscriptionInfo['scheduledChange']
}

const state = await vi.hoisted(async () => {
  const { reactive } = await import('vue')
  const initial = {
    canAccessSubscriptionFeatures: true,
    isTeamPlan: true,
    billingStatus: 'paid' as string | null,
    subscriptionStatus: 'active' as string | null,
    subscription: {
      hasFunds: true,
      isCancelled: false,
      endDate: null,
      scheduledChange: null,
    } as Subscription | null,
    nextCreditRefillAt: null as string | null,
    workspaceType: 'team' as WorkspaceWithRole['type'],
    canManageSubscription: true,
    canManageSubscriptionLifecycle: true,
    canReactivatePlan: true,
    shouldUseWorkspaceBilling: true,
    renewalInvoice: null as RenewalInvoice | null,
    manageSubscription: vi.fn(async (): Promise<BillingPortalOutcome> => ({
      ok: true,
    })),
    handleResubscribe: vi.fn(async (): Promise<PlanCommandOutcome> => ({
      ok: true,
    })),
  }
  return reactive(initial)
})

vi.mock<unknown>(
  import('@/platform/billing/composables/useBillingRouting'),
  () => ({
    useBillingRouting: () => ({
      shouldUseWorkspaceBilling: computed(
        () => state.shouldUseWorkspaceBilling,
      ),
    }),
  }),
)

vi.mock(import('@/platform/distribution/types'), () => ({ isCloud: true }))

vi.mock(import('@/composables/useFeatureFlags'))

vi.mock(import('@comfyorg/telemetry'))

vi.mock<unknown>(
  import('@/platform/billing/composables/useBillingContext'),
  () => ({
    useBillingContext: () => ({
      canAccessSubscriptionFeatures: computed(
        () => state.canAccessSubscriptionFeatures,
      ),
      isTeamPlan: computed(() => state.isTeamPlan),
      subscriptionState: computed(() => null),
      billingStatus: computed(
        () => state.billingStatus as BillingStatus | null,
      ),
      subscriptionStatus: computed(() => state.subscriptionStatus),
      subscription: computed(() => state.subscription),
      plans: computed(() => [
        { slug: 'pro-annual', tier: 'PRO', duration: 'ANNUAL' },
        { slug: 'standard-monthly', tier: 'STANDARD', duration: 'MONTHLY' },
      ]),
      renewalDate: computed(() => '2026-12-15T00:00:00Z'),
      renewalInvoice: computed(() => state.renewalInvoice),
      nextCreditRefillAt: computed(() => state.nextCreditRefillAt),
      manageSubscription: state.manageSubscription,
      fetchStatus: vi.fn(),
      fetchBalance: vi.fn(),
    }),
  }),
)

vi.mock<unknown>(import('@/platform/billing/composables/useBillingUI'), () => ({
  useBillingUI: () => ({
    permissions: computed(() => ({
      canManageSubscription: state.canManageSubscription,
      canManageSubscriptionLifecycle: state.canManageSubscriptionLifecycle,
    })),
    workspaceType: computed(() => state.workspaceType),
    canReactivatePlan: computed(() => state.canReactivatePlan),
  }),
}))

vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))

vi.mock<unknown>(
  import('@/platform/billing/composables/useResubscribe'),
  () => ({
    useResubscribe: () => ({
      isResubscribing: computed(() => false),
      handleResubscribe: state.handleResubscribe,
    }),
  }),
)

vi.mock(import('@/platform/billing/composables/useBillingDialogs'))

vi.mock(import('@/platform/workspace/utils/platformLink'), () => ({
  platformLink: (path: `/${string}`, correlationId?: string) =>
    `https://platform.test${path}?correlation_id=${correlationId}`,
}))

async function openResumeConfirm() {
  await userEvent.click(
    within(screen.getByRole('status')).getByRole('button', {
      name: 'Resume plan',
    }),
  )
  const dialog = screen.getByRole('dialog')
  expect(dialog).toHaveTextContent(
    'Your plan will renew on August 1, 2026. You can cancel again anytime.',
  )
  expect(state.handleResubscribe).not.toHaveBeenCalled()
  return dialog
}

async function resumeThroughConfirm() {
  const dialog = await openResumeConfirm()
  await userEvent.click(
    within(dialog).getByRole('button', { name: 'Resume plan' }),
  )
  expect(state.handleResubscribe).toHaveBeenCalledOnce()
}

function grantOpenPlans(granted: boolean) {
  useBillingCapabilities().canOpenPlans = computed(() =>
    receiveServerFact('can_open_plans', granted),
  )
}

function denyOpenPlans(reason: string | undefined) {
  grantOpenPlans(false)
  useBillingCapabilities().openPlansDenial = computed(() =>
    receiveServerFact('denied_reasons.can_open_plans', reason),
  )
}

function expectChoosePlanLink() {
  const link = within(screen.getByRole('status')).getByRole('link', {
    name: 'Choose a plan',
  })
  expect(link).toHaveAttribute(
    'href',
    expect.stringMatching(
      /^https:\/\/platform\.test\/profile\/billing\/plans\?correlation_id=.+$/,
    ),
  )
  expect(link).toHaveAttribute('target', '_blank')
  expect(link).toHaveAttribute('data-variant', 'inverted')
}

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      credits: {
        addCreditsRefusal: {
          topupPurchasesPaused:
            "Buying credits isn't available right now. Try again later.",
          paymentPastDue: 'Update your payment method to add credits.',
          unavailable:
            "Adding credits isn't available for this workspace right now.",
        },
      },
      workspacePanel: {
        billingTab: {
          plan: {
            actions: { choosePlan: 'Choose a plan', resume: 'Resume plan' },
            resumeConfirm: {
              title: 'Resume your {plan} plan?',
              body: 'Your plan will renew on {date}. You can cancel again anytime.',
            },
          },
        },
        members: {
          endedTeamTitle: 'Your Team plan has ended',
          endedEnterpriseTitle: 'Your Enterprise plan has ended',
          endedPlanTitle: 'Your plan has ended',
        },
        billingStatus: {
          outOfCredits: {
            title: 'Out of credits',
            body: 'Your team has used all its credits. Add more credits or wait until credits refill on {date}.',
            bodyNoDate: 'Your team has used all its credits. Add more credits.',
            personalBody:
              "You've used all your credits. Add more credits or wait until credits refill on {date}.",
            personalBodyNoDate:
              "You've used all your credits. Add more credits.",
            pastDueBody:
              'Your team has used all its credits. Update your payment method to add more.',
            pastDueMemberBody:
              'Your team has used all its credits. Ask your workspace owner to update the payment method.',
            pastDuePersonalBody:
              "You've used all your credits. Update your payment method to add more.",
            memberBody:
              'Your team has used all its credits. Ask your workspace owner to add more credits or wait until credits refill on {date}.',
            memberBodyNoDate:
              'Your team has used all its credits. Ask your workspace owner to add more credits.',
            refusedBody: 'Your team has used all its credits.',
            refusedPersonalBody: "You've used all your credits.",
            pausedBody:
              "Your team has used all its credits. Buying credits isn't available right now. Credits refill on {date}.",
            pausedBodyNoDate:
              "Your team has used all its credits. Buying credits isn't available right now. Try again later, or message support.",
            pausedPersonalBody:
              "You've used all your credits. Buying credits isn't available right now. Credits refill on {date}.",
            pausedPersonalBodyNoDate:
              "You've used all your credits. Buying credits isn't available right now. Try again later, or message support.",
            addCredits: 'Add credits',
            dismiss: 'Dismiss',
          },
          ending: {
            title: 'Your Team plan ends on {date}',
            body: "You won't be charged again. Members keep full access until then. Resume your plan to keep your team's shared credits.",
            memberBody: 'You can run workflows until then.',
            personalTitle: 'Your {plan} plan ends on {date}',
            personalBody:
              "You won't be charged again. Resume your plan to keep getting credits.",
            enterpriseTitle: 'Your Enterprise plan ends on {date}',
            enterpriseBody:
              'Members keep full access until then. Reach out to our sales team to extend.',
            reactivate: 'Resume plan',
            contactSales: 'Contact sales',
          },
          planEnded: {
            teamTitle: 'Your Team plan ended on {date}',
            teamBody:
              'Resubscribe to run workflows and get shared credits again.',
            teamMemberBody: 'Ask your workspace owner to resubscribe.',
            teamNotCreatorBody:
              "This workspace's plan has ended. Ask the workspace's creator to resubscribe.",
            personalTitle: 'Your {plan} plan ended on {date}',
            personalTitleNoDate: 'Your {plan} plan has ended',
            personalBody: 'Resubscribe to run workflows and get credits again.',
            enterpriseTitle: 'Your Enterprise plan ended on {date}',
            enterpriseBody: 'Contact sales to start a new Enterprise plan.',
            planTitle: 'Your plan ended on {date}',
            salesBody: 'Contact sales to start a new plan.',
            salesMemberBody: 'Ask your workspace owner to contact sales.',
          },
          paused: {
            body: "This workspace's subscription is paused. Update payment to resume.",
            invoiceBody:
              "This workspace's subscription is paused. Pay the {amount} invoice to resume, or update your payment method.",
          },
          planChange: {
            title: 'Your plan changes to {plan} on {date}.',
            body: 'Your current plan stays active until then.',
          },
          updatePayment: 'Update payment',
        },
      },
      g: { close: 'Close' },
      subscription: {
        teamPlanName: 'Team',
        unknownTierName: 'Unknown',
        planWithPeriod: {
          monthly: '{plan} monthly',
          annual: '{plan} yearly',
        },
        tiers: {
          standard: { name: 'Standard' },
          creator: { name: 'Creator' },
          founder: { name: "Founder's Edition" },
          pro: { name: 'Pro' },
          enterprise: { name: 'Enterprise' },
        },
        paymentRecovery: {
          title: 'Subscription paused',
          payInvoiceCta: 'Pay invoice',
          memberDescription:
            "Ask your workspace owner to restore the workspace's subscription.",
        },
      },
    },
  },
})

const globalOptions = {
  plugins: [i18n],
}

function renderBanner(
  section?: 'planCredits' | 'members' | 'allowlist' | 'billing',
) {
  return render(BillingStatusBanner, {
    props: { section },
    global: globalOptions,
  })
}

function exhausted() {
  state.subscription = {
    hasFunds: false,
    isCancelled: false,
    endDate: null,
    scheduledChange: null,
  }
}

function scheduledFor(planSlug: string) {
  state.subscription = {
    hasFunds: true,
    isCancelled: false,
    endDate: null,
    scheduledChange: {
      plan_slug: planSlug,
      effective_at: '2026-10-01T00:00:00Z',
      team_credit_stop: null,
    },
  }
}

function pausedState() {
  state.billingStatus = 'paused'
  state.canAccessSubscriptionFeatures = false
}

function paymentFailedState() {
  state.billingStatus = 'payment_failed'
  state.canAccessSubscriptionFeatures = false
}

function personalProWorkspace() {
  state.isTeamPlan = false
  state.workspaceType = 'personal'
  state.subscription = {
    hasFunds: true,
    isCancelled: false,
    endDate: null,
    scheduledChange: null,
    tier: 'PRO',
  }
}

describe('BillingStatusBanner', () => {
  beforeEach(() => {
    vi.mocked(useFeatureFlags().flags).billingControlEnabled = true
    vi.mocked(useFeatureFlags().flags).v1PaymentRecovery = true
    useBillingCapabilities()
    serveBillingNotices(() => ({
      isTeamPlan: state.isTeamPlan,
      ...state.subscription,
    }))
    state.canAccessSubscriptionFeatures = true
    state.isTeamPlan = true
    state.billingStatus = 'paid'
    state.subscriptionStatus = 'active'
    state.subscription = {
      hasFunds: true,
      isCancelled: false,
      endDate: null,
      scheduledChange: null,
    }
    state.nextCreditRefillAt = null
    state.workspaceType = 'team'
    state.canManageSubscription = true
    state.canManageSubscriptionLifecycle = true
    useBillingCapabilities().canReactivate = computed(() => true)
    state.canReactivatePlan = true
    state.shouldUseWorkspaceBilling = true
    state.renewalInvoice = null
  })

  describe('on the Billing tab', () => {
    it.for([
      {
        name: 'plan ending',
        enter: () => {
          state.subscription = {
            ...state.subscription!,
            isCancelled: true,
            endDate: '2026-10-28T00:00:00Z',
          }
        },
        text: 'Your Team plan ends on',
        buttons: ['Resume plan'],
      },
      {
        name: 'a scheduled change while out of credits',
        enter: () => {
          scheduledFor('pro-annual')
          state.subscription = { ...state.subscription!, hasFunds: false }
        },
        text: 'Your plan changes to',
        buttons: [],
      },
      {
        name: 'plan ending while out of credits',
        enter: () => {
          state.subscription = {
            ...state.subscription!,
            hasFunds: false,
            isCancelled: true,
            endDate: '2026-10-28T00:00:00Z',
          }
        },
        text: 'Your Team plan ends on',
        buttons: ['Resume plan'],
      },
      {
        name: 'plan ended',
        enter: () => {
          state.subscriptionStatus = 'ended'
          state.billingStatus = 'inactive'
          state.canAccessSubscriptionFeatures = false
          state.subscription = {
            hasFunds: false,
            isCancelled: true,
            endDate: '2026-09-12T12:00:00Z',
            scheduledChange: null,
            tier: 'PRO',
          }
        },
        text: 'Your Team plan ended on September 12, 2026',
        buttons: [],
      },
    ])(
      'shows $name with its plan action and no Dismiss',
      ({ enter, text, buttons }) => {
        enter()
        renderBanner('billing')

        const banner = screen.getByRole('status')
        expect(banner).toHaveTextContent(text)
        expect(
          within(banner)
            .queryAllByRole('button')
            .map((button) => button.textContent.trim()),
        ).toEqual(buttons)
      },
    )

    it.for([
      {
        name: 'a scheduled change',
        enter: () => scheduledFor('pro-annual'),
      },
      {
        name: 'plan ended',
        enter: () => {
          state.subscriptionStatus = 'ended'
          state.billingStatus = 'inactive'
          state.canAccessSubscriptionFeatures = false
          state.subscription = {
            hasFunds: false,
            isCancelled: true,
            endDate: '2026-09-12T12:00:00Z',
            scheduledChange: null,
            tier: 'PRO',
          }
        },
      },
    ])('keeps $name after another tab dismisses it', async ({ enter }) => {
      enter()
      renderBanner('planCredits')
      await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
      expect(screen.queryByRole('status')).not.toBeInTheDocument()

      renderBanner('billing')

      expect(screen.getByRole('status')).toBeInTheDocument()
    })

    it('hides Resume plan when the server withholds it', () => {
      state.subscription = {
        ...state.subscription!,
        isCancelled: true,
        endDate: '2026-10-28T00:00:00Z',
      }
      state.canReactivatePlan = false
      renderBanner('billing')

      expect(screen.getByRole('status')).toHaveTextContent(
        'Your Team plan ends on',
      )
      expect(
        screen.queryByRole('button', { name: 'Resume plan' }),
      ).not.toBeInTheDocument()
    })

    it.for([
      { name: 'out of credits', enter: exhausted },
      { name: 'paused', enter: pausedState },
    ])('leaves $name to the Billing tab banners', ({ enter }) => {
      enter()
      renderBanner('billing')

      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    })
  })

  it('renders nothing for a healthy funded team', () => {
    renderBanner()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('renders nothing when billing control is rolled back, even out of credits', () => {
    vi.mocked(useFeatureFlags().flags).billingControlEnabled = false
    state.subscription = {
      hasFunds: false,
      isCancelled: false,
      endDate: null,
      scheduledChange: null,
    }
    renderBanner()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('shows out-of-credits with an Add credits action for owners', async () => {
    state.subscription = {
      hasFunds: false,
      isCancelled: false,
      endDate: null,
      scheduledChange: null,
    }
    renderBanner()

    expect(screen.getByRole('status')).toHaveTextContent('Out of credits')
    await userEvent.click(screen.getByRole('button', { name: 'Add credits' }))
    expect(useBillingDialogs().showTopUpCreditsDialog).toHaveBeenCalledTimes(1)
  })

  it.for<{ denial: BillingTopUpDenial | undefined; body: string }>([
    {
      denial: 'not_workspace_owner',
      body: 'Your team has used all its credits. Ask your workspace owner to add more credits.',
    },
    {
      denial: 'not_a_member',
      body: 'Your team has used all its credits. Ask your workspace owner to add more credits.',
    },
    {
      denial: 'topup_purchases_paused',
      body: "Your team has used all its credits. Buying credits isn't available right now. Try again later, or message support.",
    },
    {
      denial: 'creator_only_provisioning',
      body: 'Your team has used all its credits.',
    },
    { denial: undefined, body: 'Your team has used all its credits.' },
  ])(
    'explains a refused top-up served as $denial without an Add credits action',
    ({ denial, body }) => {
      exhausted()
      useBillingCapabilities().canTopUp = computed(() => false)
      useBillingCapabilities().topUpDenial = computed(() => denial)

      renderBanner()

      const banner = screen.getByRole('status')
      expect(banner).toHaveTextContent('Out of credits')
      expect(within(banner).getByText(body)).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Add credits' }),
      ).not.toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Dismiss' }),
      ).toBeInTheDocument()
    },
  )

  it('offers Add credits to whoever the server lets top up', () => {
    exhausted()
    state.canManageSubscription = false
    useBillingCapabilities().canTopUp = computed(() => true)

    renderBanner()

    expect(
      screen.getByRole('button', { name: 'Add credits' }),
    ).toBeInTheDocument()
  })

  it.for([
    {
      audience: 'team',
      canManageBilling: true,
      body: 'Your team has used all its credits. Update your payment method to add more.',
      buttons: ['Dismiss', 'Update payment'],
    },
    {
      audience: 'team',
      canManageBilling: false,
      body: 'Your team has used all its credits. Ask your workspace owner to update the payment method.',
      buttons: ['Dismiss'],
    },
    {
      audience: 'personal',
      canManageBilling: true,
      body: "You've used all your credits. Update your payment method to add more.",
      buttons: ['Dismiss', 'Update payment'],
    },
  ] as const)(
    'shows the past-due out-of-credits copy for a $audience workspace with billing management $canManageBilling',
    ({ audience, canManageBilling, body, buttons }) => {
      if (audience === 'personal') personalProWorkspace()
      state.subscription = {
        hasFunds: false,
        isCancelled: false,
        endDate: null,
        scheduledChange: null,
        tier: audience === 'personal' ? 'PRO' : undefined,
      }
      state.nextCreditRefillAt = '2026-11-01T00:00:00Z'
      useBillingCapabilities().canTopUp = computed(() => false)
      useBillingCapabilities().topUpDenial = computed(() => 'payment_past_due')
      useBillingCapabilities().canManageBilling =
        canManageBillingFact(canManageBilling)

      renderBanner()

      const banner = screen.getByRole('status')
      expect(banner).toHaveTextContent('Out of credits')
      expect(banner).toHaveTextContent(body)
      expect(
        screen
          .queryAllByRole('button')
          .map((button) => button.textContent.trim()),
      ).toEqual(buttons)
    },
  )

  it.for<{
    reason: 'topup_purchases_paused' | 'not_workspace_owner' | undefined
    owner: boolean
    personal: boolean
    refill: string | null
    body: string
    buttons: string[]
  }>([
    {
      reason: 'topup_purchases_paused',
      owner: true,
      personal: false,
      refill: '2027-10-28T00:00:00Z',
      body: "Your team has used all its credits. Buying credits isn't available right now. Credits refill on October 28, 2027.",
      buttons: ['Dismiss'],
    },
    {
      reason: 'topup_purchases_paused',
      owner: true,
      personal: false,
      refill: null,
      body: "Your team has used all its credits. Buying credits isn't available right now. Try again later, or message support.",
      buttons: ['Dismiss'],
    },
    {
      reason: 'topup_purchases_paused',
      owner: true,
      personal: true,
      refill: '2027-10-28T00:00:00Z',
      body: "You've used all your credits. Buying credits isn't available right now. Credits refill on October 28, 2027.",
      buttons: ['Dismiss'],
    },
    {
      reason: 'topup_purchases_paused',
      owner: true,
      personal: true,
      refill: null,
      body: "You've used all your credits. Buying credits isn't available right now. Try again later, or message support.",
      buttons: ['Dismiss'],
    },
    {
      reason: 'not_workspace_owner',
      owner: false,
      personal: false,
      refill: '2027-10-28T00:00:00Z',
      body: 'Your team has used all its credits. Ask your workspace owner to add more credits or wait until credits refill on October 28, 2027.',
      buttons: ['Dismiss'],
    },
    {
      reason: 'not_workspace_owner',
      owner: false,
      personal: false,
      refill: null,
      body: 'Your team has used all its credits. Ask your workspace owner to add more credits.',
      buttons: ['Dismiss'],
    },
    {
      reason: undefined,
      owner: true,
      personal: false,
      refill: null,
      body: 'Your team has used all its credits. Add more credits.',
      buttons: ['Dismiss', 'Add credits'],
    },
    {
      reason: undefined,
      owner: true,
      personal: true,
      refill: '2027-10-28T00:00:00Z',
      body: "You've used all your credits. Add more credits or wait until credits refill on October 28, 2027.",
      buttons: ['Dismiss', 'Add credits'],
    },
  ])(
    'words out of credits for reason $reason, owner $owner, personal $personal, refill $refill',
    ({ reason, owner, personal, refill, body, buttons }) => {
      if (personal) personalProWorkspace()
      state.subscription = { ...state.subscription!, hasFunds: false }
      state.canManageSubscription = owner
      state.nextCreditRefillAt = refill
      useBillingCapabilities().canTopUp = computed(() => reason === undefined)
      useBillingCapabilities().topUpDenial = computed(() => reason)

      renderBanner()

      const banner = screen.getByRole('status')
      expect(banner).toHaveTextContent('Out of credits')
      expect(banner).toHaveTextContent(body)
      expect(
        screen
          .queryAllByRole('button')
          .map((button) => button.textContent.trim()),
      ).toEqual(buttons)
    },
  )

  it('shows the past-due copy when run is denied and top-up is still allowed', () => {
    exhausted()
    useBillingCapabilities().runDeniedPaymentPastDue =
      runDeniedPaymentPastDueFact(true)
    useBillingCapabilities().canManageBilling = canManageBillingFact(true)

    renderBanner()

    const banner = screen.getByRole('status')
    expect(banner).toHaveTextContent('Out of credits')
    expect(banner).toHaveTextContent(
      'Your team has used all its credits. Update your payment method to add more.',
    )
    expect(
      screen.getByRole('button', { name: 'Update payment' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Add credits' }),
    ).not.toBeInTheDocument()
  })

  it('keeps the single Update payment action on the past-due out-of-credits banner when an invoice is served', () => {
    exhausted()
    useBillingCapabilities().canTopUp = computed(() => false)
    useBillingCapabilities().topUpDenial = computed(() => 'payment_past_due')
    useBillingCapabilities().canManageBilling = canManageBillingFact(true)
    state.renewalInvoice = {
      amount_due: 2000,
      currency: 'usd',
    }

    renderBanner()

    expect(
      screen.getByRole('button', { name: 'Update payment' }),
    ).toHaveAttribute('data-variant', 'inverted')
    expect(
      screen.queryByRole('button', { name: 'Pay invoice' }),
    ).not.toBeInTheDocument()
  })

  it('opens the billing portal from the past-due out-of-credits banner', async () => {
    exhausted()
    useBillingCapabilities().canTopUp = computed(() => false)
    useBillingCapabilities().topUpDenial = computed(() => 'payment_past_due')
    useBillingCapabilities().canManageBilling = canManageBillingFact(true)

    renderBanner()
    await userEvent.click(
      screen.getByRole('button', { name: 'Update payment' }),
    )

    expect(state.manageSubscription).toHaveBeenCalledOnce()
    expect(useBillingDialogs().showTopUpCreditsDialog).not.toHaveBeenCalled()
    expect(
      useTelemetry()?.trackPaymentRecoveryShown,
    ).toHaveBeenCalledExactlyOnceWith({
      surface: 'status_banner',
      workspace_id: null,
      can_manage_billing: true,
      renewal_invoice_available: false,
    })
    expect(
      useTelemetry()?.trackPaymentRecoveryClicked,
    ).toHaveBeenCalledExactlyOnceWith({
      surface: 'status_banner',
      workspace_id: null,
      action: 'update_payment',
    })
  })

  describe('past-due Update payment', () => {
    beforeEach(() => {
      exhausted()
      useBillingCapabilities().canTopUp = computed(() => false)
      useBillingCapabilities().topUpDenial = computed(() => 'payment_past_due')
    })

    it('opens the portal once while a request is in flight', async () => {
      let resolvePortal: (outcome: BillingPortalOutcome) => void = () => {}
      state.manageSubscription.mockReturnValueOnce(
        new Promise<BillingPortalOutcome>((resolve) => {
          resolvePortal = resolve
        }),
      )
      renderBanner()
      const button = screen.getByRole('button', { name: 'Update payment' })

      await userEvent.click(button)

      expect(button).toHaveAttribute('aria-busy', 'true')
      await userEvent.click(button)
      expect(state.manageSubscription).toHaveBeenCalledOnce()

      resolvePortal({ ok: true })
      await vi.waitFor(() => expect(button).toBeEnabled())
    })

    it('recovers from a failed portal request so the owner can retry', async () => {
      state.manageSubscription.mockRejectedValueOnce(new Error('portal down'))
      renderBanner()
      const button = screen.getByRole('button', { name: 'Update payment' })

      await userEvent.click(button)
      await vi.waitFor(() => expect(button).toBeEnabled())
      await userEvent.click(button)

      expect(state.manageSubscription).toHaveBeenCalledTimes(2)
    })
  })

  it('points members to the owner without an Add credits action', () => {
    state.subscription = {
      hasFunds: false,
      isCancelled: false,
      endDate: null,
      scheduledChange: null,
    }
    state.canManageSubscription = false
    useBillingCapabilities().canTopUp = computed(() => false)
    useBillingCapabilities().topUpDenial = computed(() => 'not_workspace_owner')
    renderBanner()

    expect(screen.getByRole('status')).toHaveTextContent(
      'Ask your workspace owner to add more credits',
    )
    expect(
      screen.queryByRole('button', { name: 'Add credits' }),
    ).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeInTheDocument()
  })

  it('dismisses the out-of-credits banner for the session', async () => {
    exhausted()
    renderBanner()

    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('shares one dismiss across instances rather than tracking it per mount', async () => {
    exhausted()
    render(
      {
        components: { BillingStatusBanner },
        template: '<div><BillingStatusBanner /><BillingStatusBanner /></div>',
      },
      { global: globalOptions },
    )

    expect(screen.getAllByRole('status')).toHaveLength(2)
    await userEvent.click(screen.getAllByRole('button', { name: 'Dismiss' })[0])
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  const PAUSED_OWNER = {
    body: "This workspace's subscription is paused. Update payment to resume.",
    buttons: ['Update payment'],
  }
  const PAUSED_MEMBER = {
    body: "Ask your workspace owner to restore the workspace's subscription.",
    buttons: [],
  }

  it.for<{
    name: string
    personal?: boolean
    exhausted?: boolean
    planEnded?: boolean
    canManageBilling: boolean
    body: string
    buttons: string[]
  }>([
    { name: 'a team owner', canManageBilling: true, ...PAUSED_OWNER },
    { name: 'a team member', canManageBilling: false, ...PAUSED_MEMBER },
    {
      name: 'a personal owner',
      personal: true,
      canManageBilling: true,
      ...PAUSED_OWNER,
    },
    {
      name: 'an exhausted team owner',
      exhausted: true,
      canManageBilling: true,
      ...PAUSED_OWNER,
    },
    {
      name: 'a team owner whose plan ended',
      planEnded: true,
      canManageBilling: true,
      ...PAUSED_OWNER,
    },
  ])(
    'shows the Subscription paused banner to $name',
    ({
      personal,
      exhausted: isExhausted,
      planEnded,
      canManageBilling,
      body,
      buttons,
    }) => {
      if (personal) personalProWorkspace()
      if (isExhausted) exhausted()
      if (planEnded) state.subscriptionStatus = 'ended'
      pausedState()
      useBillingCapabilities().canManageBilling =
        canManageBillingFact(canManageBilling)

      renderBanner()

      const banner = screen.getByRole('status')
      expect(banner).toHaveTextContent('Subscription paused')
      expect(banner).toHaveTextContent(body)
      expect(
        screen
          .queryAllByRole('button')
          .map((button) => button.textContent.trim()),
      ).toEqual(buttons)
    },
  )

  it.for([
    { name: 'a team workspace', enter: paymentFailedState },
    {
      name: 'a personal workspace',
      enter: () => {
        personalProWorkspace()
        paymentFailedState()
      },
    },
  ])('shows no banner for payment failed in $name', ({ enter }) => {
    enter()
    renderBanner()

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('opens the billing portal from the paused banner', async () => {
    pausedState()
    useBillingCapabilities().canManageBilling = canManageBillingFact(true)

    renderBanner()
    await userEvent.click(
      screen.getByRole('button', { name: 'Update payment' }),
    )

    expect(state.manageSubscription).toHaveBeenCalledOnce()
    expect(
      useTelemetry()?.trackPaymentRecoveryShown,
    ).toHaveBeenCalledExactlyOnceWith({
      surface: 'status_banner',
      workspace_id: null,
      can_manage_billing: true,
      renewal_invoice_available: false,
    })
    expect(
      useTelemetry()?.trackPaymentRecoveryClicked,
    ).toHaveBeenCalledExactlyOnceWith({
      surface: 'status_banner',
      workspace_id: null,
      action: 'update_payment',
    })
  })

  it('puts Update payment beside Pay invoice, the main action, and the amount in the paused banner body', () => {
    pausedState()
    useBillingCapabilities().canManageBilling = canManageBillingFact(true)
    state.renewalInvoice = {
      amount_due: 2000,
      currency: 'usd',
    }

    renderBanner()

    expect(
      screen.getByText(
        "This workspace's subscription is paused. Pay the $20.00 invoice to resume, or update your payment method.",
      ),
    ).toBeInTheDocument()
    const updatePayment = screen.getByRole('button', { name: 'Update payment' })
    const payInvoice = screen.getByRole('button', { name: 'Pay invoice' })
    expect(updatePayment).toHaveAttribute('data-variant', 'secondary')
    expect(payInvoice).toHaveAttribute('data-variant', 'inverted')
    expect(
      updatePayment.compareDocumentPosition(payInvoice) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(screen.queryByText(/invoice\.stripe\.test/)).not.toBeInTheDocument()
  })

  it.for(['Pay invoice', 'Update payment'] as const)(
    'opens the portal home from the paused banner %s button and reports that action',
    async (button) => {
      const user = userEvent.setup()
      pausedState()
      useBillingCapabilities().canManageBilling = canManageBillingFact(true)
      state.renewalInvoice = {
        amount_due: 2000,
        currency: 'usd',
      }

      renderBanner()
      await user.click(screen.getByRole('button', { name: button }))

      expect(state.manageSubscription).toHaveBeenCalledOnce()
      expect(
        useTelemetry()?.trackPaymentRecoveryClicked,
      ).toHaveBeenCalledExactlyOnceWith({
        surface: 'status_banner',
        workspace_id: null,
        action: button === 'Pay invoice' ? 'pay_invoice' : 'update_payment',
      })
    },
  )

  it('keeps the single Update payment action and body on the paused banner without an invoice', () => {
    pausedState()
    useBillingCapabilities().canManageBilling = canManageBillingFact(true)

    renderBanner()

    expect(
      screen.getByText(
        "This workspace's subscription is paused. Update payment to resume.",
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Update payment' }),
    ).toHaveAttribute('data-variant', 'inverted')
    expect(
      screen.queryByRole('button', { name: 'Pay invoice' }),
    ).not.toBeInTheDocument()
  })

  it('keeps the member paused banner without actions when an invoice is served', () => {
    pausedState()
    useBillingCapabilities().canManageBilling = canManageBillingFact(false)
    state.renewalInvoice = {
      amount_due: 2000,
      currency: 'usd',
    }

    renderBanner()

    expect(
      screen.getByText(
        "Ask your workspace owner to restore the workspace's subscription.",
      ),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Pay invoice' }),
    ).not.toBeInTheDocument()
  })

  it('reports the paused banner as shown to a member, and not on the Billing tab', () => {
    pausedState()
    useBillingCapabilities().canManageBilling = canManageBillingFact(false)

    renderBanner('billing')
    expect(useTelemetry()?.trackPaymentRecoveryShown).not.toHaveBeenCalled()

    renderBanner()
    expect(
      useTelemetry()?.trackPaymentRecoveryShown,
    ).toHaveBeenCalledExactlyOnceWith({
      surface: 'status_banner',
      workspace_id: null,
      can_manage_billing: false,
      renewal_invoice_available: false,
    })
  })

  it('lets a promoted owner reactivate an ending plan', async () => {
    state.subscription = {
      hasFunds: true,
      isCancelled: true,
      endDate: '2026-08-01T00:00:00Z',
      scheduledChange: null,
    }
    renderBanner()

    expect(screen.getByRole('status')).toHaveTextContent(
      'Your Team plan ends on',
    )
    await resumeThroughConfirm()
  })

  it('resumes nothing when the Resume plan confirm is closed', async () => {
    state.subscription = {
      hasFunds: true,
      isCancelled: true,
      endDate: '2026-08-01T00:00:00Z',
      scheduledChange: null,
    }
    renderBanner()

    const dialog = await openResumeConfirm()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(state.handleResubscribe).not.toHaveBeenCalled()
  })

  it('opens a fresh Resume plan confirm when the plan ends again after a resume that hid the banner', async () => {
    const endingPlan: Subscription = {
      hasFunds: true,
      isCancelled: true,
      endDate: '2026-08-01T00:00:00Z',
      scheduledChange: null,
    }
    state.subscription = endingPlan
    state.handleResubscribe.mockImplementationOnce(async () => {
      state.subscription = { ...endingPlan, isCancelled: false, endDate: null }
      await nextTick()
      return { ok: true }
    })
    renderBanner()

    await resumeThroughConfirm()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    state.subscription = endingPlan
    const resumeAction = within(await screen.findByRole('status')).getByRole(
      'button',
      { name: 'Resume plan' },
    )
    await userEvent.click(resumeAction)
    const dialog = screen.getByRole('dialog')
    expect(
      within(dialog).getByRole('button', { name: 'Resume plan' }),
    ).toBeEnabled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await userEvent.click(resumeAction)
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Resume plan',
      }),
    )
    expect(state.handleResubscribe).toHaveBeenCalledTimes(2)
  })

  it('keeps the Resume plan confirm open with the refusal when resuming fails', async () => {
    state.subscription = {
      hasFunds: true,
      isCancelled: true,
      endDate: '2026-08-01T00:00:00Z',
      scheduledChange: null,
    }
    state.handleResubscribe.mockResolvedValueOnce({
      ok: false,
      serverMessage: 'Your card was declined.',
    })
    renderBanner()

    await resumeThroughConfirm()

    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'Your card was declined.',
    )
    expect(
      within(dialog).getByRole('button', { name: 'Resume plan' }),
    ).toBeEnabled()
  })

  it('keeps reactivation on the legacy rail where the capability does not apply', async () => {
    state.shouldUseWorkspaceBilling = false
    useBillingCapabilities().canReactivate = computed(() => false)
    state.canManageSubscriptionLifecycle = true
    state.subscription = {
      hasFunds: true,
      isCancelled: true,
      endDate: '2026-08-01T00:00:00Z',
      scheduledChange: null,
    }
    renderBanner()

    await resumeThroughConfirm()
  })

  it('shows members the ending notice without a Resume plan action', () => {
    state.subscription = {
      hasFunds: true,
      isCancelled: true,
      endDate: '2026-08-01T00:00:00Z',
      scheduledChange: null,
    }
    state.canManageSubscription = false
    state.canManageSubscriptionLifecycle = false
    useBillingCapabilities().canReactivate = computed(() => false)
    renderBanner()

    expect(screen.getByRole('status')).toHaveTextContent(
      'You can run workflows until then.',
    )
    expect(
      screen.queryByRole('button', { name: 'Resume plan' }),
    ).not.toBeInTheDocument()
  })

  it('hides reactivation when the server denies it to a client-side owner', () => {
    state.subscription = {
      hasFunds: true,
      isCancelled: true,
      endDate: '2026-08-01T00:00:00Z',
      scheduledChange: null,
    }
    state.canManageSubscription = true
    state.canManageSubscriptionLifecycle = true
    state.canReactivatePlan = false
    renderBanner()

    expect(screen.getByRole('status')).toHaveTextContent(
      'Your Team plan ends on',
    )
    expect(
      screen.queryByRole('button', { name: 'Resume plan' }),
    ).not.toBeInTheDocument()
  })

  it('names the destination plan and date for a scheduled change', () => {
    scheduledFor('pro-annual')
    renderBanner()

    expect(screen.getByRole('status')).toHaveTextContent(
      'Your plan changes to Pro on October 1, 2026.',
    )
  })

  it('still renders the ending banner when the end date is malformed', () => {
    state.subscription = {
      hasFunds: true,
      isCancelled: true,
      endDate: 'not-a-date',
      scheduledChange: null,
    }
    renderBanner()

    expect(screen.getByRole('status')).toHaveTextContent(
      'Members keep full access until then.',
    )
  })

  describe('in a personal workspace', () => {
    function personalStandardYearly() {
      vi.mocked(useFeatureFlags().flags).billingNewUxEnabled = true
      state.isTeamPlan = false
      state.workspaceType = 'personal'
    }

    function scheduledFromStandardYearly(planSlug: string) {
      scheduledFor(planSlug)
      state.subscription = {
        ...state.subscription!,
        tier: 'STANDARD',
        duration: 'ANNUAL',
      }
    }

    it('names the billing period when only the period changes', () => {
      personalStandardYearly()
      scheduledFromStandardYearly('standard-monthly')
      renderBanner('billing')

      expect(screen.getByRole('status')).toHaveTextContent(
        'Your plan changes to Standard monthly on October 1, 2026.',
      )
    })

    it('names only the tier when the tier changes', () => {
      personalStandardYearly()
      scheduledFromStandardYearly('pro-annual')
      renderBanner()

      expect(screen.getByRole('status')).toHaveTextContent(
        'Your plan changes to Pro on October 1, 2026.',
      )
    })

    it('hides the scheduled change from a member', () => {
      personalStandardYearly()
      state.canManageSubscription = false
      scheduledFromStandardYearly('standard-monthly')
      renderBanner()

      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    })
  })

  it('dismisses a scheduled change banner', async () => {
    scheduledFor('pro-annual')
    renderBanner()

    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('quotes no price for a scheduled change', () => {
    scheduledFor('pro-annual')
    renderBanner()

    expect(screen.getByRole('status')).not.toHaveTextContent('$')
  })

  it('stays silent when the destination plan is absent from the catalog', () => {
    scheduledFor('plan-the-client-does-not-know')
    renderBanner()

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  describe('plan ended', () => {
    function endedPlan(tier: SubscriptionInfo['tier'] = 'PRO') {
      state.subscriptionStatus = 'ended'
      state.billingStatus = 'inactive'
      state.canAccessSubscriptionFeatures = false
      state.subscription = {
        hasFunds: false,
        isCancelled: true,
        endDate: '2026-09-12T12:00:00Z',
        scheduledChange: null,
        tier,
      }
    }

    it.for(['members', 'billing'] as const)(
      'offers Choose a plan on the %s tab when the server grants can_open_plans',
      (section) => {
        endedPlan()
        grantOpenPlans(true)
        renderBanner(section)

        expect(screen.getByRole('status')).toHaveTextContent(
          'Your Team plan ended on September 12, 2026',
        )
        expect(screen.getByRole('status')).toHaveTextContent(
          'Resubscribe to run workflows and get shared credits again.',
        )
        expectChoosePlanLink()
      },
    )

    it.for([
      {
        reason: 'not_original_owner',
        body: "This workspace's plan has ended. Ask the workspace's creator to resubscribe.",
      },
      {
        reason: 'subscription_not_started',
        body: 'Resubscribe to run workflows and get shared credits again.',
      },
      {
        reason: undefined,
        body: 'Resubscribe to run workflows and get shared credits again.',
      },
    ])(
      'tells an owner refused Plans for $reason "$body" with no Choose a plan',
      ({ reason, body }) => {
        endedPlan()
        denyOpenPlans(reason)
        renderBanner('billing')

        expect(screen.getByRole('status')).toHaveTextContent(body)
        expect(
          screen.queryByRole('link', { name: 'Choose a plan' }),
        ).not.toBeInTheDocument()
      },
    )

    it('keeps pointing a member to the owner when the creator rule is served', () => {
      endedPlan()
      state.canManageSubscription = false
      denyOpenPlans('not_original_owner')
      renderBanner('billing')

      expect(screen.getByRole('status')).toHaveTextContent(
        'Ask your workspace owner to resubscribe.',
      )
    })

    it.for([
      {
        endedAt: '2026-11-04T12:00:00Z',
        title: 'Your Team plan ended on November 4, 2026',
      },
      { endedAt: null, title: 'Your Team plan has ended' },
    ])(
      'titles the ended plan from the served ended_at ($endedAt)',
      ({ endedAt, title }) => {
        endedPlan()
        state.subscription = {
          ...state.subscription!,
          endDate: endedAt ? null : '2026-09-12T12:00:00Z',
          endedAt,
        }
        renderBanner('billing')

        expect(screen.getByRole('status')).toHaveTextContent(title)
      },
    )

    it.for(['members', 'billing'] as const)(
      'offers no Choose a plan on the %s tab when the server withholds can_open_plans',
      (section) => {
        endedPlan()
        grantOpenPlans(false)
        renderBanner(section)

        expect(screen.getByRole('status')).toBeInTheDocument()
        expect(
          screen.queryByRole('link', { name: 'Choose a plan' }),
        ).not.toBeInTheDocument()
      },
    )

    it('points a team member to the owner', () => {
      endedPlan()
      state.canManageSubscription = false
      renderBanner()

      expect(screen.getByRole('status')).toHaveTextContent(
        'Ask your workspace owner to resubscribe.',
      )
      expect(
        screen.queryByRole('link', { name: 'Choose a plan' }),
      ).not.toBeInTheDocument()
    })

    it('sends an Enterprise owner to sales', async () => {
      endedPlan('ENTERPRISE')
      state.isTeamPlan = false
      useBillingCapabilities().planKind = computed(() =>
        receiveServerFact('plan_kind', 'sales_managed'),
      )
      const open = vi.spyOn(window, 'open').mockReturnValue(null)
      renderBanner()

      expect(screen.getByRole('status')).toHaveTextContent(
        'Your Enterprise plan ended on September 12, 2026',
      )
      const contactSales = screen.getByRole('button', { name: 'Contact sales' })
      expect(contactSales).toHaveAttribute('data-variant', 'inverted')
      await userEvent.click(contactSales)
      expect(open).toHaveBeenCalledWith(
        'https://comfy.org/cloud/enterprise/?utm_source=comfyui_local&utm_medium=product&utm_campaign=contact_sales',
        '_blank',
        'noopener,noreferrer',
      )
      open.mockRestore()
    })

    it.for(['members', 'billing'] as const)(
      'offers Contact sales instead of Choose a plan on the %s tab when the server serves plan_kind sales_managed',
      (section) => {
        endedPlan('PRO')
        grantOpenPlans(true)
        useBillingCapabilities().planKind = computed(() =>
          receiveServerFact('plan_kind', 'sales_managed'),
        )
        renderBanner(section)

        expect(
          screen.getByRole('button', { name: 'Contact sales' }),
        ).toBeInTheDocument()
        expect(
          screen.queryByRole('link', { name: 'Choose a plan' }),
        ).not.toBeInTheDocument()
      },
    )

    it('dismisses for the session', async () => {
      endedPlan()
      renderBanner()

      await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    })

    it('shows even when billing control is rolled back', () => {
      endedPlan()
      vi.mocked(useFeatureFlags().flags).billingControlEnabled = false
      renderBanner()

      expect(screen.getByRole('status')).toHaveTextContent(
        'Your Team plan ended on',
      )
    })
  })

  describe('enterprise ending notice', () => {
    const NOW = new Date('2026-09-03T12:00:00Z')
    const DAY = 24 * 60 * 60 * 1000

    // The project vitest setup fakes timers for every test, so pinning the
    // clock is just a setSystemTime away.
    beforeEach(() => {
      vi.setSystemTime(NOW)
    })

    function enterpriseEndingIn(days: number) {
      state.isTeamPlan = false
      state.subscription = {
        hasFunds: true,
        isCancelled: true,
        endDate: new Date(NOW.getTime() + days * DAY).toISOString(),
        tier: 'ENTERPRISE',
      }
    }

    it('shows no banner while the end date is beyond the notice window', () => {
      enterpriseEndingIn(30)
      renderBanner()

      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    })

    it('shows enterprise copy without a Reactivate action inside the window', () => {
      enterpriseEndingIn(10)
      // Pin the gate itself: even a rail that resolves reactivation true for
      // an Enterprise plan must not surface the action.
      state.canReactivatePlan = true
      renderBanner()

      expect(screen.getByRole('status')).toHaveTextContent(
        'Your Enterprise plan ends on',
      )
      expect(screen.getByRole('status')).toHaveTextContent(
        'Reach out to our sales team to extend',
      )
      expect(
        screen.queryByRole('button', { name: 'Resume plan' }),
      ).not.toBeInTheDocument()
    })

    it('sends owners to sales', async () => {
      enterpriseEndingIn(10)
      const open = vi.spyOn(window, 'open').mockReturnValue(null)
      renderBanner()

      const contactSales = screen.getByRole('button', { name: 'Contact sales' })
      expect(contactSales).toHaveAttribute('data-variant', 'secondary')
      await userEvent.click(contactSales)

      expect(open).toHaveBeenCalledWith(
        'https://comfy.org/cloud/enterprise/?utm_source=comfyui_local&utm_medium=product&utm_campaign=contact_sales',
        '_blank',
        'noopener,noreferrer',
      )
      open.mockRestore()
    })

    it('tells members they can run until the end date, with no action', () => {
      enterpriseEndingIn(10)
      state.canManageSubscription = false
      renderBanner()

      expect(screen.getByRole('status')).toHaveTextContent(
        'You can run workflows until then.',
      )
      expect(screen.queryByRole('button')).not.toBeInTheDocument()
    })
  })

  describe('personal plan', () => {
    function personalPlan(tier: SubscriptionInfo['tier'] = 'PRO') {
      state.isTeamPlan = false
      state.workspaceType = 'personal'
      state.subscription = { ...state.subscription!, tier }
    }

    function endingPlan() {
      state.subscription = {
        ...state.subscription!,
        isCancelled: true,
        endDate: '2026-08-01T00:00:00Z',
      }
    }

    function endedPlan(endDate: string | null) {
      state.subscriptionStatus = 'ended'
      state.billingStatus = 'inactive'
      state.canAccessSubscriptionFeatures = false
      state.subscription = {
        ...state.subscription!,
        hasFunds: false,
        isCancelled: true,
        endDate,
      }
    }

    it.for([
      {
        personal: false,
        nextCreditRefillAt: '2026-10-01T00:00:00Z',
        body: 'Your team has used all its credits. Add more credits or wait until credits refill on October 1, 2026.',
      },
      {
        personal: false,
        nextCreditRefillAt: null,
        body: 'Your team has used all its credits. Add more credits.',
      },
      {
        personal: true,
        nextCreditRefillAt: '2026-10-01T00:00:00Z',
        body: "You've used all your credits. Add more credits or wait until credits refill on October 1, 2026.",
      },
      {
        personal: true,
        nextCreditRefillAt: null,
        body: "You've used all your credits. Add more credits.",
      },
    ])(
      'words out of credits for the audience from the served refill date (personal: $personal, refill: $nextCreditRefillAt)',
      async ({ personal, nextCreditRefillAt, body }) => {
        if (personal) personalPlan()
        state.nextCreditRefillAt = nextCreditRefillAt
        state.subscription = { ...state.subscription!, hasFunds: false }
        renderBanner()

        expect(screen.getByRole('status')).toHaveTextContent(body)
        await userEvent.click(
          screen.getByRole('button', { name: 'Add credits' }),
        )
        expect(useBillingDialogs().showTopUpCreditsDialog).toHaveBeenCalled()
      },
    )

    it.for([
      {
        tier: null,
        title: 'Your Team plan ends on August 1, 2026',
        body: "You won't be charged again. Members keep full access until then. Resume your plan to keep your team's shared credits.",
      },
      {
        tier: 'PRO',
        title: 'Your Pro plan ends on August 1, 2026',
        body: "You won't be charged again. Resume your plan to keep getting credits.",
      },
      {
        tier: 'FOUNDERS_EDITION',
        title: "Your Founder's Edition plan ends on August 1, 2026",
        body: "You won't be charged again. Resume your plan to keep getting credits.",
      },
    ] as const)(
      'words the ending notice for $title',
      async ({ tier, title, body }) => {
        if (tier) personalPlan(tier)
        endingPlan()
        renderBanner()

        expect(screen.getByRole('status')).toHaveTextContent(title)
        expect(screen.getByRole('status')).toHaveTextContent(body)
        await resumeThroughConfirm()
      },
    )

    it.for([
      {
        endDate: '2026-09-12T12:00:00Z',
        title: 'Your Creator plan ended on September 12, 2026',
      },
      { endDate: null, title: 'Your Creator plan has ended' },
    ])(
      'tells an ended personal plan "$title" and offers Choose a plan',
      ({ endDate, title }) => {
        personalPlan('CREATOR')
        endedPlan(endDate)
        grantOpenPlans(true)
        renderBanner()

        expect(screen.getByRole('status')).toHaveTextContent(title)
        expect(screen.getByRole('status')).toHaveTextContent(
          'Resubscribe to run workflows and get credits again.',
        )
        expectChoosePlanLink()
      },
    )

    it('dismisses an ended personal plan for the session', async () => {
      personalPlan()
      endedPlan('2026-09-12T12:00:00Z')
      renderBanner()

      await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    })

    it('shows no banner for an ended plan on an unrecognized tier', () => {
      state.isTeamPlan = false
      state.workspaceType = 'personal'
      endedPlan('2026-09-12T12:00:00Z')
      state.subscription = { ...state.subscription!, tier: null }
      renderBanner()

      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    })

    describe('on the Members tab', () => {
      it.for([
        { name: 'plan ended', enter: () => endedPlan('2026-09-12T12:00:00Z') },
        { name: 'ending', enter: endingPlan },
        {
          name: 'plan change',
          enter: () => {
            state.isTeamPlan = true
            scheduledFor('pro-annual')
          },
        },
      ])('hides $name in a personal workspace', ({ enter }) => {
        personalPlan()
        enter()
        renderBanner('members')

        expect(screen.queryByRole('status')).not.toBeInTheDocument()
      })

      it.for([
        {
          name: 'out of credits',
          enter: () => {
            state.subscription = { ...state.subscription!, hasFunds: false }
          },
          text: 'Out of credits',
        },
      ])('keeps $name in a personal workspace', ({ enter, text }) => {
        personalPlan()
        enter()
        renderBanner('members')

        expect(screen.getByRole('status')).toHaveTextContent(text)
      })

      it('keeps the ending notice on the Plan & Credits tab', () => {
        personalPlan()
        endingPlan()
        renderBanner('planCredits')

        expect(screen.getByRole('status')).toHaveTextContent(
          'Your Pro plan ends on',
        )
      })

      it.for([
        {
          name: 'plan ended',
          enter: () => endedPlan('2026-09-12T12:00:00Z'),
          text: 'Your Team plan ended on',
        },
        { name: 'ending', enter: endingPlan, text: 'Your Team plan ends on' },
        {
          name: 'plan change',
          enter: () => scheduledFor('pro-annual'),
          text: 'Your plan changes to Pro',
        },
      ])('keeps $name in a team workspace', ({ enter, text }) => {
        state.subscription = { ...state.subscription!, tier: 'PRO' }
        enter()
        renderBanner('members')

        expect(screen.getByRole('status')).toHaveTextContent(text)
      })
    })
  })
})
