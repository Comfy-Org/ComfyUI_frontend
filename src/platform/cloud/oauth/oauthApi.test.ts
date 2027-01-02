import { describe, expect, it, vi } from 'vitest'

import {
  OAuthApiError,
  fetchOAuthConsentChallenge,
  firstPartyClientIcon,
  redirectHost,
  submitOAuthConsentDecision,
  verifiedClient,
  verifiedClientIcon,
} from '@/platform/cloud/oauth/oauthApi'
import type { OAuthConsentChallenge } from '@/platform/cloud/oauth/oauthApi'

const validChallenge: OAuthConsentChallenge = {
  client_provenance: 'first_party',
  oauth_request_id: '550e8400-e29b-41d4-a716-446655440000',
  csrf_token: 'csrf-token',
  client_display_name: 'Cursor',
  scopes: ['mcp:tools:read'],
  workspaces: [
    {
      id: 'personal-workspace',
      name: 'Kishore',
      type: 'personal',
      role: 'owner',
    },
  ],
}

const okResponse = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })

const errorResponse = (status: number, message: string) =>
  new Response(JSON.stringify({ message }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

describe('fetchOAuthConsentChallenge', () => {
  it('returns the parsed challenge on 200', async () => {
    vi.mocked(fetch).mockResolvedValue(okResponse(validChallenge))

    const result = await fetchOAuthConsentChallenge(
      validChallenge.oauth_request_id,
    )

    expect(result).toEqual(validChallenge)
  })

  it('URL-encodes the oauth_request_id', async () => {
    vi.mocked(fetch).mockResolvedValue(okResponse(validChallenge))

    // Reserved characters get percent-encoded (defense-in-depth — valid UUIDs
    // never contain these chars, but the call should be safe regardless).
    await fetchOAuthConsentChallenge('id with spaces&injected=evil')

    const url = vi.mocked(fetch).mock.calls[0]?.[0] as string
    expect(url).toContain(
      'oauth_request_id=id%20with%20spaces%26injected%3Devil',
    )
  })

  it('throws OAuthApiError with status on non-2xx', async () => {
    vi.mocked(fetch).mockResolvedValue(errorResponse(400, 'expired'))

    await expect(fetchOAuthConsentChallenge('abc')).rejects.toMatchObject({
      name: 'OAuthApiError',
      status: 400,
    })
  })

  it('rejects when scopes are not strings', async () => {
    vi.mocked(fetch).mockResolvedValue(
      okResponse({ ...validChallenge, scopes: [123, 'mcp:tools:read'] }),
    )

    await expect(fetchOAuthConsentChallenge('abc')).rejects.toThrow(
      'OAuth consent challenge is invalid',
    )
  })

  it('rejects when a workspace is missing required fields', async () => {
    vi.mocked(fetch).mockResolvedValue(
      okResponse({
        ...validChallenge,
        workspaces: [{ id: 'x', name: 'y', type: 'personal' }],
      }),
    )

    await expect(fetchOAuthConsentChallenge('abc')).rejects.toThrow(
      'OAuth consent challenge is invalid',
    )
  })

  it('rejects when workspace.type is not personal or team', async () => {
    vi.mocked(fetch).mockResolvedValue(
      okResponse({
        ...validChallenge,
        workspaces: [{ id: 'x', name: 'y', type: 'enterprise', role: 'owner' }],
      }),
    )

    await expect(fetchOAuthConsentChallenge('abc')).rejects.toThrow(
      'OAuth consent challenge is invalid',
    )
  })

  it('rejects when workspace.role is not owner or member', async () => {
    vi.mocked(fetch).mockResolvedValue(
      okResponse({
        ...validChallenge,
        workspaces: [{ id: 'x', name: 'y', type: 'team', role: 'admin' }],
      }),
    )

    await expect(fetchOAuthConsentChallenge('abc')).rejects.toThrow(
      'OAuth consent challenge is invalid',
    )
  })

  it.for([
    { field: 'user_email', value: { address: 'a@example.com' } },
    { field: 'user_display_name', value: true },
  ])('rejects a non-string $field', async ({ field, value }) => {
    vi.mocked(fetch).mockResolvedValue(
      okResponse({ ...validChallenge, [field]: value }),
    )

    await expect(fetchOAuthConsentChallenge('abc')).rejects.toThrow(
      'OAuth consent challenge is invalid',
    )
  })

  it('returns an account sign-in as Cloud sent it', async () => {
    const accountSignIn = { workspace_id: 'personal-workspace' }
    vi.mocked(fetch).mockResolvedValue(
      okResponse({ ...validChallenge, account_sign_in: accountSignIn }),
    )

    await expect(fetchOAuthConsentChallenge('abc')).resolves.toMatchObject({
      account_sign_in: accountSignIn,
    })
  })

  it.for([
    { case: 'a string', value: 'personal-workspace' },
    { case: 'null', value: null },
    { case: 'no workspace', value: {} },
    { case: 'a non-string workspace', value: { workspace_id: 7 } },
    { case: 'an empty workspace', value: { workspace_id: '' } },
  ])('rejects an account_sign_in that is $case', async ({ value }) => {
    vi.mocked(fetch).mockResolvedValue(
      okResponse({ ...validChallenge, account_sign_in: value }),
    )

    await expect(fetchOAuthConsentChallenge('abc')).rejects.toThrow(
      'OAuth consent challenge is invalid',
    )
  })

  it('rejects when top-level fields are missing', async () => {
    vi.mocked(fetch).mockResolvedValue(
      okResponse({ ...validChallenge, csrf_token: undefined }),
    )

    await expect(fetchOAuthConsentChallenge('abc')).rejects.toThrow(
      'OAuth consent challenge is invalid',
    )
  })

  it('rejects null body', async () => {
    vi.mocked(fetch).mockResolvedValue(okResponse(null))

    await expect(fetchOAuthConsentChallenge('abc')).rejects.toThrow(
      'OAuth consent challenge is invalid',
    )
  })
})

describe('submitOAuthConsentDecision', () => {
  it('navigates to the redirect_url returned by cloud on success', async () => {
    vi.mocked(fetch).mockResolvedValue(
      okResponse({ redirect_url: 'http://127.0.0.1:50632/cb?code=xyz' }),
    )
    // jsdom location is not writable directly; replace href via spy.
    const originalLocation = globalThis.location
    const hrefSetter = vi.fn()
    Object.defineProperty(globalThis, 'location', {
      configurable: true,
      value: new Proxy(originalLocation, {
        set(_target, prop, value) {
          if (prop === 'href') {
            hrefSetter(value)
            return true
          }
          return Reflect.set(originalLocation, prop, value)
        },
        get(_target, prop) {
          return Reflect.get(originalLocation, prop)
        },
      }),
    })

    try {
      await submitOAuthConsentDecision({
        oauthRequestId: validChallenge.oauth_request_id,
        csrfToken: validChallenge.csrf_token,
        decision: 'allow',
        workspaceId: 'personal-workspace',
      })

      expect(hrefSetter).toHaveBeenCalledWith(
        'http://127.0.0.1:50632/cb?code=xyz',
      )
    } finally {
      // Restore unconditionally so an assertion failure doesn't leak the
      // Proxy'd location into later tests.
      Object.defineProperty(globalThis, 'location', {
        configurable: true,
        value: originalLocation,
      })
    }
  })

  it('throws OAuthApiError on non-2xx', async () => {
    vi.mocked(fetch).mockResolvedValue(errorResponse(403, 'scope broadening'))

    await expect(
      submitOAuthConsentDecision({
        oauthRequestId: validChallenge.oauth_request_id,
        csrfToken: validChallenge.csrf_token,
        decision: 'allow',
        workspaceId: 'personal-workspace',
      }),
    ).rejects.toBeInstanceOf(OAuthApiError)
  })

  it('carries the refusal code from the error body', async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(
        JSON.stringify({
          code: 'origin_not_allowed',
          message: 'This origin may not use the session',
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } },
      ),
    )

    await expect(
      submitOAuthConsentDecision({
        oauthRequestId: validChallenge.oauth_request_id,
        csrfToken: validChallenge.csrf_token,
        decision: 'allow',
        workspaceId: 'personal-workspace',
      }),
    ).rejects.toMatchObject({
      name: 'OAuthApiError',
      status: 403,
      code: 'origin_not_allowed',
      message: 'This origin may not use the session',
    })
  })

  it('throws when redirect_url is missing from a successful response', async () => {
    vi.mocked(fetch).mockResolvedValue(okResponse({}))

    await expect(
      submitOAuthConsentDecision({
        oauthRequestId: validChallenge.oauth_request_id,
        csrfToken: validChallenge.csrf_token,
        decision: 'allow',
        workspaceId: 'personal-workspace',
      }),
    ).rejects.toThrow('redirect_url')
  })

  it('navigates to a reverse-DNS custom-scheme redirect_url (native clients)', async () => {
    // RFC 8252 native-app callback — the comfy-ios client returns the
    // authorization code via org.comfy.ios://oauth-callback. The backend
    // has already validated the URL byte-identically against the client's
    // registered redirect_uris.
    vi.mocked(fetch).mockResolvedValue(
      okResponse({
        redirect_url: 'org.comfy.ios://oauth-callback?code=xyz&state=s',
      }),
    )
    const originalLocation = globalThis.location
    const hrefSetter = vi.fn()
    Object.defineProperty(globalThis, 'location', {
      configurable: true,
      value: new Proxy(originalLocation, {
        set(_target, prop, value) {
          if (prop === 'href') {
            hrefSetter(value)
            return true
          }
          return Reflect.set(originalLocation, prop, value)
        },
        get(_target, prop) {
          return Reflect.get(originalLocation, prop)
        },
      }),
    })

    try {
      await submitOAuthConsentDecision({
        oauthRequestId: validChallenge.oauth_request_id,
        csrfToken: validChallenge.csrf_token,
        decision: 'allow',
        workspaceId: 'personal-workspace',
        expectedRedirectUri: 'org.comfy.ios://oauth-callback',
      })

      expect(hrefSetter).toHaveBeenCalledWith(
        'org.comfy.ios://oauth-callback?code=xyz&state=s',
      )
      expect(hrefSetter).toHaveBeenCalledTimes(1)
    } finally {
      Object.defineProperty(globalThis, 'location', {
        configurable: true,
        value: originalLocation,
      })
    }
  })

  it.for([
    [
      'org.comfy.ios://oauth-callback?code=xyz',
      undefined,
      'unsafe scheme',
      'custom scheme with no expectedRedirectUri is unbindable, falls back to the http(s)-only rule',
    ],
    [
      'com.evil.app://oauth-callback?code=xyz',
      'org.comfy.ios://oauth-callback',
      'does not match',
      'bound challenge, different scheme: wrong-client redirect',
    ],
    [
      'org.comfy.ios://oauth-callback/../steal?code=xyz',
      'org.comfy.ios://oauth-callback',
      'does not match',
      'bound challenge, same scheme but different path',
    ],
    [
      'javascript:alert(1)',
      'javascript:alert(1)',
      'unsafe scheme',
      'executable schemes are rejected even if the challenge claims them',
    ],
    [
      'data:text/html,<script>alert(1)</script>',
      'data:text/html,x',
      'unsafe scheme',
      'data: scheme rejected even if the challenge claims it',
    ],
    [
      'blob:https://cloud.comfy.org/abc',
      undefined,
      'unsafe scheme',
      'blob: scheme is unsafe',
    ],
  ] as const)(
    'rejects redirect_url %s (registration %s, expects %s): %s',
    async ([redirectUrl, expectedRedirectUri, expectedError]) => {
      vi.mocked(fetch).mockResolvedValue(
        okResponse({ redirect_url: redirectUrl }),
      )

      await expect(
        submitOAuthConsentDecision({
          oauthRequestId: validChallenge.oauth_request_id,
          csrfToken: validChallenge.csrf_token,
          decision: 'allow',
          workspaceId: 'personal-workspace',
          expectedRedirectUri,
        }),
      ).rejects.toThrow(expectedError)
    },
  )

  it('rejects an unsafe redirect_url scheme', async () => {
    // Defense in depth: even though the cloud backend is trusted, never
    // hand the browser off to a non-http(s) URL.
    vi.mocked(fetch).mockResolvedValue(
      okResponse({ redirect_url: 'javascript:alert(1)' }),
    )

    await expect(
      submitOAuthConsentDecision({
        oauthRequestId: validChallenge.oauth_request_id,
        csrfToken: validChallenge.csrf_token,
        decision: 'allow',
        workspaceId: 'personal-workspace',
      }),
    ).rejects.toThrow('unsafe scheme')
  })

  it('sends the expected JSON body', async () => {
    vi.mocked(fetch).mockResolvedValue(
      okResponse({ redirect_url: 'http://x.test/' }),
    )

    await submitOAuthConsentDecision({
      oauthRequestId: validChallenge.oauth_request_id,
      csrfToken: validChallenge.csrf_token,
      decision: 'deny',
      workspaceId: 'personal-workspace',
    })

    const init = vi.mocked(fetch).mock.calls[0]?.[1] as RequestInit
    expect(JSON.parse(init.body as string)).toEqual({
      oauth_request_id: validChallenge.oauth_request_id,
      csrf_token: validChallenge.csrf_token,
      decision: 'deny',
      workspace_id: 'personal-workspace',
    })
  })
})

describe('redirectHost', () => {
  it.for([
    ['https://chatgpt.com/connector/oauth/abc123', 'chatgpt.com'],
    ['https://www.cursor.com/agents/mcp/oauth/callback', 'www.cursor.com'],
    ['http://127.0.0.1:50632/cb', undefined],
    ['http://127.0.0.2/cb', undefined],
    ['http://localhost:8080/cb', undefined],
    ['http://[::1]:50632/cb', undefined],
    ['http://[::1]/cb', undefined],
    ['com.example.app://oauth/cb', undefined],
    ['not a url', undefined],
    [undefined, undefined],
  ] as const)('maps %s to %s', ([uri, host]) => {
    expect(redirectHost(uri)).toBe(host)
  })
})

describe('verifiedClient', () => {
  const chatgpt = { platform: 'chatgpt', display_name: 'ChatGPT' } as const

  const cursor = { platform: 'cursor', display_name: 'Cursor' } as const

  it.for([
    ['a dynamic client with a known platform', 'dynamic', chatgpt, chatgpt],
    ['a dynamic client verified as Cursor', 'dynamic', cursor, cursor],
    ['a first-party client', 'first_party', chatgpt, undefined],
    ['a client without provenance', undefined, chatgpt, undefined],
    ['a dynamic client without one', 'dynamic', undefined, undefined],
    [
      'a dynamic client with an empty display name',
      'dynamic',
      { platform: 'chatgpt', display_name: '' },
      undefined,
    ],
    [
      'a dynamic client with a whitespace-only display name',
      'dynamic',
      { platform: 'chatgpt', display_name: '   ' },
      undefined,
    ],
  ] as const)('for %s', ([, provenance, verified, expected]) => {
    expect(
      verifiedClient({
        client_provenance: provenance,
        verified_client: verified,
      }),
    ).toEqual(expected)
  })
})

describe('verifiedClientIcon', () => {
  it.for([
    ['chatgpt', 'icon-[comfy--openai]'],
    ['claude', 'icon-[comfy--anthropic]'],
    ['cursor', 'icon-[comfy--cursor]'],
  ] as const)('maps %s to %s', ([platform, icon]) => {
    expect(verifiedClientIcon(platform)).toBe(icon)
  })
})

describe('firstPartyClientIcon', () => {
  const routerMacRedirect = 'org.comfy.router.mac://oauth-callback'
  const routerMacIcon = '/assets/images/comfy-router-mac-icon.png'

  it('maps the first-party Comfy Router for Mac redirect to its icon', () => {
    expect(
      firstPartyClientIcon({
        client_provenance: 'first_party',
        redirect_uri: routerMacRedirect,
      }),
    ).toBe(routerMacIcon)
  })

  it.for([
    [
      'a first-party client with an unmapped redirect',
      {
        client_provenance: 'first_party',
        redirect_uri: 'http://127.0.0.1:50632/cb',
      },
    ],
    [
      'a first-party client with no redirect_uri',
      { client_provenance: 'first_party', redirect_uri: undefined },
    ],
    [
      'a dynamic client that registers the Mac scheme',
      { client_provenance: 'dynamic', redirect_uri: routerMacRedirect },
    ],
    [
      'a client without provenance that registers the Mac scheme',
      { client_provenance: undefined, redirect_uri: routerMacRedirect },
    ],
    [
      'a first-party client with an unparseable redirect_uri',
      { client_provenance: 'first_party', redirect_uri: 'not a url' },
    ],
  ] as const)('returns undefined for %s', ([, challenge]) => {
    expect(firstPartyClientIcon(challenge)).toBeUndefined()
  })
})
