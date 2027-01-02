vi.mock(import('firebase/auth'))
vi.mock(import('@/services/dialogService'))
import type { WebSessionSend } from '@comfyorg/api-client/webSessionFetch'
import type { GlobalSetting } from '@comfyorg/ingest-types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { isAccountScheduledForDeletion } from '@/platform/remote/ingest/ingestApiError'
import { api } from '@/scripts/api'

import {
  GlobalSettingsApiError,
  getGlobalSetting,
  rateLimitedReadReporting,
  setGlobalSetting,
} from './globalSettingsApi'

vi.mock(import('@/config/comfyApi'), () => ({
  getComfyApiBaseUrl: () => 'https://api.comfy.test',
  getComfyCloudBaseUrl: () => 'https://cloud.comfy.test',
}))
vi.mock(import('@/composables/useFeatureFlags'))
const distribution = vi.hoisted(() => ({ isCloud: true }))
vi.mock(import('@/platform/distribution/types'), () => distribution)
vi.mock(import('@/scripts/api'))
const fetchWithUnifiedRemint = vi.hoisted(() => vi.fn())
vi.mock(import('@/platform/auth/unified/remintRetry'), () => ({
  attachUnifiedRemintInterceptor: vi.fn(),
  provideUnifiedRemint: vi.fn(),
  fetchWithUnifiedRemint,
  shouldRemintCloudRequest: () => Promise.resolve(false),
}))
const key = 'Comfy.AgentPanel.ConsentAccepted'
const stored: GlobalSetting = {
  key,
  value: true,
  updated_at: '2026-09-09T00:00:00Z',
}
const authHeader = { Authorization: 'Bearer workspace-a-token' } as const

function respondWith(body: unknown, status = 200): void {
  const response = new Response(JSON.stringify(body), { status })
  vi.mocked(api.fetchApi).mockResolvedValueOnce(response.clone())
  fetchWithUnifiedRemint.mockResolvedValueOnce(response)
}

describe('Global Settings transport', () => {
  beforeEach(() => {
    distribution.isCloud = true
    vi.mocked(api.apiURL).mockImplementation((path) => `/api${path}`)
  })

  const hosts = [
    { cloud: true, openOnCloudEnabled: false, host: '' },
    { cloud: true, openOnCloudEnabled: true, host: '' },
    { cloud: false, openOnCloudEnabled: false, host: 'https://api.comfy.test' },
    { cloud: false, openOnCloudEnabled: true, host: 'https://api.comfy.test' },
  ]

  it.for(hosts)(
    'reads with the credential it is handed (Cloud=$cloud, Open on Cloud=$openOnCloudEnabled)',
    async ({ cloud, openOnCloudEnabled, host }) => {
      distribution.isCloud = cloud
      Object.assign(useFeatureFlags().flags, { openOnCloudEnabled })
      respondWith(stored)

      await expect(getGlobalSetting(key, authHeader)).resolves.toEqual(stored)
      expect(fetchWithUnifiedRemint).toHaveBeenCalledWith(
        `${host}/api/global-settings/${key}`,
        expect.objectContaining({ cache: 'no-store', headers: authHeader }),
        false,
      )
      expect(api.fetchApi).not.toHaveBeenCalled()
    },
  )

  it.for(hosts)(
    'posts a typed value to the collection (Cloud=$cloud, Open on Cloud=$openOnCloudEnabled)',
    async ({ cloud, openOnCloudEnabled, host }) => {
      distribution.isCloud = cloud
      Object.assign(useFeatureFlags().flags, { openOnCloudEnabled })
      respondWith(stored)

      await expect(
        setGlobalSetting({ key, value: true }, authHeader),
      ).resolves.toEqual(stored)
      expect(fetchWithUnifiedRemint).toHaveBeenCalledWith(
        `${host}/api/global-settings`,
        expect.objectContaining({
          method: 'POST',
          headers: { ...authHeader, 'Content-Type': 'application/json' },
          body: JSON.stringify({ key, value: true }),
        }),
        false,
      )
      expect(api.fetchApi).not.toHaveBeenCalled()
    },
  )

  it('treats the typed missing setting response as unset', async () => {
    respondWith(
      {
        code: 'NOT_FOUND',
        message: 'Setting is not set for this user and workspace',
      },
      404,
    )
    await expect(getGlobalSetting(key, authHeader)).resolves.toBeUndefined()
  })

  it('does not treat a missing gateway route as an unset setting', async () => {
    respondWith({ message: 'Not Found' }, 404)
    await expect(getGlobalSetting(key, authHeader)).rejects.toBeInstanceOf(
      GlobalSettingsApiError,
    )
  })

  it.for([
    { value: true },
    { ...stored, key: 'unknown' },
    { ...stored, value: false },
    { ...stored, updated_at: 'invalid' },
  ])('rejects a malformed stored setting: %j', async (body) => {
    respondWith(body)
    await expect(getGlobalSetting(key, authHeader)).rejects.toBeInstanceOf(
      GlobalSettingsApiError,
    )
  })

  it('rejects a successful save without a valid stored setting', async () => {
    respondWith({ value: true })
    await expect(
      setGlobalSetting({ key, value: true }, authHeader),
    ).rejects.toBeInstanceOf(GlobalSettingsApiError)
  })

  it('wraps invalid JSON responses', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(new Response('{not-json'))
    fetchWithUnifiedRemint.mockResolvedValueOnce(new Response('{not-json'))
    await expect(getGlobalSetting(key, authHeader)).rejects.toBeInstanceOf(
      GlobalSettingsApiError,
    )
  })

  it.for([
    { serverCode: 'session_revoked', code: 'SESSION_REVOKED' },
    { serverCode: 'TOKEN_REVOKED', code: 'TOKEN_REVOKED' },
  ])(
    'rejects a read refused for a revoked session with $code',
    async ({ serverCode, code }) => {
      respondWith({ code: serverCode, message: 'revoked' }, 401)
      await expect(getGlobalSetting(key, authHeader)).rejects.toMatchObject({
        name: 'SessionRevokedError',
        code,
      })
    },
  )

  it('rejects a write refused for a revoked session the same way', async () => {
    respondWith({ code: 'session_revoked', message: 'revoked' }, 401)
    await expect(
      setGlobalSetting({ key, value: true }, authHeader),
    ).rejects.toMatchObject({ name: 'SessionRevokedError' })
  })

  it.for([
    { name: 'a session that ended', body: { code: 'session_expired' } },
    { name: 'a request with no session', body: { code: 'no_session' } },
    { name: 'a refusal with no code', body: { message: 'Unauthorized' } },
  ])('keeps the 401 for $name an ordinary failure', async ({ body }) => {
    respondWith(body, 401)
    await expect(getGlobalSetting(key, authHeader)).rejects.toMatchObject({
      name: 'GlobalSettingsApiError',
      status: 401,
    })
  })

  it.for([
    {
      op: 'read',
      call: () => getGlobalSetting(key, authHeader),
    },
    {
      op: 'write',
      call: () => setGlobalSetting({ key, value: true }, authHeader),
    },
  ])(
    'keeps the server text of a deletion-pending 403 on a $op',
    async ({ call }) => {
      respondWith(
        {
          code: 'FORBIDDEN',
          message: 'Account has been scheduled for deletion',
        },
        403,
      )
      const error = await call().catch((caught: unknown) => caught)
      expect(error).toMatchObject({
        name: 'GlobalSettingsApiError',
        status: 403,
      })
      expect(isAccountScheduledForDeletion(error)).toBe(true)
    },
  )

  it('keeps other 403 refusals on the status-line message', async () => {
    respondWith({ code: 'FORBIDDEN', message: 'Forbidden' }, 403)
    const error = await getGlobalSetting(key, authHeader).catch(
      (caught: unknown) => caught,
    )
    expect(error).toMatchObject({
      message: 'Global setting request failed: 403',
    })
    expect(isAccountScheduledForDeletion(error)).toBe(false)
  })

  it('surfaces rejected writes', async () => {
    respondWith(
      { code: 'INTERNAL_ERROR', message: 'Failed to store setting' },
      500,
    )
    await expect(
      setGlobalSetting({ key, value: true }, authHeader),
    ).rejects.toMatchObject({ status: 500 })
  })

  // The agent's credential off cloud is a non-expiring `X-API-KEY`. A custom
  // header survives a cross-origin redirect where `Authorization` would be
  // dropped, so following one would hand that key to the redirect target.
  describe('carrying a credential through a redirect', () => {
    it('refuses redirects on a read', async () => {
      respondWith(stored)

      await expect(getGlobalSetting(key, authHeader)).resolves.toEqual(stored)
      expect(fetchWithUnifiedRemint).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ redirect: 'error' }),
        false,
      )
    })

    it('refuses redirects on a write', async () => {
      respondWith(stored)

      await expect(
        setGlobalSetting({ key, value: true }, authHeader),
      ).resolves.toEqual(stored)
      expect(fetchWithUnifiedRemint).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ redirect: 'error' }),
        false,
      )
    })

    it('refuses redirects on the web session too, where the header differs but the exposure does not', async () => {
      const send = vi.fn<WebSessionSend>(async () => Response.json(stored))

      await expect(getGlobalSetting(key, send)).resolves.toEqual(stored)
      expect(send).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ redirect: 'error' }),
      )
    })
  })

  describe('on the web session', () => {
    const unavailable = () => new Response(null, { status: 503 })

    it('reads again after a 503 with exactly two sends', async () => {
      vi.useFakeTimers()
      const answers = [unavailable(), Response.json(stored)]
      const send = vi.fn<WebSessionSend>(async () => answers.shift()!)

      const pending = getGlobalSetting(key, send)
      await vi.advanceTimersByTimeAsync(10_000)

      await expect(pending).resolves.toEqual(stored)
      expect(send).toHaveBeenCalledTimes(2)
    })

    it('does not send a write twice after a 503', async () => {
      const send = vi.fn<WebSessionSend>(async () => unavailable())

      await expect(
        setGlobalSetting({ key, value: true }, send),
      ).rejects.toMatchObject({ status: 503 })
      expect(send).toHaveBeenCalledOnce()
    })
  })
})

describe('rateLimitedReadReporting', () => {
  it('keeps a 429 (cloud rate limit after retries) out of Sentry', () => {
    expect(
      rateLimitedReadReporting(new GlobalSettingsApiError('limited', 429)),
    ).toEqual({ sentryMode: 'never' })
  })

  it.for([
    { name: 'a 500', error: new GlobalSettingsApiError('boom', 500) },
    { name: 'a plain error', error: new Error('offline') },
  ])('keeps $name on the default reporting', ({ error }) => {
    expect(rateLimitedReadReporting(error)).toEqual({})
  })
})
