import { describe, expect, it, vi } from 'vitest'

import { fakeWebSessionUser } from '#/testing'

import type {
  RequestAuthorization,
  RequestPrincipal,
  RequestTarget,
} from './requestAuth'
import { COMFY_CLIENT, createRequestAuthorizer } from './requestAuth'

const SESSION: RequestPrincipal = {
  kind: 'session',
  session: {
    user: fakeWebSessionUser(),
    csrfToken: 'csrf-1',
    expiresAt: 0,
    absoluteExpiresAt: 0,
  },
}
const FIREBASE: RequestPrincipal = {
  kind: 'firebase',
  getIdToken: async () => 'firebase-id-token',
}
const API_KEY: RequestPrincipal = { kind: 'apiKey', apiKey: 'comfyui-key' }

const authorize = createRequestAuthorizer({
  getWorkspaceToken: async (workspaceId) => `jwt-for-${workspaceId}`,
})

const COOKIE_READ: RequestAuthorization = {
  headers: {
    'X-Comfy-Client': COMFY_CLIENT,
    'X-Comfy-Workspace-ID': 'ws-1',
  },
  credentials: 'include',
}
const COOKIE_WRITE: RequestAuthorization = {
  headers: { ...COOKIE_READ.headers, 'X-CSRF-Token': 'csrf-1' },
  credentials: 'include',
}
const WORKSPACE_BEARER: RequestAuthorization = {
  headers: { Authorization: 'Bearer jwt-for-ws-1' },
}
const FIREBASE_BEARER: RequestAuthorization = {
  headers: { Authorization: 'Bearer firebase-id-token' },
}
const API_KEY_HEADER: RequestAuthorization = {
  headers: { 'X-API-KEY': 'comfyui-key' },
}

describe('createRequestAuthorizer', () => {
  it.for<{
    target: RequestTarget
    principal: RequestPrincipal
    method: string
    expected: RequestAuthorization
  }>([
    {
      target: 'ingest',
      principal: SESSION,
      method: 'GET',
      expected: COOKIE_READ,
    },
    {
      target: 'ingest',
      principal: SESSION,
      method: 'HEAD',
      expected: COOKIE_READ,
    },
    {
      target: 'ingest',
      principal: SESSION,
      method: 'OPTIONS',
      expected: COOKIE_READ,
    },
    {
      target: 'ingest',
      principal: SESSION,
      method: 'get',
      expected: COOKIE_READ,
    },
    {
      target: 'ingest',
      principal: SESSION,
      method: 'POST',
      expected: COOKIE_WRITE,
    },
    {
      target: 'ingest',
      principal: SESSION,
      method: 'PUT',
      expected: COOKIE_WRITE,
    },
    {
      target: 'ingest',
      principal: SESSION,
      method: 'PATCH',
      expected: COOKIE_WRITE,
    },
    {
      target: 'ingest',
      principal: SESSION,
      method: 'DELETE',
      expected: COOKIE_WRITE,
    },
    {
      target: 'ingest',
      principal: SESSION,
      method: 'delete',
      expected: COOKIE_WRITE,
    },
    {
      target: 'resource',
      principal: SESSION,
      method: 'GET',
      expected: WORKSPACE_BEARER,
    },
    {
      target: 'resource',
      principal: SESSION,
      method: 'POST',
      expected: WORKSPACE_BEARER,
    },
    {
      target: 'resource',
      principal: SESSION,
      method: 'DELETE',
      expected: WORKSPACE_BEARER,
    },
    {
      target: 'ingest',
      principal: FIREBASE,
      method: 'GET',
      expected: FIREBASE_BEARER,
    },
    {
      target: 'ingest',
      principal: FIREBASE,
      method: 'POST',
      expected: FIREBASE_BEARER,
    },
    {
      target: 'ingest',
      principal: FIREBASE,
      method: 'DELETE',
      expected: FIREBASE_BEARER,
    },
    {
      target: 'resource',
      principal: FIREBASE,
      method: 'GET',
      expected: FIREBASE_BEARER,
    },
    {
      target: 'resource',
      principal: FIREBASE,
      method: 'POST',
      expected: FIREBASE_BEARER,
    },
    {
      target: 'resource',
      principal: FIREBASE,
      method: 'DELETE',
      expected: FIREBASE_BEARER,
    },
    {
      target: 'ingest',
      principal: API_KEY,
      method: 'GET',
      expected: API_KEY_HEADER,
    },
    {
      target: 'ingest',
      principal: API_KEY,
      method: 'POST',
      expected: API_KEY_HEADER,
    },
    {
      target: 'ingest',
      principal: API_KEY,
      method: 'DELETE',
      expected: API_KEY_HEADER,
    },
    {
      target: 'resource',
      principal: API_KEY,
      method: 'GET',
      expected: API_KEY_HEADER,
    },
    {
      target: 'resource',
      principal: API_KEY,
      method: 'POST',
      expected: API_KEY_HEADER,
    },
    {
      target: 'resource',
      principal: API_KEY,
      method: 'DELETE',
      expected: API_KEY_HEADER,
    },
  ])(
    '$target $method as $principal.kind',
    async ({ target, principal, method, expected }) => {
      await expect(
        authorize(principal, { target, method, workspaceId: 'ws-1' }),
      ).resolves.toEqual(expected)
    },
  )

  it.for<{ target: RequestTarget; expected: RequestAuthorization }>([
    {
      target: 'ingest',
      expected: {
        headers: { 'X-Comfy-Client': COMFY_CLIENT, 'X-CSRF-Token': 'csrf-1' },
        credentials: 'include',
      },
    },
    {
      target: 'resource',
      expected: { headers: { Authorization: 'Bearer jwt-for-undefined' } },
    },
  ])(
    'sends no workspace header to $target for the personal workspace',
    async ({ target, expected }) => {
      await expect(
        authorize(SESSION, { target, method: 'POST' }),
      ).resolves.toEqual(expected)
    },
  )

  it.for<{ target: RequestTarget; method: string }>([
    { target: 'ingest', method: 'GET' },
    { target: 'ingest', method: 'POST' },
    { target: 'ingest', method: 'DELETE' },
    { target: 'resource', method: 'GET' },
    { target: 'resource', method: 'POST' },
    { target: 'resource', method: 'DELETE' },
  ])(
    'authorizes an API key on $target $method with its header alone',
    async ({ target, method }) => {
      const getWorkspaceToken = vi.fn(async () => 'jwt')
      const authorizeWithSpies = createRequestAuthorizer({ getWorkspaceToken })

      const result = await authorizeWithSpies(API_KEY, {
        target,
        method,
        workspaceId: 'ws-1',
      })

      expect(result).toStrictEqual({ headers: { 'X-API-KEY': 'comfyui-key' } })
      expect(getWorkspaceToken).not.toHaveBeenCalled()
      expect(fetch).not.toHaveBeenCalled()
      vi.mocked(fetch).mockRestore()
    },
  )

  it('names the SDK package and its version as the client', () => {
    expect(COMFY_CLIENT).toMatch(/^@comfyorg\/account-core\/\d+\.\d+\.\d+/)
  })

  describe('X-Comfy-Install-Id (Desktop install attribution)', () => {
    it('adds the install id to session ingest requests when available', async () => {
      const authorizeWithId = createRequestAuthorizer({
        getWorkspaceToken: async () => 'jwt',
        getInstallId: () => 'install-xyz',
      })

      const read = await authorizeWithId(SESSION, {
        target: 'ingest',
        method: 'GET',
        workspaceId: 'ws-1',
      })
      expect(read.headers['X-Comfy-Install-Id']).toBe('install-xyz')

      const write = await authorizeWithId(SESSION, {
        target: 'ingest',
        method: 'POST',
        workspaceId: 'ws-1',
      })
      expect(write.headers['X-Comfy-Install-Id']).toBe('install-xyz')
    })

    it.for<{ value: string | null | undefined }>([
      { value: null },
      { value: undefined },
      { value: '' },
    ])(
      'omits the header when getInstallId yields $value',
      async ({ value }) => {
        const authorizeWithId = createRequestAuthorizer({
          getWorkspaceToken: async () => 'jwt',
          getInstallId: () => value,
        })
        const result = await authorizeWithId(SESSION, {
          target: 'ingest',
          method: 'POST',
          workspaceId: 'ws-1',
        })
        expect(result.headers).not.toHaveProperty('X-Comfy-Install-Id')
      },
    )

    it('omits the header when no getInstallId option is provided', async () => {
      const result = await authorize(SESSION, {
        target: 'ingest',
        method: 'POST',
        workspaceId: 'ws-1',
      })
      expect(result.headers).not.toHaveProperty('X-Comfy-Install-Id')
    })

    it('never rides resource, firebase, or apiKey requests', async () => {
      const authorizeWithId = createRequestAuthorizer({
        getWorkspaceToken: async () => 'jwt',
        getInstallId: () => 'install-xyz',
      })
      const resource = await authorizeWithId(SESSION, {
        target: 'resource',
        method: 'POST',
        workspaceId: 'ws-1',
      })
      const firebase = await authorizeWithId(FIREBASE, {
        target: 'ingest',
        method: 'POST',
      })
      const apiKey = await authorizeWithId(API_KEY, {
        target: 'ingest',
        method: 'POST',
      })
      for (const result of [resource, firebase, apiKey]) {
        expect(result.headers).not.toHaveProperty('X-Comfy-Install-Id')
      }
    })
  })
})
