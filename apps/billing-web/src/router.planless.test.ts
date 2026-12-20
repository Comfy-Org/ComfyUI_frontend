import { createMemoryHistory } from 'vue-router'

import type { WebEntryBounceTarget } from '@comfyorg/account-core/billing'
import type { BillingEnvironment } from '@comfyorg/billing-contract'
import { respondToFetch } from '@comfyorg/test-utils/fetch'

import type { BillingWebSessionPhase } from '@/session/sessionPhase'

const h = vi.hoisted(() => ({
  livePhase: undefined as BillingWebSessionPhase | undefined,
  bind: vi.fn<(workspaceId: string) => void>(),
  track: vi.fn<(event: unknown) => void>(),
}))

vi.mock<unknown>(import('@/telemetry/billingWebTelemetry'), () => ({
  billingWebTelemetry: { trackBillingEvent: h.track },
}))

vi.mock<unknown>(import('@/session/billingWebAuth'), () => ({
  billingWebPhase: () => h.livePhase ?? 'pending',
  billingWebLivePhase: {
    get value() {
      return h.livePhase
    },
  },
  onBillingWebEntryWorkspace: h.bind,
}))

vi.mock<unknown>(import('@/session/billingWebSession'), () => ({
  billingWebSessionClient: () => ({
    getSnapshot: () =>
      h.livePhase === 'authenticated'
        ? {
            phase: 'authenticated',
            user: { uid: 'uid-1' },
            session: { uid: 'uid-1', workspace: { id: 'ws_personal' } },
          }
        : { phase: h.livePhase ?? 'pending', user: null, session: undefined },
    ensureFresh: async () => ({
      status: 'ok',
      session: { token: 'jwt-1', uid: 'uid-1' },
    }),
  }),
}))

const FEATURES_URL = 'https://testcloud.comfy.org/api/features'

function flagAnswers(variant: string) {
  if (variant === 'unreachable') {
    respondToFetch(FEATURES_URL, () =>
      Promise.reject(new TypeError('Failed to fetch')),
    )
    return
  }
  respondToFetch(FEATURES_URL, () =>
    Response.json({ billing_web_checkout_ui: variant }),
  )
}

const PLANLESS =
  '/v1/checkout?product=comfyui&return_to=comfyui_workspace&workspace=ws-team'
const PLATFORM_PLANS =
  'https://testplatform.comfy.org/settings/billing/plans?workspace=ws-team'
const PLANLESS_BOUNCE = {
  operation: 'web_entry',
  stage: 'bounced',
  outcome: 'pending',
  reason: 'planless_checkout',
  to: 'pricing_table',
}

beforeEach(() => {
  sessionStorage.clear()
  vi.resetModules()
  h.bind.mockReset()
  h.track.mockReset()
})

async function openPlanless(
  visitor: {
    livePhase: BillingWebSessionPhase | undefined
    flag: string
  },
  path: string = PLANLESS,
) {
  h.livePhase = visitor.livePhase
  flagAnswers(visitor.flag)
  const { createBillingRouter } = await import('@/router')
  const { useBillingEntry } = await import('@/entry/billingEntry')
  const leave = vi.fn()
  const router = createBillingRouter(
    createMemoryHistory(),
    undefined,
    undefined,
    leave,
  )
  await router.push(path)
  return { router, leave, ...useBillingEntry() }
}

describe('a checkout link that names no plan', () => {
  it.for<{
    name: string
    livePhase: BillingWebSessionPhase | undefined
    flag: string
  }>([
    {
      name: 'a signed-out visitor',
      livePhase: 'signed-out',
      flag: 'embedded',
    },
    {
      name: 'a signed-out visitor on the flag',
      livePhase: 'signed-out',
      flag: 'full_page',
    },
    {
      name: 'a page load whose sign-in mode is undecided',
      livePhase: undefined,
      flag: 'full_page',
    },
    {
      name: 'a restored identity with no session minted yet',
      livePhase: 'pending',
      flag: 'full_page',
    },
    {
      name: 'an identity still minting',
      livePhase: 'minting',
      flag: 'full_page',
    },
    {
      name: 'a sign-in that failed',
      livePhase: 'error',
      flag: 'full_page',
    },
  ])(
    'sends $name straight to Platform Plans, without asking for a session or the flag',
    async (visitor) => {
      const { router, leave } = await openPlanless(visitor)

      expect(leave).toHaveBeenCalledExactlyOnceWith(PLATFORM_PLANS)
      expect(router.currentRoute.value.path).not.toBe('/sign-in')
      expect(h.bind).not.toHaveBeenCalled()
      expect(fetch).not.toHaveBeenCalled()
      expect(h.track).toHaveBeenCalledExactlyOnceWith(PLANLESS_BOUNCE)
    },
  )

  it.for(['embedded', 'unreachable'])(
    'sends a signed-in customer whose flag reads %s to Platform Plans',
    async (flag) => {
      const { router, leave } = await openPlanless({
        livePhase: 'authenticated',
        flag,
      })

      expect(leave).toHaveBeenCalledExactlyOnceWith(PLATFORM_PLANS)
      expect(router.currentRoute.value.path).not.toBe('/sign-in')
      expect(h.bind).not.toHaveBeenCalled()
      expect(h.track).toHaveBeenCalledExactlyOnceWith(PLANLESS_BOUNCE)
    },
  )

  it('keeps it for the full page when a signed-in customer is on the flag', async () => {
    const { router, leave, entry, error } = await openPlanless({
      livePhase: 'authenticated',
      flag: 'full_page',
    })

    expect(leave).not.toHaveBeenCalled()
    expect(h.bind).toHaveBeenCalledExactlyOnceWith('ws-team')
    expect(router.currentRoute.value.path).toBe('/v1/checkout')
    expect(entry.value).toMatchObject({
      intent: 'checkout',
      workspaceId: 'ws-team',
    })
    expect(entry.value?.plan).toBeUndefined()
    expect(error.value).toBeUndefined()
    expect(h.track).toHaveBeenCalledExactlyOnceWith({
      operation: 'web_entry',
      stage: 'received',
      outcome: 'pending',
      intent: 'checkout',
      product: 'comfyui',
      has_plan: false,
    })
  })
})

describe('where a checkout link that names no plan sends the customer to pick one', () => {
  const SIGNED_OUT = { livePhase: 'signed-out', flag: 'embedded' } as const

  it.for<{
    name: string
    env: BillingEnvironment
    query: string
    destination: string
    to: WebEntryBounceTarget
  }>([
    {
      name: 'a cloud link to Platform Plans',
      env: 'staging',
      query: 'product=comfyui&return_to=comfyui_workspace&workspace=ws-1',
      destination:
        'https://stagingplatform.comfy.org/settings/billing/plans?workspace=ws-1',
      to: 'pricing_table',
    },
    {
      name: 'a cloud link without a return_to to Platform Plans',
      env: 'production',
      query: 'product=comfyui',
      destination: 'https://platform.comfy.org/settings/billing/plans',
      to: 'pricing_table',
    },
    {
      name: 'a cloud link that names a team to the Team tab on Platform Plans',
      env: 'staging',
      query:
        'product=comfyui&return_to=comfyui_workspace&workspace=ws-1&team_credit_stop_id=stop_700',
      destination:
        'https://stagingplatform.comfy.org/settings/billing/plans?pricing=team&stop=stop_700&workspace=ws-1',
      to: 'pricing_table',
    },
    {
      name: 'a platform link to its return_to',
      env: 'staging',
      query: 'product=platform&return_to=platform_account&workspace=ws-1',
      destination: 'https://stagingplatform.comfy.org/?workspace=ws-1',
      to: 'platform_account',
    },
    {
      name: 'a test-family platform link to its return_to',
      env: 'test',
      query: 'product=platform&return_to=platform_account',
      destination: 'https://testplatform.comfy.org/',
      to: 'platform_account',
    },
    {
      name: 'a platform link to a return_to in another product',
      env: 'production',
      query: 'product=platform&return_to=comfyui_credits',
      destination: 'https://cloud.comfy.org/?settings=plan-credits',
      to: 'comfyui_credits',
    },
    {
      name: 'a platform link with an unregistered return_to to the platform billing page',
      env: 'staging',
      query: 'product=platform&return_to=https://evil.test&workspace=ws-1',
      destination:
        'https://stagingplatform.comfy.org/profile/billing?workspace=ws-1',
      to: 'platform_billing',
    },
    {
      name: 'a platform link without a return_to to the platform billing page',
      env: 'production',
      query: 'product=platform',
      destination: 'https://platform.comfy.org/profile/billing',
      to: 'platform_billing',
    },
  ])('sends $name', async ({ env, query, destination, to }) => {
    vi.stubEnv('VITE_BILLING_ENV', env)

    const { router, leave } = await openPlanless(
      SIGNED_OUT,
      `/v1/checkout?${query}`,
    )

    expect(leave).toHaveBeenCalledExactlyOnceWith(destination)
    expect(router.currentRoute.value.path).not.toBe('/sign-in')
    expect(h.bind).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    expect(h.track).toHaveBeenCalledExactlyOnceWith({
      ...PLANLESS_BOUNCE,
      to,
    })
  })
})

describe('a planless checkout link the customer navigates away from', () => {
  const LATER =
    '/v1/subscription?product=comfyui&return_to=comfyui_workspace&workspace=ws-other'

  it.for(['full_page', 'embedded'])(
    'leaves the later page alone when the flag answers %s afterwards',
    async (variant) => {
      h.livePhase = 'authenticated'
      let answerFlag: (response: Response) => void = () => undefined
      vi.mocked(fetch).mockReturnValueOnce(
        new Promise((resolve) => {
          answerFlag = resolve
        }),
      )
      const { createBillingRouter } = await import('@/router')
      const { useBillingEntry } = await import('@/entry/billingEntry')
      const leave = vi.fn()
      const router = createBillingRouter(
        createMemoryHistory(),
        undefined,
        undefined,
        leave,
      )

      const planless = router.push(PLANLESS)
      await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
      await router.push(LATER)
      answerFlag(
        new Response(JSON.stringify({ billing_web_checkout_ui: variant })),
      )
      await planless

      expect(leave).not.toHaveBeenCalled()
      expect(h.bind).toHaveBeenCalledExactlyOnceWith('ws-other')
      expect(router.currentRoute.value.path).toBe('/v1/subscription')
      expect(useBillingEntry().entry.value).toMatchObject({
        intent: 'subscription',
        workspaceId: 'ws-other',
      })
      expect(h.track).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ stage: 'received', intent: 'subscription' }),
      )
    },
  )
})
