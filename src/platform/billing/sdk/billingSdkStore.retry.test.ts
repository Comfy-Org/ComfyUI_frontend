import {
  BILLING_STATUS_ROUTE,
  CAPABILITIES_ROUTE,
  CREDITS_ROUTE,
  TOPUP_ROUTE,
  operationRoute,
} from '@comfyorg/account-core/billing'
import type {
  AccountCredential,
  SessionSnapshot,
} from '@comfyorg/account-core/session'
import { fromPartial } from '@total-typescript/shoehorn'
import type { User } from 'firebase/auth'
import { beforeEach, expect, it, vi } from 'vitest'

import {
  stubAccountIdentityPort,
  stubFirebaseAuthHarness,
} from '@/platform/auth/__tests__/stubAccountIdentityPort'
import { useWorkspaceAuthStore } from '@/platform/auth/workspace/workspaceAuthStore'
import { billingApi } from '@/platform/billing/api/billingApi'

import { useBillingSdkStore } from './billingSdkStore'

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@/platform/billing/api/billingApi'))
vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))
vi.mock(import('@/platform/settings/composables/useSettingsDialog'))
vi.mock(import('firebase/auth'))

const CREDENTIAL: AccountCredential = {
  token: 'workspace-jwt',
  expiresAt: Date.now() + 60 * 60 * 1000,
  uid: 'uid-1',
  workspace: { id: 'ws-1', name: 'Personal', type: 'personal' },
  role: 'owner',
  permissions: ['workspace:read'],
}

const SNAPSHOT: SessionSnapshot<User> = {
  phase: 'authenticated',
  user: fromPartial<User>({ uid: 'uid-1' }),
  session: CREDENTIAL,
}

beforeEach(() => {
  stubAccountIdentityPort()
  stubFirebaseAuthHarness()
  const session = useWorkspaceAuthStore().getUnifiedSessionClient()
  vi.spyOn(session, 'getSnapshot').mockReturnValue(SNAPSHOT)
  vi.spyOn(session, 'ensureFresh').mockResolvedValue({
    status: 'ok',
    session: CREDENTIAL,
  })
  vi.spyOn(session, 'remint').mockResolvedValue({
    status: 'ok',
    session: CREDENTIAL,
  })
})

it.for([
  { hold: 'balance', posts: 0, expected: undefined },
  { hold: 'unauthorized', posts: 1, expected: undefined },
  {
    hold: 'accepted',
    posts: 1,
    expected: {
      status: 'completed',
      billing_op_id: 'op-1',
      topup_id: '',
      amount_cents: 11_400,
    },
  },
])(
  'sends $posts top-up requests when dispatch is canceled during $hold',
  async ({ hold, posts, expected }) => {
    const facts = await billingApi.getBillingCapabilities()
    const scope = new AbortController()
    let release = () => {}
    const paused = new Promise<void>((resolve) => {
      release = resolve
    })
    const waiting = vi.fn()
    let submitted = 0
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.endsWith(BILLING_STATUS_ROUTE))
        return Response.json(await billingApi.getBillingStatus())
      if (url.endsWith(CAPABILITIES_ROUTE))
        return Response.json({
          ...facts,
          capabilities: { ...facts.capabilities, can_top_up: true },
          resolved_for: { user_id: 'uid-1', workspace_id: 'ws-1' },
          expires_at: new Date(Date.now() + 60_000).toISOString(),
        })
      if (url.endsWith(CREDITS_ROUTE)) {
        if (hold === 'balance') {
          waiting()
          await paused
        }
        return Response.json({
          amount_micros: submitted > 0 ? 2_000_000 : 1_000_000,
          currency: 'USD',
        })
      }
      if (url.endsWith(TOPUP_ROUTE) && init?.method === 'POST') {
        submitted++
        waiting()
        await paused
        if (hold === 'unauthorized') return new Response(null, { status: 401 })
        return Response.json({
          amount_cents: 11_400,
          billing_op_id: 'op-1',
          status: 'pending',
          topup_id: 'topup-1',
        })
      }
      if (url.endsWith(operationRoute('op-1')))
        return Response.json({
          id: 'op-1',
          started_at: '2026-09-14T00:00:00.000Z',
          status: 'succeeded',
        })
      return new Response(null, { status: 404 })
    })

    const result = useBillingSdkStore().createTopup(11_400, scope.signal)
    await vi.waitFor(() => expect(waiting).toHaveBeenCalledOnce())
    scope.abort()
    release()

    await expect(result).resolves.toEqual(expected)
    expect(submitted).toBe(posts)
  },
)

it('reads the balance again after a 503 through the store wiring', async () => {
  vi.useFakeTimers()
  const answers = [
    new Response(null, { status: 503 }),
    Response.json({ amount_micros: 1_000_000, currency: 'USD' }),
  ]
  vi.mocked(fetch).mockImplementation(async (input) => {
    expect(String(input)).toContain(CREDITS_ROUTE)
    const answer = answers.shift()
    if (!answer) throw new Error('fetch called more times than scripted')
    return answer
  })

  const pending = useBillingSdkStore().readBalance()
  await vi.advanceTimersByTimeAsync(10_000)

  expect(await pending).toMatchObject({
    status: 'ok',
    value: { amount_micros: 1_000_000 },
  })
  expect(fetch).toHaveBeenCalledTimes(2)
})
