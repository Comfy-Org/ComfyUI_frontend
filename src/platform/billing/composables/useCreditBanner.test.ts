import type { BillingTopUpDenial } from '@comfyorg/billing-core'
import type { SkippedAutoReload } from '@comfyorg/ingest-types'
import { fromPartial } from '@total-typescript/shoehorn'
import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { computed, nextTick, ref, toValue } from 'vue'
import { createI18n } from 'vue-i18n'

import { useTelemetry } from '@comfyorg/telemetry'
import { TelemetryRegistry } from '@comfyorg/telemetry/TelemetryRegistry'

import type {
  BalanceInfo,
  SubscriptionInfo,
} from '@/platform/billing/composables/types'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useBillingDialogs } from '@/platform/billing/composables/useBillingDialogs'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import enMessages from '@/locales/en/main.json'
import { canManageBillingFact } from '@/platform/billing/composables/__mocks__/useBillingCapabilities'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { usePlatformBillingLink } from '@/platform/billing/composables/usePlatformHandoff'
import { useAutoTopUpBannerKind } from '@/platform/billing/composables/useAutoTopUpBannerKind'
import { useAutoTopUpTaxFacts } from '@/platform/billing/composables/useAutoTopUpTaxFacts'
import { useBillingUI } from '@/platform/billing/composables/useBillingUI'
import { receiveServerFact } from '@/platform/serverFacts/serverFact'

import { CreditBannerHarness } from '@/platform/billing/__tests__/CreditBannerHarness'
import { setBillingAddressEditorWorkspace } from '@/platform/billing/billingAddress/billingAddressEditor'

const open = vi.fn()
const telemetry = vi.mockObject(new TelemetryRegistry())
const PLATFORM_URL = 'https://platform.test/profile/billing'
const distribution = vi.hoisted(() => ({ isCloud: false }))

vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return distribution.isCloud
  },
}))
vi.mock(import('@comfyorg/telemetry'), { spy: true })
vi.mock(import('@/platform/billing/composables/useAutoTopUpBannerKind'))
vi.mock(import('@/platform/billing/composables/useAutoTopUpTaxFacts'))
vi.mock(import('@/platform/workspace/ports/workspaceIdentity'), () => ({
  useWorkspaceIdentity: () => fromPartial({ activeWorkspaceId: 'ws-billing' }),
}))
vi.mock(import('@/platform/billing/composables/usePlatformHandoff'))
vi.mock(import('@/platform/billing/composables/useBillingContext'))
vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@/platform/billing/composables/useBillingDialogs'))
vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))
vi.mock(import('@/platform/billing/composables/useBillingUI'))

const personalSubscription: SubscriptionInfo = {
  isActive: true,
  tier: 'PRO',
  duration: 'MONTHLY',
  planSlug: 'pro-monthly',
  scheduledChange: null,
  renewalDate: null,
  endDate: null,
  isCancelled: false,
  hasFunds: true,
  agentHasFunds: true,
}

function arrange(options: {
  isCloud?: boolean
  unified?: boolean
  isTeamPlan?: boolean
  subscription?: SubscriptionInfo
  balance?: BalanceInfo | null
  nextCreditRefillAt?: string | null
  canTopUp?: boolean
  topUpDenial?: BillingTopUpDenial
  canManageBilling?: boolean
  canManageSubscription?: boolean
  autoTopUp?: 'autoTopUpFailed' | 'autoTopUpOff'
  skippedReload?: SkippedAutoReload
  addressEditorWorkspace?: string | null
  suppressed?: boolean
  linkPerDestination?: boolean
  throughHandoff?: boolean
  workspaceType?: 'personal' | 'team'
  addCreditsVariant?: 'secondary' | 'inverted'
}) {
  vi.mocked(usePlatformBillingLink).mockReturnValue({
    href: computed(() => (options.throughHandoff ? undefined : PLATFORM_URL)),
    button: computed(() =>
      options.throughHandoff
        ? { as: 'button' }
        : { as: 'a', href: PLATFORM_URL, target: '_blank', rel: 'noopener' },
    ),
    open,
  })
  if (options.linkPerDestination) {
    vi.mocked(usePlatformBillingLink).mockImplementation((path) => ({
      href: computed(() => `https://platform.test${toValue(path)}`),
      button: computed(() => ({ as: 'button' })),
      open: vi.fn(),
    }))
  }
  vi.mocked(useAutoTopUpBannerKind).mockReturnValue(
    computed(() => options.autoTopUp ?? null),
  )
  const skippedReload = ref(options.skippedReload ?? null)
  vi.mocked(useAutoTopUpTaxFacts).mockReturnValue({
    limitIncludesTax: computed(() =>
      receiveServerFact('monthly_limit_includes_tax', false),
    ),
    skippedReload: computed(() => skippedReload.value),
  })
  setBillingAddressEditorWorkspace(
    options.addressEditorWorkspace === undefined
      ? 'ws-billing'
      : options.addressEditorWorkspace,
  )
  distribution.isCloud = options.isCloud ?? false
  vi.mocked(useTelemetry).mockReturnValue(telemetry)
  vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled =
    options.unified ?? true
  const subscription = ref(options.subscription ?? personalSubscription)
  const balance = ref<BalanceInfo | null>(options.balance ?? null)
  vi.mocked(useBillingContext).mockReturnValue(
    fromPartial({
      subscription: computed(() => subscription.value),
      subscriptionState: computed(() => null),
      balance: computed(() => balance.value),
      isTeamPlan: computed(() => options.isTeamPlan ?? false),
      renewalDate: computed(() => '2026-12-15T00:00:00Z'),
      nextCreditRefillAt: computed(() => options.nextCreditRefillAt ?? null),
      billingStatus: computed(() => 'paid' as const),
      renewalInvoice: computed(() => null),
      manageSubscription: vi.fn(async () => ({ ok: true as const })),
    }),
  )
  useBillingCapabilities().canTopUp = computed(() => options.canTopUp ?? true)
  useBillingCapabilities().topUpDenial = computed(() => options.topUpDenial)
  useBillingCapabilities().canManageBilling = canManageBillingFact(
    options.canManageBilling ?? true,
  )
  const workspace = useBillingUI()
  const permissions = workspace.permissions.value
  workspace.permissions = computed(() => ({
    ...permissions,
    canManageSubscription: receiveServerFact(
      'can_manage_subscription',
      options.canManageSubscription ?? true,
    ),
  }))
  workspace.workspaceType = computed(() => options.workspaceType ?? 'personal')

  render(CreditBannerHarness, {
    props: {
      addCreditsVariant: options.addCreditsVariant,
      suppressed: options.suppressed,
    },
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

  return { subscription, balance, skippedReload }
}

describe('useCreditBanner', () => {
  it('renders nothing off the unified billing flag', () => {
    arrange({
      unified: false,
      subscription: { ...personalSubscription, hasFunds: false },
    })

    expect(
      screen.queryByTestId('billing-banner-credit'),
    ).not.toBeInTheDocument()
  })

  it('renders nothing on cloud without an active plan', () => {
    arrange({
      isCloud: true,
      subscription: {
        ...personalSubscription,
        isActive: false,
        hasFunds: false,
      },
      balance: { amountMicros: 500, currency: 'usd', lowBalance: true },
    })

    expect(
      screen.queryByTestId('billing-banner-credit'),
    ).not.toBeInTheDocument()
  })

  it('shows out of credits on an active cloud plan', () => {
    arrange({
      isCloud: true,
      subscription: { ...personalSubscription, hasFunds: false },
      nextCreditRefillAt: '2026-10-01T00:00:00Z',
    })

    expect(screen.getByTestId('billing-banner-credit')).toHaveTextContent(
      'Out of credits',
    )
  })

  it('shows low credits on an active cloud plan', () => {
    arrange({
      isCloud: true,
      balance: { amountMicros: 500, currency: 'usd', lowBalance: true },
    })

    expect(screen.getByTestId('billing-banner-credit')).toHaveTextContent(
      'Credits are low',
    )
  })

  it.for([
    {
      name: 'a personal owner',
      isTeamPlan: false,
      nextCreditRefillAt: '2026-10-01T00:00:00Z',
      body: "You've used all your credits. Add more credits or wait until credits refill on October 1, 2026.",
      buttons: ['Dismiss', 'Add credits'],
    },
    {
      name: 'a team owner without a served refill date',
      isTeamPlan: true,
      nextCreditRefillAt: null,
      body: 'Your team has used all its credits. Add more credits.',
      buttons: ['Dismiss', 'Add credits'],
    },
    {
      name: 'a team member',
      isTeamPlan: true,
      canTopUp: false,
      topUpDenial: 'not_workspace_owner',
      nextCreditRefillAt: '2026-10-01T00:00:00Z',
      body: 'Your team has used all its credits. Ask your workspace owner to add more credits or wait until credits refill on October 1, 2026.',
      buttons: ['Dismiss'],
    },
    {
      name: 'a caller outside the workspace',
      isTeamPlan: true,
      canTopUp: false,
      topUpDenial: 'not_a_member',
      nextCreditRefillAt: null,
      body: 'Your team has used all its credits. Ask your workspace owner to add more credits.',
      buttons: ['Dismiss'],
    },
    {
      name: 'an owner whose top-up purchases are paused',
      isTeamPlan: true,
      canTopUp: false,
      topUpDenial: 'topup_purchases_paused',
      nextCreditRefillAt: '2026-10-01T00:00:00Z',
      body: "Your team has used all its credits. Buying credits isn't available right now. Credits refill on October 1, 2026.",
      buttons: ['Dismiss'],
    },
    {
      name: 'an owner refused for another reason',
      isTeamPlan: true,
      canTopUp: false,
      topUpDenial: 'creator_only_provisioning',
      nextCreditRefillAt: '2026-10-01T00:00:00Z',
      body: 'Your team has used all its credits.',
      buttons: ['Dismiss'],
    },
    {
      name: 'a personal owner refused without a recognized reason',
      isTeamPlan: false,
      canTopUp: false,
      topUpDenial: undefined,
      nextCreditRefillAt: '2026-10-01T00:00:00Z',
      body: "You've used all your credits.",
      buttons: ['Dismiss'],
    },
    {
      name: 'a personal owner without a served refill date',
      isTeamPlan: false,
      nextCreditRefillAt: null,
      body: "You've used all your credits. Add more credits.",
      buttons: ['Dismiss', 'Add credits'],
    },
  ] satisfies {
    name: string
    isTeamPlan: boolean
    canTopUp?: boolean
    topUpDenial?: BillingTopUpDenial
    nextCreditRefillAt: string | null
    body: string
    buttons: string[]
  }[])(
    'shows out of credits to $name',
    ({
      isTeamPlan,
      nextCreditRefillAt,
      canTopUp,
      topUpDenial,
      body,
      buttons,
    }) => {
      arrange({
        isTeamPlan,
        nextCreditRefillAt,
        canTopUp,
        topUpDenial,
        subscription: { ...personalSubscription, hasFunds: false },
      })

      const banner = screen.getByTestId('billing-banner-credit')
      expect(banner).toHaveTextContent('Out of credits')
      expect(within(banner).getByText(body)).toBeInTheDocument()
      expect(
        screen
          .getAllByRole('button')
          .map((button) => button.textContent.trim()),
      ).toEqual(buttons)
    },
  )

  it('opens the top-up dialog from Add credits when out of credits', async () => {
    arrange({ subscription: { ...personalSubscription, hasFunds: false } })

    await userEvent.click(screen.getByRole('button', { name: 'Add credits' }))

    expect(useBillingDialogs().showTopUpCreditsDialog).toHaveBeenCalled()
  })

  it.for([
    {
      name: 'a personal owner',
      isTeamPlan: false,
      canManageBilling: true,
      body: "You've used all your credits. Update your payment method to add more.",
      buttons: ['Dismiss', 'Update payment'],
    },
    {
      name: 'a team owner',
      isTeamPlan: true,
      canManageBilling: true,
      body: 'Your team has used all its credits. Update your payment method to add more.',
      buttons: ['Dismiss', 'Update payment'],
    },
    {
      name: 'a team member',
      isTeamPlan: true,
      canManageBilling: false,
      body: 'Your team has used all its credits. Ask your workspace owner to update the payment method.',
      buttons: ['Dismiss'],
    },
  ])(
    'uses the past-due out-of-credits copy for $name',
    ({ isTeamPlan, canManageBilling, body, buttons }) => {
      arrange({
        isTeamPlan,
        canManageBilling,
        topUpDenial: 'payment_past_due',
        canTopUp: false,
        subscription: { ...personalSubscription, hasFunds: false },
      })

      const banner = screen.getByTestId('billing-banner-credit')
      expect(banner).toHaveTextContent(body)
      expect(
        screen
          .getAllByRole('button')
          .map((button) => button.textContent.trim()),
      ).toEqual(buttons)
      expect(screen.getByRole('button', { name: 'Dismiss' })).toHaveClass('h-8')
      expect(screen.getByRole('status')).toHaveClass('rounded-xl', 'p-3')
      expect(banner).not.toHaveTextContent('credits refill')
    },
  )

  it.for<{
    reason: 'topup_purchases_paused' | 'not_workspace_owner' | undefined
    owner: boolean
    isTeamPlan: boolean
    nextCreditRefillAt: string | null
    body: string
    buttons: string[]
  }>([
    {
      reason: 'topup_purchases_paused',
      owner: true,
      isTeamPlan: true,
      nextCreditRefillAt: '2027-10-28T00:00:00Z',
      body: "Your team has used all its credits. Buying credits isn't available right now. Credits refill on October 28, 2027.",
      buttons: ['Dismiss'],
    },
    {
      reason: 'topup_purchases_paused',
      owner: true,
      isTeamPlan: true,
      nextCreditRefillAt: null,
      body: "Your team has used all its credits. Buying credits isn't available right now. Try again later, or message support.",
      buttons: ['Dismiss'],
    },
    {
      reason: 'topup_purchases_paused',
      owner: true,
      isTeamPlan: false,
      nextCreditRefillAt: '2027-10-28T00:00:00Z',
      body: "You've used all your credits. Buying credits isn't available right now. Credits refill on October 28, 2027.",
      buttons: ['Dismiss'],
    },
    {
      reason: 'topup_purchases_paused',
      owner: true,
      isTeamPlan: false,
      nextCreditRefillAt: null,
      body: "You've used all your credits. Buying credits isn't available right now. Try again later, or message support.",
      buttons: ['Dismiss'],
    },
    {
      reason: 'not_workspace_owner',
      owner: false,
      isTeamPlan: true,
      nextCreditRefillAt: '2027-10-28T00:00:00Z',
      body: 'Your team has used all its credits. Ask your workspace owner to add more credits or wait until credits refill on October 28, 2027.',
      buttons: ['Dismiss'],
    },
    {
      reason: 'not_workspace_owner',
      owner: false,
      isTeamPlan: true,
      nextCreditRefillAt: null,
      body: 'Your team has used all its credits. Ask your workspace owner to add more credits.',
      buttons: ['Dismiss'],
    },
    {
      reason: undefined,
      owner: true,
      isTeamPlan: true,
      nextCreditRefillAt: '2027-10-28T00:00:00Z',
      body: 'Your team has used all its credits. Add more credits or wait until credits refill on October 28, 2027.',
      buttons: ['Dismiss', 'Add credits'],
    },
    {
      reason: undefined,
      owner: true,
      isTeamPlan: false,
      nextCreditRefillAt: null,
      body: "You've used all your credits. Add more credits.",
      buttons: ['Dismiss', 'Add credits'],
    },
  ])(
    'words out of credits for reason $reason, owner $owner, team $isTeamPlan, refill $nextCreditRefillAt',
    ({ reason, owner, isTeamPlan, nextCreditRefillAt, body, buttons }) => {
      arrange({
        isCloud: true,
        isTeamPlan,
        nextCreditRefillAt,
        canManageSubscription: owner,
        canManageBilling: owner,
        canTopUp: reason === undefined,
        topUpDenial: reason,
        subscription: { ...personalSubscription, hasFunds: false },
      })

      const banner = screen.getByTestId('billing-banner-credit')
      expect(banner).toHaveTextContent('Out of credits')
      expect(banner).toHaveTextContent(body)
      expect(
        screen
          .getAllByRole('button')
          .map((button) => button.textContent.trim()),
      ).toEqual(buttons)
    },
  )

  it.for<{
    reason: 'topup_purchases_paused' | 'not_workspace_owner' | undefined
    owner: boolean
    workspaceType: 'team' | 'personal'
    body: string
    buttons: string[]
  }>([
    {
      reason: 'topup_purchases_paused',
      owner: true,
      workspaceType: 'team',
      body: "You have 1,055 credits left. Buying credits isn't available right now.",
      buttons: ['Dismiss'],
    },
    {
      reason: 'topup_purchases_paused',
      owner: true,
      workspaceType: 'personal',
      body: "You have 1,055 credits left. Buying credits isn't available right now.",
      buttons: ['Dismiss'],
    },
    {
      reason: 'not_workspace_owner',
      owner: false,
      workspaceType: 'team',
      body: 'This workspace has 1,055 credits left. Ask the workspace owner to add credits before you run out.',
      buttons: ['Dismiss'],
    },
    {
      reason: undefined,
      owner: true,
      workspaceType: 'personal',
      body: 'You have 1,055 credits left. Add credits before you run out.',
      buttons: ['Dismiss', 'Add credits'],
    },
  ])(
    'words low credits for reason $reason, owner $owner, $workspaceType',
    ({ reason, owner, workspaceType, body, buttons }) => {
      arrange({
        isCloud: true,
        workspaceType,
        canManageBilling: owner,
        canManageSubscription: owner,
        canTopUp: reason === undefined,
        topUpDenial: reason,
        balance: { amountMicros: 500, currency: 'usd', lowBalance: true },
      })

      const banner = screen.getByTestId('billing-banner-credit')
      expect(banner).toHaveTextContent('Credits are low')
      expect(banner).toHaveTextContent(body)
      expect(
        screen
          .getAllByRole('button')
          .map((button) => button.textContent.trim()),
      ).toEqual(buttons)
    },
  )

  it('shows low credits from the served low_balance flag', () => {
    arrange({
      balance: { amountMicros: 500, currency: 'usd', lowBalance: true },
    })

    const banner = screen.getByTestId('billing-banner-credit')
    expect(banner).toHaveTextContent('Credits are low')
    expect(banner).toHaveTextContent(
      'You have 1,055 credits left. Add credits to keep running Partner Nodes.',
    )
    expect(
      screen.getByRole('button', { name: 'Add credits' }),
    ).toBeInTheDocument()
  })

  it.for([
    {
      name: 'a team owner on Cloud',
      isCloud: true,
      workspaceType: 'team',
      canManageBilling: true,
      canTopUp: true,
      body: 'This workspace has 1,055 credits left. Add credits before you run out.',
      buttons: ['Dismiss', 'Add credits'],
    },
    {
      name: 'a team owner whose top-up the server denies on Cloud',
      isCloud: true,
      workspaceType: 'team',
      canManageBilling: true,
      canTopUp: false,
      body: 'This workspace has 1,055 credits left. Add credits before you run out.',
      buttons: ['Dismiss'],
    },
    {
      name: 'a team member on Cloud',
      isCloud: true,
      workspaceType: 'team',
      canManageBilling: false,
      canTopUp: false,
      body: 'This workspace has 1,055 credits left. Ask the workspace owner to add credits before you run out.',
      buttons: ['Dismiss'],
    },
    {
      name: 'a personal workspace on Cloud',
      isCloud: true,
      workspaceType: 'personal',
      canManageBilling: true,
      canTopUp: true,
      body: 'You have 1,055 credits left. Add credits before you run out.',
      buttons: ['Dismiss', 'Add credits'],
    },
    {
      name: 'a local install',
      isCloud: false,
      workspaceType: 'personal',
      canManageBilling: true,
      canTopUp: true,
      body: 'You have 1,055 credits left. Add credits to keep running Partner Nodes.',
      buttons: ['Dismiss', 'Add credits'],
    },
  ] as const)(
    'shows the low-credit copy for $name',
    ({ isCloud, workspaceType, canManageBilling, canTopUp, body, buttons }) => {
      arrange({
        isCloud,
        workspaceType,
        canManageBilling,
        canTopUp,
        balance: { amountMicros: 500, currency: 'usd', lowBalance: true },
      })

      const banner = screen.getByTestId('billing-banner-credit')
      expect(banner).toHaveTextContent('Credits are low')
      expect(banner).toHaveTextContent(body)
      expect(
        screen
          .getAllByRole('button')
          .map((button) => button.textContent.trim()),
      ).toEqual(buttons)
      expect(
        screen
          .queryAllByRole('button', { name: 'Add credits' })
          .map((button) => button.getAttribute('data-variant')),
      ).toEqual(canTopUp ? ['secondary'] : [])
    },
  )

  it.for(['inverted', 'secondary'] as const)(
    'renders the out-of-credits Add credits as $0',
    (addCreditsVariant) => {
      arrange({
        addCreditsVariant,
        subscription: { ...personalSubscription, hasFunds: false },
      })

      expect(
        screen.getByRole('button', { name: 'Add credits' }),
      ).toHaveAttribute('data-variant', addCreditsVariant)
    },
  )

  it('skips low credits when the balance response omits low_balance', () => {
    arrange({
      balance: { amountMicros: 500, currency: 'usd' },
    })

    expect(
      screen.queryByTestId('billing-banner-credit'),
    ).not.toBeInTheDocument()
  })

  it('opens the billing portal from the past-due out-of-credits banner', async () => {
    arrange({
      topUpDenial: 'payment_past_due',
      canTopUp: false,
      subscription: { ...personalSubscription, hasFunds: false },
    })

    await userEvent.click(
      within(screen.getByTestId('billing-banner-credit')).getByRole('button', {
        name: 'Update payment',
      }),
    )

    expect(useBillingContext().manageSubscription).toHaveBeenCalledOnce()
  })

  it('hides the out-of-credits banner that was visible without showing low credits', async () => {
    arrange({
      topUpDenial: 'payment_past_due',
      canTopUp: false,
      subscription: { ...personalSubscription, hasFunds: false },
      balance: { amountMicros: 500, currency: 'usd', lowBalance: true },
    })

    expect(screen.getByTestId('billing-banner-credit')).toHaveTextContent(
      'Out of credits',
    )

    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))

    expect(screen.queryByText('Credits are low')).not.toBeInTheDocument()
    expect(
      screen.queryByTestId('billing-banner-credit'),
    ).not.toBeInTheDocument()
  })

  it('keeps out of credits ahead of low credits and plan copy', () => {
    arrange({
      subscription: {
        ...personalSubscription,
        hasFunds: false,
        isCancelled: true,
        endDate: '2026-08-01T00:00:00Z',
      },
      balance: { amountMicros: 500, currency: 'usd', lowBalance: true },
    })

    const banner = screen.getByTestId('billing-banner-credit')
    expect(banner).toHaveTextContent('Out of credits')
    expect(banner).not.toHaveTextContent('Credits are low')
    expect(banner).not.toHaveTextContent('Subscription paused')
    expect(banner).not.toHaveTextContent('plan ends')
    expect(banner).not.toHaveTextContent('plan ended')
  })

  it('shows nothing for a paused or ending plan that still has credits', () => {
    arrange({
      subscription: {
        ...personalSubscription,
        hasFunds: true,
        isCancelled: true,
        endDate: '2026-08-01T00:00:00Z',
      },
    })

    expect(
      screen.queryByTestId('billing-banner-credit'),
    ).not.toBeInTheDocument()
  })

  it('brings out of credits back after credits return and run out again', async () => {
    const { subscription } = arrange({
      subscription: { ...personalSubscription, hasFunds: false },
    })

    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(
      screen.queryByTestId('billing-banner-credit'),
    ).not.toBeInTheDocument()

    subscription.value = { ...personalSubscription, hasFunds: true }
    await nextTick()
    subscription.value = { ...personalSubscription, hasFunds: false }
    await nextTick()

    expect(screen.getByTestId('billing-banner-credit')).toHaveTextContent(
      'Out of credits',
    )
  })

  it.for([
    { isCloud: false, kind: 'autoTopUpFailed', title: 'Auto top-up failed' },
    { isCloud: false, kind: 'autoTopUpOff', title: 'Auto top-up turned off' },
    { isCloud: true, kind: 'autoTopUpFailed', title: 'Auto top-up failed' },
    { isCloud: true, kind: 'autoTopUpOff', title: 'Auto top-up turned off' },
  ] as const)('shows $kind on cloud=$isCloud', ({ isCloud, kind, title }) => {
    arrange({ isCloud, autoTopUp: kind })

    expect(screen.getByTestId('billing-banner-autoTopUp')).toHaveTextContent(
      title,
    )
  })

  it.for([
    {
      kind: 'autoTopUpFailed',
      title: 'Auto top-up failed',
      body: "Your auto top-up charge didn't go through. Update your payment method or add credits manually.",
    },
    {
      kind: 'autoTopUpOff',
      title: 'Auto top-up turned off',
      body: 'Your payment method was declined 3 times in a row. Update your payment method, then turn auto top-up back on.',
    },
  ] as const)(
    'renders the $kind copy in the 12px banner shell',
    ({ kind, title, body }) => {
      arrange({ autoTopUp: kind })

      const banner = screen.getByTestId('billing-banner-autoTopUp')
      expect(banner).toHaveTextContent(title)
      expect(banner).toHaveTextContent(body)
      expect(screen.getByRole('status')).toHaveClass('rounded-xl', 'p-3')
    },
  )

  it('ranks auto top-up above out of credits and low credits', () => {
    arrange({
      autoTopUp: 'autoTopUpFailed',
      subscription: { ...personalSubscription, hasFunds: false },
      balance: { amountMicros: 500, currency: 'usd', lowBalance: true },
    })

    expect(screen.getByTestId('billing-banner-autoTopUp')).toBeInTheDocument()
    expect(
      screen.queryByTestId('billing-banner-credit'),
    ).not.toBeInTheDocument()
  })

  it('shows no auto top-up banner off the unified billing flag on local', () => {
    arrange({ unified: false, autoTopUp: 'autoTopUpFailed' })

    expect(
      screen.queryByTestId('billing-banner-autoTopUp'),
    ).not.toBeInTheDocument()
  })

  it('hands off the Update payment link to the platform billing page', async () => {
    arrange({ autoTopUp: 'autoTopUpFailed' })
    const link = screen.getByRole('link', { name: 'Update payment' })
    link.addEventListener('click', (event) => event.preventDefault())

    await userEvent.click(link)

    expect(link).toHaveAttribute('href', PLATFORM_URL)
    expect(usePlatformBillingLink).toHaveBeenCalledWith('/profile/billing', {
      target: 'auto_top_up',
      action: 'update_payment',
    })
    expect(open).toHaveBeenCalledOnce()
  })

  it('offers Update payment as a button with no Platform URL where billing opens through a handoff', async () => {
    arrange({ autoTopUp: 'autoTopUpFailed', throughHandoff: true })
    const banner = screen.getByTestId('billing-banner-autoTopUp')

    await userEvent.click(
      within(banner).getByRole('button', { name: 'Update payment' }),
    )

    expect(open).toHaveBeenCalledOnce()
    expect(within(banner).queryByRole('link')).not.toBeInTheDocument()
    expect(banner.innerHTML).not.toContain('platform.test')
  })

  describe('skipped auto top-up', () => {
    const OVER_LIMIT: SkippedAutoReload = {
      id: 'skip_1',
      skipped_at: '2027-01-14T08:00:00Z',
      reason: 'monthly_limit',
      attempted_total_cents: 2173,
      remaining_limit_cents: 2172,
      action: 'change_monthly_limit',
    }
    const NO_ADDRESS: SkippedAutoReload = {
      id: 'skip_2',
      skipped_at: '2027-01-14T08:00:00Z',
      reason: 'billing_address_missing',
      action: 'update_billing_address',
    }

    function openedDestinations(): unknown[] {
      const opens = vi.mocked(usePlatformBillingLink).mock.results
      return vi
        .mocked(usePlatformBillingLink)
        .mock.calls.filter(
          (_, index) =>
            vi.mocked(opens[index].value.open).mock.calls.length > 0,
        )
        .map(([, destination]) => toValue(destination))
    }

    it('shows no skipped notice while billing reports no skipped reload', () => {
      arrange({ isCloud: true })

      expect(
        screen.queryByTestId('billing-banner-autoTopUpSkipped'),
      ).not.toBeInTheDocument()
    })

    it.for([
      {
        case: 'over the monthly limit',
        skippedReload: OVER_LIMIT,
        title: 'Auto top-up skipped',
        body: 'This top-up would cost $21.73 with tax, which is more than the $21.72 left in your monthly limit. You weren’t charged.',
        action: 'Change monthly limit',
        href: 'https://platform.test/profile/billing',
        opened: [{ target: 'auto_top_up', action: 'manage' }],
      },
      {
        case: 'without a billing address',
        skippedReload: NO_ADDRESS,
        title: 'Auto top-up needs your billing address',
        body: 'We can’t work out tax without a billing address, so we skipped this top-up. You weren’t charged.',
        action: 'Update billing address',
        href: `${window.location.origin}/?settings=plan-credits&workspace=ws-billing`,
        opened: [],
      },
    ] as const)(
      'explains a reload skipped $case and links to its fix',
      async ({ skippedReload, title, body, action, href, opened }) => {
        arrange({ isCloud: true, skippedReload, linkPerDestination: true })
        const banner = screen.getByTestId('billing-banner-autoTopUpSkipped')
        const link = within(banner).getByRole('link', { name: action })
        link.addEventListener('click', (event) => event.preventDefault())

        await userEvent.click(link)

        expect(banner).toHaveTextContent(title)
        expect(banner).toHaveTextContent(body)
        expect(link).toHaveAttribute('href', href)
        expect(openedDestinations()).toEqual(opened)
      },
    )

    it.for([
      { ...OVER_LIMIT, action: null },
      { ...NO_ADDRESS, action: null },
    ] as const)(
      'offers no fix for $reason when billing permits none',
      (skippedReload) => {
        arrange({ isCloud: true, skippedReload })

        const banner = screen.getByTestId('billing-banner-autoTopUpSkipped')
        expect(within(banner).queryByRole('link')).not.toBeInTheDocument()
        expect(within(banner).queryByRole('button')).not.toBeInTheDocument()
      },
    )

    it.for([
      { case: 'no address editor is on screen', addressEditorWorkspace: null },
      {
        case: 'the editor belongs to another workspace',
        addressEditorWorkspace: 'ws-other',
      },
    ] as const)(
      'explains a missing address without a link when $case',
      ({ addressEditorWorkspace }) => {
        arrange({
          isCloud: true,
          skippedReload: NO_ADDRESS,
          addressEditorWorkspace,
        })

        const banner = screen.getByTestId('billing-banner-autoTopUpSkipped')
        expect(banner).toHaveTextContent(
          'We can’t work out tax without a billing address',
        )
        expect(within(banner).queryByRole('link')).not.toBeInTheDocument()
        expect(within(banner).queryByRole('button')).not.toBeInTheDocument()
      },
    )

    it('adds the address link once this workspace’s editor becomes available', async () => {
      arrange({
        isCloud: true,
        skippedReload: NO_ADDRESS,
        addressEditorWorkspace: null,
      })
      const banner = screen.getByTestId('billing-banner-autoTopUpSkipped')
      expect(within(banner).queryByRole('link')).not.toBeInTheDocument()

      setBillingAddressEditorWorkspace('ws-billing')
      await nextTick()

      expect(
        within(banner).getByRole('link', { name: 'Update billing address' }),
      ).toBeInTheDocument()
    })

    it('keeps a missing address apart from the monthly limit', () => {
      arrange({ isCloud: true, skippedReload: NO_ADDRESS })

      const banner = screen.getByTestId('billing-banner-autoTopUpSkipped')
      expect(banner).not.toHaveTextContent('monthly limit')
      expect(
        within(banner).queryByRole('link', { name: 'Change monthly limit' }),
      ).not.toBeInTheDocument()
    })

    it('shows one notice when billing reports the same skipped reload again', async () => {
      const { skippedReload } = arrange({
        isCloud: true,
        skippedReload: OVER_LIMIT,
      })

      skippedReload.value = { ...OVER_LIMIT }
      await nextTick()

      expect(
        screen.getAllByTestId('billing-banner-autoTopUpSkipped'),
      ).toHaveLength(1)
    })

    it('ranks a failed auto top-up above a skipped one', () => {
      arrange({
        isCloud: true,
        autoTopUp: 'autoTopUpFailed',
        skippedReload: OVER_LIMIT,
      })

      expect(screen.getByTestId('billing-banner-autoTopUp')).toBeInTheDocument()
      expect(
        screen.queryByTestId('billing-banner-autoTopUpSkipped'),
      ).not.toBeInTheDocument()
    })

    it('ranks a skipped auto top-up above low credits', () => {
      arrange({
        skippedReload: OVER_LIMIT,
        balance: { amountMicros: 500, currency: 'usd', lowBalance: true },
      })

      expect(
        screen.getByTestId('billing-banner-autoTopUpSkipped'),
      ).toBeInTheDocument()
      expect(
        screen.queryByTestId('billing-banner-credit'),
      ).not.toBeInTheDocument()
    })

    it.for([
      {
        skippedReload: OVER_LIMIT,
        action: 'Change monthly limit',
        reported: { reason: 'monthly_limit', action: 'change_monthly_limit' },
      },
      {
        skippedReload: NO_ADDRESS,
        action: 'Update billing address',
        reported: {
          reason: 'billing_address_missing',
          action: 'update_billing_address',
        },
      },
    ] as const)(
      'reports the $reported.reason notice and its fix without amounts',
      async ({ skippedReload, action, reported }) => {
        arrange({ isCloud: true, skippedReload, linkPerDestination: true })
        const link = within(
          screen.getByTestId('billing-banner-autoTopUpSkipped'),
        ).getByRole('link', { name: action })
        link.addEventListener('click', (event) => event.preventDefault())

        await userEvent.click(link)

        expect(
          telemetry.trackAutoTopUpSkipShown,
        ).toHaveBeenCalledExactlyOnceWith({ reason: reported.reason })
        expect(
          telemetry.trackAutoTopUpSkipRecoveryClicked,
        ).toHaveBeenCalledExactlyOnceWith(reported)
      },
    )

    it('reports a skipped reload once however often billing re-reads it', async () => {
      const { skippedReload } = arrange({
        isCloud: true,
        skippedReload: OVER_LIMIT,
      })

      skippedReload.value = { ...OVER_LIMIT }
      await nextTick()
      skippedReload.value = { ...NO_ADDRESS }
      await nextTick()

      expect(vi.mocked(telemetry.trackAutoTopUpSkipShown).mock.calls).toEqual([
        [{ reason: 'monthly_limit' }],
        [{ reason: 'billing_address_missing' }],
      ])
    })

    it('reports no skipped notice that a higher banner hides', () => {
      arrange({
        isCloud: true,
        autoTopUp: 'autoTopUpFailed',
        skippedReload: OVER_LIMIT,
      })

      expect(telemetry.trackAutoTopUpSkipShown).not.toHaveBeenCalled()
    })

    it('hides the skipped notice behind a suppressing banner', () => {
      arrange({ isCloud: true, skippedReload: OVER_LIMIT, suppressed: true })

      expect(
        screen.queryByTestId('billing-banner-autoTopUpSkipped'),
      ).not.toBeInTheDocument()
    })
  })
})
