import {
  createFakeWebSessionEndpoint,
  createTestIdentity,
  fakeWebSessionUser,
} from '@comfyorg/account-core/testing'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import type { User } from 'firebase/auth'
import { createMemoryHistory } from 'vue-router'

import { createBillingI18n } from '@/i18n'

import { scenario } from './scenario'

const alias = 'https://sb122-tax-billing.comfy.org'
const cloud = 'https://pr-22415.testenvs.comfy.org'
const path = '/qa/c16-reload'
const entry =
  '/v1/subscription?product=comfyui&return_to=comfyui_workspace&workspace='

vi.mock(import('@/config/firebase'), () => ({
  resolveBillingWebIdentity: async () => {
    const user: User = {
      uid: 'offline-c16-login',
      getIdToken: async () => 'offline',
      displayName: null,
      email: null,
      emailVerified: true,
      isAnonymous: false,
      metadata: {},
      phoneNumber: null,
      photoURL: null,
      providerData: [],
      providerId: 'firebase',
      refreshToken: '',
      tenantId: null,
      getIdTokenResult: vi.fn(),
      delete: vi.fn(),
      reload: vi.fn(),
      toJSON: () => ({}),
    }
    const restore = (callback: (value: User | null) => void) => {
      queueMicrotask(() => callback(user))
      return () => undefined
    }
    return {
      ...createTestIdentity<User>({ onUserChanged: restore }),
      currentUser: () => user,
      onTokenChanged: restore,
      initialize: vi.fn(),
      signInWithGoogle: vi.fn(),
      signInWithGitHub: vi.fn(),
      signInWithEmail: vi.fn(),
      signInWithCustomToken: vi.fn(),
      createUserWithEmail: vi.fn(),
      sendPasswordReset: vi.fn(),
      updatePassword: vi.fn(),
      signOut: vi.fn(),
    }
  },
}))

vi.mock(import('./pins'), () => import('./__fixtures__/pins'))

beforeEach(() => {
  vi.resetModules()
  vi.setSystemTime(new Date('2027-01-02T00:00:00Z'))
  vi.stubGlobal('location', new URL(alias + path))
  vi.stubGlobal('navigator', {
    locks: {
      request: async (
        _key: string,
        _opts: unknown,
        run: (lock: object) => Promise<unknown>,
      ) => run({}),
    },
  })
})

afterEach(() => {
  localStorage.clear()
  sessionStorage.clear()
})

async function routerFor(
  phase: 'authenticated' | 'pending' | 'signed-out' = 'authenticated',
) {
  const { createBillingRouter } = await import('@/router')
  const bind = vi.fn()
  const router = createBillingRouter(createMemoryHistory(), () => phase, bind)
  return { router, bind }
}

it.for([
  'https://billing.comfy.org',
  'https://testbilling.comfy.org',
  'https://stagingbilling.comfy.org',
  alias + '.invalid',
  alias + ':444',
  'http://sb122-tax-billing.comfy.org',
])('registers no owner route on %s', async (origin) => {
  vi.stubGlobal('location', new URL(origin + path))
  const { router } = await routerFor()
  await router.push(path)
  expect(router.currentRoute.value.name).toBe('entry-error')
})
it.for(['?workspace=another', '#x', '/', '?x=1'])(
  'discards %s without rebinding',
  async (suffix) => {
    const { router, bind } = await routerFor()
    await router.push(path + suffix)
    expect(router.currentRoute.value.fullPath).toBe('/')
    expect(bind).not.toHaveBeenCalled()
  },
)
it.for(['signed-out', 'pending'] as const)(
  'requires sign-in from %s',
  async (phase) => {
    const { router } = await routerFor(phase)
    await router.push(path)
    expect(router.currentRoute.value.path).toBe('/sign-in')
    expect(router.currentRoute.value.query.returnTo).toBe(path)
  },
)
it('keeps ordinary entries, rejects the retired path and clears stale errors', async () => {
  const { router, bind } = await routerFor()
  const { useBillingEntry } = await import('@/entry/billingEntry')
  await router.push('/qa/limit-reload')
  expect(router.currentRoute.value.name).toBe('entry-error')
  await router.push(path)
  expect(router.currentRoute.value.name).toBe('c16-reload')
  expect(useBillingEntry().error.value).toBeUndefined()
  await router.push(entry + 'ws-ordinary')
  expect(router.currentRoute.value.name).toBe('subscription')
  expect(bind).toHaveBeenCalledExactlyOnceWith('ws-ordinary')
})

type Protocol = 'web-session' | 'session-client'
type Fixture = ReturnType<typeof scenario>

function sessionResponse(url: URL, mode: Protocol, env: Fixture) {
  if (url.pathname === '/api/features')
    return Response.json({
      web_session_probe: mode === 'web-session',
      unified_web_session: mode === 'web-session',
      firebase_config: {
        apiKey: 'synthetic',
        authDomain: 'local.invalid',
        projectId: 'local',
        appId: 'synthetic',
      },
    })
  if (url.pathname === '/api/workspaces/current')
    return Response.json({
      auth_method: 'session',
      id: env.tab.bound,
      name: 'Synthetic',
      type: 'team',
      role: 'owner',
    })
  if (url.pathname === '/api/auth/token')
    return Response.json({
      token: 'offline',
      permissions: ['workspace:read'],
      expires_at: '2027-01-02T01:30:00Z',
      user_id: 'offline-c16-subject',
      workspace: { id: env.tab.bound, name: 'Synthetic', type: 'team' },
      role: 'owner',
    })
  return undefined
}

async function billingResponse(
  env: Fixture,
  route: string,
  init: RequestInit,
  refusePut: boolean,
) {
  if (init.method === 'PUT' && refusePut)
    return Response.json({ code: 'csrf_invalid' }, { status: 403 })
  const request =
    init.method === 'PUT'
      ? { method: 'PUT' as const, route, body: JSON.parse(String(init.body)) }
      : { method: 'GET' as const, route }
  const result = await env.session.transport(request, () => true)
  if (result.status !== 'ok') return new Response(null, { status: 409 })
  return Response.json(result.value.body)
}

function sandbox(mode: Protocol, initial: Fixture, peer?: Fixture) {
  const endpoint = createFakeWebSessionEndpoint({
    state: {
      kind: 'live',
      user: fakeWebSessionUser({ id: 'offline-c16-subject' }),
    },
  })
  const control = { refusePut: false }
  const calls: {
    url: string
    method: string
    workspace: string | null
    cache?: string
    redirect?: string
  }[] = []
  const bad: string[] = []
  vi.mocked(fetch).mockImplementation(async (input, init = {}) => {
    const url = new URL(String(input))
    if (url.origin !== cloud) {
      bad.push('unexpected origin')
      return new Response(null, { status: 403 })
    }
    const workspace = new Headers(init.headers).get('X-Comfy-Workspace-ID')
    const env = peer && workspace === peer.tab.bound ? peer : initial
    if (url.pathname === '/api/auth/session') return endpoint.fetch(input, init)
    const identity = sessionResponse(url, mode, env)
    if (identity) return identity
    if (!url.pathname.startsWith('/api/billing/')) {
      bad.push('unexpected path')
      return new Response(null, { status: 403 })
    }
    const route = url.pathname.slice(4) + url.search
    calls.push({
      url: route,
      method: init.method ?? 'GET',
      workspace,
      cache: init.cache,
      redirect: init.redirect,
    })
    return billingResponse(env, route, init, control.refusePut)
  })
  return { control, calls, bad }
}

async function visit(
  mode: Protocol,
  env: Fixture,
  bound = true,
  peer?: Fixture,
) {
  const simulation = sandbox(mode, env, peer)
  const { createBillingRouter } = await import('@/router')
  const auth = await import('@/session/billingWebAuth')
  const { default: App } = await import('@/App.vue')
  const router = createBillingRouter(createMemoryHistory())
  await router.push(bound ? entry + env.tab.bound : '/')
  {
    const { useSignInController } = await import('@/auth/useSignInController')
    await new Promise<void>((resolve) =>
      useSignInController(resolve, auth.billingWebSignInPort()),
    )
  }
  await vi.waitFor(() =>
    expect(auth.billingWebLivePhase.value).toBe('authenticated'),
  )
  await router.push(path)
  expect(router.currentRoute.value.path).toBe(path)
  render(App, { global: { plugins: [createBillingI18n(), router] } })
  async function rebind(next: Fixture) {
    auth.onBillingWebEntryWorkspace(next.tab.bound)
    await vi.waitFor(() =>
      expect(auth.billedScope.value?.workspace.id).toBe(next.tab.bound),
    )
    await screen.findByRole('button', { name: 'Read settings' })
  }
  return { ...simulation, router, user: userEvent.setup(), rebind }
}

async function consent(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Read settings' }))
  await user.click(await screen.findByRole('button', { name: 'Check preview' }))
  await user.click(
    await screen.findByRole('checkbox', { name: /I verified the owner/ }),
  )
  await user.click(screen.getByRole('button', { name: 'Enable C16 · $21.73' }))
}

it.for([
  { mode: 'web-session', plan: 'Team', threshold: 42201, target: 46420 },
  { mode: 'session-client', plan: 'Standard', threshold: 5201, target: 8421 },
] as const)(
  'reaches $plan via $mode and writes only the two approved settings',
  async ({ mode, plan, threshold, target }) => {
    const env = scenario(plan)
    const { user, calls, bad } = await visit(mode, env)
    await consent(user)
    await user.click(
      await screen.findByRole('checkbox', {
        name: /I verified this workspace/,
      }),
    )
    await user.click(screen.getByRole('button', { name: 'Disable reloads' }))
    expect(await screen.findByText(/Disabled settings read back/)).toBeVisible()
    expect(env.writes).toEqual(
      [true, false].map((enabled) => ({
        enabled,
        threshold_credits: threshold,
        target_credits: target,
        monthly_budget_cents: 2173,
      })),
    )
    expect(
      calls.every((r) => r.cache === 'no-store' && r.redirect === 'error'),
    ).toBe(true)
    expect(calls.filter((r) => r.method === 'PUT')).toHaveLength(2)
    expect(bad).toEqual([])
  },
)
it('refuses a matching default without an earlier same-tab binding', async () => {
  const env = scenario('Team')
  const { calls } = await visit('web-session', env, false)
  expect(await screen.findByText(/Unavailable. Open Billing/)).toBeVisible()
  expect(calls).toEqual([])
})
it('stops a web-session CSRF retry before the second PUT', async () => {
  const env = scenario('Team')
  const { control, calls, user } = await visit('web-session', env)
  control.refusePut = true
  await consent(user)
  expect(await screen.findByText(/Hold. Reconcile/)).toBeVisible()
  expect(calls.filter((r) => r.method === 'PUT')).toHaveLength(1)
})

it('accepts no handoff tab on the owner route', async () => {
  const { router } = await routerFor()
  const { handoffTab } = await import('@/handoff/handoffTab')
  handoffTab.value = { kind: 'ended', ending: 'link_unavailable' }
  await router.push(path)
  expect(router.currentRoute.value.name).not.toBe('c16-reload')
})
it('refuses a different canonical actor on the first unified read', async () => {
  const env = scenario()
  env.rights.resolved_for.user_id = 'not-the-active-actor'
  const { calls } = await visit('web-session', env)
  expect(await screen.findByText(/Unavailable. Open Billing/)).toBeVisible()
  expect(calls.map((call) => call.url)).toEqual(['/billing/capabilities'])
})
it('withholds even the Read button when the scoped owner grant is absent', async () => {
  const env = scenario()
  env.rights.capabilities.can_manage_auto_top_up = false
  const { calls } = await visit('session-client', env)
  expect(await screen.findByText(/Unavailable. Open Billing/)).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Read settings' }),
  ).not.toBeInTheDocument()
  expect(calls.map((call) => call.url)).toEqual(['/billing/capabilities'])
})
it('allows only reconciled disable after a lost enable, fresh GET and explicit acknowledgement', async () => {
  const env = scenario()
  expect(env.settings.cycle_resets_at).toBeNull()
  env.control.reply = () => undefined
  const { user, calls } = await visit('web-session', env)
  await consent(user)
  expect(await screen.findByText(/Hold. Reconcile/)).toBeVisible()
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  env.control.reply = (body) => body
  env.rights.auto_top_up_enabled = false
  env.rights.auto_top_up_setup = { state: 'frozen' }
  await user.click(screen.getByRole('button', { name: 'Read settings' }))
  const recovery = await screen.findByRole('checkbox', {
    name: /I reconciled the uncertain enable/,
  })
  const disable = screen.getByRole('button', { name: 'Disable reloads' })
  expect(disable).toBeDisabled()
  expect(
    screen.queryByRole('button', { name: 'Check preview' }),
  ).not.toBeInTheDocument()
  expect(calls.at(-1)).toMatchObject({
    method: 'GET',
    url: '/billing/auto-reload',
  })
  await user.click(recovery)
  await user.click(disable)
  expect(await screen.findByText(/Disabled settings read back/)).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Read settings' }))
  expect(await screen.findByText(/Disabled settings read back/)).toBeVisible()
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  expect(env.writes).toEqual(
    [true, false].map((enabled) => ({
      enabled,
      threshold_credits: 5201,
      target_credits: 8421,
      monthly_budget_cents: 2173,
    })),
  )
  expect(calls.filter((call) => call.method === 'PUT')).toHaveLength(2)
})

it('remounts one owner across both bound workspace scopes and disables only the selected plan', async () => {
  const standard = scenario()
  const team = scenario('Team')
  const { user, rebind, calls } = await visit(
    'web-session',
    standard,
    true,
    team,
  )
  await consent(user)
  expect(await screen.findByText(/Enabled settings read back/)).toBeVisible()
  await rebind(team)
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  await consent(user)
  expect(await screen.findByText(/Enabled settings read back/)).toBeVisible()
  await rebind(standard)
  await disableSelected(user)
  expect(standard.settings.enabled).toBe(false)
  expect(team.settings.enabled).toBe(true)
  await rebind(team)
  await disableSelected(user)
  expect(team.settings.enabled).toBe(false)
  expect(
    calls.filter((call) => call.method === 'PUT').map((call) => call.workspace),
  ).toEqual([
    standard.tab.bound,
    team.tab.bound,
    standard.tab.bound,
    team.tab.bound,
  ])
})

async function disableSelected(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Read settings' }))
  await user.click(
    await screen.findByRole('checkbox', { name: /I verified this workspace/ }),
  )
  await user.click(screen.getByRole('button', { name: 'Disable reloads' }))
  expect(await screen.findByText(/Disabled settings read back/)).toBeVisible()
}
