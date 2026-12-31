import { assert, beforeEach, describe, expect, it, vi } from 'vitest'

import { deferred } from '#/core/__fixtures__/sessionFakes'
import type { SessionClient, SessionSnapshot } from '#/core/session'
import type { AccountCredential } from '#/core/sessionContracts'

import { createBalanceWatch } from './balanceWatch'
import type {
  BillingHttpResponse,
  BillingRequest,
  BillingResult,
  BillingTransport,
} from './billingContracts'
import { sessionBillingScopeSource } from './billingScope'
import { createCapabilitiesReader } from './capabilities'
import { driveEmbeddedChallenge } from './challengeDriver'
import { createCreditsReader } from './credits'
import {
  createBillingOperationLifecycle,
  operationRoute,
} from './operationLifecycle'
import { OPERATION_POLL_TIMING } from './operationPolicy'
import type { BillingOpStatus } from './operationState'
import type { BillingStatusData } from './status'
import { createBillingStatusReader } from './status'
import type { HostedTopupCheckoutResult, TopupResult } from './topup'
import {
  INTERACTIVE_TOPUP_ROUTE,
  TOPUP_CHECKOUT_ROUTE,
  TOPUP_PURCHASES_ROUTE,
  TOPUP_QUOTE_ROUTE,
  TOPUP_ROUTE,
  createTopupCommand,
} from './topup'
import { createSessionBillingTransport } from './transport'

const NOW = 1_000_000

function credential(): AccountCredential {
  return {
    token: 'workspace-jwt',
    expiresAt: NOW + 60 * 60 * 1000,
    uid: 'uid-1',
    workspace: { id: 'ws-1', name: 'Personal', type: 'personal' },
    role: 'owner',
    permissions: ['workspace:read'],
  }
}

function authenticated(session: AccountCredential): SessionSnapshot {
  return {
    phase: 'authenticated',
    user: { uid: session.uid, getIdToken: async () => 'id-token' },
    session,
  }
}

const SIGNED_OUT: SessionSnapshot = {
  phase: 'signed-out',
  user: null,
  session: undefined,
}

type SessionFake = Pick<SessionClient, 'getSnapshot' | 'subscribe'>

function fakeSession() {
  let snapshot: SessionSnapshot = authenticated(credential())
  const listeners = new Set<(next: SessionSnapshot) => void>()
  const fake: SessionFake = {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  return {
    scopeSource: sessionBillingScopeSource(fake),
    moveTo(next: SessionSnapshot) {
      snapshot = next
      for (const listener of Array.from(listeners)) listener(snapshot)
    },
  }
}

const STATUS_DATA: BillingStatusData = {
  billing_rail: 'stripe',
  has_funds: true,
  is_active: true,
  max_seats: 1,
  occupied_seats: 1,
  ended_at: null,
  scheduled_change: null,
  team_credit_stop: null,
}

const CAPABILITIES = {
  can_cancel: false,
  can_change_seats: false,
  can_downgrade_to_personal: false,
  can_invite_members: false,
  can_manage_members: false,
  can_delete_workspace: false,
  can_leave_workspace: false,
  can_manage_billing: false,
  can_manage_partner_node_access: false,
  can_view_pending_invites: false,
  can_view_team_usage: false,
  can_view_workspace_usage: false,
  can_view_unallocated_usage: false,
  can_reactivate: false,
  can_revert_scheduled_change: false,
  can_edit_workspace: false,
  can_manage_auto_top_up: false,
  can_view_auto_top_up: false,
  can_view_auto_top_up_member_notice: false,
  can_manage_subscription: false,
  can_open_plans: false,
  can_run_workflows: false,
  can_set_budgets: false,
  can_set_hard_caps: false,
  can_upgrade: false,
  can_subscribe_self_serve: false,
  can_top_up: true,
}

function capabilitiesBody(overrides: Record<string, unknown> = {}) {
  return {
    capabilities: CAPABILITIES,
    expires_at: new Date(NOW + 10 * 60 * 1000).toISOString(),
    resolved_for: { user_id: 'uid-1', workspace_id: 'ws-1' },
    revision: 42,
    rollout_defaults_applied: {
      can_downgrade_to_personal: false,
      can_subscribe_self_serve: false,
      can_top_up: false,
    },
    ...overrides,
  }
}

function balance(amountMicros: number) {
  return { amount_micros: amountMicros, currency: 'USD' }
}

const BASELINE_MICROS = 12_500_000
const TOPPED_UP_MICROS = 22_500_000

function topupResponse(overrides: Record<string, unknown> = {}) {
  return {
    amount_cents: 1000,
    billing_op_id: 'op-1',
    status: 'pending',
    topup_id: 'topup-1',
    ...overrides,
  }
}

function opStatus(overrides: Partial<BillingOpStatus> = {}): BillingOpStatus {
  return {
    id: 'op-1',
    status: 'pending',
    started_at: '2026-09-14T00:00:00.000Z',
    ...overrides,
  }
}

function httpOk(body: unknown): BillingResult<BillingHttpResponse> {
  return {
    status: 'ok',
    value: { httpStatus: 200, body, header: () => null },
  }
}

function httpStatus(
  status: number,
  body: unknown = {},
): BillingResult<BillingHttpResponse> {
  return {
    status: 'ok',
    value: { httpStatus: status, body, header: () => null },
  }
}

const NO_RESPONSE: BillingResult<BillingHttpResponse> = {
  status: 'error',
  code: 'REQUEST_FAILED',
}

type Answer = BillingResult<BillingHttpResponse>

/** Answers per route are consumed in order; the last one repeats. */
function fakeTransport() {
  const calls: BillingRequest[] = []
  const queues = new Map<string, Answer[]>()
  const keyOf = (method: string, route: string) => `${method} ${route}`
  const transport: BillingTransport = vi.fn(async (request) => {
    calls.push(request)
    const key = keyOf(request.method, request.route)
    const queue = queues.get(key)
    if (queue === undefined) return NO_RESPONSE
    const [head, ...rest] = queue
    if (rest.length > 0) queues.set(key, rest)
    return head
  })
  return {
    transport,
    calls,
    answer(method: 'GET' | 'POST', route: string, ...answers: Answer[]) {
      queues.set(keyOf(method, route), answers)
    },
    routes: () => calls.map((call) => `${call.method} ${call.route}`),
  }
}

function harness(
  options: {
    embedded?: boolean
    capabilities?: Record<string, unknown>
    balances?: number[]
  } = {},
) {
  const session = fakeSession()
  const { transport, calls, answer, routes } = fakeTransport()
  const readerOptions = { transport, scopeSource: session.scopeSource }
  const capabilities = createCapabilitiesReader(readerOptions)
  const credits = createCreditsReader(readerOptions)
  const lifecycle = createBillingOperationLifecycle({
    transport,
    scopeSource: session.scopeSource,
    statusReader: createBillingStatusReader(readerOptions),
    embeddedCheckoutAvailable: () => options.embedded === true,
  })
  let attempts = 0
  const command = createTopupCommand({
    transport,
    lifecycle,
    capabilities,
    credits,
    idempotencyKey: () => `key-${++attempts}`,
  })

  answer(
    'GET',
    '/billing/capabilities',
    httpOk(capabilitiesBody(options.capabilities)),
  )
  answer('GET', '/billing/status', httpOk(STATUS_DATA))
  answer(
    'GET',
    '/billing/balance',
    ...(options.balances ?? [BASELINE_MICROS, TOPPED_UP_MICROS]).map((micros) =>
      httpOk(balance(micros)),
    ),
  )
  answer('POST', TOPUP_ROUTE, httpOk(topupResponse()))
  answer('POST', TOPUP_CHECKOUT_ROUTE, httpOk(checkoutResponse()))
  answer('POST', INTERACTIVE_TOPUP_ROUTE, httpOk(topupResponse()))
  answer(
    'GET',
    operationRoute('op-1'),
    httpOk(opStatus({ status: 'succeeded' })),
  )

  return {
    command,
    lifecycle,
    capabilities,
    credits,
    session,
    transport,
    calls,
    answer,
    routes,
    topup: () => command.createTopupCheckout({ amountCents: 1000 }),
    hosted: () =>
      command.createHostedTopupCheckout({
        amountCents: 1000,
        returnUrl: RETURN_URL,
      }),
  }
}

const RETURN_URL = 'https://comfy.org/models?topup=attempt-1'
const CHECKOUT_URL = 'https://checkout.stripe.com/c/pay/cs_test_123'

function checkoutResponse(overrides: Record<string, unknown> = {}) {
  return { checkout_url: CHECKOUT_URL, session_id: 'cs_test_123', ...overrides }
}

/** Lets every read, the POST, and the first poll cadence settle. */
async function settle<T>(result: Promise<T>): Promise<T> {
  await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.maxMs)
  return result
}

function postedBodies(calls: BillingRequest[]) {
  return calls
    .filter((call) => call.method === 'POST')
    .map((call) => ({ body: call.body, idempotencyKey: call.idempotencyKey }))
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})

describe('createTopupCommand', () => {
  it('refuses when the server resolved can_top_up false, without a POST', async () => {
    const { topup, routes } = harness({
      capabilities: {
        capabilities: { ...CAPABILITIES, can_top_up: false },
        denied_reasons: { can_top_up: 'tier_not_self_serve' },
      },
    })

    await expect(settle(topup())).resolves.toEqual({
      status: 'error',
      code: 'ACCESS_DENIED',
      denial: 'tier_not_self_serve',
    })
    expect(routes()).toEqual(['GET /billing/capabilities'])
  })

  it('settles a saved-payment-method top-up without customer action', async () => {
    const { topup, routes } = harness()

    await expect(settle(topup())).resolves.toEqual({
      status: 'ok',
      operation: expect.objectContaining({
        id: 'op-1',
        kind: 'topup',
        phase: 'succeeded',
      }),
      creditsReconciled: true,
    })
    expect(routes()).toEqual([
      'GET /billing/capabilities',
      'GET /billing/balance',
      'GET /billing/status',
      `POST ${TOPUP_ROUTE}`,
      `GET ${operationRoute('op-1')}`,
      'GET /billing/balance',
    ])
  })

  it('parks a top-up that needs 3DS on the embedded challenge and settles once it is driven', async () => {
    const { topup, lifecycle, answer } = harness({ embedded: true })
    answer(
      'GET',
      operationRoute('op-1'),
      httpOk(
        opStatus({
          authentication_state: 'requires_action',
          payment_intent_client_secret: 'pi_secret',
        }),
      ),
      httpOk(opStatus({ status: 'succeeded' })),
    )
    const handleNextAction = vi.fn(async () => ({
      paymentIntent: { status: 'processing' },
    }))

    const result = topup()
    await vi.advanceTimersByTimeAsync(0)
    expect(lifecycle.get('op-1')).toMatchObject({
      phase: 'pending',
      presentation: 'embedded',
      challenge: { clientSecret: 'pi_secret', status: 'required' },
    })

    await expect(
      driveEmbeddedChallenge(lifecycle, 'op-1', { handleNextAction }),
    ).resolves.toBe('completed')
    expect(handleNextAction).toHaveBeenCalledWith('pi_secret')
    await expect(settle(result)).resolves.toMatchObject({
      status: 'ok',
      operation: { phase: 'succeeded' },
    })
  })

  it('maps a NO_PAYMENT_METHOD error body to a replace-payment-method recovery without its text', async () => {
    const { topup, answer, routes } = harness()
    answer(
      'POST',
      TOPUP_ROUTE,
      httpStatus(402, {
        code: 'NO_PAYMENT_METHOD',
        message: 'Stripe customer cus_123 has no default payment method',
      }),
    )

    const result = await settle(topup())

    expect(result).toEqual({
      status: 'error',
      code: 'NO_PAYMENT_METHOD',
      recoveryAction: 'replace_payment_method',
    })
    expect(JSON.stringify(result)).not.toContain('Stripe')
    expect(routes()).not.toContain(`GET ${operationRoute('op-1')}`)
  })

  it('reports a decline with its coded reason and never the provider text', async () => {
    const { topup, capabilities, answer, routes } = harness()
    answer(
      'GET',
      operationRoute('op-1'),
      httpOk(
        opStatus({
          status: 'failed',
          decline_reason: 'card_declined',
          recovery_action: 'replace_payment_method',
          retryable: true,
          error_message: 'Your card was declined by Stripe.',
        }),
      ),
    )

    const result = await settle(topup())

    expect(result).toEqual({
      status: 'declined',
      operation: expect.objectContaining({
        id: 'op-1',
        phase: 'failed',
        declineReason: 'card_declined',
        recoveryAction: 'replace_payment_method',
        retryable: true,
      }),
    })
    expect(JSON.stringify(result)).not.toContain('Stripe')

    await capabilities.read()
    expect(
      routes().filter((route) => route === 'GET /billing/capabilities'),
    ).toHaveLength(1)
    expect(
      routes().filter((route) => route === 'GET /billing/balance'),
    ).toHaveLength(1)
  })

  it.for([
    ['a 5xx', httpStatus(500)],
    ['no response', NO_RESPONSE],
  ] as const)(
    'reports %s on the POST as the transient failure',
    async ([, answerToPost]) => {
      const { topup, answer } = harness()
      answer('POST', TOPUP_ROUTE, answerToPost)

      await expect(settle(topup())).resolves.toMatchObject({
        status: 'error',
        code: 'REQUEST_FAILED',
      })
    },
  )

  it('reports payment received with credits pending when the balance has not moved', async () => {
    const { topup } = harness({ balances: [BASELINE_MICROS, BASELINE_MICROS] })

    await expect(settle(topup())).resolves.toMatchObject({
      status: 'ok',
      operation: { phase: 'succeeded' },
      creditsReconciled: false,
    })
  })

  it('maps a 404 on the POST to NOT_AVAILABLE and leaves a 404 while polling to the lifecycle', async () => {
    const notDeployed = harness()
    notDeployed.answer('POST', TOPUP_ROUTE, httpStatus(404))
    await expect(settle(notDeployed.topup())).resolves.toEqual({
      status: 'error',
      code: 'NOT_AVAILABLE',
    })

    const lost = harness()
    lost.answer('GET', operationRoute('op-1'), httpStatus(404))
    await expect(settle(lost.topup())).resolves.toEqual({
      status: 'unsettled',
      operation: expect.objectContaining({
        id: 'op-1',
        phase: 'reconciliation_needed',
      }),
    })
  })

  it('sends one fresh idempotency key per attempt in the body and on the request, so a 401 replay is deduplicated', async () => {
    const { topup, answer, calls } = harness()
    answer('POST', TOPUP_ROUTE, httpStatus(503), httpOk(topupResponse()))

    await expect(settle(topup())).resolves.toMatchObject({
      code: 'REQUEST_FAILED',
    })
    await expect(settle(topup())).resolves.toMatchObject({ status: 'ok' })

    const posts = postedBodies(calls)
    expect(posts).toEqual([
      {
        body: { amount_cents: 1000, idempotency_key: 'key-1' },
        idempotencyKey: 'key-1',
      },
      {
        body: { amount_cents: 1000, idempotency_key: 'key-2' },
        idempotencyKey: 'key-2',
      },
    ])
    expect(() => JSON.stringify(posts[0].body)).not.toThrow()
  })

  it('rejects an amount below the generated minimum without sending anything', async () => {
    const { command, calls } = harness()

    await expect(
      command.createTopupCheckout({ amountCents: 100 }),
    ).resolves.toEqual({ status: 'error', code: 'INVALID_AMOUNT' })
    expect(calls).toHaveLength(0)
  })

  it('reports a response outside the generated contract as MALFORMED_RESPONSE', async () => {
    const { topup, answer, routes } = harness()
    answer(
      'POST',
      TOPUP_ROUTE,
      httpOk({ ...topupResponse(), status: 'queued' }),
    )

    await expect(settle(topup())).resolves.toEqual({
      status: 'error',
      code: 'MALFORMED_RESPONSE',
      httpStatus: 200,
    })
    expect(routes()).not.toContain(`GET ${operationRoute('op-1')}`)
  })

  it('invalidates the capabilities read and re-reads credits on success', async () => {
    const { topup, capabilities, routes } = harness()

    await settle(topup())
    await capabilities.read()

    expect(
      routes().filter((route) => route === 'GET /billing/capabilities'),
    ).toHaveLength(2)
    expect(
      routes().filter((route) => route === 'GET /billing/balance'),
    ).toHaveLength(2)
  })

  it('passes a superseded scope through without attributing anything to the new one', async () => {
    const { topup, session, answer, routes } = harness()
    answer('GET', operationRoute('op-1'), httpOk(opStatus()))

    const result = topup()
    await vi.advanceTimersByTimeAsync(0)
    session.moveTo(SIGNED_OUT)

    await expect(settle(result)).resolves.toEqual({
      status: 'error',
      code: 'SUPERSEDED',
    })
    expect(
      routes().filter((route) => route === 'GET /billing/balance'),
    ).toHaveLength(1)
  })

  it('falls back to a balance watch when no billing_op_id can be observed, inventing none', async () => {
    const { topup, credits, answer, routes } = harness({
      balances: [BASELINE_MICROS, BASELINE_MICROS, TOPPED_UP_MICROS],
    })
    const { billing_op_id: _omitted, ...withoutId } = topupResponse()
    answer('POST', TOPUP_ROUTE, httpOk(withoutId))

    await expect(settle(topup())).resolves.toMatchObject({
      code: 'MALFORMED_RESPONSE',
    })
    expect(routes().some((route) => route.includes('/billing/ops/'))).toBe(
      false,
    )

    const watch = createBalanceWatch({
      credits,
      baselineMicros: credits.getSnapshot()?.balance.amount_micros,
    })
    watch.wake()
    await vi.advanceTimersByTimeAsync(2_000)

    await expect(watch.outcome).resolves.toBe('reconciled')
    expect(
      routes().filter((route) => route === 'GET /billing/balance'),
    ).toHaveLength(3)
  })
})

describe('createInteractiveTopup', () => {
  const NEW_CARD = {
    confirmationToken: 'ctoken_1',
    returnUrl: 'https://billing.comfy.org/v1/top-up?amount_cents=1000',
  }
  const savedCard = {
    amountCents: 1000,
    payment: { savedPaymentMethodId: 'pm_chosen' },
    purchaseId: 'tpp_1',
    idempotencyKey: 'attempt-key',
  }

  function submitWithPreflight(
    command: ReturnType<typeof createTopupCommand>,
    paymentRoute: string,
    signal: AbortSignal,
  ) {
    if (paymentRoute === TOPUP_ROUTE)
      return command.createTopupCheckout({
        amountCents: 1000,
        dispatchSignal: signal,
      })
    return command.createInteractiveTopup({ ...savedCard, signal })
  }

  it.for(
    [TOPUP_ROUTE, INTERACTIVE_TOPUP_ROUTE].flatMap((paymentRoute) =>
      ['/billing/capabilities', '/billing/balance', '/billing/status'].map(
        (route) => ({ paymentRoute, route }),
      ),
    ),
  )(
    'sends no $paymentRoute payment if canceled during $route',
    async ({ paymentRoute, route }) => {
      const { command, transport, calls, lifecycle } = harness()
      const controller = new AbortController()
      const answer = vi.mocked(transport).getMockImplementation()
      vi.mocked(transport).mockImplementation(async (request) => {
        if (request.route === route) controller.abort()
        return answer ? answer(request) : NO_RESPONSE
      })

      const result = await settle(
        submitWithPreflight(command, paymentRoute, controller.signal),
      )

      expect(postedBodies(calls)).toEqual([])
      expect(result).toEqual({ status: 'error', code: 'SUPERSEDED' })
      expect(lifecycle.getSnapshot()).toEqual([])
    },
  )

  function payThroughSession(
    cancelDuring: 'authorization' | 'post' | 'never',
    initialStatus = 200,
    paymentRoute: string = INTERACTIVE_TOPUP_ROUTE,
  ) {
    const { command, lifecycle, transport, answer } = harness({
      embedded: true,
    })
    const controller = new AbortController()
    const session = credential()
    const keys: (string | null)[] = []
    const send = createSessionBillingTransport({
      session: {
        getSnapshot: () => authenticated(session),
        subscribe: () => vi.fn(),
        ensureFresh: async () => {
          if (cancelDuring === 'authorization') controller.abort()
          return { status: 'ok', session }
        },
        remint: async () => ({ status: 'ok', session }),
      },
      resolveUrl: (route) => `https://cloud.test${route}`,
      fetchImpl: async (_, init) => {
        keys.push(new Headers(init?.headers).get('Idempotency-Key'))
        if (cancelDuring === 'post') controller.abort()
        init?.signal?.throwIfAborted()
        return keys.length === 1 && initialStatus === 401
          ? Response.json({}, { status: 401 })
          : Response.json(topupResponse())
      },
    })
    const read = vi.mocked(transport).getMockImplementation()
    vi.mocked(transport).mockImplementation(async (request) => {
      if (request.route === paymentRoute) return send(request)
      return read ? read(request) : NO_RESPONSE
    })
    const result = submitWithPreflight(command, paymentRoute, controller.signal)
    return { result, keys, lifecycle, answer }
  }

  it('stops a default-card payment during authorization', async () => {
    const { result, keys } = payThroughSession(
      'authorization',
      200,
      TOPUP_ROUTE,
    )
    await expect(settle(result)).resolves.toEqual({
      status: 'error',
      code: 'SUPERSEDED',
    })
    expect(keys).toEqual([])
  })

  it('observes a default-card payment sent before a late refusal', async () => {
    const { result, keys } = payThroughSession('post', 200, TOPUP_ROUTE)
    await expect(settle(result)).resolves.toMatchObject({
      status: 'ok',
      operation: { id: 'op-1', phase: 'succeeded' },
    })
    expect(keys).toEqual(['key-1'])
  })

  it('does not resubmit a default-card payment after refusal', async () => {
    const { result, keys } = payThroughSession('post', 401, TOPUP_ROUTE)
    await expect(settle(result)).resolves.toEqual({
      status: 'error',
      code: 'SUPERSEDED',
    })
    expect(keys).toEqual(['key-1'])
  })

  it('stops the first payment request when canceled during authorization', async () => {
    const { result, keys, lifecycle } = payThroughSession('authorization')
    await expect(settle(result)).resolves.toEqual({
      status: 'error',
      code: 'SUPERSEDED',
    })
    expect(keys).toEqual([])
    expect(lifecycle.getSnapshot()).toEqual([])
  })

  it('keeps tracking an accepted payment through 3DS after cancellation', async () => {
    const { result, keys, lifecycle, answer } = payThroughSession('post')
    answer(
      'GET',
      operationRoute('op-1'),
      httpOk(
        opStatus({
          authentication_state: 'requires_action',
          payment_intent_client_secret: 'pi_secret',
        }),
      ),
      httpOk(opStatus({ status: 'succeeded' })),
    )
    await vi.advanceTimersByTimeAsync(0)
    const handleNextAction = vi.fn(async () => ({
      paymentIntent: { status: 'processing' },
    }))
    await expect(
      driveEmbeddedChallenge(lifecycle, 'op-1', { handleNextAction }),
    ).resolves.toBe('completed')
    await expect(settle(result)).resolves.toMatchObject({
      status: 'ok',
      operation: { id: 'op-1', phase: 'succeeded' },
    })
    expect(keys).toEqual(['attempt-key'])
  })

  it('does not replay a rejected payment after cancellation', async () => {
    const { result, keys, lifecycle } = payThroughSession('post', 401)
    await expect(settle(result)).resolves.toEqual({
      status: 'error',
      code: 'SUPERSEDED',
    })
    expect(keys).toEqual(['attempt-key'])
    expect(lifecycle.getSnapshot()).toEqual([])
  })

  it('preserves the original key on a 401 replay without cancellation', async () => {
    const { result, keys } = payThroughSession('never', 401)
    await expect(settle(result)).resolves.toMatchObject({
      status: 'ok',
      operation: { id: 'op-1', phase: 'succeeded' },
    })
    expect(keys).toEqual(['attempt-key', 'attempt-key'])
  })

  it.for([
    {
      name: 'a new card with its return URL',
      payment: NEW_CARD,
      sent: {
        confirmation_token: 'ctoken_1',
        return_url: NEW_CARD.returnUrl,
      },
    },
    {
      name: 'only the saved card the customer chose',
      payment: { savedPaymentMethodId: 'pm_chosen' },
      sent: { saved_payment_method_id: 'pm_chosen' },
    },
    {
      name: 'a saved card and the auto top-up it turns on',
      payment: { savedPaymentMethodId: 'pm_chosen' },
      autoTopUp: { threshold_credits: 1000, target_credits: 5000 },
      sent: {
        saved_payment_method_id: 'pm_chosen',
        auto_top_up: { threshold_credits: 1000, target_credits: 5000 },
      },
    },
  ])(
    'pays once with $name under the caller key, never asking to save or default',
    async ({ payment, sent, autoTopUp }) => {
      const { command, calls, routes } = harness()

      await expect(
        settle(
          command.createInteractiveTopup({
            amountCents: 1000,
            payment,
            idempotencyKey: 'attempt-key',
            ...(autoTopUp === undefined ? {} : { autoTopUp }),
          }),
        ),
      ).resolves.toMatchObject({ status: 'ok', creditsReconciled: true })

      expect(postedBodies(calls)).toEqual([
        {
          body: {
            amount_cents: 1000,
            idempotency_key: 'attempt-key',
            ...sent,
          },
          idempotencyKey: 'attempt-key',
        },
      ])
      expect(routes()).not.toContain(`POST ${TOPUP_ROUTE}`)
    },
  )

  it('resends the same key it was given after an unknown outcome', async () => {
    const { command, answer, calls } = harness()
    answer(
      'POST',
      INTERACTIVE_TOPUP_ROUTE,
      httpStatus(503),
      httpOk(topupResponse()),
    )
    const pay = () =>
      command.createInteractiveTopup({
        amountCents: 1000,
        payment: { savedPaymentMethodId: 'pm_chosen' },
        idempotencyKey: 'attempt-key',
      })

    await expect(settle(pay())).resolves.toMatchObject({
      code: 'REQUEST_FAILED',
      httpStatus: 503,
    })
    await expect(settle(pay())).resolves.toMatchObject({ status: 'ok' })

    expect(
      postedBodies(calls).map(({ idempotencyKey }) => idempotencyKey),
    ).toEqual(['attempt-key', 'attempt-key'])
  })

  it('maps a 404 to NOT_AVAILABLE and never falls back to the on-file route', async () => {
    const { command, answer, routes } = harness()
    answer('POST', INTERACTIVE_TOPUP_ROUTE, httpStatus(404))

    await expect(
      settle(
        command.createInteractiveTopup({
          amountCents: 1000,
          payment: NEW_CARD,
          idempotencyKey: 'attempt-key',
        }),
      ),
    ).resolves.toEqual({ status: 'error', code: 'NOT_AVAILABLE' })
    expect(routes()).not.toContain(`POST ${TOPUP_ROUTE}`)
  })

  it('refuses when the server resolved can_top_up false, without a POST', async () => {
    const { command, routes } = harness({
      capabilities: {
        capabilities: { ...CAPABILITIES, can_top_up: false },
      },
    })

    await expect(
      settle(
        command.createInteractiveTopup({
          amountCents: 1000,
          payment: NEW_CARD,
          idempotencyKey: 'attempt-key',
        }),
      ),
    ).resolves.toMatchObject({ status: 'error', code: 'ACCESS_DENIED' })
    expect(routes()).toEqual(['GET /billing/capabilities'])
  })

  it('rejects a request outside the generated contract without sending anything', async () => {
    const { command, calls } = harness()

    await expect(
      command.createInteractiveTopup({
        amountCents: 499,
        payment: NEW_CARD,
        idempotencyKey: 'attempt-key',
      }),
    ).resolves.toEqual({ status: 'error', code: 'INVALID_AMOUNT' })
    expect(calls).toEqual([])
  })
})

describe('createHostedTopupCheckout', () => {
  it.for([
    { name: 'the served maximum', maxTopupCents: 500_000 },
    { name: 'an absent maximum', maxTopupCents: undefined },
  ])('sends 500000 cents with $name', async ({ maxTopupCents }) => {
    const { command, answer, calls } = harness()
    answer(
      'GET',
      '/billing/balance',
      httpOk({ ...balance(BASELINE_MICROS), max_topup_cents: maxTopupCents }),
    )

    await expect(
      command.createHostedTopupCheckout({
        amountCents: 500_000,
        returnUrl: RETURN_URL,
      }),
    ).resolves.toMatchObject({ status: 'ok', url: CHECKOUT_URL })
    expect(postedBodies(calls)).toEqual([
      {
        body: {
          amount_cents: 500_000,
          return_url: RETURN_URL,
          idempotency_key: 'key-1',
        },
        idempotencyKey: 'key-1',
      },
    ])
  })

  it('refuses 500100 cents above a served 500000 maximum without a session request', async () => {
    const { command, answer, calls } = harness()
    answer(
      'GET',
      '/billing/balance',
      httpOk({ ...balance(BASELINE_MICROS), max_topup_cents: 500_000 }),
    )

    await expect(
      command.createHostedTopupCheckout({
        amountCents: 500_100,
        returnUrl: RETURN_URL,
      }),
    ).resolves.toEqual({
      status: 'error',
      code: 'INVALID_AMOUNT',
      details: { reason: 'above_max' },
    })
    expect(postedBodies(calls)).toEqual([])
  })

  it('returns the hosted session with the pre-purchase baseline and observes no operation', async () => {
    const { hosted, lifecycle, routes, calls } = harness()

    await expect(hosted()).resolves.toEqual({
      status: 'ok',
      url: CHECKOUT_URL,
      sessionId: 'cs_test_123',
      baselineMicros: BASELINE_MICROS,
    })
    expect(routes()).toEqual([
      'GET /billing/capabilities',
      'GET /billing/balance',
      `POST ${TOPUP_CHECKOUT_ROUTE}`,
    ])
    expect(lifecycle.getSnapshot()).toEqual([])
    expect(postedBodies(calls)).toEqual([
      {
        body: {
          amount_cents: 1000,
          return_url: RETURN_URL,
          idempotency_key: 'key-1',
        },
        idempotencyKey: 'key-1',
      },
    ])
  })

  it('sends the auto top-up settings with the purchase', async () => {
    const { command, calls } = harness()
    const autoTopUp = {
      threshold_credits: 1000,
      target_credits: 5000,
      monthly_budget_cents: null,
    }

    await command.createHostedTopupCheckout({
      amountCents: 1000,
      returnUrl: RETURN_URL,
      autoTopUp,
    })

    expect(postedBodies(calls)[0].body).toEqual({
      amount_cents: 1000,
      return_url: RETURN_URL,
      auto_top_up: autoTopUp,
      idempotency_key: 'key-1',
    })
  })

  it('refuses when the server resolved can_top_up false, without a POST', async () => {
    const { hosted, routes } = harness({
      capabilities: {
        capabilities: { ...CAPABILITIES, can_top_up: false },
        denied_reasons: { can_top_up: 'tier_not_self_serve' },
      },
    })

    await expect(hosted()).resolves.toEqual({
      status: 'error',
      code: 'ACCESS_DENIED',
      denial: 'tier_not_self_serve',
    })
    expect(routes()).toEqual(['GET /billing/capabilities'])
  })

  it('releases a canceled checkout while another caller still needs the balance', async () => {
    const { command, transport, calls, credits } = harness()
    const scope = new AbortController()
    const started = deferred<void>()
    const pending = deferred<Answer>()
    const answerRead = vi.mocked(transport).getMockImplementation()
    vi.mocked(transport).mockImplementation(async (request) => {
      if (request.route !== '/billing/balance')
        return answerRead ? answerRead(request) : NO_RESPONSE
      started.resolve()
      const balance = await pending.promise
      return request.signal?.aborted ? NO_RESPONSE : balance
    })
    const checkout = command.createHostedTopupCheckout({
      amountCents: 1000,
      returnUrl: RETURN_URL,
      signal: scope.signal,
    })
    await started.promise
    const balanceRead = credits.read()
    scope.abort()
    await vi.advanceTimersByTimeAsync(0)
    const outcome = await Promise.race([checkout, Promise.resolve('waiting')])
    pending.resolve(httpOk(balance(BASELINE_MICROS)))
    await expect(balanceRead).resolves.toMatchObject({ status: 'ok' })
    await checkout
    expect(outcome).toEqual({ status: 'error', code: 'REQUEST_FAILED' })
    expect(postedBodies(calls)).toEqual([])
  })

  it('posts only to the purchase route even if an older server rejects it', async () => {
    const { command, answer, calls, routes } = harness()
    const route = '/billing/topup/checkout/purchase'
    answer('POST', route, httpStatus(404))
    await expect(
      command.createHostedTopupCheckout({
        amountCents: 2000,
        returnUrl: RETURN_URL,
        purchaseId: 'tpp_original',
      }),
    ).resolves.toEqual({ status: 'error', code: 'NOT_AVAILABLE' })

    expect(routes().filter((request) => request.startsWith('POST'))).toEqual([
      'POST /billing/topup/checkout/purchase',
    ])
    expect(postedBodies(calls)[0].body).toEqual({
      amount_cents: 2000,
      return_url: RETURN_URL,
      purchase_id: 'tpp_original',
    })
  })

  const enrollment = { threshold_credits: 1055, target_credits: 5275 }
  const token = 'consent-v1'
  const purchase = { purchaseId: 'tpp_1' }
  it.for([
    { name: 'missing consent', input: { ...purchase, autoTopUp: enrollment } },
    {
      name: 'missing settings',
      input: { ...purchase, autoTopUpConsentToken: token },
    },
    {
      name: 'empty consent',
      input: { ...purchase, autoTopUp: enrollment, autoTopUpConsentToken: ' ' },
    },
    {
      name: 'absent purchase',
      input: { autoTopUp: enrollment, autoTopUpConsentToken: token },
    },
    {
      name: 'recovery',
      input: {
        carriedBalance: { ...purchase, expectedBillingOpId: 'op_1' },
        autoTopUp: enrollment,
        autoTopUpConsentToken: token,
      },
    },
    {
      name: 'invalid budget',
      input: {
        ...purchase,
        autoTopUp: { ...enrollment, monthly_budget_cents: 0 },
        autoTopUpConsentToken: token,
      },
    },
  ])(
    'rejects hosted enrollment with $name before network reads',
    async ({ input }) => {
      const { command, calls } = harness()
      await expect(
        command.createHostedTopupCheckout({
          amountCents: 2500,
          returnUrl: RETURN_URL,
          ...input,
        }),
      ).resolves.toEqual({ status: 'error', code: 'REQUEST_FAILED' })
      expect(calls).toHaveLength(0)
    },
  )

  it.for([
    { name: 'omitted', settings: enrollment },
    { name: 'null', settings: { ...enrollment, monthly_budget_cents: null } },
  ])(
    'keeps consent bound to one purchase on replay when the owner budget is $name',
    async ({ settings }) => {
      const { command, answer, calls, routes } = harness()
      const route = '/billing/topup/checkout/purchase'
      answer('POST', route, httpOk(checkoutResponse()))
      const input = {
        ...purchase,
        amountCents: 2500,
        returnUrl: RETURN_URL,
        autoTopUp: settings,
        autoTopUpConsentToken: token,
      }
      await command.createHostedTopupCheckout(input)
      await command.createHostedTopupCheckout(input)
      expect(routes().filter((request) => request.startsWith('POST'))).toEqual([
        'POST ' + route,
        'POST ' + route,
      ])
      const body = {
        amount_cents: 2500,
        return_url: RETURN_URL,
        purchase_id: 'tpp_1',
        auto_top_up: settings,
        auto_top_up_consent_token: token,
      }
      expect(postedBodies(calls).map((request) => request.body)).toStrictEqual([
        body,
        body,
      ])
    },
  )

  it('rejects an empty hosted purchase binding before network reads', async () => {
    const { command, calls } = harness()
    await expect(
      command.createHostedTopupCheckout({
        amountCents: 2000,
        returnUrl: RETURN_URL,
        purchaseId: '',
      }),
    ).resolves.toEqual({ status: 'error', code: 'REQUEST_FAILED' })
    expect(calls).toHaveLength(0)
  })

  it('rejects an amount or return URL outside the generated contract without sending anything', async () => {
    const { command, calls } = harness()

    await expect(
      command.createHostedTopupCheckout({
        amountCents: 100,
        returnUrl: RETURN_URL,
      }),
    ).resolves.toEqual({ status: 'error', code: 'INVALID_AMOUNT' })
    await expect(
      command.createHostedTopupCheckout({
        amountCents: 1000,
        returnUrl: 'models?topup=1',
      }),
    ).resolves.toEqual({ status: 'error', code: 'INVALID_RETURN_URL' })
    expect(calls).toHaveLength(0)
  })

  it.for([
    { purchaseId: '', expectedBillingOpId: 'op-topup' },
    { purchaseId: 'purchase-1', expectedBillingOpId: '' },
  ])(
    'rejects an empty recovery binding before network reads',
    async (carriedBalance) => {
      const { command, calls } = harness()
      await expect(
        command.createHostedTopupCheckout({
          amountCents: 2500,
          returnUrl: RETURN_URL,
          carriedBalance,
        }),
      ).resolves.toEqual({ status: 'error', code: 'REQUEST_FAILED' })
      expect(calls).toHaveLength(0)
    },
  )

  it('maps a 404 to NOT_AVAILABLE so a host keeps its legacy path', async () => {
    const { hosted, answer } = harness()
    answer('POST', TOPUP_CHECKOUT_ROUTE, httpStatus(404))

    await expect(hosted()).resolves.toEqual({
      status: 'error',
      code: 'NOT_AVAILABLE',
    })
  })

  it('reports a session outside the generated contract or off https as MALFORMED_RESPONSE', async () => {
    const { hosted, answer } = harness()

    answer('POST', TOPUP_CHECKOUT_ROUTE, httpOk({ session_id: 'cs_test_123' }))
    await expect(hosted()).resolves.toEqual({
      status: 'error',
      code: 'MALFORMED_RESPONSE',
      httpStatus: 200,
    })

    answer(
      'POST',
      TOPUP_CHECKOUT_ROUTE,
      httpOk(
        checkoutResponse({ checkout_url: 'http://checkout.stripe.com/c' }),
      ),
    )
    await expect(hosted()).resolves.toEqual({
      status: 'error',
      code: 'MALFORMED_RESPONSE',
      httpStatus: 200,
    })
  })

  it('omits what it could not learn: no session id, no baseline', async () => {
    const { hosted, answer } = harness()
    answer('GET', '/billing/balance', httpStatus(503))
    const { session_id: _omitted, ...withoutSession } = checkoutResponse()
    answer('POST', TOPUP_CHECKOUT_ROUTE, httpOk(withoutSession))

    await expect(hosted()).resolves.toEqual({
      status: 'ok',
      url: CHECKOUT_URL,
    })
  })

  it('hands the baseline to a balance watch that settles once the host returns', async () => {
    const { hosted, credits, routes } = harness({
      balances: [BASELINE_MICROS, TOPPED_UP_MICROS],
    })
    const session = await hosted()
    assert(session.status === 'ok', JSON.stringify(session))

    const watch = createBalanceWatch({
      credits,
      baselineMicros: session.baselineMicros,
    })
    watch.wake()
    await vi.advanceTimersByTimeAsync(0)

    await expect(watch.outcome).resolves.toBe('reconciled')
    expect(
      routes().filter((route) => route === 'GET /billing/balance'),
    ).toHaveLength(2)
  })

  it('carries the server code and message of a refusal', async () => {
    const { hosted, answer } = harness()
    answer(
      'POST',
      TOPUP_CHECKOUT_ROUTE,
      httpStatus(400, {
        code: 'INVALID_RETURN_URL',
        message: 'stripe: return_url origin not allowlisted',
      }),
    )

    const result: HostedTopupCheckoutResult = await hosted()

    expect(result).toEqual({
      status: 'error',
      code: 'REQUEST_FAILED',
      httpStatus: 400,
      serverCode: 'INVALID_RETURN_URL',
      serverMessage: 'stripe: return_url origin not allowlisted',
    })
  })
})

describe('server-owned top-up purchases', () => {
  const PURCHASE = {
    purchase_id: 'tpp_1',
    status: 'processing',
    amount_cents: 2500,
    expires_at: '2027-09-30T12:00:00.000Z',
    billing_op_id: 'op-1',
    billing_op_status: 'pending',
  }

  it('opens a purchase with the amount and auto top-up, and reads its latest attempt back', async () => {
    const { command, answer, calls } = harness()
    answer(
      'POST',
      TOPUP_PURCHASES_ROUTE,
      httpOk({ ...PURCHASE, status: 'open' }),
    )
    answer('GET', `${TOPUP_PURCHASES_ROUTE}/tpp_1`, httpOk(PURCHASE))

    await expect(
      command.createTopupPurchase({
        amountCents: 2500,
        autoTopUp: { threshold_credits: 1000, target_credits: 5000 },
      }),
    ).resolves.toEqual({
      status: 'ok',
      value: {
        purchaseId: 'tpp_1',
        amountCents: 2500,
        status: 'open',
        billingOpId: 'op-1',
      },
    })
    await expect(command.readTopupPurchase('tpp_1')).resolves.toEqual({
      status: 'ok',
      value: {
        purchaseId: 'tpp_1',
        amountCents: 2500,
        status: 'processing',
        billingOpId: 'op-1',
      },
    })
    expect(postedBodies(calls)).toEqual([
      {
        body: {
          amount_cents: 2500,
          auto_top_up: { threshold_credits: 1000, target_credits: 5000 },
        },
        idempotencyKey: undefined,
      },
    ])
  })

  it('reads the same numeric enrollment terms on purchase creation and retrieval', async () => {
    const { command, answer } = harness()
    const settings = {
      threshold_credits: 1000,
      target_credits: 5000,
      monthly_budget_cents: 7500,
    }
    const offer = {
      purchase_id: 'tpp_1',
      status: 'open',
      amount_cents: 2500,
      expires_at: PURCHASE.expires_at,
      auto_top_up: settings,
      effective_monthly_budget_cents: 7500,
      auto_top_up_consent_token: 'consent-1',
      auto_top_up_save_card: false,
    }
    answer('POST', TOPUP_PURCHASES_ROUTE, httpOk(offer))
    answer('GET', `${TOPUP_PURCHASES_ROUTE}/tpp_1`, httpOk(offer))
    const expected = {
      status: 'ok',
      value: {
        purchaseId: 'tpp_1',
        autoTopUp: settings,
        effectiveMonthlyBudgetCents: 7500,
        autoTopUpConsentToken: 'consent-1',
        autoTopUpSaveCard: false,
      },
    }
    await expect(
      command.createTopupPurchase({ amountCents: 2500, autoTopUp: settings }),
    ).resolves.toMatchObject(expected)
    await expect(command.readTopupPurchase('tpp_1')).resolves.toMatchObject(
      expected,
    )
  })

  it('keeps a paid purchase readable when the activation reason is newer than the client', async () => {
    const { command, answer } = harness()
    answer(
      'GET',
      `${TOPUP_PURCHASES_ROUTE}/tpp_1`,
      httpOk({
        ...PURCHASE,
        status: 'paid',
        billing_op_status: 'succeeded',
        auto_top_up_activation: 'failed',
        auto_top_up_activation_reason: 'future_reason',
      }),
    )
    await expect(command.readTopupPurchase('tpp_1')).resolves.toMatchObject({
      status: 'ok',
      value: {
        status: 'paid',
        autoTopUpActivation: 'failed',
        autoTopUpActivationReason: undefined,
      },
    })
  })

  it('preserves the reason that a paid purchase left auto top-up unchanged', async () => {
    const { command, answer } = harness()
    answer(
      'GET',
      `${TOPUP_PURCHASES_ROUTE}/tpp_1`,
      httpOk({
        ...PURCHASE,
        status: 'paid',
        billing_op_status: 'succeeded',
        auto_top_up_activation: 'failed',
        auto_top_up_activation_reason: 'consent_changed',
      }),
    )
    await expect(command.readTopupPurchase('tpp_1')).resolves.toMatchObject({
      status: 'ok',
      value: {
        status: 'paid',
        autoTopUpActivation: 'failed',
        autoTopUpActivationReason: 'consent_changed',
      },
    })
  })

  it('sends the purchase with a Pay, and keeps a refusal of another account’s purchase apart from a missing route', async () => {
    const { command, answer, calls } = harness()
    answer(
      'POST',
      INTERACTIVE_TOPUP_ROUTE,
      httpStatus(404, { code: 'PURCHASE_NOT_FOUND', message: 'not yours' }),
    )

    await expect(
      settle(
        command.createInteractiveTopup({
          amountCents: 1000,
          payment: { savedPaymentMethodId: 'pm_chosen' },
          idempotencyKey: 'attempt-key',
          purchaseId: 'tpp_1',
        }),
      ),
    ).resolves.toMatchObject({
      status: 'error',
      httpStatus: 404,
      serverCode: 'PURCHASE_NOT_FOUND',
    })
    expect(postedBodies(calls)[0].body).toMatchObject({ purchase_id: 'tpp_1' })
  })
})

describe('above-limit top-up refusals', () => {
  it.for([
    {
      name: 'a below-minimum refusal',
      body: { code: 'INVALID_AMOUNT', message: 'Amount is below minimum.' },
    },
    {
      name: 'a part-dollar refusal',
      body: {
        code: 'TOPUP_CHECKOUT_REJECTED',
        message: 'Amount must be whole dollars.',
      },
    },
    {
      name: 'an unrelated refusal with the same detail',
      body: {
        code: 'INVALID_RETURN_URL',
        message: 'Return origin is not allowed.',
        details: { reason: 'above_max' },
      },
    },
  ])('keeps $name distinct from above-max', async ({ body }) => {
    const { hosted, answer } = harness()
    answer('POST', TOPUP_CHECKOUT_ROUTE, httpStatus(400, body))

    await expect(hosted()).resolves.toMatchObject({
      status: 'error',
      code: 'REQUEST_FAILED',
      serverCode: body.code,
      serverMessage: body.message,
    })
  })

  it.for([
    {
      name: 'hosted checkout',
      route: TOPUP_CHECKOUT_ROUTE,
      run: (command: ReturnType<typeof createTopupCommand>) =>
        command.createHostedTopupCheckout({
          amountCents: 5000,
          returnUrl: RETURN_URL,
        }),
    },
    {
      name: 'saved-card checkout',
      route: TOPUP_ROUTE,
      run: (command: ReturnType<typeof createTopupCommand>) =>
        command.createTopupCheckout({ amountCents: 5000 }),
    },
    {
      name: 'interactive Pay',
      route: INTERACTIVE_TOPUP_ROUTE,
      run: (command: ReturnType<typeof createTopupCommand>) =>
        command.createInteractiveTopup({
          amountCents: 5000,
          payment: { savedPaymentMethodId: 'pm-1' },
          idempotencyKey: 'pay-1',
        }),
    },
    {
      name: 'purchase creation',
      route: TOPUP_PURCHASES_ROUTE,
      run: (command: ReturnType<typeof createTopupCommand>) =>
        command.createTopupPurchase({ amountCents: 5000 }),
    },
    {
      name: 'quote',
      route: TOPUP_QUOTE_ROUTE,
      run: (command: ReturnType<typeof createTopupCommand>) =>
        command.quoteTopup({ amountCents: 5000 }),
    },
  ])('maps $name to the above-max result', async ({ route, run }) => {
    const { command, answer } = harness()
    answer(
      'POST',
      route,
      httpStatus(400, {
        code: 'INVALID_AMOUNT',
        message: 'Amount is above this workspace limit.',
        details: { reason: 'above_max' },
      }),
    )

    await expect(run(command)).resolves.toMatchObject({
      status: 'error',
      code: 'INVALID_AMOUNT',
      details: { reason: 'above_max' },
    })
  })
})

describe('quoteTopup', () => {
  const EXPIRES_AT = '2027-09-30T12:00:00.000Z'
  const QUOTE = { amount_cents: 2500, credits: 5275, expires_at: EXPIRES_AT }

  it('reads the credits and expiry the server quotes, sending only the amount and no idempotency key', async () => {
    const { command, answer, calls, routes } = harness()
    answer('POST', TOPUP_QUOTE_ROUTE, httpOk(QUOTE))

    await expect(command.quoteTopup({ amountCents: 2500 })).resolves.toEqual({
      status: 'ok',
      value: { amountCents: 2500, credits: 5275, expiresAt: EXPIRES_AT },
    })
    expect(routes()).toEqual([`POST ${TOPUP_QUOTE_ROUTE}`])
    expect(postedBodies(calls)).toEqual([
      { body: { amount_cents: 2500 }, idempotencyKey: undefined },
    ])
  })

  it.for([
    { name: 'a 404', answer: httpStatus(404), code: 'NOT_AVAILABLE' },
    {
      name: 'the server refusing the amount',
      answer: httpStatus(400, {
        code: 'INVALID_AMOUNT',
        message: 'amount below minimum',
      }),
      code: 'INVALID_AMOUNT',
    },
  ])('maps $name to $code', async ({ answer: reply, code }) => {
    const { command, answer } = harness()
    answer('POST', TOPUP_QUOTE_ROUTE, reply)

    await expect(command.quoteTopup({ amountCents: 2500 })).resolves.toEqual({
      status: 'error',
      code,
    })
  })

  it.for([true, false])(
    'preserves hosted checkout required = %s',
    async (required) => {
      const { command, answer } = harness()
      answer(
        'POST',
        TOPUP_QUOTE_ROUTE,
        httpOk({ ...QUOTE, hosted_checkout_required: required }),
      )
      await expect(
        command.quoteTopup({ amountCents: 2500 }),
      ).resolves.toMatchObject({
        status: 'ok',
        value: { hostedCheckoutRequired: required },
      })
    },
  )

  it('carries the payment configuration the server quotes for a pay-once card form', async () => {
    const { command, answer } = harness()
    answer(
      'POST',
      TOPUP_QUOTE_ROUTE,
      httpOk({ ...QUOTE, payment_method_configuration_id: 'pmc_topup' }),
    )

    await expect(command.quoteTopup({ amountCents: 2500 })).resolves.toEqual({
      status: 'ok',
      value: {
        amountCents: 2500,
        credits: 5275,
        expiresAt: EXPIRES_AT,
        paymentMethodConfigurationId: 'pmc_topup',
      },
    })
  })

  it.for([
    {
      name: 'a balance that runs reopen at',
      fields: { balance_after_credits: 2325, runs_paused_after: false },
      balanceAfter: { credits: 2325, runsPaused: false },
    },
    {
      name: 'a balance that keeps runs paused',
      fields: { balance_after_credits: -840, runs_paused_after: true },
      balanceAfter: { credits: -840, runsPaused: true },
    },
  ])(
    'carries $name after the top-up as the server quotes it',
    async ({ fields, balanceAfter }) => {
      const { command, answer } = harness()
      answer('POST', TOPUP_QUOTE_ROUTE, httpOk({ ...QUOTE, ...fields }))

      await expect(command.quoteTopup({ amountCents: 2500 })).resolves.toEqual({
        status: 'ok',
        value: {
          amountCents: 2500,
          credits: 5275,
          expiresAt: EXPIRES_AT,
          balanceAfter,
        },
      })
    },
  )

  it('reports a quote outside the generated contract as MALFORMED_RESPONSE', async () => {
    const { command, answer } = harness()
    answer('POST', TOPUP_QUOTE_ROUTE, httpOk({ ...QUOTE, credits: 5275.5 }))

    await expect(command.quoteTopup({ amountCents: 2500 })).resolves.toEqual({
      status: 'error',
      code: 'MALFORMED_RESPONSE',
      httpStatus: 200,
    })
  })

  it.for([0, -100, 12.5])(
    'refuses the amount %s without sending anything',
    async (amountCents) => {
      const { command, calls } = harness()

      await expect(command.quoteTopup({ amountCents })).resolves.toEqual({
        status: 'error',
        code: 'INVALID_AMOUNT',
      })
      expect(calls).toHaveLength(0)
    },
  )
})

describe('TopupResult', () => {
  it('carries the server code and message of a 5xx', async () => {
    const { topup, answer } = harness()
    answer(
      'POST',
      TOPUP_ROUTE,
      httpStatus(500, {
        code: 'INTERNAL',
        message: 'stripe: idempotency clash',
      }),
    )

    const result: TopupResult = await settle(topup())

    expect(result).toEqual({
      status: 'error',
      code: 'REQUEST_FAILED',
      httpStatus: 500,
      serverCode: 'INTERNAL',
      serverMessage: 'stripe: idempotency clash',
    })
  })
})
