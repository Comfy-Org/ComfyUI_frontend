import { fromPartial } from '@total-typescript/shoehorn'
import type { User } from 'firebase/auth'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import type { WebSession } from '@comfyorg/account-core/webSession'

import { cloudSignIn } from '@/platform/auth/session/cloudIdentityBoot'
import { admitSignedOutPreview } from '@/platform/cloud/signedOutPreview/signedOutPreview'
import { useCloudWebSessionStore } from '@/platform/auth/session/cloudWebSessionStore'
import { invalidateRemoteConfig } from '@/platform/remoteConfig/refreshRemoteConfig'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { createAppRouter } from '@/router'
import { useApiKeyAuthStore } from '@/platform/auth/stores/apiKeyAuthStore'
import { useAuthStore } from '@/platform/auth/stores/authStore'

vi.mock(import('@/platform/distribution/types'), () => ({
  DISTRIBUTION: 'cloud' as const,
  isCloud: true,
  isDesktop: false,
  isNightly: false
}))

vi.mock(import('@/platform/auth/session/cloudIdentityBoot'), () => ({
  cloudSignIn: vi.fn()
}))

vi.mock(import('@comfyorg/telemetry'))

vi.mock(import('@comfyorg/telemetry/reportError'))

vi.mock(import('firebase/auth'))

const REROUTE_FLAG = 'ff:signed_out_reroute_enabled'

const sessionFor = (id: string) =>
  fromPartial<WebSession>({ user: { id, email: `${id}@example.com` } })

async function openSurveySignedIn() {
  const authStore = useAuthStore()
  authStore.isInitialized = true
  authStore.currentUser = fromPartial<User>({ uid: 'user-a' })
  const router = await createAppRouter()
  await router.push('/cloud/survey')
  expect(router.currentRoute.value.name).toBe('cloud-survey')
  vi.spyOn(router, 'replace')
  return router
}

describe('a requiresAuth route whose account leaves the tab', () => {
  beforeEach(() => {
    vi.mocked(cloudSignIn).mockImplementation(async () =>
      useAuthStore().isAuthenticated || useApiKeyAuthStore().isAuthenticated
        ? 'signed_in'
        : 'signed_out'
    )
  })

  afterEach(() => {
    localStorage.removeItem(REROUTE_FLAG)
  })

  it('stays on the page with the reroute flag off', async () => {
    const router = await openSurveySignedIn()

    useAuthStore().currentUser = null
    await nextTick()

    expect(router.replace).not.toHaveBeenCalled()
    expect(router.currentRoute.value.name).toBe('cloud-survey')
  })

  it('lands on sign-in with the reroute flag on', async () => {
    localStorage.setItem(REROUTE_FLAG, 'true')
    const router = await openSurveySignedIn()

    useAuthStore().currentUser = null

    await vi.waitFor(() =>
      expect(router.currentRoute.value.name).toBe('cloud-login')
    )
  })

  it('lands on sign-in when signing out clears the remote config that enabled the reroute', async () => {
    const remoteConfigStore = useRemoteConfigStore()
    const signedOutConfig = remoteConfigStore.config
    remoteConfigStore.acceptConfig(
      { ...signedOutConfig, signed_out_reroute_enabled: true },
      false
    )
    const router = await openSurveySignedIn()

    remoteConfigStore.acceptConfig(signedOutConfig, false)
    useAuthStore().currentUser = null

    await vi.waitFor(() =>
      expect(router.currentRoute.value.name).toBe('cloud-login')
    )
  })

  it.for(['reading', 'retry_wait', 'restoring'] as const)(
    'waits out a %s web session and only leaves once it signs out',
    async (phase) => {
      localStorage.setItem(REROUTE_FLAG, 'true')
      const webSession = useCloudWebSessionStore()
      webSession.state = { phase: 'signed_in', session: sessionFor('user-a') }
      const router = await openSurveySignedIn()
      useAuthStore().currentUser = null
      await nextTick()

      webSession.state = { phase, failures: 1 }
      await nextTick()
      expect(router.replace).not.toHaveBeenCalled()

      webSession.state = { phase: 'signed_in', session: sessionFor('user-a') }
      await nextTick()
      expect(router.replace).not.toHaveBeenCalled()

      webSession.state = { phase: 'signed_out', outcome: 'signed_out' }
      await vi.waitFor(() =>
        expect(router.currentRoute.value.name).toBe('cloud-login')
      )
    }
  )

  it('lands on sign-in when Firebase signs out before the web session does', async () => {
    const remoteConfigStore = useRemoteConfigStore()
    remoteConfigStore.acceptConfig(
      { ...remoteConfigStore.config, signed_out_reroute_enabled: true },
      true
    )
    const webSession = useCloudWebSessionStore()
    webSession.state = { phase: 'signed_in', session: sessionFor('user-a') }
    const router = await openSurveySignedIn()

    invalidateRemoteConfig()
    useAuthStore().currentUser = null
    await nextTick()
    expect(router.replace).not.toHaveBeenCalled()

    webSession.state = { phase: 'signed_out', outcome: 'signed_out' }
    await vi.waitFor(() =>
      expect(router.currentRoute.value.name).toBe('cloud-login')
    )
  })

  it('lands on sign-in when an API-key-only account leaves', async () => {
    localStorage.setItem(REROUTE_FLAG, 'true')
    const authStore = useAuthStore()
    authStore.isInitialized = true
    const apiKeyAuthStore = useApiKeyAuthStore()
    apiKeyAuthStore.currentUser = fromPartial({ id: 'api-key-user' })
    const router = await createAppRouter()
    await router.push('/cloud/survey')
    expect(router.currentRoute.value.name).toBe('cloud-survey')

    apiKeyAuthStore.currentUser = null

    await vi.waitFor(() =>
      expect(router.currentRoute.value.name).toBe('cloud-login')
    )
  })

  it("stays on the page when a switched-in account's flag is off and its config fails", async () => {
    const remoteConfigStore = useRemoteConfigStore()
    remoteConfigStore.acceptConfig(
      { ...remoteConfigStore.config, signed_out_reroute_enabled: true },
      true
    )
    const router = await openSurveySignedIn()

    remoteConfigStore.invalidate()
    remoteConfigStore.failLoad(true)
    useAuthStore().currentUser = fromPartial<User>({ uid: 'user-b' })
    await nextTick()
    useAuthStore().currentUser = null
    await nextTick()

    expect(router.replace).not.toHaveBeenCalled()
    expect(router.currentRoute.value.name).toBe('cloud-survey')
  })

  it('stays on the page when an account switched in after a Firebase sign-out has its flag off and its config fails', async () => {
    const remoteConfigStore = useRemoteConfigStore()
    remoteConfigStore.acceptConfig(
      { ...remoteConfigStore.config, signed_out_reroute_enabled: true },
      true
    )
    const webSession = useCloudWebSessionStore()
    webSession.state = { phase: 'signed_in', session: sessionFor('user-a') }
    const router = await openSurveySignedIn()

    useAuthStore().currentUser = null
    await nextTick()
    remoteConfigStore.invalidate()
    remoteConfigStore.failLoad(true)
    useAuthStore().currentUser = fromPartial<User>({ uid: 'user-b' })
    await nextTick()
    useAuthStore().currentUser = null
    webSession.state = { phase: 'signed_out', outcome: 'signed_out' }
    await nextTick()

    expect(router.replace).not.toHaveBeenCalled()
    expect(router.currentRoute.value.name).toBe('cloud-survey')
  })

  it('lands on sign-in when the remote config fails to load before the account leaves', async () => {
    const remoteConfigStore = useRemoteConfigStore()
    remoteConfigStore.acceptConfig(
      { ...remoteConfigStore.config, signed_out_reroute_enabled: true },
      true
    )
    const router = await openSurveySignedIn()

    remoteConfigStore.failLoad(true, { reason: 'http', status: 401 })
    await nextTick()
    useAuthStore().currentUser = null

    await vi.waitFor(() =>
      expect(router.currentRoute.value.name).toBe('cloud-login')
    )
  })
})

describe('a signed-out preview guest', () => {
  it('reloads into the signed-in share when an account signs in from another tab', async () => {
    vi.mocked(cloudSignIn).mockImplementation(async () =>
      useAuthStore().isAuthenticated ? 'signed_in' : 'signed_out'
    )
    vi.mocked(fetch).mockResolvedValue(new Response('{}', { status: 200 }))
    const remoteConfigStore = useRemoteConfigStore()
    remoteConfigStore.acceptConfig(
      { ...remoteConfigStore.config, signed_out_share_preview: true },
      false
    )
    useAuthStore().isInitialized = true
    expect(await admitSignedOutPreview({ share: 'abc', preview: '1' })).toBe(
      true
    )
    const router = await createAppRouter()
    await router.push('/cloud/login')
    const assign = vi.fn()
    vi.stubGlobal('location', { assign })

    useAuthStore().currentUser = fromPartial<User>({ uid: 'user-a' })

    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith('/?share=abc'))
  })

  it('reloads into the signed-in share when the sign-in lands before the share is admitted', async () => {
    vi.mocked(cloudSignIn).mockImplementation(async () =>
      useAuthStore().isAuthenticated ? 'signed_in' : 'signed_out'
    )
    vi.mocked(fetch).mockResolvedValue(new Response('{}', { status: 200 }))
    const remoteConfigStore = useRemoteConfigStore()
    remoteConfigStore.acceptConfig(
      { ...remoteConfigStore.config, signed_out_share_preview: true },
      false
    )
    useAuthStore().isInitialized = true
    const router = await createAppRouter()
    await router.push('/cloud/login')
    const assign = vi.fn()
    vi.stubGlobal('location', { assign })
    useAuthStore().currentUser = fromPartial<User>({ uid: 'user-b' })
    await nextTick()

    expect(await admitSignedOutPreview({ share: 'def', preview: '1' })).toBe(
      true
    )

    await vi.waitFor(() =>
      expect(assign).toHaveBeenLastCalledWith('/?share=def')
    )
  })
})
