import type { LocationQuery, RouteRecordRaw } from 'vue-router'

import { getSafePreviousFullPath } from '@/platform/cloud/onboarding/utils/previousFullPath'
import { getOAuthRequestId } from '@/platform/cloud/oauth/oauthState'

// `oauth_request_id` capture lives in the global router.beforeEach guard
// (src/router.ts), which runs before any per-route beforeEnter. Per-route
// guards read it back via getOAuthRequestId().
//
// When an already-signed-in user is bounced to login/signup mid-OAuth, we skip
// the sign-in step and jump straight to consent. The consent challenge fetch
// (GET /oauth/authorize) is authenticated by the Cloud *session cookie*, which
// is a separate credential from the Firebase client login that `isLoggedIn`
// reflects. The post-login resume path mints that cookie via
// `createSessionOrThrow` (see useOAuthPostLoginRedirect); the already-signed-in
// path must do the same. Without it the consent fetch is unauthenticated, the
// backend answers 401 `login_required`, and the consent view can only offer
// "Sign in again".
export async function oauthConsentRedirect(query: LocationQuery = {}) {
  const oauthRequestId = getOAuthRequestId()
  if (!oauthRequestId) {
    const destination = getSafePreviousFullPath(query)
    if (
      destination &&
      new URL(destination, location.origin).pathname === '/cloud/user-check'
    )
      return destination
    return {
      name: 'cloud-user-check',
      ...(destination && {
        query: { previousFullPath: encodeURIComponent(destination) },
      }),
    }
  }

  try {
    const { useSessionCookie } =
      await import('@/platform/auth/session/useSessionCookie')
    await useSessionCookie().createSessionOrThrow()
  } catch (error) {
    console.warn(
      'Failed to establish Cloud session cookie before OAuth consent:',
      error,
    )
  }

  return {
    name: 'cloud-oauth-consent',
    query: { oauth_request_id: oauthRequestId },
  }
}

export const cloudOnboardingRoutes: RouteRecordRaw[] = [
  {
    path: '/cloud',
    component: () =>
      import('@/platform/cloud/onboarding/components/CloudLayoutView.vue'),
    // UserCheckView's hard reload would destroy the desktop-login approval
    // dialog mid-prompt (see desktopLoginRedemption.ts).
    meta: { defersDesktopLoginRedemption: true },
    children: [
      {
        path: 'workspace-account',
        name: 'cloud-workspace-account',
        component: () =>
          import('@/platform/cloud/onboarding/CloudWorkspaceAccountView.vue'),
      },
      {
        path: 'login',
        name: 'cloud-login',
        component: () =>
          import('@/platform/cloud/onboarding/CloudLoginView.vue'),
        meta: { showTermsNotice: true },
        beforeEnter: async (to) => {
          if (!to.query.switchAccount) {
            const { useCurrentUser } =
              await import('@/platform/auth/composables/useCurrentUser')
            const { isLoggedIn } = useCurrentUser()

            if (isLoggedIn.value) {
              return oauthConsentRedirect(to.query)
            }
          }
        },
      },
      {
        path: 'signup',
        name: 'cloud-signup',
        component: () =>
          import('@/platform/cloud/onboarding/CloudSignupView.vue'),
        meta: { showTermsNotice: true },
        beforeEnter: async (to) => {
          if (!to.query.switchAccount) {
            const { useCurrentUser } =
              await import('@/platform/auth/composables/useCurrentUser')
            const { isLoggedIn } = useCurrentUser()

            if (isLoggedIn.value) {
              return oauthConsentRedirect(to.query)
            }
          }
        },
      },
      {
        path: 'forgot-password',
        name: 'cloud-forgot-password',
        component: () =>
          import('@/platform/cloud/onboarding/CloudForgotPasswordView.vue'),
      },
      {
        path: 'survey',
        name: 'cloud-survey',
        component: () =>
          import('@/platform/cloud/onboarding/CloudSurveyView.vue'),
        meta: { requiresAuth: true, hideHero: true },
      },
      {
        path: 'user-check',
        name: 'cloud-user-check',
        component: () =>
          import('@/platform/cloud/onboarding/UserCheckView.vue'),
        meta: { requiresAuth: true, hideHero: true },
      },
      {
        path: 'desktop-login',
        name: 'cloud-desktop-login',
        component: () =>
          import('@/platform/cloud/onboarding/CloudDesktopLoginView.vue'),
        meta: {
          requiresAuth: true,
          hideHero: true,
          defersDesktopLoginRedemption: false,
        },
      },
      {
        path: 'sorry-contact-support',
        name: 'cloud-sorry-contact-support',
        component: () =>
          import('@/platform/cloud/onboarding/CloudSorryContactSupportView.vue'),
      },
      {
        path: 'account-deleted',
        name: 'cloud-account-deleted',
        component: () =>
          import('@/platform/account/deletion/CloudAccountDeletedView.vue'),
      },
      {
        path: 'auth-timeout',
        name: 'cloud-auth-timeout',
        component: () =>
          import('@/platform/cloud/onboarding/CloudAuthTimeoutView.vue'),
        props: true,
      },
    ],
  },
  {
    path: '/cloud/subscribe',
    component: () => import('@/views/layouts/LayoutDefault.vue'),
    meta: { requiresAuth: true },
    children: [
      {
        path: '',
        name: 'cloud-subscribe',
        component: () =>
          import('@/platform/cloud/onboarding/CloudSubscriptionRedirectView.vue'),
      },
    ],
  },
  {
    path: '/oauth',
    component: () =>
      import('@/platform/cloud/onboarding/components/OAuthLayoutView.vue'),
    children: [
      {
        path: 'consent',
        name: 'cloud-oauth-consent',
        component: () => import('@/platform/cloud/oauth/OAuthConsentView.vue'),
      },
    ],
  },
  {
    // Back-compat (FE-1133 / BE-4146): the cloud OAuth backend still 302s to
    // the old consent path with `?oauth_request_id=...`; the route moved to
    // `/oauth/consent`. Redirect the old path (query preserved) so the browser
    // authorize flow works before the backend `frontendConsentPath` is updated.
    // SSO's returnTo lands here too, since the server only serves this path as
    // a page. Remove once BE-4146 serves `/oauth/consent`.
    path: '/cloud/oauth/consent',
    redirect: (to) => ({ path: '/oauth/consent', query: to.query }),
  },
  {
    // Legacy sign-in URL still reached by bookmarks and external links. It was
    // unregistered, so the SPA matched nothing and sat on the splash screen.
    path: '/login',
    redirect: (to) => ({ name: 'cloud-login', query: to.query, hash: to.hash }),
  },
]
