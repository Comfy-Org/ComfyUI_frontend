const PREVIEW_HOST = 'sb122-tax-billing.comfy.org'
const PREVIEW_CLOUD = 'https://pr-22415.testenvs.comfy.org'

beforeEach(() => {
  vi.resetModules()
  vi.stubEnv('VITE_BILLING_ENV', '')
})

it.for([
  {
    name: 'Back to the preview workspace before payment',
    input: { target: 'comfyui_workspace' },
    suffix: '/?workspace=ws-team'
  },
  {
    name: 'back to preview billing with the operation after payment',
    input: {
      target: 'platform_billing',
      result: 'success',
      reference: 'op_1'
    },
    suffix:
      '/?settings=plan-credits&workspace=ws-team&billing_result=success&billing_ref=op_1'
  }
] as const)('sends the customer $name', async ({ input, suffix }) => {
  vi.stubGlobal('location', { hostname: PREVIEW_HOST })
  const { buildBillingWebReturnUrl } = await import('@/entry/returnUrl')

  expect(
    buildBillingWebReturnUrl({ ...input, workspace: 'ws-team' })?.href
  ).toBe(`${PREVIEW_CLOUD}${suffix}`)
})

it('opens preview billing settings when checkout offers View plans', async () => {
  vi.stubGlobal('location', { hostname: PREVIEW_HOST })
  const { platformPlansUrl } = await import('@/checkout/platformLinks')

  expect(platformPlansUrl({ correlationId: 'cj_1' }, 'ws-team')).toBe(
    `${PREVIEW_CLOUD}/?settings=plan-credits&correlation_id=cj_1&workspace=ws-team`
  )
})

it('opens the preview Team picker without an unpaired pricing stop', async () => {
  vi.stubGlobal('location', { hostname: PREVIEW_HOST })
  const { platformPlansUrl } = await import('@/checkout/platformLinks')
  expect(platformPlansUrl({ teamCreditStopId: 'team_700' }, 'ws-team')).toBe(
    `${PREVIEW_CLOUD}/?settings=plan-credits&pricing=team&workspace=ws-team`
  )
})

it('keeps the shared test Platform billing destination', async () => {
  vi.stubGlobal('location', { hostname: 'testbilling.comfy.org' })
  const { buildBillingWebReturnUrl } = await import('@/entry/returnUrl')

  expect(
    buildBillingWebReturnUrl({
      target: 'platform_billing',
      workspace: 'ws-team'
    })?.href
  ).toBe('https://testplatform.comfy.org/profile/billing?workspace=ws-team')
})
