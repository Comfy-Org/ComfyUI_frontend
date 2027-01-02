vi.mock(import('firebase/auth'))
vi.mock(import('@/platform/auth/composables/useAuthDialogs'))
vi.mock(import('@/scripts/api'))
const distribution = vi.hoisted(() => ({ isCloud: false }))
vi.mock(import('@/platform/distribution/types'), () => distribution)
vi.mock(import('./agentPartnerNodeToken'), () => ({
  PARTNER_NODE_TOKEN_HEADER: 'X-Comfy-Partner-Node-Token' as const,
  agentPartnerNodeToken: vi.fn(),
}))
import type {
  AuthCredential,
  AuthHeader,
  AuthScheme,
} from '@comfyorg/api-client/authTypes'
import { provideWebSessionRequests } from '@comfyorg/api-client/webSessionFetch'
import type { WebSessionRequests } from '@comfyorg/api-client/webSessionFetch'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import type { User } from 'firebase/auth'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useAuthDialogs } from '@/platform/auth/composables/useAuthDialogs'
import type { DesktopHostAuthBridge } from '@/platform/auth/desktopHost/desktopHostAuthBridge'
import {
  startDesktopHostSession,
  stopDesktopHostSession,
} from '@/platform/auth/desktopHost/desktopHostSession'
import { useApiKeyAuthStore } from '@/platform/auth/stores/apiKeyAuthStore'
import { AuthStoreError, useAuthStore } from '@/platform/auth/stores/authStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'

import {
  agentSocketAuthParams,
  ensureSignedIn,
  agentSettingsAuthHeader,
  agentSettingsCredentialRail,
  agentSocketCredentialRail,
  hasAgentCredential,
  isWorkspaceBoundCredential,
  peekLastAgentCredential,
  reportAgentSocketCredentialRefused,
  withAgentAuth,
} from './agentAuth'
import { agentPartnerNodeToken } from './agentPartnerNodeToken'

beforeEach(() => {
  distribution.isCloud = false
  localStorage.removeItem('comfy_api_key')
})

function userHeader(header: AuthHeader | null): void {
  vi.spyOn(useAuthStore(), 'getUserAuthHeader').mockResolvedValue(header)
}

function workspaceToken(token: string | undefined | Error): void {
  const spy = vi.spyOn(useAuthStore(), 'getWorkspaceAuthTokenOrThrow')
  if (token instanceof Error) spy.mockRejectedValue(token)
  else if (token === undefined)
    spy.mockRejectedValue(new AuthStoreError('not authenticated'))
  else spy.mockResolvedValue(token)
}

function storedApiKey(key: string): void {
  Object.assign(useApiKeyAuthStore(), { isAuthenticated: true })
  vi.spyOn(useApiKeyAuthStore(), 'getAuthHeader').mockReturnValue({
    'X-API-KEY': key,
  })
}

type CreateCustomerResponse = Awaited<
  ReturnType<ReturnType<typeof useAuthStore>['createCustomer']>
>

function deferredValidation() {
  let resolveValidation: (value: CreateCustomerResponse) => void = () => {}
  const promise = new Promise<CreateCustomerResponse>((resolve) => {
    resolveValidation = resolve
  })
  return { promise, resolve: resolveValidation }
}

function validationPending(): () => Promise<void> {
  const validation = deferredValidation()
  vi.spyOn(useAuthStore(), 'createCustomer').mockReturnValue(validation.promise)
  return async () => {
    validation.resolve({ id: 'api-key-user' })
    await vi.waitFor(() =>
      expect(useApiKeyAuthStore().isAuthenticated).toBe(true),
    )
  }
}

function signInPersonal(): void {
  useAuthStore().currentUser = fromPartial<User>({ uid: 'user-a' })
  userHeader({ Authorization: 'Bearer personal-id-token' })
}

const missingWorkspaceTokens = [
  { label: 'no workspace token', token: undefined, apiKey: false },
  {
    label: 'a workspace token that failed to mint',
    token: new Error('token exchange failed'),
    apiKey: false,
  },
  {
    label: 'no workspace token and a stored API key',
    token: undefined,
    apiKey: true,
  },
]

function signInWithout(token: undefined | Error, apiKey: boolean) {
  signInPersonal()
  if (apiKey) storedApiKey('comfyui-key')
  workspaceToken(token)
}

describe('agentSettingsAuthHeader', () => {
  it('carries the workspace bearer off-cloud, not the personal header', async () => {
    signInPersonal()
    workspaceToken('workspace-token')

    await expect(agentSettingsAuthHeader()).resolves.toEqual({
      Authorization: 'Bearer workspace-token',
    })
  })

  it('sends a stored API key as itself off-cloud', async () => {
    storedApiKey('comfyui-key')

    await expect(agentSettingsAuthHeader()).resolves.toEqual({
      'X-API-KEY': 'comfyui-key',
    })
  })

  it('uses the workspace header on cloud', async () => {
    distribution.isCloud = true
    vi.spyOn(useAuthStore(), 'getWorkspaceAuthHeader').mockResolvedValue({
      Authorization: 'Bearer cloud-workspace',
    })

    await expect(agentSettingsAuthHeader()).resolves.toEqual({
      Authorization: 'Bearer cloud-workspace',
    })
  })

  it.for(missingWorkspaceTokens)(
    'resolves null rather than rejecting with $label',
    async ({ token, apiKey }) => {
      signInWithout(token, apiKey)

      await expect(agentSettingsAuthHeader()).resolves.toBeNull()
    },
  )

  it('resolves null when the cloud workspace header cannot be obtained', async () => {
    distribution.isCloud = true
    vi.spyOn(useAuthStore(), 'getWorkspaceAuthHeader').mockRejectedValue(
      new Error('token exchange failed'),
    )

    await expect(agentSettingsAuthHeader()).resolves.toBeNull()
  })
})

describe('hasAgentCredential', () => {
  it('is false with no account and no stored key, which is what opens the sign-in dialog', () => {
    expect(hasAgentCredential()).toBe(false)
  })

  it('is true for a signed-in account', () => {
    Object.assign(useAuthStore(), { isAuthenticated: true })

    expect(hasAgentCredential()).toBe(true)
  })

  it('is true for a validated stored API key with no account', async () => {
    const finishValidation = validationPending()
    localStorage.setItem('comfy_api_key', 'comfyui-persisted')
    const keys = useApiKeyAuthStore()
    expect(keys.getAuthHeader()).toEqual({ 'X-API-KEY': 'comfyui-persisted' })

    await finishValidation()

    expect(hasAgentCredential()).toBe(true)
  })

  // Previously this returned true while the credential resolved to null, so the send
  // path skipped ensureSignedIn and the turn left with no credential at all. The gate
  // and the credential now agree: no credential means the user is asked to sign in.
  it('is false for a persisted key still validating, matching the credential', async () => {
    const finishValidation = validationPending()
    localStorage.setItem('comfy_api_key', 'comfyui-unvalidated')
    const keys = useApiKeyAuthStore()

    try {
      expect(keys.isAuthenticated).toBe(false)
      expect(hasAgentCredential()).toBe(false)
      await expect(agentSettingsAuthHeader()).resolves.toBeNull()
    } finally {
      await finishValidation()
    }
  })
})

describe('withAgentAuth', () => {
  it.for<{
    account: string
    signIn: () => void
    name: string
    value: string
    credential: AuthCredential
  }>([
    {
      account: 'a workspace session',
      signIn: () => {
        signInPersonal()
        workspaceToken('workspace-token')
      },
      name: 'Authorization',
      value: 'Bearer workspace-token',
      credential: 'bearer',
    },
    {
      account: 'an API-key session',
      signIn: () => storedApiKey('comfyui-key'),
      name: 'X-API-KEY',
      value: 'comfyui-key',
      credential: 'api-key',
    },
  ])(
    "sends $account's credential, keeping the request's own headers",
    async ({ signIn, name, value, credential }) => {
      signIn()
      const reported: AuthCredential[] = []
      const schemes: AuthScheme[] = []

      const init = await withAgentAuth({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        onAuthScheme: (scheme) => schemes.push(scheme),
        onAuthCredential: (kind) => reported.push(kind),
      })
      init.onAuthScheme?.('none')
      init.onAuthCredential?.('none')

      const headers = new Headers(init.headers)
      expect(headers.get(name)).toBe(value)
      expect(headers.get('Content-Type')).toBe('application/json')
      expect(init.method).toBe('POST')
      expect(init.redirect).toBe('error')
      expect(reported).toEqual([credential])
      expect(schemes).toEqual(['cloud-auth-header'])
    },
  )

  it.for(missingWorkspaceTokens)(
    'fails closed for a signed-in session with $label',
    async ({ token, apiKey }) => {
      signInWithout(token, apiKey)

      await expect(withAgentAuth({ method: 'POST' })).rejects.toThrow(
        token ?? AuthStoreError,
      )
    },
  )

  it('sends nothing for a signed-out user whose last workspace is still selected', async () => {
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-team' })
    workspaceToken(undefined)

    const headers = new Headers(
      (await withAgentAuth({ method: 'POST' })).headers,
    )

    expect(headers.has('Authorization')).toBe(false)
  })

  it('leaves a cloud request to fetchApi, never attaching the personal token', async () => {
    distribution.isCloud = true
    signInPersonal()
    workspaceToken('workspace-token')

    const init = await withAgentAuth({ method: 'GET' })

    expect(new Headers(init.headers).has('Authorization')).toBe(false)
    expect(init.redirect).toBeUndefined()
  })

  it('sends nothing and leaves the redirect policy alone for a signed-out user', async () => {
    workspaceToken(undefined)

    const init = await withAgentAuth({ method: 'GET' })

    expect(new Headers(init.headers).has('Authorization')).toBe(false)
    expect(new Headers(init.headers).has('X-API-KEY')).toBe(false)
    expect(init.redirect).toBeUndefined()
  })

  it("adds Desktop's partner-node token beside the sign-in credential", async () => {
    signInPersonal()
    workspaceToken('workspace-token')
    vi.mocked(agentPartnerNodeToken).mockResolvedValue(
      'desktop-partner-node-token',
    )

    const init = await withAgentAuth({ method: 'POST' })

    const headers = new Headers(init.headers)
    expect(headers.get('Authorization')).toBe('Bearer workspace-token')
    expect(headers.get('X-Comfy-Partner-Node-Token')).toBe(
      'desktop-partner-node-token',
    )
    expect(peekLastAgentCredential()).toBe('workspace-token')
  })

  it('passes the request signal to the partner-node token lookup', async () => {
    signInPersonal()
    workspaceToken('workspace-token')
    vi.mocked(agentPartnerNodeToken).mockResolvedValue(undefined)
    const controller = new AbortController()

    await withAgentAuth({ method: 'POST', signal: controller.signal })

    expect(agentPartnerNodeToken).toHaveBeenCalledWith(controller.signal)
  })

  it('remembers the credential before waiting on the partner-node token', async () => {
    signInPersonal()
    workspaceToken('older-token')
    let finishLookup: (token: string | undefined) => void = () => {}
    vi.mocked(agentPartnerNodeToken).mockReturnValueOnce(
      new Promise((resolve) => {
        finishLookup = resolve
      }),
    )
    const slow = withAgentAuth({ method: 'POST' })
    await vi.waitFor(() => expect(agentPartnerNodeToken).toHaveBeenCalled())

    workspaceToken('newer-token')
    vi.mocked(agentPartnerNodeToken).mockResolvedValueOnce(undefined)
    await withAgentAuth({ method: 'POST' })
    finishLookup(undefined)
    await slow

    expect(peekLastAgentCredential()).toBe('newer-token')
  })

  it('sends no partner-node token for a signed-out user', async () => {
    workspaceToken(undefined)
    vi.mocked(agentPartnerNodeToken).mockResolvedValue(
      'desktop-partner-node-token',
    )

    const init = await withAgentAuth({ method: 'POST' })

    expect(new Headers(init.headers).has('X-Comfy-Partner-Node-Token')).toBe(
      false,
    )
  })

  it('remembers the attached credential for a later owner handoff (BE-25360)', async () => {
    storedApiKey('comfyui-key')

    await withAgentAuth({ method: 'GET' })

    expect(peekLastAgentCredential()).toBe('comfyui-key')
  })

  it('leaves the last remembered credential alone for a signed-out request', async () => {
    storedApiKey('comfyui-key')
    await withAgentAuth({ method: 'GET' })

    workspaceToken(undefined)
    Object.assign(useApiKeyAuthStore(), { isAuthenticated: false })
    vi.spyOn(useApiKeyAuthStore(), 'getAuthHeader').mockReturnValue(null)
    await withAgentAuth({ method: 'GET' })

    expect(peekLastAgentCredential()).toBe('comfyui-key')
  })
})

describe('reportAgentSocketCredentialRefused', () => {
  it('has Desktop replace the token the socket was refused with', async () => {
    const getWorkspaceToken = vi
      .fn<DesktopHostAuthBridge['getWorkspaceToken']>()
      .mockResolvedValueOnce('refused-token')
      .mockResolvedValueOnce('renewed-token')
    await startDesktopHostSession(
      fromPartial<DesktopHostAuthBridge>({
        getState: async () => ({
          status: 'signed_in',
          userId: 'host-a',
          workspaceId: 'ws-a',
        }),
        getWorkspaceToken,
        onChanged: () => () => {},
      }),
    )
    try {
      expect((await agentSocketAuthParams())?.get('token')).toBe(
        'refused-token',
      )

      reportAgentSocketCredentialRefused()

      expect((await agentSocketAuthParams())?.get('token')).toBe(
        'renewed-token',
      )
      expect(getWorkspaceToken.mock.calls).toEqual([
        ['ws-a'],
        ['ws-a', { rejectedToken: 'refused-token' }],
      ])
    } finally {
      stopDesktopHostSession()
    }
  })

  it('reports the credential of the newest socket read, not a superseded one', async () => {
    let finishSupersededRead: (token: string) => void = () => {}
    const getWorkspaceToken = vi
      .fn<DesktopHostAuthBridge['getWorkspaceToken']>()
      .mockReturnValueOnce(
        new Promise<string | null>((resolve) => {
          finishSupersededRead = resolve
        }),
      )
      .mockResolvedValueOnce('active-token')
      .mockResolvedValueOnce('renewed-token')
    await startDesktopHostSession(
      fromPartial<DesktopHostAuthBridge>({
        getState: async () => ({
          status: 'signed_in',
          userId: 'host-a',
          workspaceId: 'ws-a',
        }),
        getWorkspaceToken,
        onChanged: () => () => {},
      }),
    )
    try {
      const superseded = agentSocketAuthParams()
      expect((await agentSocketAuthParams())?.get('token')).toBe('active-token')
      finishSupersededRead('stale-token')
      await superseded

      reportAgentSocketCredentialRefused()
      await agentSocketAuthParams()

      expect(getWorkspaceToken.mock.calls.at(-1)).toEqual([
        'ws-a',
        { rejectedToken: 'active-token' },
      ])
    } finally {
      stopDesktopHostSession()
    }
  })

  it('leaves an API key session alone', async () => {
    storedApiKey('comfyui-key')
    await agentSocketAuthParams()

    expect(() => reportAgentSocketCredentialRefused()).not.toThrow()
    expect((await agentSocketAuthParams())?.get('token')).toBe('comfyui-key')
  })
})

describe('agentSocketAuthParams', () => {
  it.for<{ label: string; signIn: () => void; token: string }>([
    {
      label: 'the workspace token',
      signIn: () => {
        signInPersonal()
        workspaceToken('workspace-token')
      },
      token: 'workspace-token',
    },
    {
      label: 'an API key',
      signIn: () => storedApiKey('comfyui-key'),
      token: 'comfyui-key',
    },
  ])('passes $label as the token off-cloud', async ({ signIn, token }) => {
    signIn()

    expect((await agentSocketAuthParams())?.get('token')).toBe(token)
  })

  it.for(missingWorkspaceTokens)(
    'fails closed for a signed-in session with $label',
    async ({ token, apiKey }) => {
      signInWithout(token, apiKey)

      await expect(agentSocketAuthParams()).rejects.toThrow(
        token ?? AuthStoreError,
      )
    },
  )

  it('connects without a token when signed out', async () => {
    workspaceToken(undefined)

    expect((await agentSocketAuthParams())?.has('token')).toBe(false)
  })

  it.for([
    {
      label: 'its auth params',
      params: new URLSearchParams({ workspace_id: 'ws-1' }),
    },
    { label: 'that no one can open it', params: null },
  ])(
    'takes the cloud socket auth from the /ws auth seam, reporting $label',
    async ({ params }) => {
      distribution.isCloud = true
      userHeader({ Authorization: 'Bearer personal-id-token' })
      vi.mocked(api.socketAuthParams).mockResolvedValue(params)

      await expect(agentSocketAuthParams()).resolves.toBe(params)
    },
  )
})

describe('agentSocketCredentialRail', () => {
  it.for<{ label: string; signIn: () => void; rail: string }>([
    {
      label: 'a workspace token',
      signIn: () => {
        signInPersonal()
        workspaceToken('workspace-token')
      },
      rail: 'workspace_token',
    },
    {
      label: 'an API key',
      signIn: () => storedApiKey('comfyui-key'),
      rail: 'api_key',
    },
    {
      label: 'no credential',
      signIn: () => workspaceToken(undefined),
      rail: 'signed_out',
    },
  ])('names $label off-cloud', async ({ signIn, rail }) => {
    signIn()
    await agentSocketAuthParams()

    expect(agentSocketCredentialRail()).toBe(rail)
  })

  it('names the cloud socket opened with a token', async () => {
    distribution.isCloud = true
    vi.mocked(api.socketAuthParams).mockResolvedValue(
      new URLSearchParams({ token: 't' }),
    )
    await agentSocketAuthParams()

    expect(agentSocketCredentialRail()).toBe('workspace_token')
  })

  it.for([
    {
      label: 'the cookie session',
      params: new URLSearchParams({ workspace_id: 'ws-1' }),
      rail: 'web_session',
    },
    { label: 'no one', params: null, rail: 'signed_out' },
  ])(
    'names the cloud web-session socket opened with $label',
    async ({ params, rail }) => {
      distribution.isCloud = true
      vi.mocked(api.socketAuthParams).mockResolvedValue(params)
      const restore = provideWebSessionRequests(
        fromPartial<WebSessionRequests>({}),
      )
      try {
        await agentSocketAuthParams()
        expect(agentSocketCredentialRail()).toBe(rail)
      } finally {
        restore()
      }
    },
  )
})

describe('ensureSignedIn', () => {
  it('lets a signed-in user send without asking', async () => {
    userHeader({ Authorization: 'Bearer id-token' })

    await expect(ensureSignedIn()).resolves.toBe(true)
    expect(useAuthDialogs().showSignInDialog).not.toHaveBeenCalled()
  })

  it('asks a signed-out user to sign in and holds the turn if they decline', async () => {
    userHeader(null)
    vi.mocked(useAuthDialogs().showSignInDialog).mockResolvedValue(false)

    await expect(ensureSignedIn()).resolves.toBe(false)
    expect(useAuthDialogs().showSignInDialog).toHaveBeenCalledOnce()
  })

  it('sends once the sign-in dialog produced a session', async () => {
    const spy = vi
      .spyOn(useAuthStore(), 'getUserAuthHeader')
      .mockResolvedValue(null)
    vi.mocked(useAuthDialogs().showSignInDialog).mockImplementation(
      async () => {
        spy.mockResolvedValue({ Authorization: 'Bearer fresh-token' })
        return true
      },
    )

    await expect(ensureSignedIn()).resolves.toBe(true)
  })

  // The gate and the credential disagreed in both directions. `hasAgentCredential`
  // accepted a readable header, and `ensureSignedIn` accepted the same one via
  // `getUserAuthHeader`, so a key still validating skipped the dialog and then
  // attached nothing: the turn went out with no credential at all.
  it('waits for a validating key and sends with it, without asking', async () => {
    const finishValidation = validationPending()
    localStorage.setItem('comfy_api_key', 'comfyui-validating')
    const keys = useApiKeyAuthStore()
    expect(keys.isAuthenticated).toBe(false)
    expect(hasAgentCredential()).toBe(false)

    let settled = false
    const pending = ensureSignedIn().then((answer) => {
      settled = true
      return answer
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    // It must not answer from the readable-but-unvalidated header: that is the
    // answer that skipped the dialog and then attached nothing.
    expect(settled).toBe(false)

    await finishValidation()

    await expect(pending).resolves.toBe(true)
    expect(useAuthDialogs().showSignInDialog).not.toHaveBeenCalled()
    // The credential the send path attaches is now the one the gate allowed.
    await expect(agentSettingsAuthHeader()).resolves.toEqual({
      'X-API-KEY': 'comfyui-validating',
    })
  })

  it('waits for the current key when a replacement is still validating', async () => {
    const previous = deferredValidation()
    const current = deferredValidation()
    const createCustomer = vi
      .spyOn(useAuthStore(), 'createCustomer')
      .mockReturnValueOnce(previous.promise)
      .mockReturnValueOnce(current.promise)
    localStorage.setItem('comfy_api_key', 'comfyui-previous')
    const keys = useApiKeyAuthStore()
    await vi.waitFor(() => expect(createCustomer).toHaveBeenCalledOnce())

    const onSettled = vi.fn()
    const pending = ensureSignedIn().then(onSettled)
    await keys.storeApiKey('comfyui-current')
    await vi.waitFor(() => expect(createCustomer).toHaveBeenCalledTimes(2))
    previous.resolve({ id: 'previous-user' })
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(onSettled).not.toHaveBeenCalled()
    current.resolve({ id: 'current-user' })
    await pending
    expect(onSettled).toHaveBeenCalledExactlyOnceWith(true)
    expect(useAuthDialogs().showSignInDialog).not.toHaveBeenCalled()
    await expect(agentSettingsAuthHeader()).resolves.toEqual({
      'X-API-KEY': 'comfyui-current',
    })
  })

  it('does not wait on a hung validation once its key is replaced', async () => {
    const createCustomer = vi
      .spyOn(useAuthStore(), 'createCustomer')
      .mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValueOnce({ id: 'current-user' })
    localStorage.setItem('comfy_api_key', 'comfyui-hung')
    const keys = useApiKeyAuthStore()
    await vi.waitFor(() => expect(createCustomer).toHaveBeenCalledOnce())

    const pending = ensureSignedIn()
    await keys.storeApiKey('comfyui-current')

    // The test timeout is shorter than the gate's bound, so this only passes
    // if the superseded request is abandoned.
    await expect(pending).resolves.toBe(true)
    expect(useAuthDialogs().showSignInDialog).not.toHaveBeenCalled()
  })

  // `whenValidated` waits on `createCustomer`, and nothing bounds that request:
  // no signal, no timeout. Without a bound here a hung validation hangs the
  // send forever, which is worse than the unauthenticated send this gate
  // replaced, because the user gets no turn and no dialog either.
  it('asks the user to sign in rather than waiting forever on a hung validation', async () => {
    vi.useFakeTimers()
    try {
      // Never resolves: the validation request is hung, not slow.
      vi.spyOn(useAuthStore(), 'createCustomer').mockReturnValue(
        new Promise(() => {}),
      )
      vi.mocked(useAuthDialogs().showSignInDialog).mockResolvedValue(false)
      localStorage.setItem('comfy_api_key', 'comfyui-hung')

      let settled = false
      const pending = ensureSignedIn().then((answer) => {
        settled = true
        return answer
      })

      // Still waiting just before the bound expires.
      await vi.advanceTimersByTimeAsync(14_999)
      expect(settled).toBe(false)
      expect(useAuthDialogs().showSignInDialog).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(1)

      await expect(pending).resolves.toBe(false)
      // It gave up on the key and asked, rather than accepting the raw header.
      expect(useAuthDialogs().showSignInDialog).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it('asks a user whose stored key fails validation to sign in', async () => {
    vi.spyOn(useAuthStore(), 'createCustomer').mockRejectedValue(
      new Error('no associated user'),
    )
    vi.mocked(useAuthDialogs().showSignInDialog).mockResolvedValue(false)
    localStorage.setItem('comfy_api_key', 'comfyui-rejected')

    await expect(ensureSignedIn()).resolves.toBe(false)
    expect(useAuthDialogs().showSignInDialog).toHaveBeenCalledOnce()
  })

  it('holds the turn when the sign-in dialog fails to open', async () => {
    userHeader(null)
    vi.mocked(useAuthDialogs().showSignInDialog).mockRejectedValue(
      new Error('chunk failed'),
    )

    await expect(ensureSignedIn()).resolves.toBe(false)
  })

  it('reports the failure that kept the sign-in dialog from opening', async () => {
    const failure = new Error('chunk failed')
    userHeader(null)
    vi.mocked(useAuthDialogs().showSignInDialog).mockRejectedValue(failure)

    await expect(ensureSignedIn()).resolves.toBe(false)
    expect(reportError).toHaveBeenCalledWith(failure, {
      surface: 'agent',
      errorType: 'failure_opening_agent_sign_in_dialog',
      level: 'warning',
    })
  })

  it('does not report when the user simply declines to sign in', async () => {
    userHeader(null)
    vi.mocked(useAuthDialogs().showSignInDialog).mockResolvedValue(false)

    await expect(ensureSignedIn()).resolves.toBe(false)
    expect(reportError).not.toHaveBeenCalled()
  })

  it.for([
    { mode: 'development', proxyCredential: 'true', expectedDialogCalls: 0 },
    { mode: 'development', proxyCredential: '', expectedDialogCalls: 1 },
    { mode: 'production', proxyCredential: 'true', expectedDialogCalls: 1 },
  ])(
    'calls the sign-in dialog $expectedDialogCalls times (mode $mode, proxy credential "$proxyCredential")',
    async ({ mode, proxyCredential, expectedDialogCalls }) => {
      vi.stubEnv('MODE', mode)
      vi.stubEnv('VITE_DEV_AGENT_PROXY_CREDENTIAL', proxyCredential)
      userHeader(null)

      await ensureSignedIn()

      expect(useAuthDialogs().showSignInDialog).toHaveBeenCalledTimes(
        expectedDialogCalls,
      )
    },
  )
})

describe('agentSettingsCredentialRail', () => {
  it('names the signed-out rail off Cloud without an account', () => {
    expect(agentSettingsCredentialRail()).toBe('signed_out')
  })

  it('names the workspace token rail for a signed-in local account', () => {
    signInPersonal()
    expect(agentSettingsCredentialRail()).toBe('workspace_token')
  })

  it('names the API key rail when only a stored key signs the tab in', () => {
    storedApiKey('stored-key')
    expect(agentSettingsCredentialRail()).toBe('api_key')
  })

  it('names the workspace token rail on Cloud even with a web session provider', () => {
    distribution.isCloud = true
    const restore = provideWebSessionRequests(
      fromPartial<WebSessionRequests>({}),
    )
    try {
      expect(agentSettingsCredentialRail()).toBe('workspace_token')
    } finally {
      restore()
    }
  })

  it('names the workspace token rail on Cloud', () => {
    distribution.isCloud = true
    expect(agentSettingsCredentialRail()).toBe('workspace_token')
  })
})

describe('isWorkspaceBoundCredential', () => {
  it.for([
    { distributionName: 'Cloud', isCloud: true },
    { distributionName: 'Local', isCloud: false },
  ])(
    'binds a stored API key to its workspace on $distributionName',
    ({ isCloud }) => {
      distribution.isCloud = isCloud
      storedApiKey('stored-key')
      expect(isWorkspaceBoundCredential()).toBe(true)
    },
  )

  it.for([
    { distributionName: 'Cloud', isCloud: true },
    { distributionName: 'Local', isCloud: false },
  ])(
    'leaves a signed-in account with a stored key free to pick its workspace on $distributionName',
    ({ isCloud }) => {
      distribution.isCloud = isCloud
      signInPersonal()
      storedApiKey('stored-key')
      expect(isWorkspaceBoundCredential()).toBe(false)
    },
  )
})
