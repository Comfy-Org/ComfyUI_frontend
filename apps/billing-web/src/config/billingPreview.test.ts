const ALIAS = 'sb122-tax-billing.comfy.org'
const PREVIEW = 'https://pr-22415.testenvs.comfy.org'

beforeEach(() => {
  vi.resetModules()
  vi.stubGlobal('location', new URL(`https://${ALIAS}`))
  vi.stubEnv('VITE_BILLING_ENV', 'production')
  vi.stubEnv('VITE_STRIPE_PUBLISHABLE_KEY', 'pk_test_shared')
})

it('pins the preview to its isolated Cloud backend even with production build settings', async () => {
  const config = await import('@/config/env')
  expect(config.BILLING_WEB_ENV).toBe('test')
  expect(config.CLOUD_BASE_URL).toBe(PREVIEW)
  expect(config.CLOUD_FORGOT_PASSWORD_URL).toBe(
    `${PREVIEW}/cloud/forgot-password`,
  )
  expect(config.resolveHostEnv(ALIAS)).toBeUndefined()
})

it.for([
  ['pk_test_sandbox', 'pk_test_sandbox'],
  ['pk_live_example', undefined],
  ['pk_test_', undefined],
  [undefined, undefined],
] as const)(
  'uses only a sandbox key from the preview features response (%s)',
  async ([key, expected]) => {
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({ stripe_publishable_key: key }),
    )
    const { billingWebStripeKey, awaitBillingWebStripeKey } =
      await import('@/config/stripeKey')
    expect(billingWebStripeKey()).toBeUndefined()
    await expect(awaitBillingWebStripeKey()).resolves.toBe(expected)
    expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url))).toEqual([
      `${PREVIEW}/api/features`,
    ])
  },
)

it.for([
  ['billing.comfy.org', 'https://cloud.comfy.org'],
  ['stagingbilling.comfy.org', 'https://stagingcloud.comfy.org'],
  ['testbilling.comfy.org', 'https://testcloud.comfy.org'],
  ['sb122-tax-billing.comfy.org.example.org', 'https://testcloud.comfy.org'],
  ['other-sb122-tax-billing.comfy.org', 'https://testcloud.comfy.org'],
])(
  'preserves regular routing and fallback on %s',
  async ([hostname, origin]) => {
    vi.stubGlobal('location', new URL(`https://${hostname}`))
    vi.stubEnv('VITE_BILLING_ENV', '')
    const config = await import('@/config/env')
    expect(config.CLOUD_BASE_URL).toBe(origin)
    expect(config.STRIPE_PUBLISHABLE_KEY).toBe('pk_test_shared')
  },
)

it('routes plan selection and billing to the preview workspace', async () => {
  const { platformPlansUrl, platformBillingUrl } =
    await import('@/checkout/platformLinks')
  expect(
    platformPlansUrl(
      { teamCreditStopId: 'team_700', correlationId: 'cj_1' },
      'ws-team',
    ),
  ).toBe(`${PREVIEW}/?pricing=team&correlation_id=cj_1&workspace=ws-team`)
  expect(platformBillingUrl('ws-team')).toBe(
    `${PREVIEW}/?settings=plan-credits&workspace=ws-team`,
  )
})

it.for([
  ['comfyui_workspace', '/?'],
  ['comfyui_credits', '/?settings=plan-credits&'],
  ['platform_account', '/?'],
  ['platform_billing', '/?settings=plan-credits&'],
])(
  'keeps %s in the preview with the workspace and payment result',
  async ([target, path]) => {
    const { buildBillingWebReturnUrl } = await import('@/entry/returnUrl')
    expect(
      buildBillingWebReturnUrl({
        target,
        workspace: 'ws-team',
        result: 'success',
        reference: 'op_1',
      })?.href,
    ).toBe(
      `${PREVIEW}${path}workspace=ws-team&billing_result=success&billing_ref=op_1`,
    )
  },
)

it('rejects a caller-supplied destination on the preview', async () => {
  const { buildBillingWebReturnUrl } = await import('@/entry/returnUrl')
  expect(
    buildBillingWebReturnUrl({
      target: 'https://example.org',
      workspace: 'ws-team',
    }),
  ).toBeUndefined()
})

it('leaves the key unavailable during a preview outage', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 503 }))
  const { awaitBillingWebStripeKey } = await import('@/config/stripeKey')
  await expect(awaitBillingWebStripeKey()).resolves.toBeUndefined()
})

it('routes a planless entry back to the preview before sign-in', async () => {
  const { createMemoryHistory } = await import('vue-router')
  const { createBillingRouter } = await import('@/router')
  const leave = vi.fn()
  const router = createBillingRouter(
    createMemoryHistory(),
    () => 'signed-out',
    vi.fn(),
    leave,
  )

  await router.push(
    '/v1/checkout?product=platform&return_to=platform_billing&workspace=ws-team',
  )

  expect(leave).toHaveBeenCalledExactlyOnceWith(
    `${PREVIEW}/?settings=plan-credits&workspace=ws-team`,
  )
})
