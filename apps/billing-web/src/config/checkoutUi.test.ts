import type { SessionResult } from '@comfyorg/account-core/session'
import { respondToFetch } from '@comfyorg/test-utils/fetch'

import type { CheckoutUiState } from '@/config/checkoutUi'

type Phase = 'pending' | 'signed-out' | 'minting' | 'authenticated' | 'error'

const h = vi.hoisted(() => ({
  phase: 'authenticated' as Phase,
  uid: 'uid-1',
  ensureFresh:
    vi.fn<
      (user: undefined, options: unknown) => Promise<SessionResult | undefined>
    >(),
}))

vi.mock<unknown>(import('@/config/env'), () => ({
  CLOUD_BASE_URL: 'https://testcloud.comfy.org',
}))

vi.mock<unknown>(import('@/session/billingWebSession'), () => ({
  billingWebSessionClient: () => ({
    getSnapshot: () =>
      h.phase === 'authenticated'
        ? {
            phase: 'authenticated',
            user: { uid: h.uid },
            session: { uid: h.uid, workspace: { id: 'ws-team' } },
          }
        : { phase: h.phase, user: null, session: undefined },
    ensureFresh: h.ensureFresh,
  }),
}))

const FEATURES_URL = 'https://testcloud.comfy.org/api/features'

function minted(token = 'jwt-1'): SessionResult {
  return {
    status: 'ok',
    session: {
      token,
      expiresAt: Date.now() + 3_600_000,
      uid: h.uid,
      workspace: { id: 'ws-team', name: 'Acme', type: 'team' },
      role: 'owner',
      permissions: [],
    },
  }
}

function answer(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status })
}

function answerFlag(value: unknown): Response {
  return answer({ firebase_config: {}, billing_web_checkout_ui: value })
}

beforeEach(() => {
  h.phase = 'authenticated'
  h.uid = 'uid-1'
  h.ensureFresh.mockResolvedValue(minted())
  localStorage.clear()
})

async function freshCheckoutUi() {
  vi.resetModules()
  return import('@/config/checkoutUi')
}

describe('awaitCheckoutUiVariant', () => {
  it.for<{ name: string; reply: () => Promise<Response>; variant: string }>([
    {
      name: 'full_page',
      reply: async () => answerFlag('full_page'),
      variant: 'full_page',
    },
    {
      name: 'embedded',
      reply: async () => answerFlag('embedded'),
      variant: 'embedded',
    },
    {
      name: 'an unknown value',
      reply: async () => answerFlag('banana'),
      variant: 'embedded',
    },
    {
      name: 'a non-string value',
      reply: async () => answerFlag(42),
      variant: 'embedded',
    },
    {
      name: 'an absent key',
      reply: async () => answer({ firebase_config: {} }),
      variant: 'embedded',
    },
    {
      name: 'a non-object body',
      reply: async () => answer('text'),
      variant: 'embedded',
    },
    {
      name: 'a server error',
      reply: async () => answer({ billing_web_checkout_ui: 'full_page' }, 500),
      variant: 'embedded',
    },
    {
      name: 'a refused request',
      reply: () => Promise.reject(new TypeError('Failed to fetch')),
      variant: 'embedded',
    },
  ])('answers $variant for $name', async ({ reply, variant }) => {
    respondToFetch(FEATURES_URL, reply)
    const { awaitCheckoutUiVariant } = await freshCheckoutUi()

    expect(await awaitCheckoutUiVariant()).toBe(variant)
  })

  it('asks with this session token, pinned to its own workspace, past any cache', async () => {
    respondToFetch(FEATURES_URL, () => answerFlag('full_page'))
    const { awaitCheckoutUiVariant } = await freshCheckoutUi()

    await awaitCheckoutUiVariant()

    expect(h.ensureFresh).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({ workspaceId: 'ws-team' }),
    )
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      FEATURES_URL,
      expect.objectContaining({
        headers: { Authorization: 'Bearer jwt-1' },
        cache: 'no-store',
      }),
    )
  })

  it('fails closed when the answer outruns its budget', async () => {
    vi.useFakeTimers()
    try {
      vi.mocked(fetch).mockImplementation(
        (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError')),
            )
          }),
      )
      const { awaitCheckoutUiVariant } = await freshCheckoutUi()

      const variant = awaitCheckoutUiVariant()
      await vi.advanceTimersByTimeAsync(4000)

      expect(await variant).toBe('embedded')
    } finally {
      vi.useRealTimers()
    }
  })

  it.for<Phase>(['pending', 'signed-out', 'minting', 'error'])(
    'answers embedded for a %s visitor without asking the server',
    async (phase) => {
      h.phase = phase
      const { awaitCheckoutUiVariant } = await freshCheckoutUi()

      expect(await awaitCheckoutUiVariant()).toBe('embedded')
      expect(h.ensureFresh).not.toHaveBeenCalled()
      expect(fetch).not.toHaveBeenCalled()
    },
  )

  it.for<{ name: string; result: SessionResult | undefined }>([
    { name: 'nothing', result: undefined },
    {
      name: 'an error',
      result: { status: 'error', code: 'TOKEN_EXCHANGE_FAILED' },
    },
  ])(
    'answers embedded when the session refresh yields $name',
    async ({ result }) => {
      h.ensureFresh.mockResolvedValue(result)
      const { awaitCheckoutUiVariant } = await freshCheckoutUi()

      expect(await awaitCheckoutUiVariant()).toBe('embedded')
      expect(fetch).not.toHaveBeenCalled()
    },
  )

  it('joins one resolution per user', async () => {
    respondToFetch(FEATURES_URL, () => answerFlag('full_page'))
    const { awaitCheckoutUiVariant } = await freshCheckoutUi()

    const concurrent = await Promise.all([
      awaitCheckoutUiVariant(),
      awaitCheckoutUiVariant(),
      awaitCheckoutUiVariant(),
    ])
    const later = await awaitCheckoutUiVariant()

    expect([...concurrent, later]).toEqual([
      'full_page',
      'full_page',
      'full_page',
      'full_page',
    ])
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('asks again for a different user', async () => {
    respondToFetch(FEATURES_URL, () => answerFlag('embedded'))
    respondToFetch(FEATURES_URL, () => answerFlag('full_page'), { times: 1 })
    const { awaitCheckoutUiVariant } = await freshCheckoutUi()

    expect(await awaitCheckoutUiVariant()).toBe('full_page')
    h.uid = 'uid-2'
    expect(await awaitCheckoutUiVariant()).toBe('embedded')
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('keeps a failed answer for the rest of the tab', async () => {
    respondToFetch(FEATURES_URL, () => answerFlag('full_page'))
    respondToFetch(
      FEATURES_URL,
      () => Promise.reject(new TypeError('Failed to fetch')),
      { times: 1 },
    )
    const { awaitCheckoutUiVariant } = await freshCheckoutUi()

    expect(await awaitCheckoutUiVariant()).toBe('embedded')
    expect(await awaitCheckoutUiVariant()).toBe('embedded')
    expect(fetch).toHaveBeenCalledOnce()
  })

  it.for(['full_page', 'embedded'])(
    'honours a JSON dev override of %s without asking the server',
    async (variant) => {
      localStorage.setItem(
        'ff:billing_web_checkout_ui',
        JSON.stringify(variant),
      )
      const { awaitCheckoutUiVariant } = await freshCheckoutUi()

      expect(await awaitCheckoutUiVariant()).toBe(variant)
      expect(fetch).not.toHaveBeenCalled()
    },
  )

  it('rejects a bare-string dev override and asks the server', async () => {
    localStorage.setItem('ff:billing_web_checkout_ui', 'full_page')
    respondToFetch(FEATURES_URL, () => answerFlag('embedded'))
    const { awaitCheckoutUiVariant } = await freshCheckoutUi()

    expect(await awaitCheckoutUiVariant()).toBe('embedded')
    expect(console.warn).toHaveBeenCalledWith(
      '[ff] Invalid JSON for override "billing_web_checkout_ui":',
      'full_page',
    )
  })

  it('ignores an unrecognised dev override and asks the server', async () => {
    localStorage.setItem('ff:billing_web_checkout_ui', '"banana"')
    respondToFetch(FEATURES_URL, () => answerFlag('full_page'))
    const { awaitCheckoutUiVariant } = await freshCheckoutUi()

    expect(await awaitCheckoutUiVariant()).toBe('full_page')
  })
})

describe('awaitUnifiedBillingSettings', () => {
  it.for<{ name: string; reply: () => Promise<Response>; on: boolean }>([
    {
      name: 'true',
      reply: async () => answer({ unified_billing_settings: true }),
      on: true,
    },
    {
      name: 'false',
      reply: async () => answer({ unified_billing_settings: false }),
      on: false,
    },
    {
      name: 'a non-boolean value',
      reply: async () => answer({ unified_billing_settings: 'true' }),
      on: false,
    },
    {
      name: 'an absent key',
      reply: async () => answer({ firebase_config: {} }),
      on: false,
    },
    {
      name: 'a server error',
      reply: async () => answer({ unified_billing_settings: true }, 500),
      on: false,
    },
    {
      name: 'a refused request',
      reply: () => Promise.reject(new TypeError('Failed to fetch')),
      on: false,
    },
  ])('answers $on for $name', async ({ reply, on }) => {
    respondToFetch(FEATURES_URL, reply)
    const { awaitUnifiedBillingSettings } = await freshCheckoutUi()

    expect(await awaitUnifiedBillingSettings()).toBe(on)
  })

  it('answers false for a signed-out visitor without asking the server', async () => {
    h.phase = 'signed-out'
    const { awaitUnifiedBillingSettings } = await freshCheckoutUi()

    expect(await awaitUnifiedBillingSettings()).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('shares one features read with the checkout UI variant', async () => {
    respondToFetch(FEATURES_URL, () =>
      answer({
        billing_web_checkout_ui: 'full_page',
        unified_billing_settings: true,
      }),
    )
    const { awaitCheckoutUiVariant, awaitUnifiedBillingSettings } =
      await freshCheckoutUi()

    expect(
      await Promise.all([
        awaitCheckoutUiVariant(),
        awaitUnifiedBillingSettings(),
      ]),
    ).toEqual(['full_page', true])
    expect(fetch).toHaveBeenCalledOnce()
  })

  it.for([true, false])(
    'honours a JSON dev override of %s without asking the server',
    async (on) => {
      localStorage.setItem('ff:unified_billing_settings', JSON.stringify(on))
      const { awaitUnifiedBillingSettings } = await freshCheckoutUi()

      expect(await awaitUnifiedBillingSettings()).toBe(on)
      expect(fetch).not.toHaveBeenCalled()
    },
  )
})

describe('awaitPlanChangeCardChoice', () => {
  it.for<{ name: string; reply: () => Promise<Response>; on: boolean }>([
    {
      name: 'true',
      reply: async () => answer({ billing_web_plan_change_card_choice: true }),
      on: true,
    },
    {
      name: 'false',
      reply: async () => answer({ billing_web_plan_change_card_choice: false }),
      on: false,
    },
    {
      name: 'a non-boolean value',
      reply: async () =>
        answer({ billing_web_plan_change_card_choice: 'true' }),
      on: false,
    },
    {
      name: 'an absent key',
      reply: async () => answer({ firebase_config: {} }),
      on: false,
    },
    {
      name: 'a server error',
      reply: async () =>
        answer({ billing_web_plan_change_card_choice: true }, 500),
      on: false,
    },
  ])('answers $on for $name', async ({ reply, on }) => {
    respondToFetch(FEATURES_URL, reply)
    const { awaitPlanChangeCardChoice } = await freshCheckoutUi()

    expect(await awaitPlanChangeCardChoice()).toBe(on)
  })
})

describe('awaitServedPromotion', () => {
  const PROMOTION_URL = 'https://testcloud.comfy.org/api/billing/promotion'

  it.for<{ name: string; reply: () => Promise<Response>; expected: unknown }>([
    {
      name: 'a running promotion',
      reply: async () =>
        answer({
          promotion: {
            promotion_code: 'BLACKFRIDAY26',
            auto_apply: true,
            ends_at: '2026-12-01T08:00:00Z',
          },
        }),
      expected: { promotionCode: 'BLACKFRIDAY26', autoApply: true },
    },
    {
      name: 'a promotion that does not auto-apply',
      reply: async () =>
        answer({ promotion: { promotion_code: 'X', auto_apply: false } }),
      expected: { promotionCode: 'X', autoApply: false },
    },
    {
      name: 'a padded served promotion code',
      reply: async () =>
        answer({
          promotion: { promotion_code: ' SPRING27 ', auto_apply: true },
        }),
      expected: { promotionCode: 'SPRING27', autoApply: true },
    },
    {
      name: 'a non-boolean auto_apply',
      reply: async () =>
        answer({ promotion: { promotion_code: 'X', auto_apply: 'true' } }),
      expected: null,
    },
    {
      name: 'no promotion',
      reply: async () => answer({ promotion: null }),
      expected: null,
    },
    {
      name: 'a promotion without a code',
      reply: async () => answer({ promotion: { auto_apply: true } }),
      expected: null,
    },
    {
      name: 'a server error',
      reply: async () =>
        answer({ promotion: { promotion_code: 'X', auto_apply: true } }, 500),
      expected: null,
    },
    {
      name: 'a refused request',
      reply: () => Promise.reject(new TypeError('Failed to fetch')),
      expected: null,
    },
  ])('answers $expected for $name', async ({ reply, expected }) => {
    respondToFetch(PROMOTION_URL, reply)
    const { awaitServedPromotion } = await freshCheckoutUi()

    expect(await awaitServedPromotion()).toEqual(expected)
  })

  it('gives up on a stalled read after 4 seconds', async () => {
    vi.useFakeTimers()
    onTestFinished(() => void vi.useRealTimers())
    vi.mocked(fetch).mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          )
        }),
    )
    const { awaitServedPromotion } = await freshCheckoutUi()
    const settled = vi.fn()

    void awaitServedPromotion().then(settled)
    await vi.advanceTimersByTimeAsync(4000)

    expect(settled).toHaveBeenCalledExactlyOnceWith(null)
  })

  it('asks anonymously, without minting a session', async () => {
    h.phase = 'signed-out'
    respondToFetch(PROMOTION_URL, async () => answer({ promotion: null }))
    const { awaitServedPromotion } = await freshCheckoutUi()

    await awaitServedPromotion()

    expect(h.ensureFresh).not.toHaveBeenCalled()
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      PROMOTION_URL,
      expect.not.objectContaining({ headers: expect.anything() }),
    )
  })

  it('never auto-applies in a billing handoff tab', async () => {
    const { awaitServedPromotion } = await freshCheckoutUi()
    const { handoffTab } = await import('@/handoff/handoffTab')
    handoffTab.value = { kind: 'ended', ending: 'unconfirmed' }

    expect(await awaitServedPromotion()).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('settleCheckoutUi', () => {
  it.for<{ variant: 'embedded' | 'full_page' }>([
    { variant: 'embedded' },
    { variant: 'full_page' },
  ])('settles a resolving state on $variant', async ({ variant }) => {
    const { settleCheckoutUi } = await freshCheckoutUi()

    expect(settleCheckoutUi({ phase: 'resolving' }, variant)).toEqual({
      phase: 'settled',
      variant,
    })
  })

  it.for<{ settled: CheckoutUiState; late: 'embedded' | 'full_page' }>([
    { settled: { phase: 'settled', variant: 'embedded' }, late: 'full_page' },
    { settled: { phase: 'settled', variant: 'full_page' }, late: 'embedded' },
  ])(
    'keeps a settled state when $late arrives late',
    async ({ settled, late }) => {
      const { settleCheckoutUi } = await freshCheckoutUi()

      expect(settleCheckoutUi(settled, late)).toBe(settled)
    },
  )
})

describe('awaitInPageTopup', () => {
  it.for([true, false])(
    'follows unified_billing_settings: %s outside a handoff tab',
    async (on) => {
      respondToFetch(FEATURES_URL, async () =>
        answer({ unified_billing_settings: on }),
      )
      const { awaitInPageTopup } = await freshCheckoutUi()

      expect(await awaitInPageTopup()).toBe(on)
    },
  )
})

describe('in a billing handoff tab', () => {
  async function handoffCheckoutUi(
    read: () => Promise<'embedded' | 'full_page' | undefined>,
  ) {
    const checkoutUi = await freshCheckoutUi()
    const { handoffTab } = await import('@/handoff/handoffTab')
    handoffTab.value = { kind: 'ended', ending: 'unconfirmed' }
    checkoutUi.provideHandoffCheckoutUiRead(read)
    return checkoutUi
  }

  it.for([
    { served: 'full_page', expected: 'full_page' },
    { served: 'embedded', expected: 'embedded' },
    { served: undefined, expected: 'embedded' },
  ] as const)(
    'renders $expected when billing capabilities serve $served',
    async ({ served, expected }) => {
      const { awaitCheckoutUiVariant } = await handoffCheckoutUi(() =>
        Promise.resolve(served),
      )

      await expect(awaitCheckoutUiVariant()).resolves.toBe(expected)
      expect(h.ensureFresh).not.toHaveBeenCalled()
      expect(fetch).not.toHaveBeenCalled()
    },
  )

  it('fails closed when the capabilities read rejects', async () => {
    const { awaitCheckoutUiVariant } = await handoffCheckoutUi(() =>
      Promise.reject(new Error('offline')),
    )

    await expect(awaitCheckoutUiVariant()).resolves.toBe('embedded')
  })

  it('asks billing capabilities once per tab', async () => {
    const read = vi.fn(() => Promise.resolve('full_page' as const))
    const { awaitCheckoutUiVariant } = await handoffCheckoutUi(read)

    await awaitCheckoutUiVariant()
    await awaitCheckoutUiVariant()

    expect(read).toHaveBeenCalledOnce()
  })

  it('ignores a dev override for the served variant', async () => {
    localStorage.setItem(
      'ff:billing_web_checkout_ui',
      JSON.stringify('full_page'),
    )
    const { awaitCheckoutUiVariant } = await handoffCheckoutUi(() =>
      Promise.resolve('embedded'),
    )

    await expect(awaitCheckoutUiVariant()).resolves.toBe('embedded')
  })

  it('pays top-ups in the page without asking Cloud', async () => {
    const { awaitInPageTopup } = await handoffCheckoutUi(() =>
      Promise.resolve('full_page'),
    )

    await expect(awaitInPageTopup()).resolves.toBe(true)
    expect(h.ensureFresh).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('reads unified billing settings as off without asking Cloud', async () => {
    localStorage.setItem('ff:unified_billing_settings', JSON.stringify(true))
    const { awaitUnifiedBillingSettings } = await handoffCheckoutUi(() =>
      Promise.resolve('full_page'),
    )

    await expect(awaitUnifiedBillingSettings()).resolves.toBe(false)
    expect(h.ensureFresh).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('hosted top-up methods', () => {
  function liveHostedMethodsHandoff(userId = 'uid-1') {
    return {
      kind: 'session' as const,
      session: {
        token: 'scoped-' + userId,
        expiresAt: Date.parse('2099-01-01T00:00:00Z'),
        userId,
        email: userId + '@example.com',
        workspace: { id: 'ws-team', name: 'Team', type: 'team' as const },
        role: 'owner' as const,
      },
    }
  }

  it.for([true, false])(
    'keeps the normal-session flag decision %s',
    async (on) => {
      const checkoutUi = await freshCheckoutUi()
      respondToFetch(FEATURES_URL, () =>
        answer({ billing_web_topup_hosted_methods: on }),
      )

      await expect(checkoutUi.awaitTopupHostedMethods()).resolves.toBe(on)
    },
  )

  it.for([
    { name: 'enabled', served: true, expected: true },
    { name: 'disabled', served: false, expected: false },
    { name: 'absent', served: undefined, expected: false },
  ])(
    'uses the handoff actor capability when $name',
    async ({ served, expected }) => {
      const checkoutUi = await freshCheckoutUi()
      const { handoffTab } = await import('@/handoff/handoffTab')
      handoffTab.value = liveHostedMethodsHandoff()
      const read = vi.fn(async () => served)
      checkoutUi.provideHandoffTopupHostedMethodsRead(read)

      await expect(checkoutUi.awaitTopupHostedMethods()).resolves.toBe(expected)
      await expect(checkoutUi.awaitTopupHostedMethods()).resolves.toBe(expected)
      expect(read).toHaveBeenCalledOnce()
      expect(h.ensureFresh).not.toHaveBeenCalled()
      expect(fetch).not.toHaveBeenCalled()
    },
  )

  it('reads a replacement handoff instead of reusing the previous actor decision', async () => {
    const checkoutUi = await freshCheckoutUi()
    const { handoffTab } = await import('@/handoff/handoffTab')
    handoffTab.value = liveHostedMethodsHandoff()
    checkoutUi.provideHandoffTopupHostedMethodsRead(
      vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false),
    )

    await expect(checkoutUi.awaitTopupHostedMethods()).resolves.toBe(true)
    handoffTab.value = liveHostedMethodsHandoff('uid-2')
    await expect(checkoutUi.awaitTopupHostedMethods()).resolves.toBe(false)
  })

  it('discards an allowed decision that arrives after the handoff changes', async () => {
    const checkoutUi = await freshCheckoutUi()
    const { handoffTab } = await import('@/handoff/handoffTab')
    handoffTab.value = liveHostedMethodsHandoff()
    let resolve = (_allowed: boolean) => {}
    const promise = new Promise<boolean>((settle) => {
      resolve = settle
    })
    checkoutUi.provideHandoffTopupHostedMethodsRead(() => promise)

    const decision = checkoutUi.awaitTopupHostedMethods()
    handoffTab.value = liveHostedMethodsHandoff('uid-2')
    resolve(true)

    await expect(decision).resolves.toBe(false)
  })

  it('hides hosted methods when the handoff ends after an allowed decision', async () => {
    const checkoutUi = await freshCheckoutUi()
    const { handoffTab } = await import('@/handoff/handoffTab')
    handoffTab.value = liveHostedMethodsHandoff()
    checkoutUi.provideHandoffTopupHostedMethodsRead(async () => true)

    await expect(checkoutUi.awaitTopupHostedMethods()).resolves.toBe(true)
    handoffTab.value = { kind: 'ended', ending: 'unconfirmed' }
    await expect(checkoutUi.awaitTopupHostedMethods()).resolves.toBe(false)
  })

  it('fails closed on handoff capability errors without another auth rail', async () => {
    const checkoutUi = await freshCheckoutUi()
    const { handoffTab } = await import('@/handoff/handoffTab')
    handoffTab.value = liveHostedMethodsHandoff()
    checkoutUi.provideHandoffTopupHostedMethodsRead(() =>
      Promise.reject(new Error('capabilities unavailable')),
    )

    await expect(checkoutUi.awaitTopupHostedMethods()).resolves.toBe(false)
    expect(h.ensureFresh).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })
})
