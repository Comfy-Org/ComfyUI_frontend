import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import { getAdditionalUserInfo } from 'firebase/auth'
import type { User, UserCredential } from 'firebase/auth'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { computed, createApp } from 'vue'
import { createI18n } from 'vue-i18n'
import type { LocationQuery } from 'vue-router'
import { createMemoryHistory, createRouter } from 'vue-router'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { confirmedCloudSignIn } from '@/platform/auth/session/cloudIdentityBoot'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { useCloudAuthPage } from '@/platform/cloud/onboarding/composables/useCloudAuthPage'
import { takeGuestReturn } from '@/platform/cloud/signedOutPreview/signedOutPreview'

vi.mock(import('@comfyorg/telemetry/reportError'))
vi.mock(import('firebase/auth'))
vi.mock(import('@/scripts/api'))
vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@/platform/auth/composables/useAuthActions'))
vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@/platform/auth/session/cloudIdentityBoot'))

const share = '4b74c301f4b2'
const hub = {
  pilot_id: 'seedance',
  pilot_arm: 'hub',
  hub_signup: '1',
  previousFullPath: encodeURIComponent('/?share=4b74c301f4b2'),
}

async function finishSignup(
  query: LocationQuery,
  duringLookup?: (navigate: () => Promise<unknown>) => Promise<Response>,
) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/cloud/signup', component: {} },
      { path: '/', component: {} },
    ],
  })
  await router.push({ path: '/cloud/signup', query })
  if (duringLookup) {
    vi.mocked(fetch).mockImplementationOnce(() =>
      duringLookup(() => router.push('/?newer=1')),
    )
  }
  let page: ReturnType<typeof useCloudAuthPage> | undefined
  const app = createApp({
    setup() {
      page = useCloudAuthPage({
        isNewUser: true,
        successSummary: 'Signed up',
        defaultRedirect: () => '/',
      })
      return () => null
    },
  })
  app.use(router)
  app.use(createI18n({ legacy: false, locale: 'en' }))
  app.mount(document.createElement('div'))
  onTestFinished(() => app.unmount())
  assert.exists(page)
  await page.onAuthSuccess(
    fromPartial<UserCredential>({ user: { uid: 'firebase-uid' } }),
  )
  return router.currentRoute.value.fullPath
}

describe('Hub signup return', () => {
  beforeEach(() => {
    sessionStorage.clear()
    useAuthStore().currentUser = fromPartial<User>({ uid: 'cloud-id' })
    useCurrentUser().resolvedUserInfo = computed(() => ({ id: 'cloud-id' }))
    vi.mocked(confirmedCloudSignIn).mockResolvedValue(true)
    vi.mocked(getAdditionalUserInfo).mockReturnValue({
      isNewUser: true,
      providerId: 'google.com',
      profile: null,
    })
    vi.mocked(fetch).mockResolvedValue(
      Response.json({ share_id: share, listed: true }),
    )
  })

  it('returns a fresh account to the listed share once without requiring an assignment ID', async () => {
    expect(await finishSignup(hub)).toBe('/?share=4b74c301f4b2')
    expect(fetch).toHaveBeenCalledWith(
      '/api/signed_out/shares/4b74c301f4b2',
      expect.objectContaining({ credentials: 'omit' }),
    )
    expect(takeGuestReturn('other')).toBe(false)
    expect(takeGuestReturn(share)).toBe(true)
    expect(takeGuestReturn(share)).toBe(false)
  })

  it('reports a lookup outage and keeps import confirmation', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 503 }))
    expect(await finishSignup(hub)).toBe('/?share=4b74c301f4b2')
    expect(takeGuestReturn(share)).toBe(false)
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ errorType: 'hub_return_lookup_failed' }),
    )
  })

  it('leaves a newer navigation alone when the lookup finishes', async () => {
    const path = await finishSignup(hub, async (navigate) => {
      await navigate()
      return Response.json({ share_id: share, listed: true })
    })
    expect(path).toBe('/?newer=1')
    expect(takeGuestReturn(share)).toBe(false)
  })

  it('asks an existing social account for import confirmation', async () => {
    vi.mocked(getAdditionalUserInfo).mockReturnValue({
      isNewUser: false,
      providerId: 'google.com',
      profile: null,
    })
    await finishSignup(hub)
    expect(takeGuestReturn(share)).toBe(false)
  })

  it('cannot transfer the import to a different account', async () => {
    await finishSignup(hub)
    useCurrentUser().resolvedUserInfo = computed(() => ({ id: 'other' }))
    expect(takeGuestReturn(share)).toBe(false)
  })

  it('keeps confirmation if the signup did not open the active session', async () => {
    vi.mocked(confirmedCloudSignIn).mockResolvedValueOnce(false)
    expect(await finishSignup(hub)).toBe('/?share=4b74c301f4b2')
    expect(takeGuestReturn(share)).toBe(false)
  })

  it.for([
    { reason: 'unmarked link', query: { ...hub, hub_signup: null } },
    {
      reason: 'different share',
      query: { ...hub, previousFullPath: encodeURIComponent('/?share=other') },
    },
    {
      reason: 'duplicate destination',
      query: { ...hub, previousFullPath: [hub.previousFullPath, '/'] },
    },
  ])('keeps confirmation for a $reason', async ({ query }) => {
    await finishSignup(query)
    expect(takeGuestReturn(share)).toBe(false)
    expect(takeGuestReturn('other')).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
  })

  it.for([
    { reason: 'delisted', response: () => new Response(null, { status: 404 }) },
    {
      reason: 'mismatched',
      response: () => Response.json({ share_id: 'other', listed: true }),
    },
    { reason: 'unavailable', response: () => new Response('unavailable') },
  ])('falls back to confirmation for a $reason share', async ({ response }) => {
    vi.mocked(fetch).mockResolvedValueOnce(response())
    expect(await finishSignup(hub)).toBe('/?share=4b74c301f4b2')
    expect(takeGuestReturn(share)).toBe(false)
  })
})
