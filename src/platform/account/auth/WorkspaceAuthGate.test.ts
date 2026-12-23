import type { WebSession } from '@comfyorg/account-core/webSession'
import type {
  WebSessionRequestScope,
  WebSessionRequests,
} from '@comfyorg/api-client/webSessionFetch'
import { provideWebSessionRequests } from '@comfyorg/api-client/webSessionFetch'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import enMessages from '@/locales/en/main.json' with { type: 'json' }
import WorkspaceAuthGate from '@/platform/account/auth/WorkspaceAuthGate.vue'
import {
  stubAccountIdentityPort,
  stubFirebaseAuthHarness,
} from '@/platform/auth/__tests__/stubAccountIdentityPort'
import { useAuthActions } from '@/platform/auth/composables/useAuthActions'
import { useCloudWebSessionStore } from '@/platform/auth/session/cloudWebSessionStore'
import { SessionRevokedError } from '@/platform/auth/session/sessionRevokedError'
import { useApiKeyAuthStore } from '@/platform/auth/stores/apiKeyAuthStore'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { useWorkspaceAuthStore } from '@/platform/auth/workspace/workspaceAuthStore'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import {
  forgetPaymentLinkWorkspace,
  isPaymentLinkWorkspaceRefused,
} from '@/platform/billing/subscription/utils/paymentLinkWorkspace'
import { getSafePreviousFullPath } from '@/platform/cloud/onboarding/utils/previousFullPath'
import { PRESERVED_QUERY_DEFINITIONS } from '@/platform/navigation/preservedQueryDefinitions'
import {
  clearPreservedQuery,
  mergePreservedQueryIntoQuery,
} from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import { installPreservedQueryTracker } from '@/platform/navigation/preservedQueryTracker'
import {
  NoWorkspaceAccessError,
  WorkspaceApiError,
} from '@/platform/remote/ingest/ingestApiError'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { OpenCloudSsoChoiceRequired } from '@/platform/workspace/openCloudLaunch'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

vi.mock(import('firebase/auth'), { spy: true })

beforeEach(() => {
  stubFirebaseAuthHarness()
  stubAccountIdentityPort()
})

async function flushPromises() {
  await new Promise((r) => setTimeout(r, 0))
}

function createDeferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

const mockReportError = vi.hoisted(() => vi.fn())
vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: mockReportError,
}))

vi.mock(import('@/platform/auth/composables/useAuthActions'))

const mockRefreshRemoteConfig = vi.fn()
vi.mock(import('@/platform/remoteConfig/refreshRemoteConfig'), () => ({
  refreshRemoteConfig: (options: unknown) => mockRefreshRemoteConfig(options),
}))

vi.mock(import('@/composables/useFeatureFlags'))

vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))

const mockIsCloud = vi.hoisted(() => ({ value: true }))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return mockIsCloud.value
  },
}))

beforeEach(() => {
  useWorkspaceAuthStore().destroy()
  vi.mocked(useWorkspaceAuthStore().mintAtLogin).mockResolvedValue(false)
  vi.mocked(useWorkspaceAuthStore().getUnifiedToken).mockReturnValue(undefined)
})

beforeEach(() => {
  vi.mocked(useTeamWorkspaceStore().initialize).mockResolvedValue(undefined)
  vi.mocked(useTeamWorkspaceStore().resetForIdentityChange).mockImplementation(
    () => {},
  )
  vi.mocked(useApiKeyAuthStore().getApiKey).mockImplementation(() =>
    useApiKeyAuthStore().isAuthenticated ? 'comfyui-test-key' : null,
  )
})

describe('WorkspaceAuthGate', () => {
  beforeEach(() => {
    mockIsCloud.value = true
    Object.assign(useAuthStore(), { isInitialized: false })
    Object.assign(useAuthStore(), { currentUser: null })
    Object.assign(useApiKeyAuthStore(), { isAuthenticated: false })
    const remoteConfigStore = useRemoteConfigStore()
    remoteConfigStore.acceptConfig(remoteConfigStore.config, true)
    Object.assign(useTeamWorkspaceStore(), {
      initState: 'uninitialized',
      error: null,
    })
    Object.assign(useTeamWorkspaceStore(), {
      activeWorkspaceId: 'workspace-123',
    })
    mockRefreshRemoteConfig.mockResolvedValue(undefined)
    vi.mocked(useBillingCapabilities().initialize).mockResolvedValue(undefined)
    vi.mocked(useTeamWorkspaceStore().initialize).mockImplementation(
      async () => {
        Object.assign(useTeamWorkspaceStore(), { initState: 'ready' })
      },
    )
    vi.mocked(
      useTeamWorkspaceStore().resetForIdentityChange,
    ).mockImplementation(() => {
      Object.assign(useTeamWorkspaceStore(), { initState: 'uninitialized' })
    })
    vi.mocked(useWorkspaceAuthStore().mintAtLogin).mockResolvedValue(true)
    vi.mocked(useWorkspaceAuthStore().getUnifiedToken).mockReturnValue(
      'cloud-jwt',
    )
  })

  afterEach(() => clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.WORKSPACE))

  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: { en: enMessages },
  })

  const createTestRouter = () =>
    createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: WorkspaceAuthGate },
        {
          name: 'cloud-login',
          path: '/cloud/login',
          component: { template: '<div />' },
        },
        {
          name: 'cloud-account-deleted',
          path: '/cloud/account-deleted',
          component: { template: '<div />' },
        },
      ],
    })

  const mountComponent = (router = createTestRouter()) =>
    render(WorkspaceAuthGate, {
      global: { plugins: [i18n, router] },
      slots: {
        default: '<div data-testid="slot-content">App Content</div>',
      },
    })

  it('keeps the editor closed until an accessible workspace is chosen', async () => {
    Object.assign(useAuthStore(), {
      isInitialized: true,
      currentUser: { uid: 'user-123', email: 'workspace@example.com' },
    })
    Object.assign(useTeamWorkspaceStore(), {
      workspaces: [{ id: 'workspace-123', name: 'My workspace' }],
      canCreateWorkspace: true,
    })
    vi.mocked(useTeamWorkspaceStore().switchWorkspace).mockResolvedValue(false)
    const router = createTestRouter()
    installPreservedQueryTracker(router, PRESERVED_QUERY_DEFINITIONS)
    await router.push('/?workspace=unavailable&workspace_open=1')
    mountComponent(router)

    expect(
      await screen.findByRole('heading', { name: 'Choose a workspace' }),
    ).toBeVisible()
    expect(screen.getByTestId('open-cloud-account')).toHaveTextContent(
      'workspace@example.com',
    )
    expect(screen.queryByTestId('slot-content')).toBeNull()
    expect(screen.queryByTestId('workspace-switcher-create')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /My workspace/ }))
    expect(await screen.findByTestId('slot-content')).toBeInTheDocument()
    expect(router.currentRoute.value.query).toEqual({})
    expect(
      mergePreservedQueryIntoQuery(
        PRESERVED_QUERY_NAMESPACES.WORKSPACE,
        router.currentRoute.value.query,
      ),
    ).toBeUndefined()
  })

  it('keeps the picker available when boot needs an explicit SSO workspace', async () => {
    Object.assign(useAuthStore(), {
      isInitialized: true,
      currentUser: { uid: 'user-123', email: 'workspace@example.com' },
    })
    const store = useTeamWorkspaceStore()
    Object.assign(store, {
      activeWorkspaceId: null,
      workspaces: [{ id: 'sso-team', name: 'SSO team' }],
    })
    vi.mocked(store.initialize).mockImplementationOnce(async () => {
      const error = new OpenCloudSsoChoiceRequired()
      Object.assign(store, { initState: 'error', error })
      throw error
    })
    vi.mocked(store.switchWorkspace).mockResolvedValue(true)
    const router = createTestRouter()
    onTestFinished(forgetPaymentLinkWorkspace)
    await router.push('/?workspace=missing&workspace_open=1&pricing=1')
    mountComponent(router)

    expect(
      await screen.findByRole('heading', { name: 'Choose a workspace' }),
    ).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: /SSO team/ }))
    expect(store.switchWorkspace).toHaveBeenCalledOnce()
    expect(router.currentRoute.value.query.workspace_open_target).toBe(
      'sso-team',
    )
    expect(screen.queryByTestId('slot-content')).toBeNull()
    expect(isPaymentLinkWorkspaceRefused('sso-team')).toBe(true)
  })

  it('shows the picker without a reload when boot already tried and refused the requested workspace', async () => {
    Object.assign(useAuthStore(), {
      isInitialized: true,
      currentUser: { uid: 'user-123', email: 'workspace@example.com' },
    })
    const workspaceStore = useTeamWorkspaceStore()
    Object.assign(workspaceStore, {
      workspaces: [
        { id: 'workspace-123', name: 'My workspace' },
        { id: 'refused', name: 'Refused workspace' },
      ],
    })
    vi.mocked(workspaceStore.wasOpenCloudWorkspaceRefused).mockReturnValue(true)
    const router = createTestRouter()
    await router.push('/?workspace=refused&workspace_open=1')
    mountComponent(router)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Failed to switch workspace. Please try again.',
    )
    expect(workspaceStore.switchWorkspace).not.toHaveBeenCalled()
    expect(screen.queryByTestId('slot-content')).toBeNull()
  })

  it.for([
    { tab: 'the same tab', prepareReload: () => {} },
    { tab: 'a fresh tab', prepareReload: forgetPaymentLinkWorkspace },
  ])(
    'keeps the billing workspace when a failed reload opens the picker in $tab',
    async ({ prepareReload }) => {
      onTestFinished(forgetPaymentLinkWorkspace)
      Object.assign(useAuthStore(), {
        isInitialized: true,
        currentUser: { uid: 'user-123', email: 'workspace@example.com' },
      })
      const workspaceStore = useTeamWorkspaceStore()
      Object.assign(workspaceStore, {
        workspaces: [{ id: 'fallback', name: 'Fallback workspace' }],
      })
      const switchWorkspace = vi.mocked(useTeamWorkspaceStore().switchWorkspace)
      switchWorkspace.mockResolvedValue(true)
      const router = createTestRouter()
      await router.push('/?workspace=other&workspace_open=1&pricing=1#graph')
      const firstLoad = mountComponent(router)
      await vi.waitFor(() =>
        expect(switchWorkspace.mock.calls[0]?.[0]).toBe('other'),
      )
      const reloadPath = router.currentRoute.value.fullPath
      firstLoad.unmount()
      prepareReload()

      const reloadedRouter = createTestRouter()
      installPreservedQueryTracker(reloadedRouter, PRESERVED_QUERY_DEFINITIONS)
      await reloadedRouter.push(reloadPath)
      const failedLoad = mountComponent(reloadedRouter)

      expect(
        await screen.findByRole('heading', { name: 'Choose a workspace' }),
      ).toBeVisible()
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Failed to switch workspace. Please try again.',
      )
      expect(switchWorkspace).toHaveBeenCalledOnce()
      expect(screen.queryByTestId('slot-content')).toBeNull()

      await userEvent.click(
        screen.getByRole('button', { name: /Fallback workspace/ }),
      )
      await vi.waitFor(() =>
        expect(switchWorkspace.mock.calls[1]?.[0]).toBe('fallback'),
      )
      const fallbackPath = reloadedRouter.currentRoute.value.fullPath
      failedLoad.unmount()

      Object.assign(workspaceStore, { activeWorkspaceId: 'fallback' })
      const fallbackRouter = createTestRouter()
      installPreservedQueryTracker(fallbackRouter, PRESERVED_QUERY_DEFINITIONS)
      await fallbackRouter.push(fallbackPath)
      mountComponent(fallbackRouter)

      expect(await screen.findByTestId('slot-content')).toBeInTheDocument()
      expect(fallbackRouter.currentRoute.value.fullPath).toBe(
        '/?pricing=1#graph',
      )
      expect(
        mergePreservedQueryIntoQuery(PRESERVED_QUERY_NAMESPACES.WORKSPACE),
      ).toBeUndefined()
      expect(isPaymentLinkWorkspaceRefused('fallback')).toBe(true)
      expect(isPaymentLinkWorkspaceRefused('other')).toBe(false)
    },
  )

  it('explains a failed selection and lets the user retry from the picker', async () => {
    Object.assign(useAuthStore(), {
      isInitialized: true,
      currentUser: { uid: 'user-123', email: 'workspace@example.com' },
    })
    Object.assign(useTeamWorkspaceStore(), {
      workspaces: [{ id: 'other', name: 'Other workspace' }],
    })
    vi.mocked(useTeamWorkspaceStore().switchWorkspace).mockResolvedValue(false)
    const router = createTestRouter()
    await router.push('/?workspace=unavailable&workspace_open=1')
    mountComponent(router)

    const otherWorkspace = await screen.findByRole('button', {
      name: /Other workspace/,
    })
    await userEvent.click(otherWorkspace)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Failed to switch workspace. Please try again.',
    )
    expect(otherWorkspace).toBeEnabled()
    expect(screen.queryByTestId('slot-content')).toBeNull()
  })

  it('cancels a pending picker selection when sign-out starts', async () => {
    Object.assign(useAuthStore(), {
      isInitialized: true,
      currentUser: { uid: 'user-123', email: 'workspace@example.com' },
    })
    const workspaceStore = useTeamWorkspaceStore()
    Object.assign(workspaceStore, {
      workspaces: [{ id: 'fallback', name: 'Fallback workspace' }],
    })
    const logout = vi.mocked(useAuthActions().logout)
    const signOut = createDeferred<boolean>()
    logout.mockReturnValueOnce(signOut.promise)

    const router = createTestRouter()
    await router.push('/?workspace=original&workspace_open=switching')
    mountComponent(router)
    const fallback = await screen.findByRole('button', {
      name: /Fallback workspace/,
    })
    const navigation = createDeferred<void>()
    const replace = router.replace
    const selecting = vi
      .spyOn(router, 'replace')
      .mockImplementationOnce(async (to) => {
        await navigation.promise
        return replace(to)
      })

    await userEvent.click(fallback)
    await vi.waitFor(() => expect(selecting).toHaveBeenCalledOnce())
    await userEvent.click(screen.getByRole('button', { name: 'Log Out' }))
    expect(logout).toHaveBeenCalledOnce()

    navigation.resolve()
    await vi.waitFor(() =>
      expect(router.currentRoute.value.query.workspace_open_target).toBe(
        'fallback',
      ),
    )
    await flushPromises()
    signOut.resolve(false)

    expect(workspaceStore.switchWorkspace).not.toHaveBeenCalled()
    expect(screen.queryByTestId('slot-content')).toBeNull()
  })

  it('retries the original workspace after signing out from the picker', async () => {
    Object.assign(useAuthStore(), {
      isInitialized: true,
      currentUser: { uid: 'user-123', email: 'workspace@example.com' },
    })
    const workspaceStore = useTeamWorkspaceStore()
    Object.assign(workspaceStore, {
      workspaces: [{ id: 'fallback', name: 'Fallback workspace' }],
    })
    const switchWorkspace = vi.mocked(workspaceStore.switchWorkspace)
    switchWorkspace.mockResolvedValue(false)
    const router = createTestRouter()
    const initialPath = '/?workspace=original&workspace_open=1#graph'
    await router.push(initialPath)
    const firstLoad = mountComponent(router)

    await userEvent.click(
      await screen.findByRole('button', { name: /Fallback workspace/ }),
    )
    expect(await screen.findByRole('alert')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Log Out' }))

    const logout = vi.mocked(useAuthActions().logout)
    const signInPath = logout.mock.calls[0]?.[0]?.signInPath
    expect(signInPath).toBeDefined()
    const signInRoute = router.resolve(signInPath ?? '')
    expect(signInRoute.name).toBe('cloud-login')
    expect(signInRoute.query.switchAccount).toBe('true')
    expect(signInRoute.query.previousFullPath).toBe(
      encodeURIComponent(initialPath),
    )
    firstLoad.unmount()

    switchWorkspace.mockClear()
    switchWorkspace.mockResolvedValue(true)
    const nextRouter = createTestRouter()
    await nextRouter.push(getSafePreviousFullPath(signInRoute.query) ?? '/')
    mountComponent(nextRouter)

    await vi.waitFor(() =>
      expect(switchWorkspace.mock.calls[0]?.[0]).toBe('original'),
    )
  })

  describe('non-cloud builds', () => {
    it('renders slot immediately when isCloud is false', async () => {
      mockIsCloud.value = false

      mountComponent()
      await flushPromises()

      expect(screen.getByTestId('slot-content')).toBeInTheDocument()
      expect(mockRefreshRemoteConfig).not.toHaveBeenCalled()
    })

    it('initializes workspace context and billing capabilities in the background for a signed-in user', async () => {
      mockIsCloud.value = false
      Object.assign(useAuthStore(), { isInitialized: true })
      Object.assign(useAuthStore(), { currentUser: { uid: 'user-123' } })

      mountComponent()
      await flushPromises()

      expect(screen.getByTestId('slot-content')).toBeInTheDocument()
      expect(useTeamWorkspaceStore().initialize).toHaveBeenCalledOnce()
      expect(useBillingCapabilities().initialize).toHaveBeenCalledOnce()
      expect(mockRefreshRemoteConfig).not.toHaveBeenCalled()
    })

    it('reads billing capabilities for a host sign-in once its in-flight workspace setup finishes', async () => {
      mockIsCloud.value = false
      Object.assign(useAuthStore(), {
        isInitialized: true,
        userId: 'host-user',
      })
      Object.assign(useTeamWorkspaceStore(), { initState: 'loading' })

      mountComponent()
      await flushPromises()

      expect(useTeamWorkspaceStore().initialize).toHaveBeenCalledOnce()
      expect(useBillingCapabilities().initialize).toHaveBeenCalledOnce()
    })

    it('does not read billing capabilities when the local workspace context fails', async () => {
      mockIsCloud.value = false
      Object.assign(useAuthStore(), { isInitialized: true })
      Object.assign(useAuthStore(), { currentUser: { uid: 'user-123' } })
      Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: null })

      mountComponent()
      await flushPromises()

      expect(screen.getByTestId('slot-content')).toBeInTheDocument()
      expect(useBillingCapabilities().initialize).not.toHaveBeenCalled()
    })

    it('initializes workspace context after a mid-session sign-in', async () => {
      mockIsCloud.value = false
      Object.assign(useAuthStore(), { isInitialized: true })

      mountComponent()
      await flushPromises()
      expect(useTeamWorkspaceStore().initialize).not.toHaveBeenCalled()

      Object.assign(useAuthStore(), { currentUser: { uid: 'user-123' } })
      await flushPromises()

      expect(useTeamWorkspaceStore().initialize).toHaveBeenCalledOnce()
    })

    it('deduplicates mount and auth-hydration initialization', async () => {
      mockIsCloud.value = false

      mountComponent()
      Object.assign(useAuthStore(), { currentUser: { uid: 'user-123' } })
      Object.assign(useAuthStore(), { isInitialized: true })
      await flushPromises()

      expect(useTeamWorkspaceStore().initialize).toHaveBeenCalledOnce()
    })

    it('cancels pending initialization when unmounted', async () => {
      mockIsCloud.value = false

      const { unmount } = mountComponent()
      unmount()
      Object.assign(useAuthStore(), { currentUser: { uid: 'user-123' } })
      Object.assign(useAuthStore(), { isInitialized: true })
      await flushPromises()

      expect(useTeamWorkspaceStore().initialize).not.toHaveBeenCalled()
    })

    it('cancels pending initialization on logout', async () => {
      mockIsCloud.value = false
      Object.assign(useAuthStore(), { currentUser: { uid: 'user-123' } })

      mountComponent()
      Object.assign(useAuthStore(), { currentUser: null })
      Object.assign(useAuthStore(), { isInitialized: true })
      await flushPromises()

      expect(useTeamWorkspaceStore().initialize).not.toHaveBeenCalled()
    })

    it('initializes workspace context after an API-key sign-in', async () => {
      mockIsCloud.value = false
      Object.assign(useAuthStore(), { isInitialized: true })

      mountComponent()
      await flushPromises()
      expect(useTeamWorkspaceStore().initialize).not.toHaveBeenCalled()

      Object.assign(useApiKeyAuthStore(), { isAuthenticated: true })
      await flushPromises()

      expect(useTeamWorkspaceStore().initialize).toHaveBeenCalledOnce()
    })

    it('cancels pending initialization on API-key sign-out', async () => {
      mockIsCloud.value = false
      Object.assign(useApiKeyAuthStore(), { isAuthenticated: true })

      mountComponent()
      Object.assign(useApiKeyAuthStore(), { isAuthenticated: false })
      Object.assign(useAuthStore(), { isInitialized: true })
      await flushPromises()

      expect(useTeamWorkspaceStore().initialize).not.toHaveBeenCalled()
    })

    it('resets workspace state when the session identity changes', async () => {
      mockIsCloud.value = false
      Object.assign(useAuthStore(), { isInitialized: true })
      Object.assign(useApiKeyAuthStore(), { isAuthenticated: true })

      mountComponent()
      await flushPromises()

      Object.assign(useApiKeyAuthStore(), { isAuthenticated: false })
      Object.assign(useAuthStore(), { currentUser: { uid: 'user-123' } })
      await flushPromises()

      expect(useTeamWorkspaceStore().resetForIdentityChange).toHaveBeenCalled()
      expect(useTeamWorkspaceStore().initialize).toHaveBeenCalledTimes(2)
    })
  })

  describe('cloud builds - unauthenticated user', () => {
    it('hides slot while waiting for Firebase auth', () => {
      Object.assign(useAuthStore(), { isInitialized: false })

      mountComponent()

      expect(screen.queryByTestId('slot-content')).not.toBeInTheDocument()
    })

    it('renders slot when Firebase initializes with no user', async () => {
      Object.assign(useAuthStore(), { isInitialized: false })

      mountComponent()
      expect(screen.queryByTestId('slot-content')).not.toBeInTheDocument()

      Object.assign(useAuthStore(), { isInitialized: true })
      Object.assign(useAuthStore(), { currentUser: null })
      await flushPromises()

      expect(screen.getByTestId('slot-content')).toBeInTheDocument()
      expect(mockRefreshRemoteConfig).not.toHaveBeenCalled()
    })

    it('shows the recovery panel when Firebase initialization times out', async () => {
      mountComponent()

      await vi.advanceTimersByTimeAsync(16_001)

      expect(
        screen.getByText("Couldn't load your workspace"),
      ).toBeInTheDocument()
      expect(mockReportError).toHaveBeenCalledOnce()
    })
  })

  describe('cloud builds - authenticated user', () => {
    beforeEach(() => {
      Object.assign(useAuthStore(), { isInitialized: true })
      Object.assign(useAuthStore(), { currentUser: { uid: 'user-123' } })
    })

    it('refreshes remote config with auth after Firebase init', async () => {
      mountComponent()
      await flushPromises()

      expect(mockRefreshRemoteConfig).toHaveBeenCalledWith({
        useAuth: true,
        signal: expect.any(AbortSignal),
      })
    })

    it('mints unified auth for the signed-in user', async () => {
      mountComponent()
      await flushPromises()

      expect(useWorkspaceAuthStore().mintAtLogin).toHaveBeenCalledOnce()
      expect(screen.getByTestId('slot-content')).toBeInTheDocument()
    })

    it('initializes the workspace store', async () => {
      mountComponent()
      await flushPromises()

      expect(useTeamWorkspaceStore().initialize).toHaveBeenCalled()
      expect(useBillingCapabilities().initialize).toHaveBeenCalled()
      expect(screen.getByTestId('slot-content')).toBeInTheDocument()
    })

    it('does not block app rendering on billing capabilities', async () => {
      vi.mocked(useBillingCapabilities().initialize).mockImplementationOnce(
        () => new Promise<void>(() => {}),
      )

      mountComponent()
      await vi.waitFor(() =>
        expect(useBillingCapabilities().initialize).toHaveBeenCalledOnce(),
      )

      await flushPromises()

      expect(screen.getByTestId('slot-content')).toBeInTheDocument()
    })

    it('aborts capability initialization when unmounted', async () => {
      vi.mocked(useBillingCapabilities().initialize).mockImplementationOnce(
        (signal) =>
          new Promise<void>((resolve) => {
            signal?.addEventListener('abort', () => resolve(), { once: true })
          }),
      )

      const { unmount } = mountComponent()
      await vi.waitFor(() =>
        expect(useBillingCapabilities().initialize).toHaveBeenCalledOnce(),
      )
      const signal = vi.mocked(useBillingCapabilities().initialize).mock
        .calls[0][0]

      unmount()
      await flushPromises()

      expect(signal).toBeInstanceOf(AbortSignal)
      expect(signal?.aborted).toBe(true)
      expect(mockReportError).not.toHaveBeenCalled()
    })

    it('stops initialization when unmounted', async () => {
      let resolveRefresh: (() => void) | undefined
      mockRefreshRemoteConfig.mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            resolveRefresh = resolve
          }),
      )

      const { unmount } = mountComponent()
      await vi.waitFor(() =>
        expect(mockRefreshRemoteConfig).toHaveBeenCalledOnce(),
      )
      const signal = mockRefreshRemoteConfig.mock.calls[0][0].signal
      unmount()
      resolveRefresh?.()
      await flushPromises()

      expect(signal.aborted).toBe(true)
      expect(useTeamWorkspaceStore().initialize).not.toHaveBeenCalled()
      expect(mockReportError).not.toHaveBeenCalled()
    })

    it.for(['//', '//?utm_source=share'])(
      'renders the app when the page path is %s',
      async (path) => {
        const router = createRouter({
          history: createMemoryHistory(),
          routes: [{ path: '/:pathMatch(.*)*', component: WorkspaceAuthGate }],
        })
        await router.push(path)
        expect(router.currentRoute.value.fullPath).toBe(path)
        mountComponent(router)

        expect(await screen.findByTestId('slot-content')).toBeInTheDocument()
        expect(mockReportError).not.toHaveBeenCalled()
      },
    )

    it('opens the requested workspace from a double-slash page path', async () => {
      const router = createRouter({
        history: createMemoryHistory(),
        routes: [{ path: '/:pathMatch(.*)*', component: WorkspaceAuthGate }],
      })
      await router.push('//?workspace_open=1&workspace=workspace-123')
      mountComponent(router)

      expect(await screen.findByTestId('slot-content')).toBeInTheDocument()
      expect(mockReportError).not.toHaveBeenCalled()
      expect(router.currentRoute.value.query).toEqual({})
    })

    it('skips workspace init when store is already initialized', async () => {
      Object.assign(useTeamWorkspaceStore(), { initState: 'ready' })

      mountComponent()
      await flushPromises()

      expect(useTeamWorkspaceStore().initialize).not.toHaveBeenCalled()
      expect(screen.getByTestId('slot-content')).toBeInTheDocument()
    })
  })

  describe('cloud builds - session-only user', () => {
    it.for([
      {
        mode: 'after Firebase initializes',
        isInitialized: true,
        user: { id: 'user-a' },
      },
      {
        mode: 'with restored SSO while Firebase is pending',
        isInitialized: false,
        user: { id: 'user-a', signInProvider: 'saml.workos' },
      },
    ])(
      'initializes the workspace without a unified token $mode',
      async ({ isInitialized, user }) => {
        const { flags } = useFeatureFlags()
        const previousSsoFlag = flags.ssoEnabled
        onTestFinished(() => {
          Object.assign(flags, { ssoEnabled: previousSsoFlag })
        })
        Object.assign(flags, { ssoEnabled: true })
        Object.assign(useAuthStore(), { isInitialized })
        Object.assign(useCloudWebSessionStore(), {
          state: {
            phase: 'signed_in',
            session: fromPartial<WebSession>({ user }),
          },
        })
        vi.mocked(useWorkspaceAuthStore().getUnifiedToken).mockReturnValue(
          undefined,
        )

        mountComponent()
        await flushPromises()

        expect(mockRefreshRemoteConfig).toHaveBeenCalledWith({
          useAuth: true,
          signal: expect.any(AbortSignal),
        })
        expect(useWorkspaceAuthStore().mintAtLogin).not.toHaveBeenCalled()
        expect(useTeamWorkspaceStore().initialize).toHaveBeenCalled()
        expect(screen.getByTestId('slot-content')).toBeInTheDocument()
      },
    )
  })

  describe('cloud builds - Firebase user signed in on the web session', () => {
    const signedInScope: WebSessionRequestScope = {
      session: {
        user: { id: 'user-a', email: 'a@example.com', emailVerified: true },
        csrfToken: 'csrf-1',
        expiresAt: Date.now() + 60 * 60_000,
        absoluteExpiresAt: Date.now() + 24 * 60 * 60_000,
      },
      epoch: 1,
    }
    let sessionScope: WebSessionRequestScope | undefined
    let releaseRequests = () => {}

    beforeEach(() => {
      Object.assign(useAuthStore(), { isInitialized: true })
      Object.assign(useAuthStore(), { currentUser: { uid: 'user-a' } })
      vi.mocked(useWorkspaceAuthStore().getUnifiedToken).mockReturnValue(
        undefined,
      )
      sessionScope = signedInScope
      releaseRequests = provideWebSessionRequests(
        fromPartial<WebSessionRequests>({ scope: async () => sessionScope }),
      )
    })

    afterEach(() => releaseRequests())

    it('initializes the workspace without minting a unified token', async () => {
      mountComponent()

      expect(await screen.findByTestId('slot-content')).toBeInTheDocument()
      expect(useWorkspaceAuthStore().mintAtLogin).not.toHaveBeenCalled()
      expect(useTeamWorkspaceStore().initialize).toHaveBeenCalled()
    })

    it('renders the app when the session signs the tab in while the login mint is refused', async () => {
      sessionScope = undefined
      vi.mocked(useWorkspaceAuthStore().mintAtLogin).mockImplementation(
        async () => {
          sessionScope = signedInScope
          return false
        },
      )

      mountComponent()

      expect(await screen.findByTestId('slot-content')).toBeInTheDocument()
      expect(useTeamWorkspaceStore().initialize).toHaveBeenCalled()
    })

    it('renders the app when the session signs the tab in during workspace setup', async () => {
      sessionScope = undefined
      vi.mocked(useWorkspaceAuthStore().mintAtLogin).mockResolvedValue(true)
      vi.mocked(useWorkspaceAuthStore().getUnifiedToken).mockReturnValue(
        'cloud-jwt',
      )
      vi.mocked(useTeamWorkspaceStore().initialize).mockImplementation(
        async () => {
          sessionScope = signedInScope
          vi.mocked(useWorkspaceAuthStore().getUnifiedToken).mockReturnValue(
            undefined,
          )
          Object.assign(useTeamWorkspaceStore(), { initState: 'ready' })
        },
      )

      mountComponent()

      expect(await screen.findByTestId('slot-content')).toBeInTheDocument()
      expect(useWorkspaceAuthStore().mintAtLogin).toHaveBeenCalledOnce()
    })

    it('mints nothing when unmounted while the session lookup is pending', async () => {
      releaseRequests()
      let settleScope = (_scope: WebSessionRequestScope | undefined) => {}
      const pendingScope = new Promise<WebSessionRequestScope | undefined>(
        (resolve) => {
          settleScope = resolve
        },
      )
      let lookupStarted = () => {}
      const lookupStarting = new Promise<void>((resolve) => {
        lookupStarted = resolve
      })
      releaseRequests = provideWebSessionRequests(
        fromPartial<WebSessionRequests>({
          scope: () => {
            lookupStarted()
            return pendingScope
          },
        }),
      )

      const { unmount } = mountComponent()
      await lookupStarting
      unmount()
      settleScope(undefined)
      await flushPromises()

      expect(useWorkspaceAuthStore().mintAtLogin).not.toHaveBeenCalled()
      expect(useTeamWorkspaceStore().initialize).not.toHaveBeenCalled()
    })
  })

  describe('error handling', () => {
    beforeEach(() => {
      Object.assign(useAuthStore(), { isInitialized: true })
      Object.assign(useAuthStore(), { currentUser: { uid: 'user-123' } })
    })

    it('shows a recoverable error when remote config refresh fails', async () => {
      const error = new Error('Network error')
      mockRefreshRemoteConfig.mockRejectedValue(error)
      const splashLoader = document.createElement('div')
      splashLoader.id = 'splash-loader'
      document.body.append(splashLoader)

      mountComponent()
      await flushPromises()

      expect(
        screen.getByText("Couldn't load your workspace"),
      ).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Try again' }),
      ).toBeInTheDocument()
      expect(screen.getByRole('alert')).toHaveFocus()
      expect(splashLoader).not.toBeInTheDocument()
      expect(mockReportError).toHaveBeenCalledWith(error, {
        surface: 'auth',
        errorType: 'workspace_auth_gate_initialization_failure',
        level: 'error',
      })
    })

    it('shows a recoverable error when remote config refresh times out', async () => {
      // Never-resolving promise simulates a hanging request
      mockRefreshRemoteConfig.mockReturnValue(new Promise(() => {}))

      mountComponent()
      await vi.advanceTimersByTimeAsync(0)

      // Slot not yet rendered before timeout
      expect(screen.queryByTestId('slot-content')).not.toBeInTheDocument()
      expect(
        screen.queryByText("Couldn't load your workspace"),
      ).not.toBeInTheDocument()

      // Advance past the 10 second timeout
      await vi.advanceTimersByTimeAsync(10_001)

      expect(
        screen.getByText("Couldn't load your workspace"),
      ).toBeInTheDocument()
    })

    it('shows a recoverable error when authenticated config is unavailable', async () => {
      useRemoteConfigStore().failLoad(true)

      mountComponent()
      await flushPromises()

      expect(
        screen.getByText("Couldn't load your workspace"),
      ).toBeInTheDocument()
      expect(useTeamWorkspaceStore().initialize).not.toHaveBeenCalled()
    })

    it('requires sign out when authenticated config rejects the credential', async () => {
      const user = userEvent.setup()
      useRemoteConfigStore().failLoad(true, { reason: 'http', status: 401 })

      mountComponent()
      await flushPromises()

      expect(
        screen.queryByRole('button', { name: 'Try again' }),
      ).not.toBeInTheDocument()
      expect(
        screen.getByText('Sign out and log in again to continue.'),
      ).toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'Log Out' }))
      expect(useAuthActions().logout).toHaveBeenCalledOnce()
    })

    it('shows a recoverable error when unified auth initialization fails', async () => {
      vi.mocked(useWorkspaceAuthStore().mintAtLogin).mockResolvedValue(false)

      mountComponent()
      await flushPromises()

      expect(
        screen.getByText("Couldn't load your workspace"),
      ).toBeInTheDocument()
      expect(useTeamWorkspaceStore().initialize).not.toHaveBeenCalled()
    })

    it('shows a recoverable error when workspace store initialization fails', async () => {
      vi.mocked(useTeamWorkspaceStore().initialize).mockRejectedValue(
        new Error('Workspace init failed'),
      )

      mountComponent()
      await flushPromises()

      expect(
        screen.getByText("Couldn't load your workspace"),
      ).toBeInTheDocument()
    })

    it.for([
      {
        name: 'sso off, empty list',
        sso: false,
        error: new NoWorkspaceAccessError('No workspaces available'),
        heading: "Couldn't load your workspace",
        retry: false,
      },
      {
        name: 'sso off, 403 no_workspace_access',
        sso: false,
        error: new NoWorkspaceAccessError('No workspace left', 403),
        heading: "Couldn't load your workspace",
        retry: true,
      },
      {
        name: 'sso on, empty list',
        sso: true,
        error: new NoWorkspaceAccessError('No workspaces available'),
        heading: "You don't have access to any workspace",
        retry: false,
      },
      {
        name: 'sso on, 403 no_workspace_access',
        sso: true,
        error: new NoWorkspaceAccessError('No workspace left', 403),
        heading: "You don't have access to any workspace",
        retry: false,
      },
      {
        name: 'sso on, any other failure',
        sso: true,
        error: new Error('Workspace init failed'),
        heading: "Couldn't load your workspace",
        retry: true,
      },
      {
        name: 'sso off, session revoked',
        sso: false,
        error: new SessionRevokedError(
          'This session was signed out; sign in again',
        ),
        heading: "Couldn't load your workspace",
        retry: false,
      },
      {
        name: 'sso on, session revoked',
        sso: true,
        error: new SessionRevokedError(
          'This session was signed out; sign in again',
        ),
        heading: "Couldn't load your workspace",
        retry: false,
      },
    ])(
      '$name: shows "$heading" with sign-out',
      async ({ sso, error, heading, retry }) => {
        vi.mocked(useFeatureFlags().flags).ssoEnabled = sso
        vi.mocked(useTeamWorkspaceStore().initialize).mockRejectedValue(error)

        mountComponent()
        await flushPromises()

        expect(
          screen.getByRole('heading', { name: heading }),
        ).toBeInTheDocument()
        expect(
          screen.queryByRole('button', { name: 'Try again' }) !== null,
        ).toBe(retry)
        expect(
          screen.getByRole('button', { name: 'Log Out' }),
        ).toBeInTheDocument()
        expect(screen.queryByTestId('slot-content')).not.toBeInTheDocument()
      },
    )

    it.for([
      {
        name: 'a revoked session',
        error: new SessionRevokedError('signed out'),
        report: {
          level: 'warning',
          tags: { failure_code: 'SESSION_REVOKED', outcome: 'gave_up' },
        },
      },
      {
        name: 'a revoked sign-in',
        error: new SessionRevokedError('sign-in revoked', 'TOKEN_REVOKED'),
        report: {
          level: 'warning',
          tags: { failure_code: 'TOKEN_REVOKED', outcome: 'gave_up' },
        },
      },
      {
        name: 'any other failure',
        error: new Error('Workspace init failed'),
        report: { level: 'error' },
      },
    ])('reports $name with $report', async ({ error, report }) => {
      vi.mocked(useTeamWorkspaceStore().initialize).mockRejectedValue(error)

      mountComponent()
      await flushPromises()

      expect(mockReportError).toHaveBeenCalledWith(error, {
        surface: 'auth',
        errorType: 'workspace_auth_gate_initialization_failure',
        ...report,
      })
    })

    it('signs out to the account-deleted page, with nothing reported, when the account is scheduled for deletion', async () => {
      vi.mocked(useTeamWorkspaceStore().initialize).mockRejectedValue(
        new WorkspaceApiError(
          'Account has been scheduled for deletion',
          403,
          'FORBIDDEN',
        ),
      )

      mountComponent()
      await flushPromises()

      expect(mockReportError).not.toHaveBeenCalled()
      expect(useAuthActions().logout).toHaveBeenCalledExactlyOnceWith({
        signInPath: '/cloud/account-deleted',
        continueToSignInOnError: true,
      })
    })

    it('signs out to the account-deleted page when the login mint is refused for deletion', async () => {
      vi.mocked(useWorkspaceAuthStore().getUnifiedToken).mockReturnValue(
        undefined,
      )
      vi.mocked(useWorkspaceAuthStore().mintAtLogin).mockImplementation(
        async () => {
          Object.assign(useWorkspaceAuthStore(), {
            accountScheduledForDeletion: true,
          })
          return false
        },
      )

      mountComponent()
      await flushPromises()

      expect(mockReportError).not.toHaveBeenCalled()
      expect(useTeamWorkspaceStore().initialize).not.toHaveBeenCalled()
      expect(useAuthActions().logout).toHaveBeenCalledExactlyOnceWith({
        signInPath: '/cloud/account-deleted',
        continueToSignInOnError: true,
      })
    })

    it('shows the sign-out panel when signing a deleted account out does not finish', async () => {
      vi.mocked(useAuthActions().logout).mockResolvedValue(false)
      vi.mocked(useTeamWorkspaceStore().initialize).mockRejectedValue(
        new WorkspaceApiError(
          'Account has been scheduled for deletion',
          403,
          'FORBIDDEN',
        ),
      )
      const splashLoader = document.createElement('div')
      splashLoader.id = 'splash-loader'
      document.body.append(splashLoader)

      mountComponent()
      await flushPromises()

      expect(splashLoader).not.toBeInTheDocument()
      expect(screen.getByRole('alert')).toHaveFocus()
      expect(
        screen.queryByRole('button', { name: 'Try again' }),
      ).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Log Out' })).toBeVisible()
      expect(mockReportError).not.toHaveBeenCalled()
    })

    it('keeps the account-deleted destination when Log Out is pressed after an unfinished sign-out', async () => {
      const user = userEvent.setup()
      vi.mocked(useAuthActions().logout).mockResolvedValue(false)
      vi.mocked(useTeamWorkspaceStore().initialize).mockRejectedValue(
        new WorkspaceApiError(
          'Account has been scheduled for deletion',
          403,
          'FORBIDDEN',
        ),
      )

      mountComponent()
      await flushPromises()
      await user.click(screen.getByRole('button', { name: 'Log Out' }))

      expect(useAuthActions().logout).toHaveBeenCalledTimes(2)
      expect(useAuthActions().logout).toHaveBeenLastCalledWith({
        signInPath: '/cloud/account-deleted',
        continueToSignInOnError: true,
      })
    })

    it('signs out from the no-workspace screen', async () => {
      const user = userEvent.setup()
      vi.mocked(useFeatureFlags().flags).ssoEnabled = true
      vi.mocked(useTeamWorkspaceStore().initialize).mockRejectedValue(
        new NoWorkspaceAccessError('No workspaces available'),
      )

      mountComponent()
      await flushPromises()
      await user.click(screen.getByRole('button', { name: 'Log Out' }))

      expect(useAuthActions().logout).toHaveBeenCalledOnce()
    })

    it('shows a recoverable error when workspace setup clears unified auth', async () => {
      vi.mocked(useWorkspaceAuthStore().getUnifiedToken).mockReturnValue(
        undefined,
      )

      mountComponent()
      await flushPromises()

      expect(
        screen.getByText("Couldn't load your workspace"),
      ).toBeInTheDocument()
    })

    it('shows a recoverable error without a ready workspace context', async () => {
      Object.assign(useTeamWorkspaceStore(), { initState: 'loading' })
      vi.mocked(useTeamWorkspaceStore().initialize).mockResolvedValueOnce()

      mountComponent()
      await flushPromises()

      expect(
        screen.getByText("Couldn't load your workspace"),
      ).toBeInTheDocument()
    })

    it('renders the app after retrying a failed initialization', async () => {
      const user = userEvent.setup()
      vi.mocked(useTeamWorkspaceStore().initialize)
        .mockImplementationOnce(async () => {
          Object.assign(useTeamWorkspaceStore(), { initState: 'error' })
          throw new Error('Workspace init failed')
        })
        .mockImplementationOnce(async () => {
          Object.assign(useTeamWorkspaceStore(), { initState: 'ready' })
        })

      mountComponent()
      await flushPromises()
      await user.click(screen.getByRole('button', { name: 'Try again' }))
      await flushPromises()

      expect(screen.getByTestId('slot-content')).toBeInTheDocument()
      expect(useTeamWorkspaceStore().initialize).toHaveBeenCalledTimes(2)
    })

    it('keeps the retry action named while retrying', async () => {
      const user = userEvent.setup()
      let resolveRetry: (() => void) | undefined
      mockRefreshRemoteConfig
        .mockRejectedValueOnce(new Error('Network error'))
        .mockImplementationOnce(
          () =>
            new Promise<void>((resolve) => {
              resolveRetry = resolve
            }),
        )

      mountComponent()
      await flushPromises()
      await user.click(screen.getByRole('button', { name: 'Try again' }))

      expect(screen.getByRole('button', { name: 'Try again' })).toHaveAttribute(
        'aria-busy',
        'true',
      )

      resolveRetry?.()
    })

    it('stops a pending retry before logging out', async () => {
      const user = userEvent.setup()
      let resolveRetry: (() => void) | undefined
      mockRefreshRemoteConfig
        .mockRejectedValueOnce(new Error('Network error'))
        .mockImplementationOnce(
          () =>
            new Promise<void>((resolve) => {
              resolveRetry = resolve
            }),
        )

      mountComponent()
      await flushPromises()
      await user.click(screen.getByRole('button', { name: 'Try again' }))
      const retrySignal = mockRefreshRemoteConfig.mock.calls[1][0].signal
      await user.click(screen.getByRole('button', { name: 'Log Out' }))
      resolveRetry?.()
      await flushPromises()

      expect(retrySignal.aborted).toBe(true)
      expect(useAuthActions().logout).toHaveBeenCalledOnce()
      expect(useTeamWorkspaceStore().initialize).not.toHaveBeenCalled()
    })
  })
})
