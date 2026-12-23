import type { LocationQuery, RouteRecordRaw } from 'vue-router'

import { getOAuthRequestId } from '@/platform/cloud/oauth/oauthState'
import { getSafePreviousFullPath } from '@/platform/cloud/onboarding/utils/previousFullPath'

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
    path: '/cloud/oauth/consent',
    redirect: (to) => ({ path: '/oauth/consent', query: to.query }),
  },
  {
    path: '/login',
    redirect: (to) => ({ name: 'cloud-login', query: to.query, hash: to.hash }),
  },
]
