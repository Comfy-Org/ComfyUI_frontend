import type { AddCreditsPlanLine } from '@comfyorg/account-core/billing'
import { createBillingSdk } from '@comfyorg/billing-core/sdk'
import type { HostedTopupCheckout } from '@comfyorg/ingest-types'
import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import type { UserEvent } from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { computed, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import { usdToCredits } from '@/base/credits/comfyCredits'
import GlobalDialog from '@/components/dialog/GlobalDialog.vue'
import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { stubFirebaseAuthHarness } from '@/platform/auth/__tests__/stubAccountIdentityPort'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { mockBillingContext } from '@/platform/billing/__tests__/mockBillingContext'
import {
  readAutoTopUpActivation,
  waitForPurchaseActivation,
} from '@/platform/billing/addCredits/autoTopUpActivation'
import { billingApi } from '@/platform/billing/api/billingApi'
import type { BillingTab } from '@/platform/billing/billingTab'
import {
  autoTopUpCard,
  loadedAutoTopUp,
} from '@/platform/billing/composables/__mocks__/useBillingAutoTopUpCard'
import {
  autoTopUpEnabledFact,
  canManageAutoTopUpFact,
  canOpenPlansFact,
} from '@/platform/billing/composables/__mocks__/useBillingCapabilities'
import { watchForTopupBalanceUpdate } from '@/platform/billing/composables/topupBalanceRefresh'
import type { BalanceInfo } from '@/platform/billing/composables/types'
import { useBillingAutoTopUpCard } from '@/platform/billing/composables/useBillingAutoTopUpCard'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useTopupOperation } from '@/platform/billing/composables/useTopupOperation'
import type { issueLocalBillingHandoff } from '@/platform/billing/localBillingHandoff'
import {
  setLocalAutoTopUpAtCheckoutEnabled,
  setLocalBillingWebEnabled,
} from '@/platform/billing/localBillingWebEnabled'
import { useBillingSdkStore } from '@/platform/billing/sdk/billingSdkStore'
import {
  fakeBillingSdk,
  serverCode,
} from '@/platform/billing/sdk/billingSdkTestUtils'
import {
  clearCheckoutJourney,
  resolveCheckoutJourney,
} from '@/platform/billing/utils/checkoutJourney'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { workspaceApi } from '@/platform/workspace/api/workspaceApi'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useDialogStore } from '@/stores/dialogStore'

import AddCreditsDialogContent from './AddCreditsDialogContent.vue'

type BalanceIncreased = Parameters<
  typeof watchForTopupBalanceUpdate
>[0]['onBalanceIncreased']

const RETURN_URL = 'https://billing.comfy.org/return/topup'
const CHECKOUT_URL = 'https://checkout.stripe.com/c/pay/cs_1'

type TopupOperation = ReturnType<typeof useTopupOperation>

const hoisted = vi.hoisted(() => ({
  createHostedCheckout: vi.fn(),
  setupUrl: vi.fn<() => Promise<string | null>>(),
  balanceIncreased: undefined as BalanceIncreased,
  canVerifyReceipt: undefined as (() => boolean) | undefined,
  issueHandoff: vi.fn<typeof issueLocalBillingHandoff>(),
  handoffTabs: [] as (BillingTab | null)[],
  openPlatformBilling: vi.fn<() => Promise<void>>(async () => undefined),
  reopenTopUp: vi.fn<() => Promise<unknown>>(async () => undefined),
  showSubscription: vi.fn<() => Promise<boolean>>(async () => true),
  cloudTabNavigate: vi.fn<(url: string) => void>(),
  quoteTopup: vi.fn<TopupOperation['quoteTopup']>(async () => ({
    credits: 10_550,
    paymentConfigured: true,
  })),
  readTopupPurchaseReceipt: vi.fn<TopupOperation['readTopupPurchaseReceipt']>(
    async () => ({ status: 'paid' as const }),
  ),
  planLine: undefined as AddCreditsPlanLine | undefined,
  openTopupPurchase: vi.fn<TopupOperation['openTopupPurchase']>(),
  billingWebTopupUrl:
    vi.fn<
      (
        amountCents: number,
        autoTopUp: unknown,
        workspaceId: string | undefined,
        purchaseId: string,
      ) => string | undefined
    >(),
}))

vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@comfyorg/billing-core/sdk'), { spy: true })
vi.mock(import('@/platform/billing/api/billingApi'))
vi.mock(import('@/platform/billing/addCredits/autoTopUpActivation'), {
  spy: true,
})
vi.mock(import('@/platform/billing/composables/useBillingContext'))
vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))
vi.mock(import('@/platform/billing/composables/useBillingAutoTopUpCard'))
vi.mock(import('@/platform/workspace/utils/platformLink'), () => ({
  platformLink: (path) => `https://platform.test${path}`,
}))
vi.mock(import('@/platform/billing/composables/useTopupOperation'), {
  spy: true,
})
vi.mock(
  import('@/platform/billing/composables/useProcessingTopupPayment'),
  async () => {
    const { computed } = await import('vue')
    return {
      useProcessingTopupPayment: () => ({ payment: computed(() => null) }),
    }
  },
)
vi.mock(
  import('@/platform/billing/composables/useAutoTopUpSetupOffer'),
  () => ({
    useAutoTopUpSetupOffer: () => ({
      setupUrl: hoisted.setupUrl,
      open: vi.fn(),
      trackDeclined: vi.fn(),
    }),
  }),
)
vi.mock(
  import('@/platform/billing/composables/useTopUpPlanCreditCopy'),
  async () => {
    const { computed } = await import('vue')
    return { useAddCreditsPlanLine: () => computed(() => hoisted.planLine) }
  },
)
vi.mock(import('@/platform/billing/composables/usePendingTopup'), () => ({
  usePendingTopup: () => ({
    startPendingTopup: vi.fn(),
    consumeCompletedTopup: vi.fn(),
    pendingTopupNeedsRefresh: vi.fn(),
    clearPendingTopup: vi.fn(),
  }),
}))
vi.mock(import('@/platform/billing/composables/topupBalanceRefresh'), {
  spy: true,
})
vi.mock(import('@/platform/billing/topupCheckoutReturnUrl'), () => ({
  topupCheckoutReturnUrl: () => RETURN_URL,
}))
vi.mock(import('@/platform/billing/addCredits/billingWebTopup'), () => ({
  billingWebTopupUrl: hoisted.billingWebTopupUrl,
}))
vi.mock(
  import('@/platform/billing/subscription/composables/billingDialogsAccess'),
  () => ({
    provideBillingDialogs: vi.fn(),
    useBillingDialogsAccess: () => ({
      showTopUpCreditsDialog: hoisted.reopenTopUp,
      showSubscriptionRequiredDialog: hoisted.showSubscription,
      showDowngradeToPersonalDialog: vi.fn(),
    }),
  }),
)
vi.mock(import('@/platform/billing/localBillingHandoff'), () => ({
  issueLocalBillingHandoff: hoisted.issueHandoff,
  openPlatformBillingHandoff: hoisted.openPlatformBilling,
  reserveBillingHandoffTab: () => hoisted.handoffTabs.shift() ?? null,
}))

vi.mock(import('firebase/auth'), { spy: true })

function fakeTab() {
  return {
    opener: window as Window | null,
    closed: false,
    focus: vi.fn(),
    close: vi.fn(),
    location: {
      set href(url: string) {
        hoisted.cloudTabNavigate(url)
      },
    },
  }
}

let openedTabs: ReturnType<typeof fakeTab>[] = []

beforeEach(() => {
  vi.mocked(useTopupOperation).mockImplementation(() => ({
    billingClient: 'sdk',
    isAddingCredits: computed(() => false),
    topupOperation: computed(() => undefined),
    topup: vi.fn(),
    createHostedCheckout: hoisted.createHostedCheckout,
    dismissOperation: vi.fn(),
    adoptPendingOperation: vi.fn(),
    openTopupPurchase: hoisted.openTopupPurchase,
    readTopupPurchaseReceipt: hoisted.readTopupPurchaseReceipt,
    quoteTopup: hoisted.quoteTopup,
  }))
  openedTabs = []
  vi.mocked(watchForTopupBalanceUpdate).mockImplementation(
    ({ onBalanceIncreased, canVerifyReceipt }) => {
      hoisted.canVerifyReceipt = canVerifyReceipt
      hoisted.balanceIncreased = onBalanceIncreased
      return () => {}
    },
  )
  vi.spyOn(window, 'open').mockImplementation(() => {
    const tab = fakeTab()
    openedTabs.push(tab)
    return tab as never
  })
})

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((accept) => {
    resolve = accept
  })
  return { promise, resolve }
}

function servedCheckout(
  fields: Partial<HostedTopupCheckout>,
): HostedTopupCheckout {
  return {
    session_id: 'cs_1',
    amount_cents: 5000,
    payment_amount_cents: 5000,
    state: 'fulfilled',
    ...fields,
  }
}

function renderDialog({
  atCheckout,
  inGlobalDialog = false,
}: {
  atCheckout: boolean
  inGlobalDialog?: boolean
}) {
  vi.mocked(useFeatureFlags().flags).billingAutoTopUpAtCheckoutEnabled =
    atCheckout
  const capabilities = useBillingCapabilities()
  capabilities.autoTopUpEnabled = autoTopUpEnabledFact(true)
  capabilities.canManageAutoTopUp = canManageAutoTopUpFact(true)
  capabilities.autoTopUpSetup = computed(() => ({ state: 'ready' }))
  vi.mocked(useBillingAutoTopUpCard).mockReturnValue(
    autoTopUpCard(loadedAutoTopUp('off')),
  )
  vi.mocked(useBillingSdkStore().readPaymentMethods).mockResolvedValue({
    status: 'ok',
    value: [],
  })
  mockBillingContext()
  if (inGlobalDialog) showTopUpDialog()
  const { unmount } = render(
    inGlobalDialog ? GlobalDialog : AddCreditsDialogContent,
    { global: { plugins: [i18n] } },
  )
  return { user: userEvent.setup(), unmount }
}

function showTopUpDialog() {
  useDialogStore().showDialog({
    key: 'top-up-credits',
    component: AddCreditsDialogContent,
    dialogComponentProps: { headless: true },
  })
}

const ACTIVATED_CHECKOUT: Partial<HostedTopupCheckout> = {
  auto_top_up_activation: 'on',
  auto_top_up: {
    threshold_credits: 1000,
    target_credits: 11_550,
    monthly_budget_cents: 6_000_000,
    monthly_budget_is_default: true,
  },
}

function servesHostedCheckout(
  hostedCheckoutRequired: boolean | undefined,
  paymentConfigured = true,
) {
  hoisted.quoteTopup.mockResolvedValue({
    credits: 10_550,
    paymentConfigured,
    ...(hostedCheckoutRequired === undefined ? {} : { hostedCheckoutRequired }),
  })
}

function switchWorkspaceInThisTab() {
  const workspaces = useTeamWorkspaceStore()
  const identity = workspaces.identityGeneration
  const transition = workspaces.workspaceTransitionGeneration
  const listClosed = new Error('workspace list closed by the test')
  let closeList!: (error: Error) => void
  vi.spyOn(workspaceApi, 'list').mockReturnValue(
    new Promise((_, reject) => {
      closeList = reject
    }),
  )
  const switching = workspaces
    .switchWorkspace('ws-other')
    .catch((error: unknown) => error)
  expect.soft(workspaces.identityGeneration).toBe(identity)
  expect.soft(workspaces.workspaceTransitionGeneration).toBe(transition + 1)
  async function releaseSwitch() {
    closeList(listClosed)
    expect(await switching).toBe(listClosed)
  }
  return releaseSwitch
}

function checkbox() {
  return screen.queryByRole('checkbox', { name: /Turn on auto top-up/ })
}

function continueButton() {
  return screen.getByRole('button', { name: 'Continue' })
}

async function payWithAutoTopUp(served: Partial<HostedTopupCheckout>) {
  const rendered = renderDialog({ atCheckout: true })
  vi.mocked(billingApi.getTopupCheckout).mockResolvedValue(
    servedCheckout(served),
  )
  await rendered.user.click(
    await screen.findByRole('checkbox', { name: /Turn on auto top-up/ }),
  )
  await rendered.user.click(continueButton())
  await waitFor(() => expect(watchForTopupBalanceUpdate).toHaveBeenCalledOnce())
  return rendered
}

describe('AddCreditsDialogContent auto top-up with the purchase', () => {
  beforeEach(() => {
    stubFirebaseAuthHarness()
    hoisted.balanceIncreased = undefined
    hoisted.setupUrl.mockResolvedValue(null)
    hoisted.createHostedCheckout.mockResolvedValue({
      url: CHECKOUT_URL,
      sessionId: 'cs_1',
    })
  })

  it('offers no checkbox and sends no settings with billing_auto_top_up_at_checkout_enabled off', async () => {
    const { user } = renderDialog({ atCheckout: false })
    expect(checkbox()).toBeNull()

    await user.click(continueButton())
    await waitFor(() => expect(hoisted.balanceIncreased).toBeDefined())
    await hoisted.balanceIncreased!()

    expect(hoisted.createHostedCheckout).toHaveBeenCalledWith(
      5000,
      RETURN_URL,
      expect.any(AbortSignal),
      undefined,
    )
    expect(billingApi.getTopupCheckout).not.toHaveBeenCalled()
  })

  it('sends the checked settings and shows auto top-up on from the served checkout', async () => {
    await payWithAutoTopUp(ACTIVATED_CHECKOUT)
    await hoisted.balanceIncreased!()

    expect(hoisted.createHostedCheckout).toHaveBeenCalledWith(
      5000,
      RETURN_URL,
      expect.any(AbortSignal),
      {
        threshold_credits: 1000,
        target_credits: 11_550,
        monthly_budget_cents: null,
      },
    )
    expect(billingApi.getTopupCheckout).toHaveBeenCalledWith(
      'cs_1',
      expect.any(AbortSignal),
    )
    expect(
      await screen.findByTestId('add-credits-auto-top-up-on'),
    ).toBeVisible()
  })

  it.for([
    {
      name: 'the default maximum',
      stored: '"monthly_budget_cents":6000000,"monthly_budget_is_default":true',
      expected: 'Up to $60,000 a month.',
    },
    {
      name: 'a custom limit with cents',
      stored: '"monthly_budget_cents":12345,"monthly_budget_is_default":false',
      expected: 'Up to $123.45 a month.',
    },
    {
      name: 'a missing limit',
      stored: '"monthly_budget_is_default":true',
      expected: 'Check your monthly limit in Billing.',
    },
  ])('shows $name on the hosted receipt', async ({ stored, expected }) => {
    await payWithAutoTopUp({
      ...ACTIVATED_CHECKOUT,
      auto_top_up: JSON.parse(
        `{"threshold_credits":1000,"target_credits":11550,${stored}}`,
      ),
    })
    await hoisted.balanceIncreased!()

    expect(
      await screen.findByTestId('add-credits-auto-top-up-on'),
    ).toHaveTextContent(expected)
  })

  it('lands the hosted payment while billing status is still loading', async () => {
    vi.mocked(watchForTopupBalanceUpdate).mockReset()
    const status = deferred<void>()
    const billing = mockBillingContext()
    vi.mocked(billing.fetchStatus).mockReturnValue(status.promise)
    await payWithAutoTopUp(ACTIVATED_CHECKOUT)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')

    try {
      document.dispatchEvent(new Event('visibilitychange'))
      await waitFor(() => expect(billing.fetchStatus).toHaveBeenCalled())
      expect(
        await screen.findByTestId('add-credits-auto-top-up-on'),
      ).toBeVisible()
      expect(hoisted.createHostedCheckout).toHaveBeenCalledOnce()
    } finally {
      status.resolve(undefined)
    }
  })

  it('checks the hosted session when spending masks the credit grant', async () => {
    vi.mocked(watchForTopupBalanceUpdate).mockReset()
    const balance: BalanceInfo = {
      amountMicros: 1000,
      currency: 'usd',
      effectiveBalanceMicros: 1000,
      effectiveBalanceAuthoritative: true,
      suggestedTopupAmountCents: null,
    }
    Object.assign(mockBillingContext(), { balance: computed(() => balance) })
    await payWithAutoTopUp(ACTIVATED_CHECKOUT)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')

    document.dispatchEvent(new Event('visibilitychange'))

    expect(
      await screen.findByTestId('add-credits-auto-top-up-on'),
    ).toBeVisible()
    expect(billingApi.getTopupCheckout).toHaveBeenCalledExactlyOnceWith(
      'cs_1',
      expect.any(AbortSignal),
    )
    expect(screen.queryByTestId('add-credits-reopen')).toBeNull()
    expect(hoisted.createHostedCheckout).toHaveBeenCalledOnce()
  })

  it('keeps the paid receipt and directs the buyer to Billing after hosted activation times out', async () => {
    await payWithAutoTopUp({ auto_top_up_activation: 'pending' })
    vi.useFakeTimers()
    try {
      const landing = hoisted.balanceIncreased!()
      await vi.advanceTimersByTimeAsync(35_000)
      await landing
    } finally {
      vi.useRealTimers()
    }

    expect(screen.getByRole('heading', { name: 'Credits added' })).toBeVisible()
    expect(
      screen.getByText('Open Billing to check that auto top-up is on.'),
    ).toBeVisible()
    expect(screen.queryByTestId('add-credits-reopen')).toBeNull()
    expect(hoisted.setupUrl).not.toHaveBeenCalled()
  })

  it('keeps changed consent separate from setup failures on a paid session', async () => {
    hoisted.setupUrl.mockResolvedValue(
      'https://platform.test/profile/billing?auto_top_up=setup',
    )
    await payWithAutoTopUp({
      auto_top_up_activation: 'failed',
      auto_top_up_activation_reason: 'consent_changed',
    })
    await hoisted.balanceIncreased!()
    expect(
      await screen.findByText(/credits were added.*changed during checkout/i),
    ).toBeVisible()
    expect(screen.queryByRole('link', { name: 'Set up' })).toBeNull()
    expect(hoisted.setupUrl).not.toHaveBeenCalled()
  })

  it('shows the served activation failure', async () => {
    await payWithAutoTopUp({ auto_top_up_activation: 'failed' })
    await hoisted.balanceIncreased!()

    expect(
      await screen.findByTestId('add-credits-auto-top-up-failed'),
    ).toBeVisible()
    expect(screen.queryByTestId('add-credits-auto-top-up-on')).toBeNull()
  })

  it('turns the shown Set up link into a button that opens Platform billing through a handoff once local billing uses one', async () => {
    onTestFinished(() => setLocalBillingWebEnabled(false))
    hoisted.setupUrl.mockResolvedValue(
      'https://platform.test/profile/billing?auto_top_up=setup',
    )
    await payWithAutoTopUp({ auto_top_up_activation: 'failed' })
    await hoisted.balanceIncreased!()
    const failed = await screen.findByTestId('add-credits-auto-top-up-failed')
    expect(screen.getByRole('link', { name: 'Set up' })).toBeVisible()

    setLocalBillingWebEnabled(true)
    await nextTick()

    expect(failed).toBeVisible()
    expect(screen.queryByRole('link', { name: 'Set up' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Set up' }))
    expect(hoisted.openPlatformBilling).toHaveBeenCalledOnce()
  })

  it('stops reading a pending activation once the dialog unmounts', async () => {
    const { unmount } = await payWithAutoTopUp({
      auto_top_up_activation: 'pending',
    })
    vi.useFakeTimers()
    const landing = hoisted.balanceIncreased!()
    await vi.advanceTimersByTimeAsync(0)
    expect(billingApi.getTopupCheckout).toHaveBeenCalledTimes(1)

    unmount()
    await vi.runAllTimersAsync()
    await landing

    expect(billingApi.getTopupCheckout).toHaveBeenCalledTimes(1)
  })

  it('mints no second checkout once the payment landed and its activation is still being read', async () => {
    const { user } = await payWithAutoTopUp({})
    let serve!: (checkout: HostedTopupCheckout) => void
    vi.mocked(billingApi.getTopupCheckout).mockReturnValue(
      new Promise((resolve) => {
        serve = resolve
      }),
    )
    const landing = hoisted.balanceIncreased!()
    await waitFor(() =>
      expect(billingApi.getTopupCheckout).toHaveBeenCalledOnce(),
    )

    await user.click(screen.getByTestId('add-credits-reopen'))

    expect(hoisted.createHostedCheckout).toHaveBeenCalledOnce()
    expect(screen.getByTestId('add-credits-reopen')).toBeDisabled()
    serve(servedCheckout({ auto_top_up_activation: 'not_attempted' }))
    await landing
  })

  it('drops a pending activation read once this tab switches workspace', async () => {
    await payWithAutoTopUp({})
    let serve!: (checkout: HostedTopupCheckout) => void
    vi.mocked(billingApi.getTopupCheckout).mockReturnValue(
      new Promise((resolve) => {
        serve = resolve
      }),
    )
    const landing = hoisted.balanceIncreased!()
    await waitFor(() =>
      expect(billingApi.getTopupCheckout).toHaveBeenCalledOnce(),
    )

    const releaseSwitch = switchWorkspaceInThisTab()
    try {
      serve(servedCheckout(ACTIVATED_CHECKOUT))
      await landing

      expect(screen.queryByTestId('add-credits-auto-top-up-on')).toBeNull()
      expect(billingApi.getTopupCheckout).toHaveBeenCalledOnce()
    } finally {
      await releaseSwitch()
    }
    expect(screen.getByTestId('add-credits-reopen')).toBeEnabled()
  })

  it('keeps the original checkout while a delayed payment is processing', async () => {
    const { user } = await payWithAutoTopUp({ state: 'payment_processing' })
    expect(await hoisted.balanceIncreased!()).toBe('retry')
    const reopen = screen.getByTestId('add-credits-reopen')
    await user.click(reopen)
    expect(hoisted.createHostedCheckout).toHaveBeenCalledOnce()
    expect(reopen).toBeDisabled()
    expect(screen.queryByText('Credits added')).toBeNull()

    vi.mocked(billingApi.getTopupCheckout)
      .mockResolvedValueOnce(servedCheckout({ state: 'open' }))
      .mockResolvedValueOnce(
        servedCheckout({ session_id: 'cs_other', state: 'failed' }),
      )
      .mockResolvedValueOnce(servedCheckout(ACTIVATED_CHECKOUT))
    expect(await hoisted.balanceIncreased!()).toBe('retry')
    expect(await hoisted.balanceIncreased!()).toBe('retry')
    await nextTick()
    expect(reopen).toBeDisabled()

    await hoisted.balanceIncreased!()
    expect(billingApi.getTopupCheckout).toHaveBeenLastCalledWith(
      'cs_1',
      expect.any(AbortSignal),
    )
    expect(
      await screen.findByTestId('add-credits-auto-top-up-on'),
    ).toBeVisible()
  })

  it.for(['failed', 'expired'] as const)(
    'cancels an in-flight Reopen during processing and allows retry after %s',
    async (state) => {
      const { user } = await payWithAutoTopUp({ state: 'payment_processing' })
      const replacement = deferred<{ url: string; sessionId: string }>()
      hoisted.createHostedCheckout.mockReturnValueOnce(replacement.promise)
      await user.click(screen.getByTestId('add-credits-reopen'))
      await waitFor(() =>
        expect(hoisted.createHostedCheckout).toHaveBeenCalledTimes(2),
      )

      expect(await hoisted.balanceIncreased!()).toBe('retry')
      replacement.resolve({ url: CHECKOUT_URL, sessionId: 'cs_2' })
      await waitFor(() => expect(openedTabs[1].close).toHaveBeenCalledOnce())
      expect(hoisted.cloudTabNavigate).toHaveBeenCalledOnce()
      const reopen = screen.getByTestId('add-credits-reopen')
      expect(reopen).toBeDisabled()

      vi.mocked(billingApi.getTopupCheckout).mockResolvedValueOnce(
        servedCheckout({ state }),
      )
      expect(await hoisted.balanceIncreased!()).toBe('retry')
      await nextTick()
      expect(reopen).toBeEnabled()
      await user.click(reopen)
      await waitFor(() =>
        expect(hoisted.cloudTabNavigate).toHaveBeenCalledTimes(2),
      )
    },
  )

  it('closes a pending Reopen tab when payment lands before setup loads', async () => {
    const { user } = await payWithAutoTopUp({
      auto_top_up_activation: 'failed',
    })
    const setup = deferred<string | null>()
    const reopen = deferred<{ url: string; sessionId: string }>()
    hoisted.setupUrl.mockReturnValueOnce(setup.promise)
    hoisted.createHostedCheckout.mockReturnValueOnce(reopen.promise)
    await user.click(screen.getByTestId('add-credits-reopen'))
    await waitFor(() =>
      expect(hoisted.createHostedCheckout).toHaveBeenCalledTimes(2),
    )

    await hoisted.balanceIncreased!()
    await waitFor(() => expect(hoisted.setupUrl).toHaveBeenCalledOnce())
    reopen.resolve({ url: CHECKOUT_URL, sessionId: 'cs_2' })

    await waitFor(() => expect(openedTabs[1].close).toHaveBeenCalledOnce())
    expect(screen.getByTestId('add-credits-reopen')).toBeDisabled()
    expect(hoisted.cloudTabNavigate).toHaveBeenCalledOnce()
    expect(useTelemetry()!.trackBillingEvent).not.toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'topup', stage: 'failed' }),
    )
    setup.resolve(null)
    expect(
      await screen.findByTestId('add-credits-auto-top-up-failed'),
    ).toBeVisible()
  })

  it('prevents another checkout when Reopen is clicked while setup loads', async () => {
    const { user } = await payWithAutoTopUp({
      auto_top_up_activation: 'failed',
    })
    const setup = deferred<string | null>()
    hoisted.setupUrl.mockReturnValueOnce(setup.promise)
    await hoisted.balanceIncreased!()
    await waitFor(() => expect(hoisted.setupUrl).toHaveBeenCalledOnce())

    const reopen = screen.getByTestId('add-credits-reopen')
    await user.click(reopen)

    expect(reopen).toBeDisabled()
    expect(hoisted.createHostedCheckout).toHaveBeenCalledOnce()
    expect(hoisted.cloudTabNavigate).toHaveBeenCalledOnce()
    expect(useTelemetry()!.trackBillingEvent).not.toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'topup', stage: 'failed' }),
    )
    setup.resolve(null)
    expect(
      await screen.findByTestId('add-credits-auto-top-up-failed'),
    ).toBeVisible()
  })

  it.for(['fulfilled', 'credits_applying'] as const)(
    'keeps a paid hosted session when Reopen finishes during pending activation (%s)',
    async (state) => {
      const { user } = await payWithAutoTopUp(ACTIVATED_CHECKOUT)
      const reopen = deferred<{ url: string; sessionId: string }>()
      hoisted.createHostedCheckout.mockReturnValueOnce(reopen.promise)
      vi.mocked(billingApi.getTopupCheckout).mockResolvedValueOnce(
        servedCheckout({ state, auto_top_up_activation: 'pending' }),
      )
      await user.click(screen.getByTestId('add-credits-reopen'))
      await waitFor(() =>
        expect(hoisted.createHostedCheckout).toHaveBeenCalledTimes(2),
      )

      vi.useFakeTimers()
      try {
        const landing = hoisted.balanceIncreased!()
        await vi.advanceTimersByTimeAsync(0)
        reopen.resolve({ url: CHECKOUT_URL, sessionId: 'cs_2' })
        await vi.advanceTimersByTimeAsync(0)
        expect(hoisted.cloudTabNavigate).toHaveBeenCalledOnce()
        expect(openedTabs[1].close).toHaveBeenCalledOnce()
        await vi.advanceTimersByTimeAsync(1500)
        await landing
      } finally {
        vi.useRealTimers()
      }

      expect(billingApi.getTopupCheckout).toHaveBeenLastCalledWith(
        'cs_1',
        expect.any(AbortSignal),
      )
      expect(
        await screen.findByTestId('add-credits-auto-top-up-on'),
      ).toBeVisible()
    },
  )

  it.for([
    { name: 'unpaid', receipt: servedCheckout({ state: 'open' }) },
    {
      name: 'a different session',
      receipt: servedCheckout({
        session_id: 'cs_other',
        ...ACTIVATED_CHECKOUT,
      }),
    },
  ])(
    'keeps Reopen available when the hosted receipt is for $name',
    async ({ receipt }) => {
      const { user } = await payWithAutoTopUp(receipt)
      expect(await hoisted.balanceIncreased!()).toBe('retry')
      await user.click(screen.getByTestId('add-credits-reopen'))
      await waitFor(() =>
        expect(hoisted.cloudTabNavigate).toHaveBeenCalledTimes(2),
      )
      expect(screen.queryByTestId('add-credits-auto-top-up-on')).toBeNull()
    },
  )

  it('drops a failed activation once this tab switches workspace while its setup link is read', async () => {
    let serveLink!: (url: string | null) => void
    hoisted.setupUrl.mockReturnValue(
      new Promise((resolve) => {
        serveLink = resolve
      }),
    )
    await payWithAutoTopUp({ auto_top_up_activation: 'failed' })
    await hoisted.balanceIncreased!()
    await waitFor(() => expect(hoisted.setupUrl).toHaveBeenCalledOnce())

    const releaseSwitch = switchWorkspaceInThisTab()
    try {
      serveLink('https://platform.test/profile/billing?auto_top_up=setup')
      await vi.advanceTimersByTimeAsync(0)
      await nextTick()

      expect(screen.queryByTestId('add-credits-auto-top-up-failed')).toBeNull()
    } finally {
      await releaseSwitch()
    }
  })

  it('publishes no activation when the identity resets after the read settles', async () => {
    await payWithAutoTopUp({})
    vi.mocked(readAutoTopUpActivation).mockImplementationOnce(async () => {
      useTeamWorkspaceStore().resetForIdentityChange()
      return {
        status: 'on',
        settings: {
          threshold_credits: 1000,
          target_credits: 11_550,
          monthly_budget_cents: null,
        },
      }
    })

    await hoisted.balanceIncreased!()
    await nextTick()

    expect(screen.queryByTestId('add-credits-auto-top-up-on')).toBeNull()
  })

  async function holdBalanceBeforeCheckout() {
    const { user } = renderDialog({ atCheckout: true, inGlobalDialog: true })
    const pending = deferred<void>()
    const fetchBalance = vi.mocked(useBillingContext().fetchBalance)
    fetchBalance.mockReturnValueOnce(pending.promise)
    await user.click(
      await screen.findByRole('checkbox', { name: /Turn on auto top-up/ }),
    )
    await user.click(continueButton())
    expect(fetchBalance).toHaveBeenCalledOnce()
    expect(hoisted.createHostedCheckout).not.toHaveBeenCalled()
    return pending
  }

  it('drops unsent auto top-up consent on a workspace switch during the balance read', async () => {
    const pending = await holdBalanceBeforeCheckout()
    const release = switchWorkspaceInThisTab()
    try {
      pending.resolve()
      await waitFor(() => expect(openedTabs[0].close).toHaveBeenCalledOnce())
      expect(hoisted.createHostedCheckout).not.toHaveBeenCalled()
      expect(hoisted.cloudTabNavigate).not.toHaveBeenCalled()
      expect(watchForTopupBalanceUpdate).not.toHaveBeenCalled()
      expect(
        await screen.findByRole('checkbox', { name: /Turn on auto top-up/ }),
      ).not.toBeChecked()
    } finally {
      await release()
    }
  })

  it('sends the selected settings once when the balance read finishes in the same workspace', async () => {
    const pending = await holdBalanceBeforeCheckout()
    pending.resolve()
    await waitFor(() =>
      expect(hoisted.cloudTabNavigate).toHaveBeenCalledExactlyOnceWith(
        CHECKOUT_URL,
      ),
    )
    expect(hoisted.createHostedCheckout).toHaveBeenCalledExactlyOnceWith(
      5000,
      RETURN_URL,
      expect.any(AbortSignal),
      {
        threshold_credits: 1000,
        target_credits: 11_550,
        monthly_budget_cents: null,
      },
    )
    expect(watchForTopupBalanceUpdate).toHaveBeenCalledOnce()
  })

  it('drops a checkout minted for the workspace this tab left', async () => {
    const { user } = renderDialog({ atCheckout: true })
    vi.mocked(billingApi.getTopupCheckout).mockResolvedValue(
      servedCheckout(ACTIVATED_CHECKOUT),
    )
    let mint!: (session: { url: string; sessionId: string }) => void
    hoisted.createHostedCheckout.mockReturnValue(
      new Promise((resolve) => {
        mint = resolve
      }),
    )
    await user.click(
      await screen.findByRole('checkbox', { name: /Turn on auto top-up/ }),
    )
    await user.click(continueButton())
    await waitFor(() =>
      expect(hoisted.createHostedCheckout).toHaveBeenCalledOnce(),
    )

    const releaseSwitch = switchWorkspaceInThisTab()
    try {
      mint({ url: CHECKOUT_URL, sessionId: 'cs_1' })

      await waitFor(() => expect(openedTabs[0].close).toHaveBeenCalledOnce())
      expect(hoisted.createHostedCheckout.mock.calls[0][2].aborted).toBe(true)
      expect(hoisted.cloudTabNavigate).not.toHaveBeenCalled()
      expect(hoisted.balanceIncreased).toBeUndefined()
    } finally {
      await releaseSwitch()
    }
  })
})

describe('AddCreditsDialogContent on local web with local_billing_web on', () => {
  const ENTRY_URL = 'https://billing.comfy.org/handoff?intent=top-up#token=t'

  function handoffTab(): BillingTab {
    return { navigate: vi.fn(), close: vi.fn() }
  }

  beforeEach(() => {
    stubFirebaseAuthHarness()
    setLocalBillingWebEnabled(true)
    hoisted.issueHandoff.mockResolvedValue({ status: 'ok', url: ENTRY_URL })
  })

  afterEach(() => {
    setLocalBillingWebEnabled(false)
    hoisted.handoffTabs = []
  })

  it.for<{
    name: string
    choose: (user: UserEvent) => Promise<void>
    amountCents: number
  }>([
    {
      name: 'a preset',
      choose: (user) => user.click(screen.getByRole('radio', { name: '$25' })),
      amountCents: 2500,
    },
    {
      name: 'a typed amount',
      choose: (user) =>
        user.type(screen.getByLabelText('Or enter an amount'), '120'),
      amountCents: 12_000,
    },
  ])(
    'Continue opens billing-web through a handoff for $name',
    async ({ choose, amountCents }) => {
      const tab = handoffTab()
      hoisted.handoffTabs = [tab]
      const { user } = renderDialog({ atCheckout: true })

      await choose(user)
      await user.click(continueButton())

      expect(
        await screen.findByRole('heading', {
          name: 'Checkout opened in a new tab',
        }),
      ).toBeVisible()
      expect(hoisted.issueHandoff).toHaveBeenCalledExactlyOnceWith(
        { intent: 'top-up', amountCents },
        expect.any(AbortSignal),
      )
      expect(tab.navigate).toHaveBeenCalledExactlyOnceWith(ENTRY_URL)
      expect(hoisted.createHostedCheckout).not.toHaveBeenCalled()
      expect(checkbox()).toBeNull()
    },
  )

  it.for([
    { status: 'ok', url: ENTRY_URL },
    { status: 'error', message: 'Superseded' },
  ] as const)(
    'discards a late $status handoff after switching workspaces during a blocked popup retry',
    async (result) => {
      const first = handoffTab()
      const second = handoffTab()
      hoisted.handoffTabs = [null, first, second]
      setLocalAutoTopUpAtCheckoutEnabled(true)
      onTestFinished(() => setLocalAutoTopUpAtCheckoutEnabled(false))
      const pending =
        deferred<Awaited<ReturnType<typeof issueLocalBillingHandoff>>>()
      hoisted.issueHandoff.mockReturnValueOnce(pending.promise)
      const { user } = renderDialog({ atCheckout: false })
      await user.click(
        await screen.findByRole('checkbox', { name: /Turn on auto top-up/ }),
      )
      await user.click(continueButton())
      await user.click(await screen.findByTestId('add-credits-open-checkout'))
      expect(hoisted.issueHandoff).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          amountCents: 5000,
          autoTopUp: expect.any(Object),
        }),
        expect.any(AbortSignal),
      )
      const release = switchWorkspaceInThisTab()
      try {
        await waitFor(() => expect(first.close).toHaveBeenCalledOnce())
        pending.resolve(result)
        expect(
          await screen.findByRole('checkbox', { name: /Turn on auto top-up/ }),
        ).not.toBeChecked()
        expect(continueButton()).toBeDisabled()
        await user.click(screen.getByRole('radio', { name: '$25' }))
        await waitFor(() => expect(continueButton()).toBeEnabled())
        await user.click(continueButton())
        expect(first.navigate).not.toHaveBeenCalled()
        expect(hoisted.issueHandoff).toHaveBeenLastCalledWith(
          { intent: 'top-up', amountCents: 2500 },
          expect.any(AbortSignal),
        )
        expect(second.navigate).toHaveBeenCalledExactlyOnceWith(ENTRY_URL)
      } finally {
        await release()
      }
    },
  )

  it('offers the checkbox when Cloud serves auto top-up at checkout to the local account, carries the ticked settings through the handoff, and after paying sends the owner to Billing instead of claiming it turned on', async () => {
    hoisted.balanceIncreased = undefined
    hoisted.handoffTabs = [handoffTab()]
    setLocalAutoTopUpAtCheckoutEnabled(true)
    onTestFinished(() => setLocalAutoTopUpAtCheckoutEnabled(false))
    const { user } = renderDialog({ atCheckout: false })

    await user.click(
      await screen.findByRole('checkbox', { name: /Turn on auto top-up/ }),
    )
    await user.click(continueButton())

    expect(hoisted.issueHandoff).toHaveBeenCalledExactlyOnceWith(
      {
        intent: 'top-up',
        amountCents: 5000,
        autoTopUp: {
          threshold_credits: 1000,
          target_credits: 11_550,
          monthly_budget_cents: null,
        },
      },
      expect.any(AbortSignal),
    )
    await waitFor(() => expect(hoisted.balanceIncreased).toBeDefined())
    await hoisted.balanceIncreased!()

    expect(
      await screen.findByRole('heading', { name: 'Credits added' }),
    ).toBeVisible()
    expect(
      screen.getByText('Open Billing to check that auto top-up is on.'),
    ).toBeVisible()
    expect(screen.getByRole('button', { name: /Manage/ })).toBeVisible()
    expect(
      screen.queryByRole('heading', { name: 'Auto top-up is on' }),
    ).toBeNull()
    expect(hoisted.setupUrl).not.toHaveBeenCalled()
    expect(hoisted.createHostedCheckout).not.toHaveBeenCalled()
  })

  async function openEnrolledHandoff() {
    const workspace = useTeamWorkspaceStore()
    Object.assign(workspace, { activeWorkspaceId: 'workspace-a' })
    const generation = workspace.workspaceTransitionGeneration
    const secondTab = handoffTab()
    hoisted.handoffTabs = [handoffTab(), secondTab, handoffTab()]
    setLocalAutoTopUpAtCheckoutEnabled(true)
    onTestFinished(() => setLocalAutoTopUpAtCheckoutEnabled(false))
    const { user } = renderDialog({ atCheckout: false, inGlobalDialog: true })
    await user.click(
      await screen.findByRole('checkbox', { name: /Turn on auto top-up/ }),
    )
    await user.click(continueButton())
    await screen.findByTestId('add-credits-reopen')
    expect(hoisted.issueHandoff).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        amountCents: 5000,
        autoTopUp: expect.any(Object),
      }),
      expect.any(AbortSignal),
    )
    return {
      secondTab,
      async switchId() {
        Object.assign(workspace, { activeWorkspaceId: 'workspace-b' })
        await nextTick()
        expect(workspace.workspaceTransitionGeneration).toBe(generation)
      },
      async reopen() {
        await user.click(await screen.findByTestId('add-credits-reopen'))
      },
    }
  }

  it('restarts selection instead of reissuing consent after an ID-only switch', async () => {
    const { switchId, reopen, secondTab } = await openEnrolledHandoff()
    await switchId()
    await hoisted.balanceIncreased!()
    await reopen()

    await waitFor(() => expect(hoisted.reopenTopUp).toHaveBeenCalledOnce())
    expect(hoisted.issueHandoff).toHaveBeenCalledOnce()
    expect(secondTab.navigate).not.toHaveBeenCalled()
  })

  it('discards a pending Reopen and its consent across an ID-only switch', async () => {
    const { switchId, reopen, secondTab } = await openEnrolledHandoff()
    const pending =
      deferred<Awaited<ReturnType<typeof issueLocalBillingHandoff>>>()
    hoisted.issueHandoff.mockReturnValueOnce(pending.promise)
    await reopen()
    expect(hoisted.issueHandoff).toHaveBeenCalledTimes(2)
    await switchId()
    await waitFor(() => expect(secondTab.close).toHaveBeenCalledOnce())
    pending.resolve({ status: 'ok', url: ENTRY_URL })
    await reopen()

    await waitFor(() => expect(hoisted.reopenTopUp).toHaveBeenCalledOnce())
    expect(hoisted.issueHandoff).toHaveBeenCalledTimes(2)
    expect(secondTab.navigate).not.toHaveBeenCalled()
  })

  it('offers no checkbox on local when Cloud does not serve auto top-up at checkout, even with the flag on for Cloud', async () => {
    renderDialog({ atCheckout: true })
    await nextTick()

    expect(billingApi.listSavedPaymentMethods).not.toHaveBeenCalled()
    expect(checkbox()).toBeNull()
  })

  it('issues a fresh handoff from the blocked step instead of showing a link', async () => {
    const tab = handoffTab()
    hoisted.handoffTabs = [null, tab]
    const { user } = renderDialog({ atCheckout: false })

    await user.click(continueButton())
    const open = await screen.findByTestId('add-credits-open-checkout')

    expect(hoisted.issueHandoff).not.toHaveBeenCalled()
    expect(open).not.toHaveAttribute('href')

    await user.click(open)

    await waitFor(() =>
      expect(tab.navigate).toHaveBeenCalledExactlyOnceWith(ENTRY_URL),
    )
    expect(hoisted.issueHandoff).toHaveBeenCalledExactlyOnceWith(
      { intent: 'top-up', amountCents: 5000 },
      expect.any(AbortSignal),
    )
  })

  it('shows the refusal in the dialog and closes the tab', async () => {
    const tab = handoffTab()
    hoisted.handoffTabs = [tab]
    hoisted.issueHandoff.mockResolvedValue({
      status: 'error',
      message: 'Only the workspace owner can add credits.',
    })
    const { user } = renderDialog({ atCheckout: false })

    await user.click(continueButton())

    const notice = await screen.findByTestId('add-credits-notice')
    expect(notice).toHaveTextContent("Couldn't open checkout")
    expect(notice).toHaveTextContent(
      'Only the workspace owner can add credits.',
    )
    expect(tab.close).toHaveBeenCalledOnce()
    expect(tab.navigate).not.toHaveBeenCalled()
  })

  it.for<{
    name: string
    tabs: (tab: BillingTab) => (BillingTab | null)[]
    reach: (user: UserEvent) => Promise<HTMLElement>
  }>([
    {
      name: 'Continue',
      tabs: (tab) => [tab],
      reach: async () => continueButton(),
    },
    {
      name: 'the blocked step',
      tabs: (tab) => [null, tab],
      reach: async (user) => {
        await user.click(continueButton())
        return screen.findByTestId('add-credits-open-checkout')
      },
    },
  ])(
    'issues nothing from $name once local_billing_web turns off, and reopens Add credits for the current flag',
    async ({ tabs, reach }) => {
      const tab = handoffTab()
      hoisted.handoffTabs = tabs(tab)
      const { user } = renderDialog({ atCheckout: false })
      const action = await reach(user)

      setLocalBillingWebEnabled(false)
      await user.click(action)

      await waitFor(() => expect(hoisted.reopenTopUp).toHaveBeenCalledOnce())
      expect(hoisted.reopenTopUp).toHaveBeenCalledWith({
        isInsufficientCredits: false,
        source: undefined,
      })
      expect(hoisted.issueHandoff).not.toHaveBeenCalled()
      expect(tab.close).toHaveBeenCalledOnce()
      expect(tab.navigate).not.toHaveBeenCalled()
    },
  )

  it('opens no hosted checkout once local_billing_web turns on under an open dialog, and reopens Add credits for the current flag', async () => {
    setLocalBillingWebEnabled(false)
    const { user } = renderDialog({ atCheckout: false })
    const action = continueButton()

    setLocalBillingWebEnabled(true)
    await user.click(action)

    await waitFor(() => expect(hoisted.reopenTopUp).toHaveBeenCalledOnce())
    expect(hoisted.createHostedCheckout).not.toHaveBeenCalled()
    expect(hoisted.issueHandoff).not.toHaveBeenCalled()
  })

  it('reopens a fresh Add credits dialog that runs the flag-off checkout', async () => {
    hoisted.handoffTabs = [handoffTab()]
    hoisted.reopenTopUp.mockImplementation(async () => showTopUpDialog())
    hoisted.createHostedCheckout.mockResolvedValue({
      url: CHECKOUT_URL,
      sessionId: 'cs_1',
    })
    const { user } = renderDialog({ atCheckout: false, inGlobalDialog: true })
    const firstContinue = await screen.findByRole('button', {
      name: 'Continue',
    })

    setLocalBillingWebEnabled(false)
    await user.click(firstContinue)
    await waitFor(() => expect(hoisted.reopenTopUp).toHaveBeenCalledOnce())
    await user.click(await screen.findByRole('button', { name: 'Continue' }))

    await waitFor(() =>
      expect(hoisted.createHostedCheckout).toHaveBeenCalledOnce(),
    )
    expect(hoisted.reopenTopUp).toHaveBeenCalledOnce()
    expect(hoisted.issueHandoff).not.toHaveBeenCalled()
  })

  it('closes the reserved tab and stops issuing when the dialog closes mid-issue', async () => {
    const tab = handoffTab()
    hoisted.handoffTabs = [tab]
    hoisted.issueHandoff.mockImplementation(
      (_request, signal) =>
        new Promise((resolve) =>
          signal.addEventListener('abort', () =>
            resolve({ status: 'error', message: undefined }),
          ),
        ),
    )
    const { user, unmount } = renderDialog({ atCheckout: false })
    await user.click(continueButton())
    const [, signal] = hoisted.issueHandoff.mock.calls[0]

    unmount()

    expect(signal.aborted).toBe(true)
    await waitFor(() => expect(tab.close).toHaveBeenCalledOnce())
    expect(tab.navigate).not.toHaveBeenCalled()
  })
})

describe('AddCreditsDialogContent on Cloud with unified_billing_settings', () => {
  const TOPUP_PAGE = 'https://billing.comfy.org/v1/top-up?amount_cents=5000'
  const HOSTED_QUOTE = {
    credits: 10_550,
    paymentConfigured: true,
    hostedCheckoutRequired: true,
  }

  beforeEach(() => {
    stubFirebaseAuthHarness()
    hoisted.balanceIncreased = undefined
    hoisted.setupUrl.mockResolvedValue(null)
    hoisted.createHostedCheckout.mockResolvedValue({
      url: CHECKOUT_URL,
      sessionId: 'cs_1',
    })
    hoisted.billingWebTopupUrl.mockReturnValue(TOPUP_PAGE)
    let purchases = 0
    hoisted.openTopupPurchase.mockImplementation(async () => ({
      purchaseId: `tpp_${++purchases}`,
      offersEnrollment: true,
    }))
  })

  afterEach(() => {
    vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled = false
  })

  async function enroll() {
    const { user } = renderDialog({ atCheckout: true })
    await user.click(
      await screen.findByRole('checkbox', { name: /Turn on auto top-up/ }),
    )
    await user.click(continueButton())
    return user
  }

  it('holds Continue on a refused tax quote only for that workspace', async () => {
    hoisted.quoteTopup.mockResolvedValueOnce({
      status: 'error',
      refusal: { kind: 'tax_classification_required' },
    })
    const { user } = renderDialog({ atCheckout: false })
    expect(await screen.findByRole('alert')).toHaveTextContent(/tax category/)
    expect(screen.getByRole('link', { name: 'message support' })).toBeVisible()
    expect(continueButton()).toBeDisabled()
    await user.click(continueButton())
    expect(hoisted.openTopupPurchase).not.toHaveBeenCalled()
    expect(hoisted.createHostedCheckout).not.toHaveBeenCalled()

    hoisted.quoteTopup.mockResolvedValue(HOSTED_QUOTE)
    const release = switchWorkspaceInThisTab()
    try {
      await waitFor(() => expect(continueButton()).toBeEnabled())
      expect(screen.queryByText(/tax category/)).not.toBeInTheDocument()
    } finally {
      await release()
    }
  })

  it('does not fall back to Stripe after a tax refusal creating the purchase', async () => {
    vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled = true
    servesHostedCheckout(true)
    hoisted.openTopupPurchase.mockResolvedValueOnce({
      status: 'error',
      refusal: { kind: 'tax_classification_required' },
    })
    const { user } = renderDialog({ atCheckout: false })
    await screen.findByText('10,550 credits')
    await user.click(continueButton())

    expect(await screen.findByRole('alert')).toHaveTextContent(/tax category/)
    expect(continueButton()).toBeDisabled()
    expect(hoisted.cloudTabNavigate).not.toHaveBeenCalled()
    expect(hoisted.createHostedCheckout).not.toHaveBeenCalled()
    const amount = screen.getByLabelText('Or enter an amount')
    await user.type(amount, '3')
    expect(screen.getByRole('alert')).toHaveTextContent(/tax category/)
    expect(continueButton()).toBeDisabled()
    await user.clear(amount)
    expect(screen.getByRole('link', { name: 'message support' })).toBeVisible()
    await user.type(amount, '20')
    expect(continueButton()).toBeDisabled()
    expect(hoisted.openTopupPurchase).toHaveBeenCalledOnce()
    const release = switchWorkspaceInThisTab()
    try {
      await waitFor(() => expect(continueButton()).toBeEnabled())
      expect(screen.queryByText(/tax category/)).not.toBeInTheDocument()
    } finally {
      await release()
    }
  })

  it('drops the previous workspace hosted quote once the new quote fails', async () => {
    servesHostedCheckout(true)
    vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled = true
    const { user } = renderDialog({ atCheckout: true })
    await screen.findByText('10,550 credits')
    await user.click(
      await screen.findByRole('checkbox', { name: /Turn on auto top-up/ }),
    )
    const quote = deferred<null>()
    hoisted.quoteTopup.mockReturnValue(quote.promise)
    const release = switchWorkspaceInThisTab()
    try {
      await waitFor(() => expect(continueButton()).toBeDisabled())
      quote.resolve(null)
      await waitFor(() => expect(continueButton()).toBeEnabled())
      await user.click(continueButton())
      await waitFor(() =>
        expect(hoisted.createHostedCheckout).toHaveBeenCalledOnce(),
      )
      expect(hoisted.openTopupPurchase).not.toHaveBeenCalled()
      expect(useTelemetry()!.trackBillingEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          stage: 'started',
          hosted_checkout_required: undefined,
        }),
      )
    } finally {
      await release()
    }
  })

  it.for([
    { rail: 'on', unified: true, destination: TOPUP_PAGE },
    { rail: 'off', unified: false, destination: CHECKOUT_URL },
  ])(
    'waits for the first quote to route and report checkout with unified billing $rail',
    async ({ unified, destination }) => {
      vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled = unified
      vi.mocked(useTelemetry()!.trackBillingEvent).mockClear()
      const quote =
        deferred<Awaited<ReturnType<TopupOperation['quoteTopup']>>>()
      hoisted.quoteTopup.mockReturnValue(quote.promise)
      const { user } = renderDialog({ atCheckout: false })

      await user.click(continueButton())
      expect(continueButton()).toBeDisabled()
      expect(useTelemetry()!.trackBillingEvent).not.toHaveBeenCalled()

      quote.resolve(HOSTED_QUOTE)
      await waitFor(() => expect(continueButton()).toBeEnabled())
      await user.click(continueButton())

      await waitFor(() =>
        expect(hoisted.cloudTabNavigate).toHaveBeenCalledExactlyOnceWith(
          destination,
        ),
      )
      expect(useTelemetry()!.trackBillingEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          stage: 'started',
          hosted_checkout_required: true,
        }),
      )
    },
  )

  it('keeps the auto top-up choice made while the first quote was loading', async () => {
    const quote = deferred<Awaited<ReturnType<TopupOperation['quoteTopup']>>>()
    hoisted.quoteTopup.mockReturnValue(quote.promise)
    const { user } = renderDialog({ atCheckout: true })
    await user.click(
      await screen.findByRole('checkbox', { name: /Turn on auto top-up/ }),
    )
    await user.click(continueButton())
    expect(hoisted.createHostedCheckout).not.toHaveBeenCalled()

    quote.resolve(HOSTED_QUOTE)
    await waitFor(() => expect(continueButton()).toBeEnabled())
    await user.click(continueButton())

    await waitFor(() =>
      expect(hoisted.cloudTabNavigate).toHaveBeenCalledExactlyOnceWith(
        TOPUP_PAGE,
      ),
    )
    expect(hoisted.openTopupPurchase).toHaveBeenCalledExactlyOnceWith(
      5000,
      expect.any(AbortSignal),
      {
        threshold_credits: 1000,
        target_credits: 11_550,
        monthly_budget_cents: null,
      },
    )
    expect(hoisted.createHostedCheckout).not.toHaveBeenCalled()
  })

  it.for(['desktop', 'flag off', 'blocked popup', 'no payment configuration'])(
    'keeps taxed enrollment on the same purchase with %s',
    async (route) => {
      servesHostedCheckout(true, route !== 'no payment configuration')
      vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled =
        route !== 'flag off'
      if (route === 'desktop') vi.stubGlobal('__comfyDesktop2', {})
      if (route === 'blocked popup')
        vi.mocked(window.open).mockReturnValueOnce(null)
      const user = await enroll()
      if (route === 'desktop') {
        await waitFor(() =>
          expect(window.open).toHaveBeenCalledWith(TOPUP_PAGE, '_blank'),
        )
      } else if (route === 'blocked popup') {
        const link = await screen.findByTestId('add-credits-open-checkout')
        expect(link).toHaveAttribute('href', TOPUP_PAGE)
        link.addEventListener('click', (event) => event.preventDefault())
        await user.click(link)
        await user.click(
          await screen.findByRole('button', { name: 'Reopen checkout' }),
        )
        await waitFor(() =>
          expect(hoisted.cloudTabNavigate).toHaveBeenCalledWith(TOPUP_PAGE),
        )
      } else {
        await waitFor(() =>
          expect(hoisted.cloudTabNavigate).toHaveBeenCalledWith(TOPUP_PAGE),
        )
      }
      expect(
        await screen.findByTestId('add-credits-opened-summary'),
      ).toHaveTextContent('$50.00 + tax')
      const selection = {
        threshold_credits: 1000,
        target_credits: 11_550,
        monthly_budget_cents: null,
      }
      expect(hoisted.openTopupPurchase).toHaveBeenCalledExactlyOnceWith(
        5000,
        expect.any(AbortSignal),
        selection,
      )
      expect(hoisted.billingWebTopupUrl).toHaveBeenCalledWith(
        5000,
        selection,
        undefined,
        'tpp_1',
      )
      expect(hoisted.createHostedCheckout).not.toHaveBeenCalled()
    },
  )

  it.for(['desktop', 'blocked popup', 'flag off', 'unanswered request'])(
    'opens a new credits-only purchase after declining unavailable enrollment with %s',
    async (route) => {
      servesHostedCheckout(true)
      vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled =
        route !== 'flag off'
      if (route === 'desktop') vi.stubGlobal('__comfyDesktop2', {})
      if (route === 'blocked popup')
        vi.mocked(window.open)
          .mockReturnValueOnce(null)
          .mockReturnValueOnce(null)
      hoisted.openTopupPurchase
        .mockResolvedValueOnce(
          route === 'unanswered request'
            ? undefined
            : { purchaseId: 'tpp_1', offersEnrollment: false },
        )
        .mockResolvedValueOnce({ purchaseId: 'tpp_2', offersEnrollment: false })
      const user = await enroll()
      expect(
        await screen.findByText(/uncheck auto top-up to buy credits only/),
      ).toBeVisible()
      expect(hoisted.billingWebTopupUrl).not.toHaveBeenCalled()
      expect(hoisted.createHostedCheckout).not.toHaveBeenCalled()
      const choice = screen.getByRole('checkbox', {
        name: /Turn on auto top-up/,
      })
      expect(choice).toBeChecked()
      await user.click(choice)
      await user.click(continueButton())
      expect(hoisted.openTopupPurchase).toHaveBeenCalledTimes(2)
      expect(hoisted.openTopupPurchase).toHaveBeenLastCalledWith(
        5000,
        expect.any(AbortSignal),
        undefined,
      )
      expect(hoisted.billingWebTopupUrl).toHaveBeenCalledExactlyOnceWith(
        5000,
        undefined,
        undefined,
        'tpp_2',
      )
      if (route === 'desktop') {
        expect(window.open).toHaveBeenCalledWith(TOPUP_PAGE, '_blank')
      } else if (route === 'blocked popup') {
        const link = await screen.findByTestId('add-credits-open-checkout')
        expect(link).toHaveAttribute('href', TOPUP_PAGE)
        link.addEventListener('click', (event) => event.preventDefault())
        await user.click(link)
        await user.click(
          await screen.findByRole('button', { name: 'Reopen checkout' }),
        )
        expect(hoisted.openTopupPurchase).toHaveBeenCalledTimes(2)
        expect(hoisted.cloudTabNavigate).toHaveBeenCalledWith(TOPUP_PAGE)
      } else {
        expect(hoisted.cloudTabNavigate).toHaveBeenCalledWith(TOPUP_PAGE)
      }
      expect(hoisted.createHostedCheckout).not.toHaveBeenCalled()
    },
  )

  it.for([false, true])(
    'only replaces the reopened purchase on confirmed expiry (%s)',
    async (expired) => {
      servesHostedCheckout(true)
      vi.mocked(useTelemetry()!.trackBillingEvent).mockClear()
      hoisted.readTopupPurchaseReceipt.mockResolvedValueOnce({
        status: expired ? 'expired' : 'open',
      })
      const user = await enroll()
      await user.click(
        await screen.findByRole('button', { name: 'Reopen checkout' }),
      )
      await waitFor(() =>
        expect(hoisted.cloudTabNavigate).toHaveBeenCalledTimes(2),
      )
      expect(hoisted.readTopupPurchaseReceipt).toHaveBeenCalledExactlyOnceWith(
        'tpp_1',
        expect.any(AbortSignal),
      )
      const starts = vi
        .mocked(useTelemetry()!.trackBillingEvent)
        .mock.calls.map(([event]) => event)
        .filter((event) => event.stage === 'started')
      expect(starts).toMatchObject([
        { hosted_checkout_required: true },
        { hosted_checkout_required: true },
      ])
      expect(hoisted.openTopupPurchase).toHaveBeenCalledTimes(expired ? 2 : 1)
      expect(hoisted.billingWebTopupUrl).toHaveBeenLastCalledWith(
        5000,
        expect.objectContaining({ threshold_credits: 1000 }),
        undefined,
        expired ? 'tpp_2' : 'tpp_1',
      )
      expect(hoisted.createHostedCheckout).not.toHaveBeenCalled()
    },
  )

  it.for([
    { activation: 'on', expected: /Auto top-up is on/i },
    { activation: 'failed', expected: /Set up auto top-up in Billing/i },
    {
      activation: 'failed',
      reason: 'consent_changed',
      expected: /changed during checkout/i,
    },
    { activation: undefined, expected: /check that auto top-up is on/i },
  ] as const)(
    'shows the paid purchase enrollment result for $activation and $reason',
    async (example) => {
      servesHostedCheckout(true)
      hoisted.readTopupPurchaseReceipt.mockResolvedValueOnce({
        status: 'paid',
        autoTopUp: { threshold_credits: 1000, target_credits: 11_550 },
        effectiveMonthlyBudgetCents: 5000,
        autoTopUpActivation: example.activation,
        autoTopUpActivationReason:
          'reason' in example ? example.reason : undefined,
      })
      await enroll()
      await waitFor(() => expect(hoisted.balanceIncreased).toBeDefined())
      await hoisted.balanceIncreased!()
      expect(await screen.findByText(example.expected)).toBeVisible()
      if (example.activation === 'on')
        expect(
          screen.getByTestId('add-credits-auto-top-up-on'),
        ).toHaveTextContent(/\$50/)
      if ('reason' in example) expect(hoisted.setupUrl).not.toHaveBeenCalled()
      expect(hoisted.openTopupPurchase).toHaveBeenCalledOnce()
    },
  )

  it.for([true, false])(
    'waits for paid enrollment to settle before falling back (settled %s)',
    async (settled) => {
      servesHostedCheckout(true)
      const pending = {
        status: 'paid',
        autoTopUpActivation: 'pending',
      } as const
      hoisted.readTopupPurchaseReceipt
        .mockResolvedValueOnce(pending)
        .mockResolvedValueOnce(undefined)
        .mockResolvedValue(
          settled
            ? {
                status: 'paid',
                autoTopUpActivation: 'failed',
                autoTopUpActivationReason: 'consent_changed',
              }
            : pending,
        )
      await enroll()
      await waitFor(() => expect(hoisted.balanceIncreased).toBeDefined())
      vi.useFakeTimers()
      try {
        const landing = hoisted.balanceIncreased!()
        await vi.advanceTimersByTimeAsync(0)
        expect(screen.queryByText(/check that auto top-up is on/i)).toBeNull()
        await vi.advanceTimersByTimeAsync(35_000)
        await landing
      } finally {
        vi.useRealTimers()
      }
      expect(
        hoisted.readTopupPurchaseReceipt.mock.calls.length,
      ).toBeGreaterThan(2)
      expect(
        await screen.findByText(
          settled
            ? /changed during checkout/i
            : /check that auto top-up is on/i,
        ),
      ).toBeVisible()
      expect(hoisted.openTopupPurchase).toHaveBeenCalledOnce()
    },
  )

  it('disables Reopen while a paid purchase waits for the setup link', async () => {
    servesHostedCheckout(true)
    hoisted.readTopupPurchaseReceipt.mockResolvedValueOnce({
      status: 'paid',
      autoTopUpActivation: 'failed',
    })
    let finishSetup!: () => void
    hoisted.setupUrl.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishSetup = () => resolve(null)
        }),
    )
    await enroll()
    await waitFor(() => expect(hoisted.balanceIncreased).toBeDefined())
    await hoisted.balanceIncreased!()
    await waitFor(() => expect(hoisted.setupUrl).toHaveBeenCalledOnce())
    expect(screen.getByTestId('add-credits-reopen')).toBeDisabled()
    finishSetup()
    expect(
      await screen.findByTestId('add-credits-auto-top-up-failed'),
    ).toBeVisible()
  })

  it('unlocks Reopen after a failed workspace switch cancels activation', async () => {
    servesHostedCheckout(true)
    hoisted.readTopupPurchaseReceipt.mockResolvedValueOnce({
      status: 'paid',
      autoTopUpActivation: 'pending',
    })
    const user = await enroll()
    await waitFor(() => expect(hoisted.balanceIncreased).toBeDefined())
    const landing = hoisted.balanceIncreased!()
    const reopen = screen.getByTestId('add-credits-reopen')
    await waitFor(() => expect(reopen).toBeDisabled())
    const release = switchWorkspaceInThisTab()
    await release()
    await landing
    expect(reopen).toBeEnabled()
    expect(screen.queryByTestId('add-credits-auto-top-up-on')).toBeNull()
    await user.click(reopen)
    await waitFor(() => expect(hoisted.reopenTopUp).toHaveBeenCalledOnce())
    expect(hoisted.openTopupPurchase).toHaveBeenCalledOnce()
  })

  it('keeps a paid purchase while an older expiry read finishes during activation', async () => {
    servesHostedCheckout(true)
    const user = await enroll()
    let expire!: () => void
    let settle!: () => void
    vi.mocked(waitForPurchaseActivation).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          settle = () => resolve({ status: 'consent_changed' })
        }),
    )
    hoisted.readTopupPurchaseReceipt
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            expire = () => resolve({ status: 'expired' })
          }),
      )
      .mockResolvedValueOnce({ status: 'paid', autoTopUpActivation: 'pending' })
    await user.click(
      await screen.findByRole('button', { name: 'Reopen checkout' }),
    )
    await waitFor(() =>
      expect(hoisted.readTopupPurchaseReceipt).toHaveBeenCalledOnce(),
    )
    const landing = hoisted.balanceIncreased!()
    await waitFor(() =>
      expect(waitForPurchaseActivation).toHaveBeenCalledOnce(),
    )
    expire()
    await waitFor(() => expect(openedTabs[1].close).toHaveBeenCalledOnce())
    expect(hoisted.openTopupPurchase).toHaveBeenCalledOnce()
    expect(hoisted.cloudTabNavigate).toHaveBeenCalledOnce()
    settle()
    await landing
    expect(await screen.findByText(/changed during checkout/i)).toBeVisible()
  })

  it('keeps verifying the replacement when the old hosted activation finishes late', async () => {
    const { user } = await payWithAutoTopUp(ACTIVATED_CHECKOUT)
    let replace!: () => void
    hoisted.createHostedCheckout.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          replace = () => resolve({ url: CHECKOUT_URL, sessionId: 'cs_2' })
        }),
    )
    let settle!: () => void
    vi.mocked(readAutoTopUpActivation).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          settle = () => resolve({ status: 'consent_changed' })
        }),
    )
    await user.click(
      await screen.findByRole('button', { name: 'Reopen checkout' }),
    )
    await waitFor(() =>
      expect(hoisted.createHostedCheckout).toHaveBeenCalledTimes(2),
    )
    const landing = hoisted.balanceIncreased!()
    await waitFor(() => expect(readAutoTopUpActivation).toHaveBeenCalledOnce())
    replace()
    await waitFor(() =>
      expect(hoisted.cloudTabNavigate).toHaveBeenCalledTimes(2),
    )
    settle()
    expect(await landing).toBe('retry')
    expect(screen.queryByText(/changed during checkout/i)).toBeNull()
    expect(screen.getByTestId('add-credits-reopen')).toBeEnabled()
    await hoisted.balanceIncreased!()
    expect(billingApi.getTopupCheckout).toHaveBeenLastCalledWith(
      'cs_2',
      expect.any(AbortSignal),
    )
  })

  it('starts a new selection instead of reopening a superseded purchase', async () => {
    servesHostedCheckout(true)
    hoisted.readTopupPurchaseReceipt.mockResolvedValueOnce({
      status: 'superseded',
    })
    const user = await enroll()
    await user.click(
      await screen.findByRole('button', { name: 'Reopen checkout' }),
    )
    await waitFor(() => expect(hoisted.reopenTopUp).toHaveBeenCalledOnce())
    expect(hoisted.cloudTabNavigate).toHaveBeenCalledOnce()
    expect(hoisted.openTopupPurchase).toHaveBeenCalledOnce()
    expect(hoisted.createHostedCheckout).not.toHaveBeenCalled()
  })

  it('keeps the checkout open on unrelated balance increases until its purchase is paid', async () => {
    servesHostedCheckout(true)
    hoisted.readTopupPurchaseReceipt
      .mockResolvedValueOnce({ status: 'open' })
      .mockResolvedValueOnce({ status: 'processing' })
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ status: 'paid' })
    await enroll()
    await waitFor(() => expect(hoisted.balanceIncreased).toBeDefined())
    for (let read = 0; read < 3; read++) {
      expect(await hoisted.balanceIncreased!()).toBe('retry')
      expect(
        screen.getByRole('button', { name: 'Reopen checkout' }),
      ).toBeVisible()
      expect(
        screen.queryByRole('heading', { name: 'Credits added' }),
      ).toBeNull()
    }
    expect(useToast().toasts).toContainEqual(
      expect.objectContaining({
        title: expect.stringMatching(/couldn't confirm this payment/i),
      }),
    )
    await hoisted.balanceIncreased!()
    expect(hoisted.readTopupPurchaseReceipt).toHaveBeenLastCalledWith(
      'tpp_1',
      expect.any(AbortSignal),
    )
    expect(
      await screen.findByRole('heading', { name: 'Credits added' }),
    ).toBeVisible()
    expect(hoisted.openTopupPurchase).toHaveBeenCalledOnce()
  })

  it('never falls back to ordinary checkout if replacing enrollment fails', async () => {
    servesHostedCheckout(true)
    hoisted.openTopupPurchase
      .mockResolvedValueOnce({ purchaseId: 'tpp_1', offersEnrollment: false })
      .mockResolvedValueOnce(undefined)
    const user = await enroll()
    await screen.findByText(/uncheck auto top-up to buy credits only/)
    await user.click(
      screen.getByRole('checkbox', { name: /Turn on auto top-up/ }),
    )
    await user.click(continueButton())
    expect(
      await screen.findByText('Nothing was charged. Try again.'),
    ).toBeVisible()
    expect(hoisted.createHostedCheckout).not.toHaveBeenCalled()
    expect(hoisted.billingWebTopupUrl).not.toHaveBeenCalled()
  })

  it('opens a purchase if tax became required after the quote', async () => {
    hoisted.createHostedCheckout.mockRejectedValueOnce(
      new WorkspaceApiError(
        'confirm terms',
        409,
        'TOPUP_ENROLLMENT_PURCHASE_REQUIRED',
      ),
    )
    await enroll()
    await waitFor(() =>
      expect(hoisted.cloudTabNavigate).toHaveBeenCalledWith(TOPUP_PAGE),
    )
    expect(hoisted.createHostedCheckout).toHaveBeenCalledOnce()
    expect(hoisted.openTopupPurchase).toHaveBeenCalledOnce()
  })

  it.for<{
    name: string
    on: boolean
    page: string | undefined
    opens: string
    noPurchase?: boolean
    unconfigured?: boolean
  }>([
    {
      name: 'unified_billing_settings on',
      on: true,
      page: TOPUP_PAGE,
      opens: TOPUP_PAGE,
    },
    {
      name: 'unified_billing_settings off',
      on: false,
      page: TOPUP_PAGE,
      opens: CHECKOUT_URL,
    },
    {
      name: 'unified_billing_settings on but no billing-web entry to build',
      on: true,
      page: undefined,
      opens: CHECKOUT_URL,
    },
    {
      name: 'unified_billing_settings on but Cloud opened no purchase',
      on: true,
      page: TOPUP_PAGE,
      opens: CHECKOUT_URL,
      noPurchase: true,
    },
    {
      name: 'unified_billing_settings on but the quote names no payment configuration',
      on: true,
      page: TOPUP_PAGE,
      opens: CHECKOUT_URL,
      unconfigured: true,
    },
  ])(
    'Continue opens $opens with $name',
    async ({ on, page, opens, noPurchase, unconfigured }) => {
      vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled = on
      hoisted.billingWebTopupUrl.mockReturnValue(page)
      servesHostedCheckout(false, !unconfigured)
      if (noPurchase) hoisted.openTopupPurchase.mockResolvedValue(undefined)
      const { user } = renderDialog({ atCheckout: false })

      await user.click(continueButton())

      await waitFor(() =>
        expect(hoisted.cloudTabNavigate).toHaveBeenCalledWith(opens),
      )
      expect(hoisted.createHostedCheckout).toHaveBeenCalledTimes(
        opens === CHECKOUT_URL ? 1 : 0,
      )
      if (unconfigured) expect(hoisted.openTopupPurchase).not.toHaveBeenCalled()
    },
  )

  it('carries the ticked auto top-up to billing-web and watches the balance for the payment', async () => {
    vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled = true
    const { user } = renderDialog({ atCheckout: true })

    await user.click(
      await screen.findByRole('checkbox', { name: /Turn on auto top-up/ }),
    )
    await user.click(continueButton())

    await waitFor(() =>
      expect(hoisted.cloudTabNavigate).toHaveBeenCalledWith(TOPUP_PAGE),
    )
    const ticked = {
      threshold_credits: 1000,
      target_credits: 11_550,
      monthly_budget_cents: null,
    }
    expect(hoisted.openTopupPurchase).toHaveBeenCalledExactlyOnceWith(
      5000,
      expect.any(AbortSignal),
      ticked,
    )
    expect(hoisted.billingWebTopupUrl.mock.calls[0]).toEqual([
      5000,
      ticked,
      undefined,
      'tpp_1',
    ])
    expect(hoisted.createHostedCheckout).not.toHaveBeenCalled()
    await waitFor(() => expect(hoisted.balanceIncreased).toBeDefined())
    await hoisted.balanceIncreased!()
    expect(billingApi.getTopupCheckout).not.toHaveBeenCalled()
    expect(
      await screen.findByText('Open Billing to check that auto top-up is on.'),
    ).toBeVisible()
    expect(
      screen.queryByRole('heading', { name: 'Auto top-up is on' }),
    ).toBeNull()
  })

  it('reads the balance before opening billing-web, so a payment made there counts against the balance from before it', async () => {
    vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled = true
    const { user } = renderDialog({ atCheckout: false })

    await user.click(continueButton())

    await waitFor(() =>
      expect(hoisted.cloudTabNavigate).toHaveBeenCalledWith(TOPUP_PAGE),
    )
    const [balanceRead] = vi.mocked(useBillingContext().fetchBalance).mock
      .invocationCallOrder
    expect(balanceRead).toBeLessThan(
      hoisted.cloudTabNavigate.mock.invocationCallOrder[0],
    )
  })

  it('discards a stale open receipt when payment lands during Reopen', async () => {
    vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled = true
    servesHostedCheckout(false)
    const user = await enroll()
    let release!: () => void
    hoisted.readTopupPurchaseReceipt
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = () => resolve({ status: 'open' })
          }),
      )
      .mockResolvedValueOnce({
        status: 'paid',
        autoTopUpActivation: 'failed',
        autoTopUpActivationReason: 'consent_changed',
      })
    await user.click(
      await screen.findByRole('button', { name: 'Reopen checkout' }),
    )
    await waitFor(() =>
      expect(hoisted.readTopupPurchaseReceipt).toHaveBeenCalledOnce(),
    )
    await hoisted.balanceIncreased!()
    expect(await screen.findByText(/changed during checkout/i)).toBeVisible()
    release()
    await waitFor(() => expect(openedTabs[1].close).toHaveBeenCalledOnce())
    expect(hoisted.openTopupPurchase).toHaveBeenCalledOnce()
    expect(hoisted.cloudTabNavigate).toHaveBeenCalledOnce()
    expect(hoisted.createHostedCheckout).not.toHaveBeenCalled()
  })

  it.for(['paid', 'processing', undefined] as const)(
    'keeps the original Billing Web purchase on Reopen when its status is %s',
    async (status) => {
      vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled = true
      const { user } = renderDialog({ atCheckout: false })
      await user.click(continueButton())
      await waitFor(() => expect(hoisted.balanceIncreased).toBeDefined())
      hoisted.readTopupPurchaseReceipt.mockResolvedValueOnce(
        status ? { status } : undefined,
      )
      await user.click(
        await screen.findByRole('button', { name: 'Reopen checkout' }),
      )
      await waitFor(() =>
        expect(hoisted.cloudTabNavigate).toHaveBeenCalledTimes(2),
      )
      expect(hoisted.openTopupPurchase).toHaveBeenCalledOnce()
      await hoisted.balanceIncreased!()
      expect(hoisted.readTopupPurchaseReceipt).toHaveBeenLastCalledWith(
        'tpp_1',
        expect.any(AbortSignal),
      )
    },
  )

  it.for([
    { name: 'billing-web', on: true },
    { name: 'hosted checkout', on: false },
  ])('Reopen on $name replaces an open unpaid checkout', async ({ on }) => {
    if (on)
      hoisted.readTopupPurchaseReceipt.mockResolvedValueOnce({ status: 'open' })
    vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled = on
    const { user } = renderDialog({ atCheckout: false })

    await user.click(continueButton())
    await waitFor(() => expect(hoisted.cloudTabNavigate).toHaveBeenCalled())
    await user.click(
      await screen.findByRole('button', { name: 'Reopen checkout' }),
    )

    await waitFor(() => expect(openedTabs).toHaveLength(2))
    await waitFor(() =>
      expect(hoisted.cloudTabNavigate).toHaveBeenCalledTimes(2),
    )
    if (on)
      expect(
        hoisted.billingWebTopupUrl.mock.calls.map(([, , , id]) => id),
      ).toEqual(['tpp_1', 'tpp_2'])
    else expect(hoisted.createHostedCheckout).toHaveBeenCalledTimes(2)
  })

  it('forgets the expired purchase when Reopen switches to hosted checkout', async () => {
    vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled = true
    const { user } = renderDialog({ atCheckout: false })
    await user.click(continueButton())
    await waitFor(() =>
      expect(hoisted.cloudTabNavigate).toHaveBeenCalledWith(TOPUP_PAGE),
    )
    expect(hoisted.canVerifyReceipt?.()).toBe(true)
    hoisted.readTopupPurchaseReceipt
      .mockResolvedValueOnce({ status: 'expired' })
      .mockResolvedValue(undefined)
    vi.mocked(window.open).mockReturnValueOnce(null)
    await user.click(
      await screen.findByRole('button', { name: 'Reopen checkout' }),
    )
    const link = await screen.findByTestId('add-credits-open-checkout')
    expect(link).toHaveAttribute('href', CHECKOUT_URL)
    link.addEventListener('click', (event) => event.preventDefault())
    await user.click(link)
    await user.click(
      await screen.findByRole('button', { name: 'Reopen checkout' }),
    )
    await waitFor(() =>
      expect(hoisted.cloudTabNavigate).toHaveBeenCalledTimes(2),
    )
    expect(hoisted.cloudTabNavigate).toHaveBeenLastCalledWith(CHECKOUT_URL)
    expect(hoisted.readTopupPurchaseReceipt).toHaveBeenCalledOnce()
    expect(hoisted.canVerifyReceipt?.()).toBe(false)
    expect(hoisted.createHostedCheckout).toHaveBeenCalledTimes(2)
  })

  it('recovers a blocked popup on the hosted checkout, so following its link and then Reopen leave no second billing-web page to pay on', async () => {
    vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled = true
    vi.mocked(window.open).mockReturnValueOnce(null)
    const { user } = renderDialog({ atCheckout: false })

    await user.click(continueButton())
    const link = await screen.findByTestId('add-credits-open-checkout')
    expect(link).toHaveAttribute('href', CHECKOUT_URL)
    link.addEventListener('click', (event) => event.preventDefault())
    await user.click(link)
    await user.click(
      await screen.findByRole('button', { name: 'Reopen checkout' }),
    )

    await waitFor(() =>
      expect(hoisted.cloudTabNavigate).toHaveBeenCalledWith(CHECKOUT_URL),
    )
    expect(hoisted.createHostedCheckout).toHaveBeenCalledTimes(2)
    expect(hoisted.cloudTabNavigate).not.toHaveBeenCalledWith(TOPUP_PAGE)
  })

  it('keeps the hosted checkout on Desktop, where the browser tab it opens cannot be found again', async () => {
    vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled = true
    vi.stubGlobal('__comfyDesktop2', {})
    const { user } = renderDialog({ atCheckout: false })

    await user.click(continueButton())

    await waitFor(() =>
      expect(window.open).toHaveBeenCalledWith(CHECKOUT_URL, '_blank'),
    )
    expect(hoisted.billingWebTopupUrl).not.toHaveBeenCalled()
  })
})

describe.for(['SDK', 'legacy'] as const)(
  'AddCreditsDialogContent replacing a quote on the %s client',
  (client) => {
    const BILLING_WEB_PAGE = 'https://billing.comfy.org/v1/top-up'
    const TWENTY = { usd: '20', cents: 2000 }
    const FIFTY = { usd: '50', cents: 5000 }

    interface ServedQuote {
      hosted: boolean
    }
    interface QuoteRequest {
      amountCents: number
      answer: (quote: ServedQuote) => Promise<void>
    }
    let requests: QuoteRequest[]

    function holdQuote<T>(
      amountCents: number,
      respond: (quote: ServedQuote) => T,
    ): Promise<T> {
      const { promise, resolve } = deferred<T>()
      requests.push({
        amountCents,
        async answer(quote) {
          resolve(respond(quote))
          await vi.advanceTimersByTimeAsync(0)
        },
      })
      return promise
    }

    function serveSdk() {
      const { sdk } = fakeBillingSdk()
      vi.mocked(createBillingSdk).mockReturnValue(sdk)
      vi.mocked(sdk.topup.quoteTopup).mockImplementation(({ amountCents }) =>
        holdQuote(amountCents, ({ hosted }) => ({
          status: 'ok',
          value: {
            amountCents,
            credits: 10_550,
            expiresAt: '2027-11-02T00:00:00Z',
            paymentMethodConfigurationId: 'pmc_topup',
            hostedCheckoutRequired: hosted,
          },
        })),
      )
      vi.mocked(sdk.topup.createHostedTopupCheckout).mockImplementation(
        async ({ autoTopUp }) =>
          autoTopUp
            ? {
                status: 'error',
                code: 'REQUEST_FAILED',
                httpStatus: 409,
                serverCode: serverCode('TOPUP_ENROLLMENT_PURCHASE_REQUIRED'),
              }
            : { status: 'ok', url: CHECKOUT_URL, sessionId: 'cs_1' },
      )
      vi.mocked(sdk.topup.createTopupPurchase).mockImplementation(
        async ({ amountCents }) => ({
          status: 'ok',
          value: {
            purchaseId: 'tpp_1',
            status: 'open',
            amountCents,
            expiresAt: '2027-11-02T00:00:00Z',
            autoTopUpConsentToken: 'consent',
          },
        }),
      )
      return {
        hostedCheckout: sdk.topup.createHostedTopupCheckout,
        purchase: sdk.topup.createTopupPurchase,
      }
    }

    function serveLegacy() {
      vi.mocked(billingApi.quoteTopup).mockImplementation((amountCents) =>
        holdQuote(amountCents, ({ hosted }) => ({
          amount_cents: amountCents,
          credits: 10_550,
          expires_at: '2027-11-02T00:00:00Z',
          payment_method_configuration_id: 'pmc_topup',
          hosted_checkout_required: hosted,
        })),
      )
      vi.mocked(billingApi.createTopupCheckout).mockImplementation(
        async (_amountCents, _returnUrl, _signal, autoTopUp) => {
          if (autoTopUp)
            throw new WorkspaceApiError(
              'confirm terms',
              409,
              'TOPUP_ENROLLMENT_PURCHASE_REQUIRED',
            )
          return { checkout_url: CHECKOUT_URL, session_id: 'cs_1' }
        },
      )
      vi.mocked(billingApi.createTopupPurchase).mockImplementation(
        async (amount_cents) => ({
          purchase_id: 'tpp_1',
          status: 'open',
          amount_cents,
          expires_at: '2027-11-02T00:00:00Z',
          auto_top_up_consent_token: 'consent',
        }),
      )
      return {
        hostedCheckout: billingApi.createTopupCheckout,
        purchase: billingApi.createTopupPurchase,
      }
    }

    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: false })
      stubFirebaseAuthHarness()
      requests = []
      hoisted.setupUrl.mockResolvedValue(null)
      hoisted.billingWebTopupUrl.mockReturnValue(BILLING_WEB_PAGE)
      const flags = vi.mocked(useFeatureFlags().flags)
      flags.unifiedBillingSettingsEnabled = true
      flags.billingSdkRailEnabled = client === 'SDK'
      vi.mocked(useTopupOperation).mockReset()
    })

    async function openDialog({ atCheckout = false } = {}) {
      const served = client === 'SDK' ? serveSdk() : serveLegacy()
      vi.mocked(useTelemetry()!.trackBillingEvent).mockClear()
      renderDialog({ atCheckout })
      await vi.advanceTimersByTimeAsync(0)
      const user = userEvent.setup({
        advanceTimers: vi.advanceTimersByTimeAsync,
      })
      if (atCheckout)
        await user.click(
          screen.getByRole('checkbox', { name: /Turn on auto top-up/ }),
        )
      return { user, ...served }
    }

    async function enterAmount(user: UserEvent, usd: string) {
      const input = screen.getByRole('textbox', { name: 'Or enter an amount' })
      await user.clear(input)
      await user.click(input)
      await user.paste(usd)
      await vi.advanceTimersByTimeAsync(0)
    }

    function startedEvents() {
      return vi
        .mocked(useTelemetry()!.trackBillingEvent)
        .mock.calls.map(([event]) => event)
        .filter((event) => event.stage === 'started')
    }

    function startedFor(amountCents: number, hosted: boolean | undefined) {
      return [
        expect.objectContaining({
          amount_cents: amountCents,
          hosted_checkout_required: hosted,
        }),
      ]
    }

    async function continueTo(user: UserEvent, page: string) {
      await user.click(continueButton())
      await vi.advanceTimersByTimeAsync(0)
      expect(hoisted.cloudTabNavigate).toHaveBeenCalledExactlyOnceWith(page)
    }

    async function returnToQuotedAmount(
      user: UserEvent,
      quoted: typeof TWENTY,
      between: typeof TWENTY,
    ) {
      await enterAmount(user, between.usd)
      await enterAmount(user, quoted.usd)
      await requests.at(-1)!.answer({ hosted: true })
      await enterAmount(user, between.usd)
      await enterAmount(user, quoted.usd)
      expect(requests.slice(-3).map((r) => r.amountCents)).toEqual([
        quoted.cents,
        between.cents,
        quoted.cents,
      ])
    }

    it.for([
      { path: '20, 50, 20', quoted: TWENTY, between: FIFTY },
      { path: '50, 20, 50', quoted: FIFTY, between: TWENTY },
    ])(
      'uses the unavailable-quote checkout when the amount goes $path and the last quote times out',
      async ({ quoted, between }) => {
        const { user, hostedCheckout, purchase } = await openDialog()
        await returnToQuotedAmount(user, quoted, between)

        await vi.advanceTimersByTimeAsync(9_999)
        expect(continueButton()).toBeDisabled()
        await user.click(continueButton())
        expect(startedEvents()).toEqual([])
        await vi.advanceTimersByTimeAsync(1)
        expect(continueButton()).toBeEnabled()

        await user.click(continueButton())
        await vi.advanceTimersByTimeAsync(0)
        expect
          .soft(startedEvents())
          .toEqual(startedFor(quoted.cents, undefined))
        expect.soft(purchase).not.toHaveBeenCalled()
        expect.soft(hostedCheckout).toHaveBeenCalledOnce()
        expect(hoisted.cloudTabNavigate).toHaveBeenCalledExactlyOnceWith(
          CHECKOUT_URL,
        )
      },
    )

    it('ignores answers from superseded and timed-out quote requests', async () => {
      const { user, purchase } = await openDialog()
      await returnToQuotedAmount(user, TWENTY, FIFTY)
      const [superseded, timedOut] = requests.slice(-2)
      await superseded.answer({ hosted: true })
      expect(continueButton()).toBeDisabled()
      await vi.advanceTimersByTimeAsync(10_000)
      await timedOut.answer({ hosted: true })

      await continueTo(user, CHECKOUT_URL)

      expect(startedEvents()).toEqual(startedFor(TWENTY.cents, undefined))
      expect(purchase).not.toHaveBeenCalled()
    })

    it('drops a quote pending across a workspace switch and uses the new workspace quote', async () => {
      const { user } = await openDialog()
      const [previousWorkspace] = requests
      const release = switchWorkspaceInThisTab()
      try {
        await vi.advanceTimersByTimeAsync(0)
        await previousWorkspace.answer({ hosted: true })
        expect(continueButton()).toBeDisabled()
        await requests.at(-1)!.answer({ hosted: false })

        await continueTo(user, BILLING_WEB_PAGE)

        expect(startedEvents()).toEqual(startedFor(FIFTY.cents, false))
      } finally {
        await release()
      }
    })

    it('opens a purchase after a timeout when auto top-up needs its terms confirmed', async () => {
      const { user, hostedCheckout, purchase } = await openDialog({
        atCheckout: true,
      })
      await returnToQuotedAmount(user, TWENTY, FIFTY)
      await vi.advanceTimersByTimeAsync(10_000)

      await continueTo(user, BILLING_WEB_PAGE)

      expect.soft(startedEvents()).toEqual(startedFor(TWENTY.cents, undefined))
      expect(hostedCheckout).toHaveBeenCalledOnce()
      expect(purchase).toHaveBeenCalledOnce()
    })

    it.for([
      { hosted: true, checkouts: 0 },
      { hosted: false, checkouts: 1 },
    ])(
      'routes and reports auto top-up by the replacement quote when hosted checkout becomes $hosted',
      async ({ hosted, checkouts }) => {
        const { user, hostedCheckout } = await openDialog({ atCheckout: true })
        vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled = false
        await requests[0].answer({ hosted: !hosted })
        await enterAmount(user, TWENTY.usd)
        await enterAmount(user, FIFTY.usd)
        await requests.at(-1)!.answer({ hosted })

        await continueTo(user, BILLING_WEB_PAGE)

        expect(startedEvents()).toEqual(startedFor(FIFTY.cents, hosted))
        expect(hostedCheckout).toHaveBeenCalledTimes(checkouts)
      },
    )
  },
)

describe('AddCreditsDialogContent top-up telemetry', () => {
  beforeEach(() => {
    stubFirebaseAuthHarness()
    hoisted.balanceIncreased = undefined
    hoisted.setupUrl.mockResolvedValue(null)
    vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled = false
    Object.assign(useAuthStore(), { userId: 'user-1' })
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'workspace-1' })
    clearCheckoutJourney()
    vi.mocked(useTelemetry()!.trackBillingEvent).mockClear()
    vi.mocked(useTelemetry()!.trackCheckoutJourneyEvent).mockClear()
  })

  function trackedBillingEvents() {
    return vi
      .mocked(useTelemetry()!.trackBillingEvent)
      .mock.calls.map(([event]) => `${event.operation}.${event.stage}`)
  }

  function trackedJourneyPhases() {
    return vi
      .mocked(useTelemetry()!.trackCheckoutJourneyEvent)
      .mock.calls.map(([event]) => event.phase)
  }

  it('reports the top-up started and submitted, and leaves its success to the server-confirmed completion that outlives the dialog', async () => {
    hoisted.createHostedCheckout.mockResolvedValue({
      url: CHECKOUT_URL,
      sessionId: 'cs_1',
    })
    const { user, unmount } = renderDialog({ atCheckout: false })

    await user.click(continueButton())
    await waitFor(() => expect(hoisted.balanceIncreased).toBeDefined())

    expect(useTelemetry()!.trackBillingEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: 'topup',
        stage: 'started',
        amount_cents: 5000,
      }),
    )

    await hoisted.balanceIncreased!()
    unmount()

    expect(trackedBillingEvents()).toEqual(['topup.intent', 'topup.started'])
    expect(trackedJourneyPhases()).toEqual(['entered', 'submitted'])
  })

  it.for<{ shown: AddCreditsPlanLine | undefined; reported: string }>([
    { shown: 'no_plan', reported: 'no_plan' },
    { shown: undefined, reported: 'none' },
  ])(
    'reports plan line $reported on the top-up started',
    async ({ shown, reported }) => {
      hoisted.planLine = shown
      onTestFinished(() => {
        hoisted.planLine = undefined
      })
      hoisted.createHostedCheckout.mockResolvedValue({
        url: CHECKOUT_URL,
        sessionId: 'cs_1',
      })
      const { user } = renderDialog({ atCheckout: false })

      await user.click(continueButton())

      await waitFor(() =>
        expect(useTelemetry()!.trackBillingEvent).toHaveBeenCalledWith(
          expect.objectContaining({ stage: 'started', plan_line: reported }),
        ),
      )
    },
  )

  it.for([true, false, undefined])(
    'reports the served hosted checkout fact %s on each top-up started, including Reopen',
    async (served) => {
      servesHostedCheckout(served)
      hoisted.createHostedCheckout.mockResolvedValue({
        url: CHECKOUT_URL,
        sessionId: 'cs_1',
      })
      const { user } = renderDialog({ atCheckout: false })
      await screen.findByText('10,550 credits')

      await user.click(continueButton())
      await user.click(
        await screen.findByRole('button', { name: /Reopen checkout/ }),
      )

      const started = vi
        .mocked(useTelemetry()!.trackBillingEvent)
        .mock.calls.map(([event]) => event)
        .filter((event) => event.stage === 'started')
      expect(started).toHaveLength(2)
      for (const event of started)
        expect(event).toMatchObject({ hosted_checkout_required: served })
    },
  )

  it('reports no hosted checkout fact once the quote for the workspace this tab switched to fails', async () => {
    servesHostedCheckout(true)
    hoisted.createHostedCheckout.mockResolvedValue({
      url: CHECKOUT_URL,
      sessionId: 'cs_1',
    })
    const { user } = renderDialog({ atCheckout: false })
    await screen.findByText('10,550 credits')

    hoisted.quoteTopup.mockResolvedValue(null)
    const releaseSwitch = switchWorkspaceInThisTab()
    try {
      await screen.findByText('— credits')
      await user.click(continueButton())

      const started = vi
        .mocked(useTelemetry()!.trackBillingEvent)
        .mock.calls.map(([event]) => event)
        .filter((event) => event.stage === 'started')
      expect(started).toHaveLength(1)
      const [event] = started
      expect(
        'hosted_checkout_required' in event
          ? event.hosted_checkout_required
          : undefined,
      ).toBeUndefined()
    } finally {
      await releaseSwitch()
    }
  })

  it('offers no Choose a plan when the server denies opening Plans', async () => {
    hoisted.planLine = 'ended'
    onTestFinished(() => {
      hoisted.planLine = undefined
    })
    renderDialog({ atCheckout: false, inGlobalDialog: true })

    expect(
      await screen.findByTestId('add-credits-plan-line'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Choose a plan' })).toBeNull()
  })

  it('closes Add credits and opens the plans from Choose a plan', async () => {
    hoisted.planLine = 'no_plan'
    useBillingCapabilities().canOpenPlans = canOpenPlansFact(true)
    onTestFinished(() => {
      hoisted.planLine = undefined
    })
    const { user } = renderDialog({ atCheckout: false, inGlobalDialog: true })

    await user.click(
      await screen.findByRole('button', { name: 'Choose a plan' }),
    )

    await waitFor(() =>
      expect(hoisted.showSubscription).toHaveBeenCalledWith({
        reason: 'upgrade_to_add_credits',
      }),
    )
    expect(useDialogStore().isDialogOpen('top-up-credits')).toBe(false)
    expect(hoisted.reopenTopUp).not.toHaveBeenCalled()
  })

  it('shows an error and reopens Add credits when the plans dialog cannot open', async () => {
    hoisted.planLine = 'no_plan'
    useBillingCapabilities().canOpenPlans = canOpenPlansFact(true)
    hoisted.showSubscription.mockResolvedValueOnce(false)
    onTestFinished(() => {
      hoisted.planLine = undefined
    })
    const { user } = renderDialog({ atCheckout: false, inGlobalDialog: true })

    await user.click(
      await screen.findByRole('button', { name: 'Choose a plan' }),
    )

    await waitFor(() =>
      expect(hoisted.reopenTopUp).toHaveBeenCalledWith({
        isInsufficientCredits: false,
        source: undefined,
      }),
    )
    expect(useToast().toasts).toContainEqual(
      expect.objectContaining({ title: 'Couldn’t open plans. Try again.' }),
    )
  })

  it('does not count closing the dialog on the opened checkout as abandoning it', async () => {
    hoisted.createHostedCheckout.mockResolvedValue({
      url: CHECKOUT_URL,
      sessionId: 'cs_1',
    })
    const { user, unmount } = renderDialog({ atCheckout: false })

    await user.click(continueButton())
    await waitFor(() => expect(hoisted.balanceIncreased).toBeDefined())
    unmount()

    expect(trackedJourneyPhases()).toEqual(['entered', 'submitted'])
  })

  it('counts closing the dialog as abandoning when the popup was blocked and the checkout link was never followed', async () => {
    vi.mocked(window.open).mockReturnValue(null)
    hoisted.createHostedCheckout.mockResolvedValue({
      url: CHECKOUT_URL,
      sessionId: 'cs_1',
    })
    const { user, unmount } = renderDialog({ atCheckout: false })

    await user.click(continueButton())
    await screen.findByTestId('add-credits-open-checkout')
    unmount()

    expect(trackedJourneyPhases()).toEqual([
      'entered',
      'submitted',
      'abandoned',
    ])
  })

  it('does not count closing the dialog as abandoning once the blocked checkout link was followed', async () => {
    vi.mocked(window.open).mockReturnValue(null)
    hoisted.createHostedCheckout.mockResolvedValue({
      url: CHECKOUT_URL,
      sessionId: 'cs_1',
    })
    const { user, unmount } = renderDialog({ atCheckout: false })

    await user.click(continueButton())
    const link = await screen.findByTestId('add-credits-open-checkout')
    link.addEventListener('click', (event) => event.preventDefault())
    await user.click(link)
    unmount()

    expect(trackedJourneyPhases()).toEqual(['entered', 'submitted'])
  })

  it('keeps an opened checkout handed off when a later reopen from the dialog fails', async () => {
    hoisted.createHostedCheckout.mockResolvedValueOnce({
      url: CHECKOUT_URL,
      sessionId: 'cs_1',
    })
    const { user, unmount } = renderDialog({ atCheckout: false })

    await user.click(continueButton())
    await waitFor(() => expect(hoisted.balanceIncreased).toBeDefined())
    hoisted.createHostedCheckout.mockRejectedValueOnce(new Error('offline'))
    await user.click(screen.getByTestId('add-credits-reopen'))
    await waitFor(() =>
      expect(trackedBillingEvents()).toContain('topup.failed'),
    )
    unmount()

    expect(trackedJourneyPhases()).toEqual(['entered', 'submitted'])
  })

  it('leaves a journey another checkout took over untouched', async () => {
    hoisted.createHostedCheckout.mockResolvedValue({
      url: CHECKOUT_URL,
      sessionId: 'cs_1',
    })
    const { user, unmount } = renderDialog({ atCheckout: false })
    clearCheckoutJourney()
    resolveCheckoutJourney({
      actorUid: 'user-1',
      workspaceId: 'workspace-1',
      entryFlow: 'initial_subscription',
      entrySource: 'pricing',
      assignment: { status: 'unavailable' },
    })

    await user.click(continueButton())
    await waitFor(() => expect(hoisted.balanceIncreased).toBeDefined())
    unmount()

    expect(trackedJourneyPhases()).toEqual(['entered'])
  })

  it('reports the top-up failed when its checkout cannot open', async () => {
    hoisted.createHostedCheckout.mockRejectedValue(new Error('offline'))
    const { user } = renderDialog({ atCheckout: false })

    await user.click(continueButton())

    await waitFor(() =>
      expect(trackedBillingEvents()).toEqual([
        'topup.intent',
        'topup.started',
        'topup.failed',
      ]),
    )
    expect(hoisted.balanceIncreased).toBeUndefined()
  })
})

describe('AddCreditsDialogContent when tax is added at checkout', () => {
  beforeEach(() => {
    stubFirebaseAuthHarness()
    hoisted.setupUrl.mockResolvedValue(null)
  })

  it.for([
    { served: true, footer: '$50.00 plus tax at checkout' },
    { served: false, footer: '$50.00, paid at checkout' },
    { served: undefined, footer: '$50.00, paid at checkout' },
  ])(
    'reads "$footer" for a served hosted checkout fact of $served',
    async ({ served, footer }) => {
      servesHostedCheckout(served)
      renderDialog({ atCheckout: false })

      expect(await screen.findByText('10,550 credits')).toBeVisible()
      expect(screen.getByText(footer)).toBeVisible()
    },
  )
})

describe('AddCreditsDialogContent above the served maximum', () => {
  beforeEach(() => {
    stubFirebaseAuthHarness()
    hoisted.setupUrl.mockResolvedValue(null)
  })

  it.for([
    { maxTopupCents: 2000, opening: '20' },
    { maxTopupCents: 500, opening: '5' },
  ])(
    'opens at the served $opening maximum and disables the presets above it',
    ({ maxTopupCents, opening }) => {
      const balance: BalanceInfo = {
        amountMicros: 10_000,
        currency: 'usd',
        effectiveBalanceMicros: 10_000,
        effectiveBalanceAuthoritative: true,
        suggestedTopupAmountCents: null,
        maxTopupCents,
        maxTopupCredits: usdToCredits(maxTopupCents / 100),
      }
      Object.assign(mockBillingContext(), { balance: computed(() => balance) })
      renderDialog({ atCheckout: false })

      expect(screen.getByLabelText('Or enter an amount')).toHaveValue(opening)
      expect(screen.getByRole('radio', { name: '$25' })).toBeDisabled()
      expect(screen.getByRole('radio', { name: '$50' })).toBeDisabled()
      expect(screen.getByRole('radio', { name: '$100' })).toBeDisabled()
    },
  )

  it.for([
    {
      name: 'the server',
      error: new WorkspaceApiError(
        "Amount is above this workspace's top-up limit.",
        400,
        'INVALID_AMOUNT',
        'api_rejected',
        undefined,
        undefined,
        { reason: 'above_max' },
      ),
    },
    {
      name: 'the served-max check',
      error: new WorkspaceApiError(
        'Unknown error',
        undefined,
        'INVALID_AMOUNT',
        'validation',
        undefined,
        undefined,
        { reason: 'above_max' },
      ),
    },
  ])(
    'explains a checkout $name refuses above the workspace top-up limit',
    async ({ error }) => {
      hoisted.createHostedCheckout.mockRejectedValue(error)
      const { user } = renderDialog({ atCheckout: false })

      await user.click(continueButton())

      const notice = await screen.findByTestId('add-credits-notice')
      expect(notice).toHaveTextContent(
        "This amount is above your workspace's top-up limit.",
      )
      expect(notice).toHaveTextContent(
        'Nothing has been charged. Choose a smaller amount, or contact support to raise your limit.',
      )
    },
  )
})
