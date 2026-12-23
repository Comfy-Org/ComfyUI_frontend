import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { User } from 'firebase/auth'
import { computed } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { cloudSignIn } from '@/platform/auth/session/cloudIdentityBoot'
import { resolveWorkspaceAccountChoice } from '@/platform/auth/session/workspaceSignInHandoff'
import { getSurveyCompletedStatus } from '@/platform/cloud/onboarding/auth'
import { createAppRouter } from '@/router'
import { api } from '@/scripts/api'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { reportError } from '@comfyorg/telemetry/reportError'
import {
  createWorkspaceRunEntry,
  getWorkspaceRunEntryNavigationState,
  markWorkspaceRunEntryConsumed,
} from '@/platform/telemetry/workspaceRunEntry'

vi.mock(import('@/platform/distribution/types'), () => ({
  DISTRIBUTION: 'cloud' as const,
  isCloud: true,
  isDesktop: false,
  isNightly: false,
}))

vi.mock(import('@/platform/auth/session/cloudIdentityBoot'), () => ({
  cloudSignIn: vi.fn(),
}))

vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@/platform/cloud/onboarding/auth'), () => ({
  getSurveyCompletedStatus: vi.fn(),
}))

vi.mock(import('@comfyorg/telemetry'))

vi.mock(import('@comfyorg/telemetry/reportError'))

vi.mock(import('firebase/auth'))

vi.mock(import('@/views/GraphView.vue'), () => ({ default: fromPartial({}) }))

const storageBlocked = () =>
  new DOMException('Access is denied for this document.', 'SecurityError')

function failSignInCheck(isLoggedIn: boolean): DOMException {
  const error = storageBlocked()
  vi.mocked(cloudSignIn).mockRejectedValue(error)
  vi.mocked(useCurrentUser).mockReturnValue({
    ...useCurrentUser(),
    isLoggedIn: computed(() => isLoggedIn),
  })
  useAuthStore().isInitialized = true
  return error
}

function launchRouterForDesktopAccount(desktopAccount: string) {
  vi.mocked(cloudSignIn).mockResolvedValue('signed_in')
  useAuthStore().isInitialized = true
  useAuthStore().currentUser = fromPartial<User>({ uid: 'cloud-user' })
  vi.stubGlobal('__comfyDesktop2', {
    Auth: { getCloudLaunchAccount: async () => desktopAccount },
  })
  return createAppRouter()
}

describe('cloud sign-in guard', () => {
  it.for(['push', 'replace'] as const)(
    'keeps Workspace consumption during an auth redirect and reload from %s',
    async (method) => {
      const originalUrl = window.location.href
      const originalState = window.history.state
      onTestFinished(() =>
        window.history.replaceState(originalState, '', originalUrl),
      )
      vi.spyOn(api, 'getUserConfig').mockResolvedValue({ storage: 'server' })
      vi.mocked(cloudSignIn).mockResolvedValue('signed_in')
      useAuthStore().isInitialized = true
      useAuthStore().currentUser = fromPartial<User>({ uid: 'cloud-user' })
      vi.mocked(useFeatureFlags().flags).onboardingSurveyEnabled = false
      const router = await createAppRouter()
      onTestFinished(() => router.options.history.destroy())
      const launch =
        '/?utm_source=comfy_platform&utm_medium=product&utm_campaign=workspace#root'
      await router.push(launch)
      expect(router.currentRoute.value.name).toBe('GraphView')
      let started: (() => void) | undefined
      let resume: (() => void) | undefined
      const redirected = new Promise<void>((resolve) => {
        started = resolve
      })
      const resumed = new Promise<void>((resolve) => {
        resume = resolve
      })
      vi.mocked(cloudSignIn)
        .mockResolvedValueOnce('signed_out')
        .mockImplementationOnce(async () => {
          started?.()
          await resumed
          return 'signed_out'
        })
      const navigation = router[method]({
        path: '/',
        query: router.currentRoute.value.query,
        hash: '#subgraph',
        state: getWorkspaceRunEntryNavigationState(window.history),
      })
      await redirected
      try {
        markWorkspaceRunEntryConsumed(window.history)
      } finally {
        resume?.()
      }
      await navigation
      expect(router.currentRoute.value.name).toBe('cloud-login')
      const reloaded = createWorkspaceRunEntry()
      reloaded.captureStartup(
        new URL(router.currentRoute.value.fullPath, 'https://cloud.comfy.org'),
        window.history,
        router,
      )
      vi.mocked(cloudSignIn).mockResolvedValue('signed_in')
      await router.replace(
        '/?utm_source=comfy_platform&utm_medium=product&utm_campaign=workspace#subgraph',
      )
      expect(reloaded.isPending).toBe(false)
    },
  )

  afterEach(() => {
    resolveWorkspaceAccountChoice()
  })

  const workspaceDestination = encodeURIComponent(
    '/?workspace=team-a&workspace_open=1',
  )
  const userCheckDestination = encodeURIComponent(
    `/cloud/user-check?previousFullPath=${encodeURIComponent(workspaceDestination)}`,
  )
  const desktopLaunch =
    '/cloud/user-check?workspace=team-a&desktop_open_cloud=1'

  it('keeps the workspace destination when the Desktop account differs', async () => {
    const router = await launchRouterForDesktopAccount('desktop-user')

    await router.push(desktopLaunch)

    expect(router.currentRoute.value.name).toBe('cloud-workspace-account')
    expect(router.currentRoute.value.query).toEqual({
      desktopLaunch: '1',
      previousFullPath: userCheckDestination,
    })
  })

  it('checks Cloud account status before opening the workspace for a matching Desktop account', async () => {
    const router = await launchRouterForDesktopAccount('cloud-user')

    await router.push(desktopLaunch)

    expect(router.currentRoute.value.name).toBe('cloud-user-check')
    expect(router.currentRoute.value.query).toEqual({
      previousFullPath: workspaceDestination,
    })
  })

  it('opens account choice with the workspace destination when the Desktop lookup stalls', async () => {
    vi.useFakeTimers()
    try {
      const router = await launchRouterForDesktopAccount('desktop-user')
      const account = new Promise<string | null>(() => {})
      vi.stubGlobal('__comfyDesktop2', {
        Auth: { getCloudLaunchAccount: () => account },
      })

      const navigation = router.push(desktopLaunch)
      await vi.advanceTimersByTimeAsync(3_000)

      expect(router.currentRoute.value.name).toBe('cloud-workspace-account')
      expect(router.currentRoute.value.query).toEqual({
        desktopLaunch: '1',
        previousFullPath: userCheckDestination,
      })
      await navigation
    } finally {
      vi.useRealTimers()
    }
  })

  it('leaves the new route and account state alone when a superseded Desktop lookup finishes', async () => {
    const router = await launchRouterForDesktopAccount('desktop-user')
    let finishLookup: (account: string) => void = () => {}
    const account = new Promise<string>((resolve) => {
      finishLookup = resolve
    })
    const getCloudLaunchAccount = vi.fn(() => account)
    vi.stubGlobal('__comfyDesktop2', { Auth: { getCloudLaunchAccount } })

    const launch = router.push(desktopLaunch)
    await vi.waitFor(() => expect(getCloudLaunchAccount).toHaveBeenCalledOnce())

    await router.push('/cloud/account-deleted')
    finishLookup('desktop-user')
    await launch

    expect(router.currentRoute.value.name).toBe('cloud-account-deleted')
    await router.push('/cloud/user-check')
    expect(router.currentRoute.value.name).toBe('cloud-user-check')
  })

  it.for(['/', '/cloud/login'])(
    'lands %s on sign-in when the sign-in check throws',
    async (path) => {
      const error = failSignInCheck(false)
      const router = await createAppRouter()

      await router.push(path)

      expect(router.currentRoute.value.name).toBe('cloud-login')
      expect(reportError).toHaveBeenCalledWith(
        error,
        expect.objectContaining({ errorType: 'cloud_sign_in_check_failed' }),
      )
    },
  )

  it('keeps the workspace picker path available after account choice', async () => {
    vi.mocked(cloudSignIn).mockResolvedValue('signed_in')
    useAuthStore().isInitialized = true
    useAuthStore().currentUser = fromPartial<User>({ uid: 'cloud-user' })
    vi.stubGlobal('__comfyDesktop2', {
      Auth: { getCloudLaunchAccount: async () => 'desktop-user' },
    })
    const router = await createAppRouter()

    await router.push('/?workspace=team-a&desktop_open_cloud=1')

    expect(router.currentRoute.value.name).toBe('cloud-workspace-account')
    expect(router.currentRoute.value.query.previousFullPath).toBe(
      encodeURIComponent('/?workspace=team-a&workspace_open=1'),
    )
  })

  it('preserves the Desktop launch while the Cloud account is signed out', async () => {
    vi.mocked(cloudSignIn).mockResolvedValue('signed_out')
    useAuthStore().isInitialized = true
    const router = await createAppRouter()

    await router.push(desktopLaunch)

    expect(router.currentRoute.value.name).toBe('cloud-login')
    expect(router.currentRoute.value.query.previousFullPath).toBe(
      userCheckDestination,
    )
  })

  it.for([
    {
      path: '/?workspace=team-a&workspace_open=1',
      previousFullPath: workspaceDestination,
    },
    { path: '/cloud/login', previousFullPath: undefined },
    {
      path: `/cloud/login?previousFullPath=${encodeURIComponent(workspaceDestination)}`,
      previousFullPath: workspaceDestination,
    },
    {
      path: `/cloud/user-check?previousFullPath=${encodeURIComponent(workspaceDestination)}`,
      previousFullPath: userCheckDestination,
    },
  ])(
    'keeps the downstream destination when Cloud auth times out on $path',
    async ({ path, previousFullPath }) => {
      vi.useFakeTimers()
      try {
        useAuthStore().isInitialized = false
        const router = await createAppRouter()
        const navigation = router.push(path)
        await vi.advanceTimersByTimeAsync(17_000)
        await navigation

        expect(router.currentRoute.value.name).toBe('cloud-auth-timeout')
        expect(router.currentRoute.value.query.previousFullPath).toBe(
          previousFullPath,
        )
      } finally {
        vi.useRealTimers()
      }
    },
  )

  it('keeps a newer recovery page open when the previous route times out', async () => {
    vi.useFakeTimers()
    try {
      useAuthStore().isInitialized = false
      const router = await createAppRouter()
      const previous = router.push('/cloud/user-check')
      await vi.advanceTimersByTimeAsync(1)
      await router.push('/cloud/account-deleted')
      await vi.advanceTimersByTimeAsync(16_000)
      await previous

      expect(router.currentRoute.value.name).toBe('cloud-account-deleted')
    } finally {
      vi.useRealTimers()
    }
  })

  it.for(['cloud-login', 'cloud-signup', 'cloud-forgot-password'])(
    'keeps %s reachable from timeout recovery while auth initializes',
    async (name) => {
      vi.useFakeTimers()
      try {
        useAuthStore().isInitialized = false
        const router = await createAppRouter()
        const navigation = router.push({
          name,
          query: {
            switchAccount: 'true',
            previousFullPath: workspaceDestination,
          },
        })
        await vi.advanceTimersByTimeAsync(17_000)
        await navigation

        expect(router.currentRoute.value.name).toBe(name)
        expect(router.currentRoute.value.query.previousFullPath).toBe(
          workspaceDestination,
        )
        expect(cloudSignIn).not.toHaveBeenCalled()
      } finally {
        vi.useRealTimers()
      }
    },
  )

  it.for([
    { path: '/cloud/account-deleted', name: 'cloud-account-deleted' },
    {
      path: '/cloud/sorry-contact-support',
      name: 'cloud-sorry-contact-support',
    },
  ])(
    'shows the static public route $path while auth initializes',
    async ({ path, name }) => {
      vi.useFakeTimers()
      try {
        useAuthStore().isInitialized = false
        const router = await createAppRouter()
        const navigation = router.push(path)
        await vi.advanceTimersByTimeAsync(17_000)
        await navigation

        expect(router.currentRoute.value.name).toBe(name)
      } finally {
        vi.useRealTimers()
      }
    },
  )

  it('keeps OAuth consent reachable when Firebase initialization times out', async () => {
    vi.useFakeTimers()
    try {
      useAuthStore().isInitialized = false
      vi.mocked(cloudSignIn).mockResolvedValue('signed_in')
      const router = await createAppRouter()
      const requestId = '550e8400-e29b-41d4-a716-446655440000'
      const navigation = router.push({
        name: 'cloud-oauth-consent',
        query: { oauth_request_id: requestId },
      })
      await vi.advanceTimersByTimeAsync(17_000)
      await navigation

      expect(router.currentRoute.value.name).toBe('cloud-oauth-consent')
      expect(router.currentRoute.value.query.oauth_request_id).toBe(requestId)
    } finally {
      vi.useRealTimers()
    }
  })

  it('takes a saved share copy down on a public page such as sign-up', async () => {
    vi.mocked(cloudSignIn).mockResolvedValue('signed_out')
    vi.mocked(useCurrentUser).mockReturnValue({
      ...useCurrentUser(),
      isLoggedIn: computed(() => false),
    })
    useAuthStore().isInitialized = true
    const copy = document.createElement('div')
    copy.id = 'share-snapshot'
    document.body.append(copy)
    const router = await createAppRouter()

    await router.push('/cloud/signup')

    expect(router.currentRoute.value.path).toBe('/cloud/signup')
    expect(copy.isConnected).toBe(false)
  })

  it('lets a still signed-in user through when the sign-in check throws', async () => {
    failSignInCheck(true)
    const router = await createAppRouter()

    await router.push('/cloud/user-check')

    expect(router.currentRoute.value.name).toBe('cloud-user-check')
  })

  it.for([
    { routeName: 'cloud-survey', readSurveyStatus: async () => false },
    {
      routeName: 'cloud-user-check',
      readSurveyStatus: async () => {
        throw new Error('Survey status unavailable')
      },
    },
  ])(
    'keeps the Open Cloud destination when redirecting to $routeName',
    async ({ routeName, readSurveyStatus }) => {
      vi.mocked(cloudSignIn).mockResolvedValue('signed_in')
      useAuthStore().isInitialized = true
      Object.assign(useFeatureFlags().flags, { onboardingSurveyEnabled: true })
      vi.mocked(getSurveyCompletedStatus).mockImplementation(readSurveyStatus)
      const router = await createAppRouter()
      const destination = '/?workspace=workspace-a&workspace_open=1#graph'

      await router.push(destination)

      expect(router.currentRoute.value.name).toBe(routeName)
      expect(router.currentRoute.value.query.previousFullPath).toBe(
        encodeURIComponent(destination),
      )
    },
  )
})
