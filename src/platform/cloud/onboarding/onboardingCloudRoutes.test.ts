import { computed } from 'vue'
import { mapValues } from 'es-toolkit'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { START_LOCATION, createMemoryHistory, createRouter } from 'vue-router'
import type {
  RouteLocationNormalized,
  RouteLocationRaw,
  RouteRecordRaw,
} from 'vue-router'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import {
  cloudOnboardingRoutes,
  oauthConsentRedirect,
} from '@/platform/cloud/onboarding/onboardingCloudRoutes'
import {
  captureOAuthRequestId,
  clearOAuthRequestId,
} from '@/platform/cloud/oauth/oauthState'

const VALID_REQUEST_ID = '550e8400-e29b-41d4-a716-446655440000'

const createSessionOrThrow = vi.fn().mockResolvedValue(undefined)

vi.mock<unknown>(import('@/platform/auth/session/useSessionCookie'), () => ({
  useSessionCookie: () => ({ createSessionOrThrow }),
}))

vi.mock(import('@/platform/auth/composables/useCurrentUser'))

const oauthLayout = cloudOnboardingRoutes.find((r) => r.path === '/oauth')
const consentRoute = oauthLayout?.children?.find(
  (c) => c.name === 'cloud-oauth-consent',
)
const layoutLoader = oauthLayout?.component
const consentLoader = consentRoute?.component

const resolvedComponents = await Promise.all(
  [layoutLoader, consentLoader].map(async (loader) =>
    typeof loader === 'function'
      ? await (loader as () => Promise<unknown>)()
      : undefined,
  ),
)

async function attemptNavigation(target: RouteLocationRaw) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: cloudOnboardingRoutes,
  })
  const attempts: RouteLocationNormalized[] = []
  router.beforeEach((to) => {
    attempts.push(to)
    return false
  })

  await router.push(target)
  return attempts[0]
}

function stubViews(routes: readonly RouteRecordRaw[]): RouteRecordRaw[] {
  const stub = { render: () => null }
  return routes.map((route) => ({
    ...route,
    ...('component' in route && route.component ? { component: stub } : {}),
    ...('components' in route && route.components
      ? { components: mapValues(route.components, () => stub) }
      : {}),
    ...('children' in route && route.children
      ? { children: stubViews(route.children) }
      : {}),
  })) as RouteRecordRaw[]
}

async function completeNavigation(target: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: stubViews(cloudOnboardingRoutes),
  })

  expect(await router.push(target)).toBeUndefined()

  return router.currentRoute.value
}

describe('cloudOnboardingRoutes', () => {
  it('redirects the legacy /login path to the cloud login route', async () => {
    const to = await attemptNavigation('/login')

    expect(to.name).toBe('cloud-login')
    expect(to.path).toBe('/cloud/login')
    expect(to.redirectedFrom?.path).toBe('/login')
  })

  it('preserves the query and hash through the legacy /login redirect', async () => {
    const to = await attemptNavigation(
      '/login?previousFullPath=%2Ffoo&campaign=one&campaign=two#section',
    )

    expect(to.name).toBe('cloud-login')
    expect(to.query.previousFullPath).toBe('/foo')
    expect(to.query.campaign).toEqual(['one', 'two'])
    expect(to.hash).toBe('#section')
  })

  it('preserves repeated query keys through the legacy /login redirect', async () => {
    const to = await attemptNavigation(
      '/login?source=legacy&campaign=one&campaign=two',
    )

    expect(to.name).toBe('cloud-login')
    expect(to.query).toEqual({
      source: 'legacy',
      campaign: ['one', 'two'],
    })
  })

  it('resolves /cloud/login without redirecting', async () => {
    const to = await attemptNavigation('/cloud/login')

    expect(to.name).toBe('cloud-login')
    expect(to.fullPath).toBe('/cloud/login')
    expect(to.redirectedFrom).toBeUndefined()
  })

  it('consent route is not a child of the /cloud layout', () => {
    const cloudLayout = cloudOnboardingRoutes.find((r) => r.path === '/cloud')
    const childPaths = (cloudLayout?.children ?? []).map((c) => c.path)
    expect(childPaths).not.toContain('oauth/consent')
  })

  it('consent route lives under a standalone /oauth layout', () => {
    expect(consentRoute).toBeDefined()
    expect(consentRoute?.path).toBe('consent')
  })

  it('forgot-password keeps the footer its terms and help links live in', () => {
    const cloudLayout = cloudOnboardingRoutes.find((r) => r.path === '/cloud')
    const forgotPassword = cloudLayout?.children?.find(
      (c) => c.name === 'cloud-forgot-password',
    )

    expect(forgotPassword).toBeDefined()
    expect(forgotPassword?.meta?.hideFooter).toBeFalsy()
    expect(forgotPassword?.meta?.showTermsNotice).toBeFalsy()
  })

  it('consent route carries no requiresAuth meta', () => {
    expect(consentRoute?.meta?.requiresAuth).toBeFalsy()
  })

  it('lazily resolves the /oauth layout and consent view components', () => {
    expect(typeof layoutLoader).toBe('function')
    expect(typeof consentLoader).toBe('function')

    const [layoutModule, consentModule] = resolvedComponents
    expect(layoutModule).toHaveProperty('default')
    expect(consentModule).toHaveProperty('default')
  })
})

describe('legacy /login through the cloud-login guard', () => {
  beforeEach(() => {
    clearOAuthRequestId()
  })

  it('lands a signed-out visitor on the login view', async () => {
    const to = await completeNavigation('/login')

    expect(useCurrentUser).toHaveBeenCalled()
    expect(to.name).toBe('cloud-login')
    expect(to.path).toBe('/cloud/login')
  })

  it('forwards a signed-in visitor past the login view', async () => {
    useCurrentUser().isLoggedIn = computed(() => true)
    vi.mocked(useCurrentUser).mockClear()

    const to = await completeNavigation('/login')

    expect(useCurrentUser).toHaveBeenCalled()
    expect(to.name).toBe('cloud-user-check')
  })

  it('keeps the workspace return path when login restores the session', async () => {
    useCurrentUser().isLoggedIn = computed(() => true)
    const previousFullPath = encodeURIComponent(
      '/?workspace=team-a&workspace_open=1',
    )
    const to = await completeNavigation(
      `/cloud/login?previousFullPath=${encodeURIComponent(previousFullPath)}`,
    )

    expect(to.name).toBe('cloud-user-check')
    expect(to.query).toEqual({ previousFullPath })
  })

  it('honours switchAccount through the redirect, leaving the guard inert', async () => {
    useCurrentUser().isLoggedIn = computed(() => true)
    vi.mocked(useCurrentUser).mockClear()

    const to = await completeNavigation('/login?switchAccount=true')

    expect(useCurrentUser).not.toHaveBeenCalled()
    expect(to.name).toBe('cloud-login')
    expect(to.query.switchAccount).toBe('true')
  })
})

describe('oauthConsentRedirect', () => {
  beforeEach(() => {
    clearOAuthRequestId()
    createSessionOrThrow.mockReset().mockResolvedValue(undefined)
  })

  it('routes to user-check and mints no session when no OAuth flow is pending', async () => {
    const target = await oauthConsentRedirect()

    expect(target).toEqual({ name: 'cloud-user-check' })
    expect(createSessionOrThrow).not.toHaveBeenCalled()
  })

  it('mints the Cloud session cookie before redirecting to consent when resuming OAuth', async () => {
    captureOAuthRequestId({ oauth_request_id: VALID_REQUEST_ID })

    const target = await oauthConsentRedirect()

    expect(
      createSessionOrThrow,
      'an already-signed-in Firebase user carries no Cloud session cookie, so the consent challenge fetch fails without this',
    ).toHaveBeenCalledOnce()
    expect(target).toEqual({
      name: 'cloud-oauth-consent',
      query: { oauth_request_id: VALID_REQUEST_ID },
    })
  })

  it('still lands on consent when session minting fails so the view can surface the error', async () => {
    captureOAuthRequestId({ oauth_request_id: VALID_REQUEST_ID })
    createSessionOrThrow.mockRejectedValue(new Error('Unauthorized'))

    try {
      const target = await oauthConsentRedirect()

      expect(target).toEqual({
        name: 'cloud-oauth-consent',
        query: { oauth_request_id: VALID_REQUEST_ID },
      })
      expect(console.warn).toHaveBeenCalledWith(
        'Failed to establish Cloud session cookie before OAuth consent:',
        expect.any(Error),
      )
    } finally {
      vi.mocked(console.warn).mockRestore()
    }
  })
})

const cloudLayout = cloudOnboardingRoutes.find((r) => r.path === '/cloud')

const guardedRoutes = ['cloud-login', 'cloud-signup'].map((name) => {
  const route = cloudLayout?.children?.find((c) => c.name === name)
  if (Array.isArray(route?.beforeEnter)) {
    throw new Error(
      `${name} now has an array of beforeEnter guards; runGuard drives only one`,
    )
  }
  if (typeof route?.beforeEnter !== 'function') {
    throw new Error(`${name} has no beforeEnter guard`)
  }
  return [name, route.beforeEnter] as const
})

type GuardedRoute = (typeof guardedRoutes)[number]

async function runGuard(
  [name, guard]: GuardedRoute,
  query: Record<string, string>,
) {
  const to = await attemptNavigation({ name, query })
  return guard.call(undefined, to, START_LOCATION, () => {})
}

describe.for(guardedRoutes)('%s beforeEnter', (route) => {
  beforeEach(() => {
    clearOAuthRequestId()
    createSessionOrThrow.mockReset().mockResolvedValue(undefined)
  })

  it('lets a signed-out visitor through to the form', async () => {
    expect(await runGuard(route, {})).toBeUndefined()
  })

  it('redirects a signed-in visitor away from the auth page', async () => {
    useCurrentUser().isLoggedIn = computed(() => true)

    expect(await runGuard(route, {})).toEqual({ name: 'cloud-user-check' })
  })

  it('keeps an existing account check and its workspace destination after session restoration', async () => {
    useCurrentUser().isLoggedIn = computed(() => true)
    const workspace = '/?workspace=team-a&workspace_open=1'
    const query = new URLSearchParams({
      previousFullPath: encodeURIComponent(workspace),
    })
    const destination = `/cloud/user-check?${query}`

    expect(
      await runGuard(route, {
        previousFullPath: encodeURIComponent(destination),
      }),
    ).toBe(destination)
  })

  it('sends a signed-in visitor straight to consent mid-OAuth', async () => {
    useCurrentUser().isLoggedIn = computed(() => true)
    captureOAuthRequestId({ oauth_request_id: VALID_REQUEST_ID })

    expect(
      await runGuard(route, {
        previousFullPath: encodeURIComponent('/?workspace=team-a'),
      }),
    ).toEqual({
      name: 'cloud-oauth-consent',
      query: { oauth_request_id: VALID_REQUEST_ID },
    })
    expect(
      createSessionOrThrow,
      'routing to consent without the session cookie leaves the view making an unauthenticated request',
    ).toHaveBeenCalledOnce()
  })

  it('honours ?switchAccount for a signed-in visitor', async () => {
    useCurrentUser().isLoggedIn = computed(() => true)

    expect(
      await runGuard(route, { switchAccount: '1' }),
      'without this escape hatch a signed-in user can never reach the form to switch accounts',
    ).toBeUndefined()
  })

  it('does not mint a session cookie when it lets the visitor through', async () => {
    useCurrentUser().isLoggedIn = computed(() => true)

    await runGuard(route, { switchAccount: '1' })

    expect(createSessionOrThrow).not.toHaveBeenCalled()
  })
})

describe('legacy /cloud/oauth/consent redirect', () => {
  const legacyRoute = cloudOnboardingRoutes.find(
    (r) => r.path === '/cloud/oauth/consent',
  )

  it('preserves the query the backend 302s with', () => {
    const redirect = legacyRoute?.redirect
    assert(
      typeof redirect === 'function',
      'legacy consent route has no redirect function',
    )

    const to = {
      name: undefined,
      path: '/cloud/oauth/consent',
      fullPath: `/cloud/oauth/consent?oauth_request_id=${VALID_REQUEST_ID}`,
      query: { oauth_request_id: VALID_REQUEST_ID },
      hash: '',
      params: {},
      matched: [],
      meta: {},
      redirectedFrom: undefined,
    }

    const target = redirect(to, to)

    expect(
      target,
      'the backend still 302s to the old path, and dropping the query strands the consent view with no request to consent to',
    ).toEqual({
      path: '/oauth/consent',
      query: { oauth_request_id: VALID_REQUEST_ID },
    })
  })
})
