vi.mock(import('firebase/auth'))
const distribution = vi.hoisted(() => ({ isCloud: false }))
vi.mock(import('@/platform/distribution/types'), () => distribution)

import { fromPartial } from '@total-typescript/shoehorn'
import type { User } from 'firebase/auth'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useApiKeyAuthStore } from '@/platform/auth/stores/apiKeyAuthStore'
import { AuthStoreError, useAuthStore } from '@/platform/auth/stores/authStore'
import type {
  SkillPack,
  SkillPackPublishRequest,
} from '@/platform/skills/types'
import { api } from '@/scripts/api'

import {
  deleteSkillPack,
  isClientHeaderMissingRefusal,
  listBuiltinSkills,
  listSkillPacks,
  publishSkillPack,
} from './skillsApi'

vi.mock(import('@/scripts/api'))

const pack: SkillPack = {
  id: 'pack-1',
  name: 'my-pack',
  description: 'load me',
  body: 'do the thing',
  body_hash: 'abc',
  created_at: '2026-08-22T00:00:00Z',
  updated_at: '2026-08-22T00:00:00Z',
}

const payload: SkillPackPublishRequest = {
  name: pack.name,
  description: pack.description,
  body: pack.body,
}

function workspaceSession(token: string | Error): void {
  useAuthStore().currentUser = fromPartial<User>({ uid: 'user-a' })
  const mint = vi.spyOn(useAuthStore(), 'getWorkspaceAuthTokenOrThrow')
  if (token instanceof Error) mint.mockRejectedValue(token)
  else mint.mockResolvedValue(token)
}

function apiKeySession(key: string): void {
  Object.assign(useApiKeyAuthStore(), { isAuthenticated: true })
  vi.spyOn(useApiKeyAuthStore(), 'getAuthHeader').mockReturnValue({
    'X-API-KEY': key,
  })
}

function unvalidatedStoredApiKey(key: string): void {
  Object.assign(useApiKeyAuthStore(), { isAuthenticated: false })
  vi.spyOn(useApiKeyAuthStore(), 'getAuthHeader').mockReturnValue({
    'X-API-KEY': key,
  })
}

function requestHeaders(): Headers {
  const init = vi.mocked(api.fetchApi).mock.calls[0][1]
  return new Headers(init?.headers)
}

beforeEach(() => {
  distribution.isCloud = false
})

describe('skill pack request authentication', () => {
  it('lists with the local workspace credential and redirect refusal', async () => {
    workspaceSession('workspace-token')
    vi.mocked(api.fetchApi).mockResolvedValue(Response.json({ skills: [pack] }))

    await expect(listSkillPacks()).resolves.toEqual([pack])

    expect(api.fetchApi).toHaveBeenCalledExactlyOnceWith(
      '/agent/skills',
      expect.objectContaining({ redirect: 'error' }),
    )
    expect(requestHeaders().get('Authorization')).toBe('Bearer workspace-token')
  })

  it('publishes JSON once with a local API-key session', async () => {
    apiKeySession('comfyui-key')
    vi.mocked(api.fetchApi).mockResolvedValue(Response.json(pack))

    await expect(publishSkillPack(payload)).resolves.toEqual(pack)

    expect(api.fetchApi).toHaveBeenCalledExactlyOnceWith(
      '/agent/skills',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify(payload),
        redirect: 'error',
      }),
    )
    expect(requestHeaders().get('Content-Type')).toBe('application/json')
    expect(requestHeaders().get('X-API-KEY')).toBe('comfyui-key')
  })

  it('deletes the encoded name once with the local workspace credential', async () => {
    workspaceSession('workspace-token')
    vi.mocked(api.fetchApi).mockResolvedValue(
      new Response(null, { status: 204 }),
    )

    await deleteSkillPack('my-pack')

    expect(api.fetchApi).toHaveBeenCalledExactlyOnceWith(
      '/agent/skills/my-pack',
      expect.objectContaining({ method: 'DELETE', redirect: 'error' }),
    )
  })

  it('does not send or fall back to a stored API key when workspace minting fails', async () => {
    const failure = new AuthStoreError('token exchange failed')
    workspaceSession(failure)
    apiKeySession('unrelated-key')

    await expect(publishSkillPack(payload)).rejects.toMatchObject({
      name: 'SkillPacksApiError',
      status: 401,
      message: 'token exchange failed',
    })
    await expect(deleteSkillPack('my-pack')).rejects.toMatchObject({
      name: 'SkillPacksApiError',
      status: 401,
    })

    expect(api.fetchApi).not.toHaveBeenCalled()
  })

  it('still lists, with no credential, when workspace minting fails', async () => {
    workspaceSession(new AuthStoreError('token exchange failed'))
    apiKeySession('unrelated-key')
    vi.mocked(api.fetchApi).mockResolvedValue(Response.json({ skills: [pack] }))

    await expect(listSkillPacks()).resolves.toEqual([pack])

    expect(api.fetchApi).toHaveBeenCalledExactlyOnceWith('/agent/skills', {})
  })

  it('rethrows a list credential failure that is not a sign-in refusal', async () => {
    const failure = new TypeError('unexpected')
    workspaceSession(failure)

    await expect(listSkillPacks()).rejects.toBe(failure)

    expect(api.fetchApi).not.toHaveBeenCalled()
  })

  it('does not send a stored API key that was never validated', async () => {
    unvalidatedStoredApiKey('stored-key')
    vi.mocked(api.fetchApi).mockResolvedValue(Response.json(pack))

    await publishSkillPack(payload)

    expect(requestHeaders().has('X-API-KEY')).toBe(false)
    expect(requestHeaders().has('Authorization')).toBe(false)
  })

  it('sends no credential when signed out and preserves backend refusal', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(
      Response.json(
        { error: "this action requires the signed-in user's credential" },
        { status: 403 },
      ),
    )

    await expect(publishSkillPack(payload)).rejects.toMatchObject({
      name: 'SkillPacksApiError',
      status: 403,
      message: "this action requires the signed-in user's credential",
    })

    expect(requestHeaders().has('Authorization')).toBe(false)
    expect(requestHeaders().has('X-API-KEY')).toBe(false)
  })

  it('leaves cloud authentication client-owned without minting or adding headers', async () => {
    distribution.isCloud = true
    workspaceSession('workspace-token')
    const mint = vi.mocked(useAuthStore().getWorkspaceAuthTokenOrThrow)
    vi.mocked(api.fetchApi).mockResolvedValue(Response.json(pack))

    await publishSkillPack(payload)

    expect(mint).not.toHaveBeenCalled()
    expect(api.fetchApi).toHaveBeenCalledExactlyOnceWith('/agent/skills', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  })
})

describe('skill pack error responses', () => {
  it('preserves plain-text proxy failure messages', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(
      new Response('Upstream service unavailable', { status: 502 }),
    )

    await expect(listSkillPacks()).rejects.toMatchObject({
      name: 'SkillPacksApiError',
      status: 502,
      message: 'Upstream service unavailable',
    })
  })

  it('keeps the loopback-only code and the host reason from the local agent', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(
      Response.json(
        {
          error: 'Open http://127.0.0.1:8188 to use the agent.',
          code: 'agent_loopback_only',
        },
        { status: 403 },
      ),
    )

    await expect(listSkillPacks()).rejects.toMatchObject({
      name: 'SkillPacksApiError',
      status: 403,
      code: 'agent_loopback_only',
      message: 'Open http://127.0.0.1:8188 to use the agent.',
    })
  })

  it.for([
    {
      case: 'the error field',
      status: 400,
      body: { error: 'Instructions are required' },
      message: 'Instructions are required',
    },
    {
      case: 'the error field',
      status: 409,
      body: { error: 'Total size exceeds the configured budget' },
      message: 'Total size exceeds the configured budget',
    },
    {
      case: 'a message with a code',
      status: 404,
      body: { code: 'NOT_FOUND', message: 'Skills are unavailable' },
      message: 'Skills are unavailable',
    },
    {
      case: 'a message with an error code',
      status: 404,
      body: { error: 'NOT_FOUND', message: 'Skills are unavailable' },
      message: 'Skills are unavailable',
    },
  ])(
    'preserves HTTP $status and the corrective message from $case',
    async (testCase) => {
      vi.mocked(api.fetchApi).mockResolvedValue(
        Response.json(testCase.body, { status: testCase.status }),
      )

      await expect(listSkillPacks()).rejects.toMatchObject({
        name: 'SkillPacksApiError',
        status: testCase.status,
        message: testCase.message,
      })
    },
  )
})

describe('listSkillPacks ingest refusals', () => {
  it('keeps the ingest code on a canonical error body', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(
      Response.json(
        {
          code: 'origin_not_allowed',
          message: 'Session requests to the API must send X-Comfy-Client',
        },
        { status: 403 },
      ),
    )

    const error = await listSkillPacks().catch((e: unknown) => e)

    expect(error).toMatchObject({
      name: 'SkillPacksApiError',
      status: 403,
      code: 'origin_not_allowed',
    })
    expect(isClientHeaderMissingRefusal(error)).toBe(true)
  })

  it('leaves the code unset when the body carries none', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(
      Response.json({ message: 'nope' }, { status: 403 }),
    )

    await expect(listSkillPacks()).rejects.toMatchObject({
      status: 403,
      code: undefined,
    })
  })
})

describe('listBuiltinSkills', () => {
  it('returns ok with parsed skills from /agent/skills/builtin', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(
      Response.json({
        skills: [
          { name: 'batch-generation', description: 'Run a batch of images' },
        ],
      }),
    )

    await expect(listBuiltinSkills()).resolves.toEqual({
      status: 'ok',
      skills: [
        { name: 'batch-generation', description: 'Run a batch of images' },
      ],
    })
    expect(api.fetchApi).toHaveBeenCalledWith('/agent/skills/builtin')
  })

  it('returns unavailable on HTTP 404 without throwing', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(
      Response.json(
        { code: 'NOT_FOUND', message: 'Skills are unavailable' },
        { status: 404 },
      ),
    )

    await expect(listBuiltinSkills()).resolves.toEqual({
      status: 'unavailable',
    })
  })

  it('returns an error outcome with SkillPacksApiError on non-404 HTTP failures', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(
      Response.json({ error: 'Upstream unavailable' }, { status: 502 }),
    )

    await expect(listBuiltinSkills()).resolves.toMatchObject({
      status: 'error',
      error: {
        name: 'SkillPacksApiError',
        status: 502,
        message: 'Upstream unavailable',
      },
    })
  })

  it('returns an error outcome on network, JSON, and schema failures', async () => {
    const networkError = new TypeError('Failed to fetch')
    vi.mocked(api.fetchApi).mockRejectedValueOnce(networkError)
    await expect(listBuiltinSkills()).resolves.toEqual({
      status: 'error',
      error: networkError,
    })

    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      new Response('not json', { status: 200 }),
    )
    await expect(listBuiltinSkills()).resolves.toMatchObject({
      status: 'error',
      error: expect.any(Error),
    })

    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      Response.json({ skills: [{ name: 42 }] }),
    )
    await expect(listBuiltinSkills()).resolves.toMatchObject({
      status: 'error',
      error: expect.any(Error),
    })
  })
})
