import { BILLING_CLIENT_KEY } from '@comfyorg/account-ui/billing'
import type { BillingSource } from '@comfyorg/billing-contract'
import { render, screen } from '@testing-library/vue'
import { createMemoryHistory } from 'vue-router'
import type { Router } from 'vue-router'

import App from '@/App.vue'
import { safeReturnTo } from '@/auth/returnTo'
import { recordBillingEntry, useBillingEntry } from '@/entry/billingEntry'
import type { HandoffState } from '@/handoff/handoffTab'
import { handoffTab } from '@/handoff/handoffTab'
import { createBillingI18n } from '@/i18n'
import { createBillingRouter, TOPUP_RETURN_PATH } from '@/router'
import type { BillingWebSessionPhase } from '@/session/sessionPhase'
import { createFakeBillingClient } from '@/test/fakeBillingClient'

const ENTRY_QUERY = 'product=comfyui&return_to=comfyui_workspace'

beforeEach(() => {
  recordBillingEntry(undefined)
})

function routerAt(phase: BillingWebSessionPhase) {
  return createBillingRouter(createMemoryHistory(), () => phase)
}

async function arriveAt(
  path: string,
  router: Router = routerAt('authenticated'),
): Promise<Router> {
  await router.push(path)
  await router.isReady()
  const { client } = createFakeBillingClient()
  render(App, {
    global: {
      plugins: [createBillingI18n(), router],
      provide: { [BILLING_CLIENT_KEY]: client },
    },
  })
  return router
}

describe('entry workspace binding', () => {
  it('binds the workspace an entry link names', async () => {
    const onEntryWorkspace = vi.fn()
    const router = createBillingRouter(
      createMemoryHistory(),
      () => 'authenticated',
      onEntryWorkspace,
    )

    await router.push(`/v1/subscription?${ENTRY_QUERY}&workspace=ws-team`)

    expect(onEntryWorkspace).toHaveBeenCalledExactlyOnceWith('ws-team')
  })

  it('does not bind when the link names no workspace', async () => {
    const onEntryWorkspace = vi.fn()
    const router = createBillingRouter(
      createMemoryHistory(),
      () => 'authenticated',
      onEntryWorkspace,
    )

    await router.push(`/v1/subscription?${ENTRY_QUERY}`)

    expect(onEntryWorkspace).not.toHaveBeenCalled()
  })

  it('does not bind on a link the contract rejects', async () => {
    const onEntryWorkspace = vi.fn()
    const router = createBillingRouter(
      createMemoryHistory(),
      () => 'authenticated',
      onEntryWorkspace,
    )

    await router.push(`/v1/subscription?${ENTRY_QUERY}&workspace=ws/1`)

    expect(onEntryWorkspace).not.toHaveBeenCalled()
  })
})

describe('plan selection, which the host app owns', () => {
  function hostBoundRouter(phase: BillingWebSessionPhase = 'signed-out') {
    const onEntryWorkspace = vi.fn()
    const leave = vi.fn()
    const router = createBillingRouter(
      createMemoryHistory(),
      () => phase,
      onEntryWorkspace,
      leave,
    )
    return { router, onEntryWorkspace, leave }
  }

  it.for([
    [
      `/v1/pricing?${ENTRY_QUERY}&workspace=ws-team`,
      'https://testcloud.comfy.org/?workspace=ws-team',
    ],
    [
      `/v1/checkout?${ENTRY_QUERY}&workspace=ws-team`,
      'https://testplatform.comfy.org/settings/billing/plans?workspace=ws-team',
    ],
    [
      '/v1/pricing?product=platform&return_to=platform_account',
      'https://testplatform.comfy.org/',
    ],
  ])(
    'sends %s to %s without rebinding the tab',
    async ([path, destination]) => {
      const { router, onEntryWorkspace, leave } = hostBoundRouter()

      await router.push(path)

      expect(leave).toHaveBeenCalledExactlyOnceWith(destination)
      expect(onEntryWorkspace).not.toHaveBeenCalled()
      expect(router.currentRoute.value.path).not.toBe('/sign-in')
    },
  )

  it('keeps a checkout that names a plan', async () => {
    const { router, leave } = hostBoundRouter('authenticated')

    await router.push(`/v1/checkout?${ENTRY_QUERY}&plan=creator_monthly`)

    expect(leave).not.toHaveBeenCalled()
    expect(router.currentRoute.value.path).toBe('/v1/checkout')
  })
})

describe('the billing route guard', () => {
  it.for(['pending', 'signed-out', 'minting', 'error'] as const)(
    'sends a %s visitor to sign-in with the path to come back to',
    async (phase) => {
      const router = routerAt(phase)

      await router.push('/')

      expect(router.currentRoute.value.path).toBe('/sign-in')
      expect(router.currentRoute.value.query.returnTo).toBe('/')
    },
  )

  it('lets an authenticated visitor onto the billing route', async () => {
    const router = routerAt('authenticated')

    await router.push('/')

    expect(router.currentRoute.value.path).toBe('/')
  })

  it('keeps the sign-in page reachable while signed out', async () => {
    const router = routerAt('signed-out')

    await router.push('/sign-in')

    expect(router.currentRoute.value.path).toBe('/sign-in')
  })

  it('brings a signed-out visitor back to the surface the link named', async () => {
    const router = routerAt('signed-out')

    await router.push(`/v1/subscription?${ENTRY_QUERY}`)

    expect(router.currentRoute.value.path).toBe('/sign-in')
    expect(router.currentRoute.value.query.returnTo).toBe(
      `/v1/subscription?${ENTRY_QUERY}`,
    )
  })

  it('keeps the entry error of a link it turns away', async () => {
    const router = routerAt('signed-out')

    await router.push(`/v1/refunds?${ENTRY_QUERY}`)

    expect(router.currentRoute.value.path).toBe('/sign-in')
    expect(useBillingEntry().error.value).toBe('UNKNOWN_INTENT')
  })
})

describe('the top-up return page', () => {
  it.for(['pending', 'signed-out', 'minting', 'error'] as const)(
    'opens for a %s visitor without asking for a session',
    async (phase) => {
      const readPhase = vi.fn(() => phase)
      const router = createBillingRouter(createMemoryHistory(), readPhase)

      await router.push(TOPUP_RETURN_PATH)

      expect(router.currentRoute.value.fullPath).toBe(TOPUP_RETURN_PATH)
      expect(readPhase).not.toHaveBeenCalled()
    },
  )

  it('reads the same whether the payment went through or was canceled', async () => {
    await arriveAt(TOPUP_RETURN_PATH, routerAt('signed-out'))

    expect(
      await screen.findByRole('heading', { name: 'Return to ComfyUI' }),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        'Your balance updates in the app once the payment is confirmed. If you canceled, nothing was charged.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('You can close this tab now.')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('is not replaced by the error of a link read earlier in the tab', async () => {
    const router = await arriveAt(`/v1/refunds?${ENTRY_QUERY}`)

    await router.push(TOPUP_RETURN_PATH)

    expect(
      await screen.findByRole('heading', { name: 'Return to ComfyUI' }),
    ).toBeInTheDocument()
    expect(useBillingEntry().error.value).toBeUndefined()
  })
})

describe("a checkout's return_to, which is optional", () => {
  it.for([
    {
      name: 'none at all',
      path: '/v1/checkout?product=comfyui&plan=creator_monthly',
    },
    {
      name: 'one outside the registry',
      path: '/v1/checkout?product=comfyui&return_to=https://evil.test&plan=creator_monthly',
    },
  ])(
    'checks out a link with $name and returns to Platform Billing',
    async ({ path }) => {
      const leave = vi.fn()
      const router = createBillingRouter(
        createMemoryHistory(),
        () => 'authenticated',
        vi.fn(),
        leave,
      )

      await router.push(path)

      expect(router.currentRoute.value.path).toBe('/v1/checkout')
      expect(useBillingEntry().error.value).toBeUndefined()
      expect(useBillingEntry().entry.value).toMatchObject({
        intent: 'checkout',
        plan: 'creator_monthly',
        returnTo: 'platform_billing',
      })
      expect(leave).not.toHaveBeenCalled()
    },
  )

  it('keeps a return_to this family can follow', async () => {
    await routerAt('authenticated').push(
      `/v1/checkout?${ENTRY_QUERY}&plan=creator_monthly`,
    )

    expect(useBillingEntry().entry.value?.returnTo).toBe('comfyui_workspace')
  })
})

describe('the return destination', () => {
  it.for([
    ['/', '/'],
    ['/checkout?plan=creator', '/checkout?plan=creator'],
    ['https://evil.example/steal', '/'],
    ['//evil.example/steal', '/'],
    ['/\\evil.example', '/'],
    ['javascript:alert(1)', '/'],
    ['', '/'],
  ] as const)('resolves %s to %s', ([raw, expected]) => {
    expect(safeReturnTo(raw)).toBe(expected)
  })

  it('ignores a repeated query parameter that is not a single path', () => {
    expect(safeReturnTo(['https://evil.example', '/'])).toBe('/')
  })
})

describe('hosted billing entry routing', () => {
  it.for([
    { intent: 'subscription', surface: 'Your subscription' },
    { intent: 'payment-methods', surface: 'Payment methods' },
    { intent: 'invoices', surface: 'Invoices' },
    { intent: 'result', surface: 'Billing result' },
  ])('opens $intent on the $surface surface', async ({ intent, surface }) => {
    await arriveAt(`/v1/${intent}?${ENTRY_QUERY}`)

    expect(
      await screen.findByRole('heading', { name: surface }),
    ).toBeInTheDocument()
  })

  it('publishes the request the product made', async () => {
    await arriveAt(`/v1/subscription?${ENTRY_QUERY}&plan=creator_monthly`)

    expect(useBillingEntry().entry.value).toEqual({
      version: 'v1',
      intent: 'subscription',
      product: 'comfyui',
      returnTo: 'comfyui_workspace',
      plan: 'creator_monthly',
    })
  })

  it('publishes the source and journey the product handed over', async () => {
    await arriveAt(
      `/v1/subscription?${ENTRY_QUERY}&source=agent_paywall&correlation_id=journey-1`,
    )

    const { entry } = useBillingEntry()
    expect(entry.value).toEqual({
      version: 'v1',
      intent: 'subscription',
      product: 'comfyui',
      returnTo: 'comfyui_workspace',
      source: 'agent_paywall',
      correlationId: 'journey-1',
    })
    expectTypeOf(entry.value?.source).toEqualTypeOf<BillingSource | undefined>()
    expectTypeOf(entry.value?.correlationId).toEqualTypeOf<string | undefined>()
  })

  it('publishes a link whose source is outside the shared list without one', async () => {
    await arriveAt(
      `/v1/subscription?${ENTRY_QUERY}&source=https%3A%2F%2Fevil.test&correlation_id=journey-1`,
    )

    expect(useBillingEntry().error.value).toBeUndefined()
    expect(useBillingEntry().entry.value).toEqual({
      version: 'v1',
      intent: 'subscription',
      product: 'comfyui',
      returnTo: 'comfyui_workspace',
      correlationId: 'journey-1',
    })
  })

  it.for([
    {
      code: 'UNSUPPORTED_VERSION',
      path: `/v2/subscription?${ENTRY_QUERY}`,
      message:
        'That link uses an older billing address. Update the app you came from and try again.',
    },
    {
      code: 'UNKNOWN_INTENT',
      path: `/v1/refunds?${ENTRY_QUERY}`,
      message: "That link asks for a billing page that doesn't exist.",
    },
    {
      // Checkout renders its own shell, so this row proves the error surface
      // wins over whichever route the path matched.
      code: 'UNKNOWN_PRODUCT',
      path: '/v1/checkout?product=spreadsheet&return_to=comfyui_workspace',
      message: "That link doesn't say which product sent you here.",
    },
    {
      code: 'UNKNOWN_RETURN_TARGET',
      path: '/v1/subscription?product=comfyui&return_to=https://evil.test',
      message: "That link doesn't name a place we can send you back to.",
    },
    {
      code: 'INVALID_PLAN',
      path: `/v1/subscription?${ENTRY_QUERY}&plan=creator/monthly`,
      message: "That link names a plan we can't read.",
    },
    {
      code: 'INVALID_CORRELATION_ID',
      path: `/v1/subscription?${ENTRY_QUERY}&correlation_id=a b`,
      message: "That link carries a reference we can't read.",
    },
    {
      code: 'INVALID_WORKSPACE_ID',
      path: `/v1/subscription?${ENTRY_QUERY}&workspace=ws/1`,
      message: "That link names a workspace we can't read.",
    },
  ])('explains $code in our own words', async ({ path, message }) => {
    await arriveAt(path)

    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(useBillingEntry().entry.value).toBeUndefined()
  })

  it('leaves an unrecognised path where it is instead of redirecting', async () => {
    const router = await arriveAt('/unknown-path')

    expect(router.currentRoute.value.fullPath).toBe('/unknown-path')
    expect(
      await screen.findByRole('heading', {
        name: "We couldn't open that billing page",
      }),
    ).toBeInTheDocument()
  })

  it("leaves the app's own front door outside the entry contract", async () => {
    await arriveAt('/')

    expect(
      await screen.findByRole('heading', { name: 'Billing' }),
    ).toBeInTheDocument()
    expect(useBillingEntry().error.value).toBeUndefined()
  })

  it('drops the error of a link the visitor has navigated away from', async () => {
    const router = await arriveAt(`/v1/refunds?${ENTRY_QUERY}`)

    await router.push('/')

    expect(
      await screen.findByRole('heading', { name: 'Billing' }),
    ).toBeInTheDocument()
    expect(useBillingEntry().error.value).toBeUndefined()
  })
})

describe('a billing handoff tab', () => {
  afterEach(() => {
    handoffTab.value = undefined
  })

  const liveHandoff: HandoffState = {
    kind: 'session',
    session: {
      token: 'comfy-scoped-session-1',
      expiresAt: Date.now() + 30 * 60_000,
      userId: 'user-1',
      email: 'a@example.com',
      workspace: { id: 'ws-1', name: 'Studio', type: 'team' },
      role: 'owner',
    },
  }

  it('opens billing once the handoff is exchanged', async () => {
    handoffTab.value = liveHandoff

    const router = await arriveAt('/handoff')

    expect(router.currentRoute.value.path).toBe('/')
  })

  it('opens billing from the handoff route with a trailing slash', async () => {
    handoffTab.value = liveHandoff

    const router = await arriveAt('/handoff/')

    expect(router.currentRoute.value.path).toBe('/')
  })

  it.for([
    {
      query: 'intent=top-up&amount_cents=2500',
      fullPath:
        '/v1/top-up?product=comfyui&return_to=platform_billing&amount_cents=2500',
    },
    {
      query: 'intent=top-up',
      fullPath:
        '/v1/top-up?product=comfyui&return_to=platform_billing&amount_cents=5000',
    },
    {
      query:
        'intent=top-up&amount_cents=2500&auto_top_up_threshold_credits=1055&auto_top_up_target_credits=11605&auto_top_up_monthly_budget_cents=5000',
      fullPath:
        '/v1/top-up?product=comfyui&return_to=platform_billing&amount_cents=2500&auto_top_up_threshold_credits=1055&auto_top_up_target_credits=11605&auto_top_up_monthly_budget_cents=5000',
    },
    {
      query: 'intent=subscription',
      fullPath: '/v1/subscription?product=comfyui&return_to=platform_billing',
    },
    {
      query: 'intent=subscription&correlation_id=journey-1&utm_source=comfyui',
      fullPath:
        '/v1/subscription?product=comfyui&return_to=platform_billing&correlation_id=journey-1',
    },
    {
      query: 'intent=subscription&correlation_id=not%20an%20id',
      fullPath: '/v1/subscription?product=comfyui&return_to=platform_billing',
    },
    { query: 'intent=checkout', fullPath: '/' },
    { query: 'intent=checkout&plan=', fullPath: '/' },
    { query: 'intent=checkout&plan=a&plan=b', fullPath: '/' },
    { query: 'intent=pricing', fullPath: '/' },
    { query: 'intent=constructor', fullPath: '/' },
  ])('opens the flow /handoff?$query names', async ({ query, fullPath }) => {
    handoffTab.value = liveHandoff

    const router = await arriveAt(`/handoff?${query}`)

    expect(router.currentRoute.value.fullPath).toBe(fullPath)
    expect(useBillingEntry().error.value).toBeUndefined()
  })

  it.for([
    'intent=top-up&amount_cents=abc',
    'intent=top-up&amount_cents=2500&amount_cents=100',
    'intent=top-up&amount_cents',
  ])(
    'leaves the unreadable handoff amount in /handoff?%s for the top-up page to explain',
    async (query) => {
      handoffTab.value = liveHandoff

      const router = await arriveAt(`/handoff?${query}`)

      expect(router.currentRoute.value.path).toBe('/v1/top-up')
      expect(useBillingEntry().error.value).toBe('INVALID_AMOUNT')
    },
  )

  it.for([
    'intent=top-up&amount_cents=2500&auto_top_up_threshold_credits=1055',
    'intent=top-up&amount_cents=2500&auto_top_up_threshold_credits=1055&auto_top_up_threshold_credits=9&auto_top_up_target_credits=11605',
  ])(
    'leaves the unreadable handoff auto top-up in /handoff?%s for the top-up page to explain',
    async (query) => {
      handoffTab.value = liveHandoff

      const router = await arriveAt(`/handoff?${query}`)

      expect(router.currentRoute.value.path).toBe('/v1/top-up')
      expect(useBillingEntry().error.value).toBe('INVALID_AUTO_TOP_UP')
    },
  )

  it.for([
    {
      query: 'intent=checkout&plan=standard_monthly',
      fullPath:
        '/v1/checkout?product=comfyui&return_to=platform_billing&plan=standard_monthly',
      error: undefined,
    },
    {
      query:
        'intent=checkout&plan=team_monthly&team_credit_stop_id=stop-2&operation=op-signup',
      fullPath:
        '/v1/checkout?product=comfyui&return_to=platform_billing&plan=team_monthly&team_credit_stop_id=stop-2&operation=op-signup',
      error: undefined,
    },
    {
      query: 'intent=checkout&plan=standard%20monthly',
      fullPath:
        '/v1/checkout?product=comfyui&return_to=platform_billing&plan=standard+monthly',
      error: 'INVALID_PLAN',
    },
    {
      query:
        'intent=checkout&plan=standard_monthly&team_credit_stop_id=a&team_credit_stop_id=b',
      fullPath:
        '/v1/checkout?product=comfyui&return_to=platform_billing&plan=standard_monthly&team_credit_stop_id=',
      error: 'INVALID_TEAM_CREDIT_STOP_ID',
    },
  ])(
    'opens checkout for the plan /handoff?$query names',
    async ({ query, fullPath, error }) => {
      handoffTab.value = liveHandoff
      const router = routerAt('authenticated')

      await router.push(`/handoff?${query}`)

      expect(router.currentRoute.value.fullPath).toBe(fullPath)
      expect(useBillingEntry().error.value).toBe(error)
    },
  )

  it('keeps showing how the handoff ended whatever its intent', async () => {
    handoffTab.value = { kind: 'ended', ending: 'link_unavailable' }

    const router = await arriveAt(
      '/handoff?intent=top-up',
      routerAt('signed-out'),
    )

    expect(router.currentRoute.value.path).toBe('/handoff')
  })

  it('never opens billing-web sign-in', async () => {
    handoffTab.value = liveHandoff

    const router = await arriveAt('/sign-in')

    expect(router.currentRoute.value.path).toBe('/')
  })

  it('shows how the handoff ended instead of asking to sign in', async () => {
    handoffTab.value = { kind: 'ended', ending: 'link_unavailable' }

    const router = await arriveAt(
      `/v1/subscription?${ENTRY_QUERY}`,
      routerAt('signed-out'),
    )

    expect(router.currentRoute.value.path).toBe('/handoff')
    expect(
      await screen.findByText('This checkout link no longer works'),
    ).toBeInTheDocument()
  })

  it('ignores a workspace the URL names', async () => {
    handoffTab.value = liveHandoff
    const onEntryWorkspace = vi.fn()
    const router = createBillingRouter(
      createMemoryHistory(),
      () => 'authenticated',
      onEntryWorkspace,
    )

    await router.push(`/v1/subscription?${ENTRY_QUERY}&workspace=ws-other`)

    expect(onEntryWorkspace).not.toHaveBeenCalled()
  })
})
