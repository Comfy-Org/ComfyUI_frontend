import { until } from '@vueuse/core'
import { delay, omit } from 'es-toolkit'
import { computed, ref, watch } from 'vue'
import {
  createRouter,
  createWebHashHistory,
  createWebHistory,
  START_LOCATION,
  stringifyQuery,
} from 'vue-router'
import type {
  LocationQueryRaw,
  NavigationGuardReturn,
  RouteLocationNormalized,
  Router,
} from 'vue-router'

import { readSsoError, ssoStartUrl } from '@comfyorg/account-core/sso'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import type { CloudSignIn } from '@/platform/auth/session/cloudIdentityBoot'
import { cloudSignIn } from '@/platform/auth/session/cloudIdentityBoot'
import {
  isWorkspaceSsoReturn,
  needsWorkspaceAccountChoice,
  requireWorkspaceAccountChoice,
  settleWorkspaceSsoReturn,
  WORKSPACE_SSO_RETURN_PARAM,
} from '@/platform/auth/session/workspaceSignInHandoff'
import {
  readsSignedInWebSession,
  useCloudWebSessionStore,
} from '@/platform/auth/session/cloudWebSessionStore'
import { hasPendingInteractiveSignIn } from '@/platform/auth/session/interactiveSignInMarker'
import {
  hasRecentSsoReentry,
  markSsoReentry,
  readSsoHint,
} from '@/platform/auth/session/ssoReentryStorage'
import { trackSsoRequiredShown } from '@/platform/auth/sso/ssoTelemetry'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { isCloud, isDesktop } from '@/platform/distribution/types'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { bootstrapTracer } from '@/platform/telemetry/perf/bootstrapTracer'
import { useAuthDialogs } from '@/platform/auth/composables/useAuthDialogs'
import { useApiKeyAuthStore } from '@/platform/auth/stores/apiKeyAuthStore'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { useDialogStore } from '@/stores/dialogStore'
import { useUserStore } from '@/platform/localUsers/userStore'
import LayoutDefault from '@/views/layouts/LayoutDefault.vue'

import { captureOAuthRequestId } from '@/platform/cloud/oauth/oauthState'
import { SSO_ENTRY_OPEN_QUERY } from '@/platform/auth/sso/ssoEntryQuery'
import { decideSsoReentry } from '@/platform/cloud/onboarding/sso/ssoReentry'
import {
  hasPendingDesktopLoginCode,
  installDesktopLoginRedemption,
} from '@/platform/cloud/onboarding/desktopLoginRedemption'
import { PRESERVED_QUERY_DEFINITIONS } from '@/platform/navigation/preservedQueryDefinitions'
import { installPreservedQueryTracker } from '@/platform/navigation/preservedQueryTracker'
import { unmatchedRouteRedirect } from '@/platform/navigation/unmatchedRoute'
import { getSafePreviousFullPath } from '@/platform/cloud/onboarding/utils/previousFullPath'
import { withSafeExtensionBootPath } from '@/platform/customNodes/safeExtensionBoot'
import { preserveLoggedOutShareAuthAttribution } from '@/platform/workflow/sharing/utils/shareAuthAttribution'
import {
  admitSignedOutPreview,
  isSignedOutPreview,
  leaveForSignedInShare,
} from '@/platform/cloud/signedOutPreview/signedOutPreview'
import { removeShareSnapshot } from '@/platform/cloud/signedOutPreview/shareSnapshot'

/**
 * Determine base path for the router.
 * - Electron: always root
 * - Cloud: use Vite's BASE_URL (configured at build time)
 * - Standard web (including reverse proxy subpaths): use window.location.pathname
 *   to support deployments like http://mysite.com/ComfyUI/
 */
function getBasePath(): string {
  if (isDesktop) return '/'
  if (isCloud) return import.meta.env.BASE_URL || '/'
  return window.location.pathname
}

/**
 * Decoded query pairs sorted by key, so equivalent queries compare equal.
 * Built from the raw search string because vue-router drops keys such as
 * `__proto__` from the parsed query. Repeated values keep their order.
 */
function queryFingerprint(search: string): string {
  const decode = (text: string): string => {
    const spaced = text.replaceAll('+', ' ')
    try {
      return decodeURIComponent(spaced)
    } catch {
      return spaced
    }
  }
  return search
    .replace(/^\?/, '')
    .split('&')
    .filter(Boolean)
    .map((pair) => {
      const [key, ...value] = pair.split('=')
      return [decode(key), decode(value.join('='))] as const
    })
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join('&')
}

/** Raw query of the current URL (hash history keeps it inside the hash). */
function currentSearch(router: Router): string {
  if (window.location.protocol !== 'file:') return window.location.search
  return stringifyQuery(router.currentRoute.value.query)
}

function trackPageView(): void {
  useTelemetry()?.trackPageView(document.title, {
    path: window.location.href,
  })
}

/** Creates the app router with its routes and navigation guards. */
export async function createAppRouter(): Promise<Router> {
  const cloudOnboardingRoutes = isCloud
    ? (await import('./platform/cloud/onboarding/onboardingCloudRoutes'))
        .cloudOnboardingRoutes
    : []

  const router = createRouter({
    history:
      window.location.protocol === 'file:'
        ? createWebHashHistory()
        : createWebHistory(getBasePath()),
    routes: [
      ...cloudOnboardingRoutes,
      {
        path: '/',
        component: LayoutDefault,
        children: [
          {
            path: '',
            name: 'GraphView',
            component: () =>
              bootstrapTracer.settle(
                'bootstrap/graph-view-chunk',
                () => import('@/views/GraphView.vue'),
              ),
            beforeEnter: async () => {
              const userStore = useUserStore()
              await userStore.initialize()
              if (userStore.needsLogin) return '/user-select'
            },
          },
          {
            path: 'user-select',
            name: 'UserSelectView',
            component: () => import('@/platform/localUsers/UserSelectView.vue'),
          },
        ],
      },
      { path: '/:pathMatch(.*)*', redirect: unmatchedRouteRedirect },
    ],

    scrollBehavior(_to, _from, savedPosition) {
      if (savedPosition) {
        return savedPosition
      } else {
        return { top: 0 }
      }
    },
  })

  installPreservedQueryTracker(router, PRESERVED_QUERY_DEFINITIONS)

  router.beforeEach((to) => {
    captureOAuthRequestId(to.query)
  })

  let lastFingerprint = ''
  router.afterEach((to, from, failure) => {
    if (failure) return
    const fingerprint = queryFingerprint(currentSearch(router))
    const previous = lastFingerprint
    lastFingerprint = fingerprint
    if (
      from !== START_LOCATION &&
      to.path === from.path &&
      fingerprint === previous
    )
      return
    trackPageView()
  })

  if (isCloud) installCloudAuthGuards(router)

  return router
}

const PUBLIC_ROUTE_SIGN_IN_TIMEOUT_MS = 3_000
const WORKSPACE_SSO_SIGN_IN_TIMEOUT_MS = 15_000
const DESKTOP_ACCOUNT_LOOKUP_TIMEOUT_MS = 3_000
const AUTHORITATIVE_CONFIG_STATES = new Set(['anonymous', 'authenticated'])
const RECOVERING_SESSION_PHASES = new Set([
  'reading',
  'retry_wait',
  'restoring',
])

function installCloudAuthGuards(router: Router): void {
  const WORKSPACE_ACCOUNT_AUTH_ROUTES = new Set([
    'cloud-login',
    'cloud-signup',
    'cloud-forgot-password',
  ])
  const STATIC_PUBLIC_ROUTE_NAMES = new Set([
    'cloud-sorry-contact-support',
    'cloud-account-deleted',
  ])
  const PUBLIC_ROUTE_NAMES = new Set([
    ...WORKSPACE_ACCOUNT_AUTH_ROUTES,
    ...STATIC_PUBLIC_ROUTE_NAMES,
    'cloud-workspace-account',
    'cloud-oauth-consent',
  ])
  const PUBLIC_ROUTE_PATHS = new Set([
    '/cloud/login',
    '/cloud/signup',
    '/cloud/forgot-password',
    '/oauth/consent',
    '/cloud/sorry-contact-support',
    '/cloud/account-deleted',
  ])

  function isPublicRoute(to: RouteLocationNormalized) {
    const name = String(to.name)
    if (PUBLIC_ROUTE_NAMES.has(name)) return true
    const path = to.path
    return PUBLIC_ROUTE_PATHS.has(path)
  }
  async function publicRouteSignIn(): Promise<CloudSignIn> {
    return Promise.race([
      cloudSignIn(),
      delay(PUBLIC_ROUTE_SIGN_IN_TIMEOUT_MS).then(() => 'signed_out' as const),
    ])
  }
  async function workspaceSsoSignIn(): Promise<CloudSignIn> {
    return Promise.race([
      cloudSignIn({ requireWebSession: true }),
      delay(WORKSPACE_SSO_SIGN_IN_TIMEOUT_MS).then(() => 'pending' as const),
    ])
  }
  async function signInOrCurrentUser(
    check: () => Promise<CloudSignIn>,
  ): Promise<CloudSignIn> {
    try {
      return await check()
    } catch (error) {
      reportError(error, {
        surface: 'auth',
        errorType: 'cloud_sign_in_check_failed',
        level: 'warning',
      })
      const { useCurrentUser } =
        await import('@/platform/auth/composables/useCurrentUser')
      return useCurrentUser().isLoggedIn.value ? 'signed_in' : 'signed_out'
    }
  }
  function recoverWorkspaceSso(
    to: RouteLocationNormalized,
    query: LocationQueryRaw,
    signIn: CloudSignIn,
    ssoError: ReturnType<typeof readSsoError>,
  ): NavigationGuardReturn {
    const isAuthRoute = WORKSPACE_ACCOUNT_AUTH_ROUTES.has(String(to.name))
    const destination = isAuthRoute
      ? (getSafePreviousFullPath(to.query) ?? '/')
      : router.resolve({ path: to.path, query, hash: to.hash }).fullPath
    const previousFullPath = encodeURIComponent(destination)
    if (ssoError && !isAuthRoute) {
      return {
        name: 'cloud-login',
        query: { previousFullPath, switchAccount: 'true', sso_error: ssoError },
        replace: true,
      }
    }
    if (signIn === 'pending' && !ssoError) {
      return {
        name: 'cloud-workspace-account',
        query: { previousFullPath },
        replace: true,
      }
    }
  }
  const watchedSessions = new WeakSet<object>()
  /** Closes the signed-in tab's dialogs and re-runs this guard on the current route, which then sends the tab to sign-in. */
  function rerouteWhenSignedOutElsewhere(): void {
    const webSession = useCloudWebSessionStore()
    if (watchedSessions.has(webSession)) return
    watchedSessions.add(webSession)
    webSession.onSignedOutElsewhere(() => {
      const dialogs = useDialogStore()
      dialogs.dialogStack
        .map(({ key }) => key)
        .forEach((key) => dialogs.closeDialog({ key }))
      const { path, query, hash } = router.currentRoute.value
      void router.replace({ path, query, hash, force: true })
    })
  }
  const watchedAccounts = new WeakSet<object>()
  function rerouteWhenAccountLeaves(): void {
    const authStore = useAuthStore()
    if (watchedAccounts.has(authStore)) return
    watchedAccounts.add(authStore)
    const apiKeyAuthStore = useApiKeyAuthStore()
    const webSession = useCloudWebSessionStore()
    const remoteConfigStore = useRemoteConfigStore()
    const { flags: accountFlags } = useFeatureFlags()
    const account = computed(() => {
      if (authStore.isAuthenticated || apiKeyAuthStore.isAuthenticated)
        return 'signed_in'
      return RECOVERING_SESSION_PHASES.has(webSession.state.phase)
        ? 'recovering'
        : 'signed_out'
    })
    let hadAccount = false
    let rerouteEnabled = false
    let lastUid: string | undefined
    watch(
      [
        account,
        () => accountFlags.signedOutRerouteEnabled,
        () => remoteConfigStore.loadState,
        () => authStore.currentUser?.uid,
        () => isSignedOutPreview(),
      ],
      ([state, enabled, configState, uid]) => {
        if (uid && lastUid && uid !== lastUid) rerouteEnabled = false
        if (uid) lastUid = uid
        if (state === 'signed_in') {
          if (leaveForSignedInShare()) return
          hadAccount = true
          if (enabled || AUTHORITATIVE_CONFIG_STATES.has(configState))
            rerouteEnabled = enabled
        }
        if (state !== 'signed_out' || !hadAccount) return
        hadAccount = false
        const reroute = rerouteEnabled
        rerouteEnabled = false
        const { path, query, hash, meta } = router.currentRoute.value
        if (!reroute || !meta.requiresAuth) return
        void router.replace({ path, query, hash, force: true })
      },
      { immediate: true },
    )
  }
  /** A lapsed SSO session goes back through its identity provider, once per tab per window. */
  function sendToSignIn(
    to: RouteLocationNormalized,
    query: LocationQueryRaw,
  ): NavigationGuardReturn {
    const { flags } = useFeatureFlags()
    const ssoError = flags.ssoEnabled
      ? readSsoError(to.query.sso_error)
      : undefined
    const reentry = decideSsoReentry({
      ssoEnabled: flags.ssoEnabled,
      sessionEnd: useCloudWebSessionStore().sessionEnd(),
      hint: readSsoHint(),
      attempt: ssoError ? 'failed' : hasRecentSsoReentry() ? 'recent' : 'none',
    })
    if (reentry.kind === 'sso-redirect' && markSsoReentry()) {
      trackSsoRequiredShown('cloud_app', 'session_expired', 'redirect')
      window.location.assign(
        ssoStartUrl({
          email: reentry.email,
          returnTo: withSafeExtensionBootPath(to.fullPath),
          origin: window.location.origin,
        }),
      )
      return false
    }
    return {
      name: 'cloud-login',
      query: {
        ...query,
        ...(reentry.kind !== 'login' && SSO_ENTRY_OPEN_QUERY),
        ...(ssoError && { sso_error: ssoError }),
      },
    }
  }

  let latestNavigation = 0
  router.beforeEach(async (to, from) => {
    const navigation = ++latestNavigation
    if (to.name === 'cloud-auth-timeout') return

    rerouteWhenSignedOutElsewhere()
    rerouteWhenAccountLeaves()
    const authStore = useAuthStore()
    const ssoReturn = to.query[WORKSPACE_SSO_RETURN_PARAM]
    const workspaceSsoReturn = isWorkspaceSsoReturn(ssoReturn)
    const webSession = useCloudWebSessionStore()

    if (
      !authStore.isInitialized &&
      !workspaceSsoReturn &&
      !authStore.signedInWithSso
    ) {
      const isInteractiveAccountRoute =
        WORKSPACE_ACCOUNT_AUTH_ROUTES.has(String(to.name)) &&
        to.query.switchAccount === 'true'
      const isPendingAccountChoice =
        to.name === 'cloud-workspace-account' &&
        needsWorkspaceAccountChoice() &&
        !hasPendingInteractiveSignIn()
      if (
        isInteractiveAccountRoute ||
        isPendingAccountChoice ||
        STATIC_PUBLIC_ROUTE_NAMES.has(String(to.name))
      )
        return

      try {
        const ssoCookieReady = ref(false)
        if (useFeatureFlags().flags.ssoEnabled) {
          void readsSignedInWebSession({ requireSso: true }).then(
            (signedIn) => {
              ssoCookieReady.value = signedIn && !hasPendingInteractiveSignIn()
            },
            () => undefined,
          )
        }
        await until(
          () =>
            authStore.isInitialized ||
            authStore.signedInWithSso ||
            ssoCookieReady.value,
        ).toBe(true, {
          timeout: 16_000,
          throwOnTimeout: to.name !== 'cloud-oauth-consent',
        })
      } catch (error) {
        if (navigation !== latestNavigation) return
        console.error('Auth initialization failed:', error)
        const destination = WORKSPACE_ACCOUNT_AUTH_ROUTES.has(String(to.name))
          ? getSafePreviousFullPath(to.query)
          : to.fullPath
        return {
          name: 'cloud-auth-timeout',
          query: destination
            ? { previousFullPath: encodeURIComponent(destination) }
            : undefined,
          replace: true,
        }
      }
    }
    if (navigation !== latestNavigation) return

    const ssoError = readSsoError(to.query.sso_error)
    let signIn = await signInOrCurrentUser(() => {
      if (workspaceSsoReturn) return workspaceSsoSignIn()
      return isPublicRoute(to) ? publicRouteSignIn() : cloudSignIn()
    })
    if (navigation !== latestNavigation) return
    if (to.query.desktop_open_cloud === '1') {
      const query = omit(to.query, ['desktop_open_cloud'])
      const path =
        to.name === 'cloud-user-check' && query.workspace ? '/' : to.path
      if (path === '/' && query.workspace && !query.deployment)
        query.workspace_open = '1'
      const launchRoute = {
        path,
        query,
        hash: to.hash,
        replace: true,
      }
      const destination =
        path === to.path
          ? launchRoute
          : {
              name: 'cloud-user-check',
              query: {
                previousFullPath: encodeURIComponent(
                  router.resolve(launchRoute).fullPath,
                ),
              },
              replace: true,
            }
      const desktop = window.__comfyDesktop2?.Auth
      if (desktop?.getCloudLaunchAccount && signIn !== 'signed_out') {
        const desktopAccount = await Promise.race([
          desktop.getCloudLaunchAccount().catch(() => null),
          delay(DESKTOP_ACCOUNT_LOOKUP_TIMEOUT_MS).then(() => null),
        ])
        if (navigation !== latestNavigation) return
        if (
          signIn !== 'signed_in' ||
          desktopAccount === null ||
          desktopAccount !== (webSession.signedInUser?.id ?? authStore.userId)
        ) {
          requireWorkspaceAccountChoice()
          return {
            name: 'cloud-workspace-account',
            query: {
              desktopLaunch: '1',
              previousFullPath: encodeURIComponent(
                router.resolve(destination).fullPath,
              ),
            },
            replace: true,
          }
        }
      }
      return destination
    }
    if (ssoReturn) {
      settleWorkspaceSsoReturn(
        ssoReturn,
        to.query.sso_error,
        signIn === 'signed_in' ? webSession.signedInUser : undefined,
      )
      const query = omit(to.query, [WORKSPACE_SSO_RETURN_PARAM, 'sso_error'])
      if (workspaceSsoReturn) {
        const recovery = recoverWorkspaceSso(to, query, signIn, ssoError)
        if (recovery) return recovery
      }
      return {
        path: to.path,
        query: omit(to.query, [WORKSPACE_SSO_RETURN_PARAM]),
        hash: to.hash,
        replace: true,
      }
    }
    if (to.name === 'cloud-workspace-account') {
      return needsWorkspaceAccountChoice()
        ? undefined
        : (getSafePreviousFullPath(to.query) ?? '/')
    }
    if (
      needsWorkspaceAccountChoice() &&
      !WORKSPACE_ACCOUNT_AUTH_ROUTES.has(String(to.name))
    ) {
      return {
        name: 'cloud-workspace-account',
        replace: true,
        query: { previousFullPath: encodeURIComponent(to.fullPath) },
      }
    }
    if (signIn === 'pending' && !isPublicRoute(to)) {
      signIn = await signInOrCurrentUser(async () => {
        await useCloudWebSessionStore().whenDecided()
        return cloudSignIn()
      })
    }
    const needsFirebaseForDesktopCode =
      signIn === 'signed_in' &&
      authStore.currentUser === null &&
      !authStore.signedInWithSso &&
      hasPendingDesktopLoginCode()
    const isLoggedIn = signIn === 'signed_in' && !needsFirebaseForDesktopCode
    preserveLoggedOutShareAuthAttribution(to.query, isLoggedIn)

    if (isPublicRoute(to)) {
      removeShareSnapshot()
      return
    }

    if (to.name === 'cloud-user-check') {
      if (to.meta.requiresAuth && !isLoggedIn) {
        return {
          name: 'cloud-login',
          query: {
            ...(getSafePreviousFullPath(to.query) && {
              previousFullPath: encodeURIComponent(to.fullPath),
            }),
            ...(needsFirebaseForDesktopCode && { switchAccount: 'true' }),
          },
        }
      }
      return
    }

    if (from.name === 'cloud-user-check' && to.path === '/') {
      return
    }

    const query = {
      ...(to.fullPath !== '/' && {
        previousFullPath: encodeURIComponent(to.fullPath),
      }),
      ...(needsFirebaseForDesktopCode && { switchAccount: 'true' }),
    }

    if (
      !isLoggedIn &&
      to.path === '/' &&
      (isSignedOutPreview() || (await admitSignedOutPreview(to.query)))
    ) {
      return
    }
    removeShareSnapshot()

    if (to.meta.requiresAuth && !isLoggedIn) {
      return sendToSignIn(to, query)
    }

    if (!isLoggedIn) {
      if (isDesktop) {
        const loginSuccess = await useAuthDialogs().showSignInDialog()
        return loginSuccess
      }

      return sendToSignIn(to, query)
    }

    if (!isDesktop && to.path === '/') {
      if (useFeatureFlags().flags.onboardingSurveyEnabled) {
        const { getSurveyCompletedStatus } =
          await import('@/platform/cloud/onboarding/auth')
        try {
          const surveyCompleted = await getSurveyCompletedStatus(
            useAuthStore().userId,
          )

          if (!surveyCompleted) {
            return { name: 'cloud-survey', query }
          }
        } catch (error) {
          console.error('Failed to check user status:', error)
          return { name: 'cloud-user-check', query }
        }
      }

      if (authStore.currentUser !== null && hasPendingDesktopLoginCode()) {
        return { name: 'cloud-desktop-login', query: to.query, hash: to.hash }
      }
    }

    return
  })

  installDesktopLoginRedemption(router)
}
