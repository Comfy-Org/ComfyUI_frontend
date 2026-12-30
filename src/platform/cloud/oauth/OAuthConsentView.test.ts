import userEvent from '@testing-library/user-event'
import { fireEvent, render, screen, waitFor } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { useAuthActions } from '@/platform/auth/composables/useAuthActions'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import {
  OAuthApiError,
  submitOAuthConsentDecision,
} from '@/platform/cloud/oauth/oauthApi'
import type { OAuthConsentChallenge } from '@/platform/cloud/oauth/oauthApi'
import OAuthConsentView from '@/platform/cloud/oauth/OAuthConsentView.vue'

vi.mock(import('@/platform/cloud/oauth/oauthApi'), { spy: true })
vi.mock(import('@/platform/auth/composables/useAuthActions'))
vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@/composables/useFeatureFlags'))
const mockSubmitOAuthConsentDecision = vi.mocked(submitOAuthConsentDecision)

const SCOPE_BROADENING =
  "The previously approved permissions don't cover this request."
const ORIGIN_REFUSED =
  "We couldn't approve this from this page. Reopen the sign-in from the app."

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      g: {
        singleSelectDropdown: 'Select an option',
      },
      auth: {
        login: {
          userAvatar: 'User avatar',
        },
      },
      oauth: {
        consent: {
          allow: 'Continue',
          deny: 'Cancel',
          genericError: 'OAuth request failed.',
          loading: 'Loading authorization request…',
          missingRequest: 'This authorization request is missing.',
          noWorkspaces: 'No eligible workspaces are available.',
          title: '{client} wants access',
          subtitle: 'Sign in to {resource} to continue',
          accountSignInTitle: 'Continue to {client}',
          accountSignInNotice:
            'Only continue if you started this sign-in from {client}.',
          workspaceLabel: 'Your Workspaces',
          detailsHeader: 'Details',
          permissionsHeader: 'Permissions',
          redirectNotice: "You'll be redirected to",
          appTypeNative: 'Native app',
          appTypeWeb: 'Web app',
          unverifiedBadge: 'Name not verified',
          unverifiedNotice:
            'This name was provided by whoever registered this app. After you continue, your browser will be sent to {host} — make sure you recognize it.',
          unverifiedNoticeNoHost:
            'This name was provided by whoever registered this app and has not been verified by Comfy.',
          verifiedNotice:
            "Name not verified · Verified destination: {platform} · you'll return to {host}",
          errorExpired:
            'This consent request has expired or has already been used.',
          errorScopeBroadening: SCOPE_BROADENING,
          errorOriginRefused: ORIGIN_REFUSED,
          errorUnavailable: "This feature isn't available right now.",
          sessionError: 'Failed to establish session. Please try again.',
          loginRequired: 'Sign in to continue.',
          signInAgain: 'Sign in again',
          signedInAs: 'Signed in as',
          switchAccount: 'Switch account',
        },
        scopes: {
          'mcp:tools:read': {
            label: 'View available workflow tools',
          },
          'mcp:tools:call': {
            label: 'Run workflows on your behalf',
          },
        },
        workspace: {
          personal: 'Personal',
          owner: 'Owner',
          member: 'Member',
        },
      },
    },
  },
})

const challenge: OAuthConsentChallenge = {
  oauth_request_id: '550e8400-e29b-41d4-a716-446655440000',
  csrf_token: 'csrf-token',
  client_display_name: 'Comfy Desktop',
  client_provenance: 'first_party',
  resource_display_name: 'Comfy Cloud',
  redirect_uri: 'http://127.0.0.1:50632/cb',
  client_application_type: 'native',
  scopes: ['mcp:tools:read', 'mcp:tools:call', 'mcp:unknown:test'],
  workspaces: [
    {
      id: 'personal-workspace',
      name: 'Personal',
      type: 'personal',
      role: 'owner',
    },
    {
      id: 'team-workspace',
      name: 'Team',
      type: 'team',
      role: 'member',
    },
  ],
}

const renderConsent = (overrides: Partial<OAuthConsentChallenge> = {}) =>
  render(OAuthConsentView, {
    global: { plugins: [i18n] },
    props: {
      initialChallenge: { ...challenge, ...overrides },
    },
  })

async function loadConsentFromUrl(
  overrides: Partial<OAuthConsentChallenge> = {},
) {
  vi.mocked(fetch).mockResolvedValueOnce(
    Response.json({ ...challenge, ...overrides }),
  )
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/oauth/consent', component: OAuthConsentView }],
  })
  await router.push(
    `/oauth/consent?oauth_request_id=${challenge.oauth_request_id}`,
  )
  render(OAuthConsentView, { global: { plugins: [i18n, router] } })
}

describe('OAuthConsentView', () => {
  beforeEach(() => {
    mockSubmitOAuthConsentDecision.mockResolvedValue(undefined)
  })

  it('loads the consent named in the URL on the session cookie alone, as an SSO callback lands', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json(challenge))
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/oauth/consent', component: OAuthConsentView }],
    })
    await router.push(
      `/oauth/consent?oauth_request_id=${challenge.oauth_request_id}`,
    )
    render(OAuthConsentView, { global: { plugins: [i18n, router] } })

    expect(await screen.findByText('Comfy Desktop wants access')).toBeVisible()
    const [url, init] = vi.mocked(fetch).mock.calls[0]
    expect(url).toBe(
      `/oauth/authorize?oauth_request_id=${challenge.oauth_request_id}`,
    )
    expect(init?.credentials).toBe('include')
    expect(new Headers(init?.headers).has('Authorization')).toBe(false)
  })

  it('shows the generic app icon regardless of client_display_name', () => {
    renderConsent({ client_display_name: 'Anthropic Verified ✓' })
    expect(screen.getByTestId('client-icon')).toHaveClass(
      'icon-[lucide--app-window]',
    )
  })

  it('shows the Comfy Router for Mac app icon for its first-party redirect', () => {
    renderConsent({
      client_display_name: 'Comfy Router for Mac',
      redirect_uri: 'org.comfy.router.mac://oauth-callback',
    })

    const icon = screen.getByTestId('client-icon')
    expect(icon.tagName).toBe('IMG')
    expect(icon).toHaveAttribute(
      'src',
      '/assets/images/comfy-router-mac-icon.png',
    )
  })

  it('falls back to the generic icon when the app icon fails to load', async () => {
    renderConsent({
      client_display_name: 'Comfy Router for Mac',
      redirect_uri: 'org.comfy.router.mac://oauth-callback',
    })

    await fireEvent.error(screen.getByTestId('client-icon'))

    expect(screen.getByTestId('client-icon')).toHaveClass(
      'icon-[lucide--app-window]',
    )
  })

  it('does not show the Router icon for a dynamic client that registers the same redirect scheme', () => {
    renderConsent({
      client_display_name: 'Not Actually Router',
      client_provenance: 'dynamic',
      redirect_uri: 'org.comfy.router.mac://oauth-callback',
    })

    const icon = screen.getByTestId('client-icon')
    expect(icon.tagName).toBe('I')
    expect(icon).toHaveClass('icon-[lucide--app-window]')
  })

  it('does not mark a first-party client as unverified', () => {
    renderConsent()
    expect(screen.queryByTestId('client-unverified')).not.toBeInTheDocument()
    expect(
      screen.queryByTestId('client-unverified-notice'),
    ).not.toBeInTheDocument()
  })

  it.for([
    {
      case: 'a dynamically registered client',
      overrides: { client_provenance: 'dynamic' },
      notice:
        'This name was provided by whoever registered this app. After you continue, your browser will be sent to chatgpt.com — make sure you recognize it.',
    },
    {
      case: 'a client from a backend that omits provenance',
      overrides: { client_provenance: undefined },
      notice:
        'This name was provided by whoever registered this app. After you continue, your browser will be sent to chatgpt.com — make sure you recognize it.',
    },
    {
      case: 'a dynamically registered client with a loopback redirect',
      overrides: {
        client_provenance: 'dynamic',
        redirect_uri: 'http://127.0.0.1:50632/cb',
      },
      notice:
        'This name was provided by whoever registered this app and has not been verified by Comfy.',
    },
  ] satisfies {
    case: string
    overrides: Partial<OAuthConsentChallenge>
    notice: string
  }[])('marks $case as unverified', ({ overrides, notice }) => {
    renderConsent({
      client_display_name: 'ChatGPT Connector',
      redirect_uri: 'https://chatgpt.com/connector/oauth/abc123',
      ...overrides,
    })

    expect(screen.getByText('ChatGPT Connector wants access')).toBeVisible()
    expect(screen.getByTestId('client-unverified')).toHaveTextContent(
      'Name not verified',
    )
    expect(screen.getByTestId('client-unverified-notice')).toHaveTextContent(
      notice,
    )
  })

  it.for([
    {
      platform: 'chatgpt',
      displayName: 'ChatGPT',
      redirectUri: 'https://chatgpt.com/connector/oauth/abc123',
      host: 'chatgpt.com',
      icon: 'icon-[comfy--openai]',
    },
    {
      platform: 'claude',
      displayName: 'Claude',
      redirectUri: 'https://claude.ai/api/mcp/auth_callback',
      host: 'claude.ai',
      icon: 'icon-[comfy--anthropic]',
    },
    {
      platform: 'cursor',
      displayName: 'Cursor',
      redirectUri: 'https://www.cursor.com/agents/mcp/oauth/callback',
      host: 'www.cursor.com',
      icon: 'icon-[comfy--cursor]',
    },
  ] as const)(
    'renders a verified $platform destination without hiding the registrant name',
    ({ platform, displayName, redirectUri, host, icon }) => {
      renderConsent({
        client_display_name: 'Totally Legit Connector',
        client_provenance: 'dynamic',
        redirect_uri: redirectUri,
        verified_client: { platform, display_name: displayName },
      })

      expect(
        screen.getByText('Totally Legit Connector wants access'),
      ).toBeVisible()
      expect(screen.getByTestId('client-icon')).toHaveClass(
        'icon-[lucide--app-window]',
      )
      expect(screen.getByTestId('client-verified-icon')).toHaveClass(icon)
      expect(screen.getByTestId('client-verified')).toHaveTextContent(
        `Name not verified · Verified destination: ${displayName} · you'll return to ${host}`,
      )
      expect(screen.queryByTestId('client-unverified')).not.toBeInTheDocument()
      expect(
        screen.queryByTestId('client-unverified-notice'),
      ).not.toBeInTheDocument()
    },
  )

  const chatgptCallback = 'https://chatgpt.com/connector/oauth/abc123'
  const chatgpt = { platform: 'chatgpt', display_name: 'ChatGPT' }

  it.for([
    {
      case: 'no verified_client',
      verifiedClient: undefined,
      redirectUri: chatgptCallback,
    },
    {
      case: 'an unknown platform',
      verifiedClient: { platform: 'gemini', display_name: 'Gemini' },
      redirectUri: chatgptCallback,
    },
    {
      case: 'a non-string display name',
      verifiedClient: { platform: 'chatgpt', display_name: 123 },
      redirectUri: chatgptCallback,
    },
    {
      case: 'a whitespace-only display name',
      verifiedClient: { platform: 'chatgpt', display_name: '  ' },
      redirectUri: chatgptCallback,
    },
    {
      case: 'a loopback redirect',
      verifiedClient: chatgpt,
      redirectUri: 'http://127.0.0.1:8765/callback',
    },
    {
      case: 'a custom-scheme redirect',
      verifiedClient: chatgpt,
      redirectUri: 'comfy://oauth/callback',
    },
    {
      case: "Cursor's custom-scheme callback",
      verifiedClient: { platform: 'cursor', display_name: 'Cursor' },
      redirectUri: 'cursor://anysphere.cursor-mcp/oauth/callback',
    },
    {
      case: 'the name Cursor and no verified_client',
      clientName: 'Cursor',
      verifiedClient: undefined,
      redirectUri: 'https://www.cursor.com/agents/mcp/oauth/callback',
    },
  ])(
    'renders a dynamic client with $case as unverified',
    async ({
      clientName = 'ChatGPT Connector',
      verifiedClient,
      redirectUri,
    }) => {
      vi.mocked(fetch).mockResolvedValueOnce(
        Response.json({
          ...challenge,
          client_display_name: clientName,
          client_provenance: 'dynamic',
          redirect_uri: redirectUri,
          verified_client: verifiedClient,
        }),
      )
      const router = createRouter({
        history: createMemoryHistory(),
        routes: [{ path: '/oauth/consent', component: OAuthConsentView }],
      })
      await router.push(
        `/oauth/consent?oauth_request_id=${challenge.oauth_request_id}`,
      )
      render(OAuthConsentView, { global: { plugins: [i18n, router] } })

      expect(
        await screen.findByText(`${clientName} wants access`),
      ).toBeVisible()
      expect(screen.getByTestId('client-icon')).toHaveClass(
        'icon-[lucide--app-window]',
      )
      expect(screen.getByTestId('client-unverified')).toHaveTextContent(
        'Name not verified',
      )
      expect(screen.getByTestId('client-unverified-notice')).toBeVisible()
      expect(screen.queryByTestId('client-verified')).not.toBeInTheDocument()
    },
  )

  it('ignores verified_client on a first-party client', () => {
    renderConsent({
      verified_client: { platform: 'chatgpt', display_name: 'ChatGPT' },
    })

    expect(screen.getByText('Comfy Desktop wants access')).toBeVisible()
    expect(screen.getByTestId('client-icon')).toHaveClass(
      'icon-[lucide--app-window]',
    )
    expect(screen.queryByTestId('client-verified')).not.toBeInTheDocument()
    expect(screen.queryByTestId('client-unverified')).not.toBeInTheDocument()
  })

  it('renders title, subtitle, and scope checklist', () => {
    renderConsent()

    // Title is "<client> wants access". Subtitle is "Sign in to <resource>
    // to continue". Both are short and avoid repeating any brand name twice.
    expect(screen.getByText('Comfy Desktop wants access')).toBeVisible()
    expect(screen.getByText('Sign in to Comfy Cloud to continue')).toBeVisible()
    // Permissions and the redirect notice sit under the "Details" group.
    expect(screen.getByText('Details')).toBeVisible()
    expect(screen.getByText('Permissions')).toBeVisible()
    // Known scopes render their human-readable labels. We deliberately
    // avoid MCP jargon ("tools", "metadata") — the user thinks in
    // ComfyUI vocabulary (workflows), and the consent UI doesn't show
    // an enumerated tool list, so the label shouldn't promise one.
    expect(screen.getByText('View available workflow tools')).toBeVisible()
    expect(screen.getByText('Run workflows on your behalf')).toBeVisible()
    // Unknown scopes fall back to the raw scope string so a new resource
    // doesn't require a frontend release just to render its consent page.
    expect(screen.getByText('mcp:unknown:test')).toBeVisible()
  })

  it.for([
    {
      scope: 'comfy-router:models:invoke',
      label: 'Run partner models through Comfy Router, using your credits',
    },
    {
      scope: 'comfy-mcp:tools:call',
      label:
        'Run workflows and partner models on your behalf, using your credits',
    },
    {
      scope: 'comfy-router:models:unknown',
      label: 'comfy-router:models:unknown',
    },
    {
      scope: 'comfy-cloud:user:read',
      label: 'View your account details',
    },
    {
      scope: 'comfy-cloud:jobs:write',
      label: 'Manage jobs and run partner models using your credits',
    },
    {
      scope: 'comfy-cloud:workspace-token:mint',
      label: 'Access the selected workspace and others when allowed',
    },
    {
      scope: 'comfy-cloud:billing:write',
      label: 'Manage billing, change subscriptions and buy credits',
    },
    {
      scope: 'comfy-cloud:web-session:mint',
      label: 'Sign you in to Comfy Cloud inside Desktop',
    },
  ])(
    'renders $scope as "$label" from the English catalog',
    ({ scope, label }) => {
      render(OAuthConsentView, {
        global: {
          plugins: [
            createI18n({
              legacy: false,
              locale: 'en',
              messages: { en: enMessages },
            }),
          ],
        },
        props: {
          initialChallenge: {
            ...challenge,
            resource_display_name: 'Comfy Router',
            scopes: [scope],
          },
        },
      })

      expect(screen.getByText(label)).toBeVisible()
    },
  )

  it('falls back to the English credit-spending label for an untranslated locale', () => {
    render(OAuthConsentView, {
      global: {
        plugins: [
          createI18n({
            legacy: false,
            locale: 'ja',
            fallbackLocale: 'en',
            missingWarn: false,
            fallbackWarn: false,
            messages: { en: enMessages, ja: {} },
          }),
        ],
      },
      props: {
        initialChallenge: {
          ...challenge,
          resource_display_name: 'Comfy Router',
          scopes: ['comfy-router:models:invoke'],
        },
      },
    })

    expect(
      screen.getByText(
        'Run partner models through Comfy Router, using your credits',
      ),
    ).toBeVisible()
  })

  it('renders the registered redirect URI verbatim', () => {
    renderConsent()
    // Verbatim render — the user must be able to read the loopback URL
    // and verify it's the localhost callback their CLI is listening on.
    expect(screen.getByText('http://127.0.0.1:50632/cb')).toBeVisible()
    expect(screen.getByText("You'll be redirected to")).toBeVisible()
  })

  it('preselects the only workspace and submits with it', async () => {
    const user = userEvent.setup()
    renderConsent({ workspaces: [challenge.workspaces[0]] })

    // Single-workspace path: Allow is enabled and submission carries the
    // sole workspace_id.
    await user.click(screen.getByRole('button', { name: 'Continue' }))

    expect(mockSubmitOAuthConsentDecision).toHaveBeenCalledWith({
      oauthRequestId: '550e8400-e29b-41d4-a716-446655440000',
      csrfToken: 'csrf-token',
      decision: 'allow',
      workspaceId: 'personal-workspace',
      expectedRedirectUri: 'http://127.0.0.1:50632/cb',
    })
  })

  it('keeps Allow disabled when multiple workspaces are available and none is chosen', () => {
    renderConsent()
    const allow = screen.getByRole('button', { name: 'Continue' })
    expect(allow).toBeDisabled()
  })

  it('starts with no workspace selected when there are several, until one is picked', async () => {
    const user = userEvent.setup()
    renderConsent()

    const radios = screen.getAllByRole('radio')
    expect(radios).toHaveLength(2)
    expect(radios.map((radio) => radio.getAttribute('aria-checked'))).toEqual([
      'false',
      'false',
    ])

    await user.click(screen.getByRole('radio', { name: /Personal/ }))

    expect(radios.map((radio) => radio.getAttribute('aria-checked'))).toEqual([
      'true',
      'false',
    ])
  })

  it('submits deny when the user cancels', async () => {
    const user = userEvent.setup()
    renderConsent({ workspaces: [challenge.workspaces[0]] })

    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(mockSubmitOAuthConsentDecision).toHaveBeenCalledWith(
      expect.objectContaining({
        decision: 'deny',
        workspaceId: 'personal-workspace',
      }),
    )
  })

  it('disables Allow but keeps Deny enabled when no workspaces are available', () => {
    renderConsent({ workspaces: [] })
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()
  })

  it('shows an error when Deny is clicked with no eligible workspaces', async () => {
    const user = userEvent.setup()
    renderConsent({ workspaces: [] })

    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.getByRole('alert')).toBeVisible()
    expect(mockSubmitOAuthConsentDecision).not.toHaveBeenCalled()
  })

  it('maps OAuthApiError(400) to the expired-request message', async () => {
    mockSubmitOAuthConsentDecision.mockRejectedValue(
      new OAuthApiError('expired', 400),
    )
    const user = userEvent.setup()
    renderConsent({ workspaces: [challenge.workspaces[0]] })

    await user.click(screen.getByRole('button', { name: 'Continue' }))

    await waitFor(() => {
      expect(
        screen.getByText(
          'This consent request has expired or has already been used.',
        ),
      ).toBeVisible()
    })
  })

  it('maps OAuthApiError(401) to the session-expired message', async () => {
    mockSubmitOAuthConsentDecision.mockRejectedValue(
      new OAuthApiError('session expired', 401),
    )
    const user = userEvent.setup()
    renderConsent({ workspaces: [challenge.workspaces[0]] })

    await user.click(screen.getByRole('button', { name: 'Continue' }))

    await waitFor(() => {
      expect(
        screen.getByText('Failed to establish session. Please try again.'),
      ).toBeVisible()
    })
  })

  it.for([
    { code: 'scope_broadening', message: SCOPE_BROADENING },
    { code: 'origin_not_allowed', message: ORIGIN_REFUSED },
    { code: 'cross_site_request', message: ORIGIN_REFUSED },
    { code: undefined, message: SCOPE_BROADENING },
  ])('maps a 403 with code $code to its message', async ({ code, message }) => {
    mockSubmitOAuthConsentDecision.mockRejectedValue(
      new OAuthApiError('refused', 403, code),
    )
    const user = userEvent.setup()
    renderConsent({ workspaces: [challenge.workspaces[0]] })

    await user.click(screen.getByRole('button', { name: 'Continue' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(message)
  })

  it('maps OAuthApiError(404) to the feature-unavailable message', async () => {
    mockSubmitOAuthConsentDecision.mockRejectedValue(
      new OAuthApiError('disabled', 404),
    )
    const user = userEvent.setup()
    renderConsent({ workspaces: [challenge.workspaces[0]] })

    await user.click(screen.getByRole('button', { name: 'Continue' }))

    await waitFor(() => {
      expect(
        screen.getByText("This feature isn't available right now."),
      ).toBeVisible()
    })
  })
})

describe('OAuthConsentView when the request does not load', () => {
  async function renderConsentFromUrl() {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/oauth/consent', component: OAuthConsentView }],
    })
    await router.push(
      `/oauth/consent?oauth_request_id=${challenge.oauth_request_id}`,
    )
    render(OAuthConsentView, { global: { plugins: [i18n, router] } })
  }

  it('offers to sign in again for the same request without signing out', async () => {
    const assign = vi
      .spyOn(window.location, 'assign')
      .mockImplementation(() => {})
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json(
        {
          code: 'login_required',
          message: 'sign in again to approve this request',
        },
        { status: 401 },
      ),
    )
    const user = userEvent.setup()
    await renderConsentFromUrl()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Sign in to continue.',
    )
    await user.click(screen.getByRole('button', { name: 'Sign in again' }))

    expect(assign).toHaveBeenCalledExactlyOnceWith(
      `/cloud/login?switchAccount=true&oauth_request_id=${challenge.oauth_request_id}`,
    )
    expect(useAuthActions().logout).not.toHaveBeenCalled()
  })

  it.for([
    {
      case: 'an expired request',
      status: 400,
      body: { message: 'expired' },
      message: 'This consent request has expired or has already been used.',
    },
    {
      case: 'a 401 without login_required',
      status: 401,
      body: { message: 'unauthorized' },
      message: 'Failed to establish session. Please try again.',
    },
    {
      case: 'a refused origin',
      status: 403,
      body: { code: 'origin_not_allowed', message: 'refused' },
      message: ORIGIN_REFUSED,
    },
    {
      case: 'OAuth turned off',
      status: 404,
      body: { message: 'disabled' },
      message: "This feature isn't available right now.",
    },
    {
      case: 'a server error',
      status: 500,
      body: { message: 'internal' },
      message: 'OAuth request failed.',
    },
  ])(
    'shows $case with no way to sign in again',
    async ({ status, body, message }) => {
      vi.mocked(fetch).mockResolvedValueOnce(Response.json(body, { status }))
      await renderConsentFromUrl()

      expect(await screen.findByRole('alert')).toHaveTextContent(message)
      expect(
        screen.queryByRole('button', { name: 'Sign in again' }),
      ).not.toBeInTheDocument()
    },
  )
})

describe('OAuthConsentView signed-in account', () => {
  const signInAs = (email?: string, displayName?: string) =>
    Object.assign(useCurrentUser(), {
      userEmail: computed(() => email),
      userDisplayName: computed(() => displayName),
    })
  const sessionUser = { user_email: 'a@example.com' }
  const consentControlNames = ['Continue', 'Cancel', 'Switch account']
  const enabledConsentControls = () =>
    consentControlNames.filter(
      (name) => !screen.getByRole('button', { name }).hasAttribute('disabled'),
    )

  beforeEach(() => {
    vi.mocked(useFeatureFlags().flags).oauthConsentSwitchAccountEnabled = true
    sessionStorage.setItem('Comfy.OAuthRequestId', challenge.oauth_request_id)
  })

  it('shows the session user from the challenge over the client user', () => {
    signInAs('a@example.com', 'Account A')
    renderConsent({
      user_email: 'b@example.com',
      user_display_name: 'Account B',
    })

    const account = screen.getByRole('region', { name: 'Signed in as' })
    expect(account).toHaveTextContent('Account B')
    expect(account).toHaveTextContent('b@example.com')
    expect(account).not.toHaveTextContent('a@example.com')
  })

  it.for([
    { case: 'the challenge omits the session user', flag: true },
    { case: 'the feature flag is off', flag: false },
  ])('renders no account row when $case', ({ flag }) => {
    vi.mocked(useFeatureFlags().flags).oauthConsentSwitchAccountEnabled = flag
    signInAs('a@example.com', 'Account A')
    renderConsent(flag ? {} : sessionUser)

    expect(
      screen.queryByRole('region', { name: 'Signed in as' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Switch account' }),
    ).not.toBeInTheDocument()
    expect(screen.getByText('Comfy Desktop wants access')).toBeVisible()
  })

  it('signs out and keeps the consent disabled while leaving for sign-in with the same request', async () => {
    const user = userEvent.setup()
    renderConsent({ ...sessionUser, workspaces: [challenge.workspaces[0]] })

    await user.click(screen.getByRole('button', { name: 'Switch account' }))

    expect(useAuthActions().logout).toHaveBeenCalledExactlyOnceWith({
      signInPath: `/cloud/login?switchAccount=true&oauth_request_id=${challenge.oauth_request_id}`,
    })
    expect(enabledConsentControls()).toEqual([])
    expect(mockSubmitOAuthConsentDecision).not.toHaveBeenCalled()
  })

  it('reloads instead of restoring the consent when the sign-out fails', async () => {
    vi.mocked(useAuthActions().logout).mockResolvedValueOnce(undefined)
    const reload = vi
      .spyOn(window.location, 'reload')
      .mockImplementation(() => {})
    const user = userEvent.setup()
    renderConsent({ ...sessionUser, workspaces: [challenge.workspaces[0]] })

    await user.click(screen.getByRole('button', { name: 'Switch account' }))

    expect(reload).toHaveBeenCalledOnce()
    expect(enabledConsentControls()).toEqual([])
  })

  it('never puts an unvalidated request id into the sign-in path', async () => {
    const user = userEvent.setup()
    renderConsent({ ...sessionUser, oauth_request_id: '//evil.example/' })

    await user.click(screen.getByRole('button', { name: 'Switch account' }))

    expect(useAuthActions().logout).toHaveBeenCalledExactlyOnceWith({
      signInPath: '/cloud/login?switchAccount=true',
    })
  })

  it('stays on the same request when the sign-out is cancelled', async () => {
    vi.mocked(useAuthActions().logout).mockResolvedValueOnce(false)
    const user = userEvent.setup()
    renderConsent({ ...sessionUser, workspaces: [challenge.workspaces[0]] })

    await user.click(screen.getByRole('button', { name: 'Switch account' }))

    expect(useAuthActions().logout).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: 'Switch account' })).toBeEnabled()
    expect(sessionStorage.getItem('Comfy.OAuthRequestId')).toBe(
      challenge.oauth_request_id,
    )

    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(mockSubmitOAuthConsentDecision).toHaveBeenCalledWith(
      expect.objectContaining({
        oauthRequestId: challenge.oauth_request_id,
        decision: 'allow',
      }),
    )
  })
})

describe('OAuthConsentView account sign-in', () => {
  const desktopSignIn = {
    scopes: ['comfy-cloud:user:read', 'comfy-cloud:workspace-token:mint'],
    user_email: 'ada@example.com',
    user_display_name: 'Ada Lovelace',
    account_sign_in: { workspace_id: 'personal-workspace' },
  } satisfies Partial<OAuthConsentChallenge>

  beforeEach(() => {
    mockSubmitOAuthConsentDecision.mockResolvedValue(undefined)
    vi.mocked(useFeatureFlags().flags).oauthConsentSwitchAccountEnabled = false
  })

  it('shows the account and one Continue button, without workspaces, permissions or the redirect', () => {
    renderConsent(desktopSignIn)

    expect(
      screen.getByRole('heading', { name: 'Continue to Comfy Desktop' }),
    ).toBeVisible()
    expect(
      screen.getByText(
        'Only continue if you started this sign-in from Comfy Desktop.',
      ),
    ).toBeVisible()
    const account = screen.getByRole('region', { name: 'Signed in as' })
    expect(account).toHaveTextContent('Ada Lovelace')
    expect(account).toHaveTextContent('ada@example.com')
    expect(
      screen.getAllByRole('button').map((button) => button.textContent.trim()),
    ).toEqual(['Continue'])
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument()
    expect(screen.queryByText('Permissions')).not.toBeInTheDocument()
    expect(
      screen.queryByText('http://127.0.0.1:50632/cb'),
    ).not.toBeInTheDocument()
  })

  it('approves nothing until the click, then posts the workspace Cloud named', async () => {
    const user = userEvent.setup()
    await loadConsentFromUrl({
      ...desktopSignIn,
      account_sign_in: { workspace_id: 'team-workspace' },
    })

    await screen.findByRole('heading', { name: 'Continue to Comfy Desktop' })
    expect(mockSubmitOAuthConsentDecision).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Continue' }))

    expect(mockSubmitOAuthConsentDecision).toHaveBeenCalledExactlyOnceWith({
      oauthRequestId: challenge.oauth_request_id,
      csrfToken: 'csrf-token',
      decision: 'allow',
      workspaceId: 'team-workspace',
      expectedRedirectUri: 'http://127.0.0.1:50632/cb',
    })
  })

  it('keeps the page and shows why when the approval fails', async () => {
    mockSubmitOAuthConsentDecision.mockRejectedValueOnce(
      new OAuthApiError('expired', 400),
    )
    const user = userEvent.setup()
    renderConsent(desktopSignIn)

    await user.click(screen.getByRole('button', { name: 'Continue' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This consent request has expired or has already been used.',
    )
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled()
  })

  it('offers Switch account only behind its flag', () => {
    vi.mocked(useFeatureFlags().flags).oauthConsentSwitchAccountEnabled = true
    renderConsent(desktopSignIn)

    expect(screen.getByRole('button', { name: 'Switch account' })).toBeVisible()
  })

  it('shows the full consent when Cloud sends no account sign-in, whatever the scopes', () => {
    const { account_sign_in: _, ...withoutFact } = desktopSignIn
    renderConsent(withoutFact)

    expect(screen.getByText('Comfy Desktop wants access')).toBeVisible()
    expect(screen.getByRole('radiogroup')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeVisible()
  })
})
