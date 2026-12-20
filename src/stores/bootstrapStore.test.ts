import type { WebSession } from '@comfyorg/account-core/webSession'
import { bootCloudIdentity } from '@/platform/auth/session/cloudIdentityBoot'
import { useCloudWebSessionStore } from '@/platform/auth/session/cloudWebSessionStore'
import {
  captureSignInHandoff,
  resolveWorkspaceAccountChoice,
} from '@/platform/auth/session/workspaceSignInHandoff'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { useUserStore } from '@/platform/localUsers/userStore'
import { USER_STYLESHEET_ID } from '@/platform/localUsers/userStylesheet'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { fromPartial } from '@total-typescript/shoehorn'
import type { AxiosResponse } from 'axios'
import { AxiosError, CanceledError } from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { safeLocalStorage } from '@/base/storage/safeStorage'
import { mergeCustomNodesI18n } from '@/i18n'
import * as i18nModule from '@/i18n'
import { useSettingStore } from '@/platform/settings/settingStore'
import { bootstrapTracer } from '@/platform/telemetry/perf/bootstrapTracer'
import { api } from '@/scripts/api'

import { useBootstrapStore } from './bootstrapStore'

vi.mock(import('firebase/auth'))
vi.mock(import('@/platform/auth/session/cloudIdentityBoot'))

const mockDistributionTypes = vi.hoisted(() => ({
  isCloud: false,
}))
vi.mock(import('@/platform/distribution/types'), () => mockDistributionTypes)

const mockReportError = vi.hoisted(() => vi.fn())
vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: mockReportError,
}))

vi.mock(import('@sentry/vue'), () => ({
  addBreadcrumb: vi.fn(),
}))

function requestFailure(status: number) {
  const error = new AxiosError(`Request failed with status code ${status}`)
  error.response = { status } as AxiosResponse
  return error
}

const AUTH_WAIT_TIMEOUT_MS = 16_000
const AUTH_WAIT_RETRY_DELAY_MS = 3_000

describe('bootstrapStore', () => {
  beforeEach(() => {
    document.getElementById(USER_STYLESHEET_ID)?.remove()
    vi.spyOn(api, 'getCustomNodesI18n').mockResolvedValue({})
    vi.spyOn(api, 'prefetchNodeDefs').mockImplementation(() => {})
    vi.spyOn(api, 'getUserData').mockResolvedValue(
      new Response('', { status: 404 }),
    )
    vi.spyOn(i18nModule, 'mergeCustomNodesI18n').mockImplementation(() => {})
    useSettingStore().isReady = false
    useAuthStore().isInitialized = false
    Object.assign(useAuthStore(), { currentUser: null })
    Object.assign(useUserStore(), { needsLogin: false })
    mockDistributionTypes.isCloud = false
    vi.mocked(useSettingStore().load).mockImplementation(() => {
      useSettingStore().isReady = true
      return Promise.resolve()
    })
    vi.mocked(useWorkflowStore().loadWorkflows).mockResolvedValue(undefined)
    vi.mocked(useWorkflowStore().syncWorkflows).mockResolvedValue(undefined)
    vi.mocked(useUserStore().initialize).mockResolvedValue(undefined)
  })

  it('initializes with all flags false', () => {
    const store = useBootstrapStore()
    const settingStore = useSettingStore()
    expect(settingStore.isReady).toBe(false)
    expect(store.isI18nReady).toBe(false)
  })

  it('starts store bootstrap (settings, i18n, node defs prefetch)', async () => {
    vi.spyOn(api, 'getUserConfig').mockResolvedValue({ storage: 'server' })
    vi.mocked(useUserStore().initialize).mockReset()
    const store = useBootstrapStore()
    const settingStore = useSettingStore()
    void store.startStoreBootstrap()

    await vi.waitFor(() => {
      expect(settingStore.isReady).toBe(true)
      expect(store.isI18nReady).toBe(true)
    })
    expect(api.prefetchNodeDefs).toHaveBeenCalledOnce()
    expect(document.getElementById(USER_STYLESHEET_ID)).toBeInstanceOf(
      HTMLLinkElement,
    )
  })

  describe('user.css on a multi-user server', () => {
    function recordUserDataRequests(): string[] {
      const requestedAs: string[] = []
      vi.mocked(api.getUserData).mockImplementation(async () => {
        requestedAs.push(api.user)
        return new Response(`/* ${api.user} */`, { status: 200 })
      })
      return requestedAs
    }

    beforeEach(() => {
      const previousUser = api.user
      api.user = ''
      vi.spyOn(api, 'getUserConfig').mockResolvedValue({
        storage: 'server',
        users: { alice: 'Alice', bob: 'Bob' },
      })
      vi.mocked(useUserStore().initialize).mockReset()
      Object.assign(useUserStore(), { needsLogin: undefined })
      return () => {
        api.user = previousUser
      }
    })

    it('loads the saved user stylesheet without another selection', async () => {
      const requestedAs = recordUserDataRequests()
      safeLocalStorage.setItem('Comfy.userId', 'bob')

      await useBootstrapStore().startStoreBootstrap()

      await vi.waitFor(() =>
        expect(document.getElementById(USER_STYLESHEET_ID)?.textContent).toBe(
          '/* bob */',
        ),
      )
      expect(requestedAs).toEqual(['bob'])
    })

    it('waits for user selection, then loads the selected user stylesheet', async () => {
      const requestedAs = recordUserDataRequests()
      const settle = vi.spyOn(bootstrapTracer, 'settle')
      const userStore = useUserStore()
      void useBootstrapStore().startStoreBootstrap()
      await vi.waitFor(() =>
        expect(settle).toHaveBeenCalledWith(
          'auth-gate/needs-login',
          expect.any(Function),
        ),
      )
      expect(userStore.needsLogin).toBe(true)
      expect(requestedAs).toEqual([])

      await userStore.login({ userId: 'bob', username: 'Bob' })

      await vi.waitFor(() =>
        expect(document.getElementById(USER_STYLESHEET_ID)?.textContent).toBe(
          '/* bob */',
        ),
      )
      expect(requestedAs).toEqual(['bob'])
    })

    it('swaps the stylesheet when a different user is selected later', async () => {
      const requestedAs = recordUserDataRequests()
      const userStore = useUserStore()
      void useBootstrapStore().startStoreBootstrap()
      await vi.waitFor(() => expect(userStore.needsLogin).toBe(true))

      await userStore.login({ userId: 'alice', username: 'Alice' })
      await vi.waitFor(() =>
        expect(document.getElementById(USER_STYLESHEET_ID)?.textContent).toBe(
          '/* alice */',
        ),
      )

      await userStore.login({ userId: 'bob', username: 'Bob' })
      await vi.waitFor(() =>
        expect(document.getElementById(USER_STYLESHEET_ID)?.textContent).toBe(
          '/* bob */',
        ),
      )
      expect(requestedAs).toEqual(['alice', 'bob'])
    })
  })

  it('records both store phases when their loads reject', async () => {
    vi.mocked(useSettingStore().load).mockRejectedValueOnce(
      new Error('settings failed'),
    )
    vi.mocked(useWorkflowStore().loadWorkflows).mockRejectedValueOnce(
      new Error('workflows failed'),
    )
    const milestone = vi.spyOn(bootstrapTracer, 'milestone')
    const previousPhaseCount = bootstrapTracer.summary().length
    const store = useBootstrapStore()

    await expect(store.startStoreBootstrap()).resolves.toBeUndefined()

    await vi.waitFor(() => {
      expect(milestone).toHaveBeenCalledWith('stores-ready')
      expect(store.isI18nReady).toBe(true)
    })
    const phaseRows = bootstrapTracer.summary().slice(previousPhaseCount)
    expect(phaseRows.map((row) => row.name)).toEqual(
      expect.arrayContaining(['bootstrap/settings', 'bootstrap/workflows']),
    )
  })

  describe('custom node translations', () => {
    it('treats a missing /api/i18n endpoint as no translations', async () => {
      vi.mocked(api.getCustomNodesI18n).mockRejectedValueOnce(
        requestFailure(404),
      )
      const store = useBootstrapStore()
      void store.startStoreBootstrap()

      await vi.waitFor(() => {
        expect(store.isI18nReady).toBe(true)
      })
      expect(store.i18nError).toBeUndefined()
      expect(mergeCustomNodesI18n).not.toHaveBeenCalled()
    })

    it.for([
      {
        label: 'aborted by the browser',
        makeError: () =>
          new AxiosError('Request aborted', AxiosError.ECONNABORTED),
      },
      { label: 'cancelled', makeError: () => new CanceledError() },
    ])(
      'treats a request $label (page unload/redirect) as no translations',
      async ({ makeError }) => {
        vi.mocked(api.getCustomNodesI18n).mockRejectedValueOnce(makeError())
        const store = useBootstrapStore()
        void store.startStoreBootstrap()

        await vi.waitFor(() => {
          expect(store.isI18nReady).toBe(true)
        })
        expect(store.i18nError).toBeUndefined()
        expect(mergeCustomNodesI18n).not.toHaveBeenCalled()
      },
    )

    it.for([
      {
        label: 'a network error',
        makeError: () =>
          new AxiosError('Network Error', AxiosError.ERR_NETWORK),
      },
      { label: 'a 429', makeError: () => requestFailure(429) },
      { label: 'a 503', makeError: () => requestFailure(503) },
    ])(
      'retries once after $label and loads the translations',
      async ({ makeError }) => {
        vi.mocked(api.getCustomNodesI18n)
          .mockRejectedValueOnce(makeError())
          .mockResolvedValueOnce({ en: {} })
        const store = useBootstrapStore()
        void store.startStoreBootstrap()

        await vi.waitFor(() => expect(store.isI18nReady).toBe(true), {
          timeout: 3_000,
        })
        expect(store.i18nError).toBeUndefined()
        expect(api.getCustomNodesI18n).toHaveBeenCalledTimes(2)
        expect(mergeCustomNodesI18n).toHaveBeenCalledWith({ en: {} })
      },
    )

    it('surfaces a transient failure that persists after the retry', async () => {
      vi.mocked(api.getCustomNodesI18n)
        .mockRejectedValueOnce(new AxiosError('Network Error', 'ERR_NETWORK'))
        .mockRejectedValueOnce(new AxiosError('Network Error', 'ERR_NETWORK'))
      const store = useBootstrapStore()
      void store.startStoreBootstrap()

      await vi.waitFor(() => expect(store.i18nError).toBeDefined(), {
        timeout: 3_000,
      })
      expect(api.getCustomNodesI18n).toHaveBeenCalledTimes(2)
      expect(store.isI18nReady).toBe(false)
    })

    it('surfaces the original failure when the retry never responds', async () => {
      vi.useFakeTimers()
      try {
        const unavailable = requestFailure(503)
        vi.mocked(api.getCustomNodesI18n)
          .mockRejectedValueOnce(unavailable)
          .mockReturnValueOnce(new Promise(() => {}))
        const store = useBootstrapStore()
        void store.startStoreBootstrap()

        await vi.advanceTimersByTimeAsync(1_000)
        expect(api.getCustomNodesI18n).toHaveBeenCalledTimes(2)
        expect(store.i18nError).toBeUndefined()

        await vi.advanceTimersByTimeAsync(10_000)
        expect(store.i18nError).toBe(unavailable)
        expect(store.isI18nReady).toBe(false)
      } finally {
        vi.useRealTimers()
      }
    })

    it('surfaces failures other than a missing endpoint', async () => {
      vi.mocked(api.getCustomNodesI18n).mockRejectedValueOnce(
        requestFailure(500),
      )
      const store = useBootstrapStore()
      void store.startStoreBootstrap()

      await vi.waitFor(() => {
        expect(store.i18nError).toBeDefined()
      })
      expect(store.isI18nReady).toBe(false)
      expect(api.getCustomNodesI18n).toHaveBeenCalledOnce()
    })
  })

  describe('cloud mode', () => {
    beforeEach(() => {
      mockDistributionTypes.isCloud = true
      mockReportError.mockReset()
    })

    afterEach(resolveWorkspaceAccountChoice)

    it('loads account data only after the Workspace account choice resolves', async () => {
      useAuthStore().isInitialized = true
      useAuthStore().currentUser = fromPartial({ uid: 'remembered-user' })
      globalThis.history.replaceState(null, '', '/?workspace_sign_in=1')
      captureSignInHandoff()
      const loadSettings = vi.mocked(useSettingStore().load)
      const loadWorkflows = vi.mocked(useWorkflowStore().loadWorkflows)
      const bootstrap = useBootstrapStore().startStoreBootstrap()

      await vi.waitFor(() => expect(bootCloudIdentity).toHaveBeenCalledOnce())
      expect(useUserStore().initialize).not.toHaveBeenCalled()
      expect(loadSettings).not.toHaveBeenCalled()
      expect(loadWorkflows).not.toHaveBeenCalled()

      useAuthStore().currentUser = fromPartial({ uid: 'confirmed-user' })
      resolveWorkspaceAccountChoice()
      await bootstrap

      expect(useUserStore().initialize).toHaveBeenCalledOnce()
      expect(loadSettings).toHaveBeenCalledOnce()
      expect(loadWorkflows).toHaveBeenCalledOnce()
    })

    it('waits for Firebase init before loading stores, then resumes after sign-in', async () => {
      const store = useBootstrapStore()
      const settingStore = useSettingStore()
      const bootstrapPromise = store.startStoreBootstrap()

      expect(settingStore.isReady).toBe(false)

      await vi.waitFor(() => {
        expect(store.isI18nReady).toBe(true)
      })
      expect(useAuthStore().isInitialized).toBe(false)

      useAuthStore().isInitialized = true

      await vi.waitFor(() => {
        expect(store.isI18nReady).toBe(true)
      })
      expect(settingStore.isReady).toBe(false)
      expect(useWorkflowStore().loadWorkflows).not.toHaveBeenCalled()

      useAuthStore().currentUser = fromPartial({ uid: 'user-123' })
      await bootstrapPromise

      expect(settingStore.isReady).toBe(true)
    })

    it('boots the web session before waiting for a sign-in and loads stores for a session-only user without prefetching node defs', async () => {
      vi.spyOn(api, 'getUserConfig').mockResolvedValue({ storage: 'server' })
      vi.mocked(useUserStore().initialize).mockReset()
      const boot = vi.mocked(bootCloudIdentity)
      const store = useBootstrapStore()
      const bootstrapPromise = store.startStoreBootstrap()
      await vi.waitFor(() => expect(store.isI18nReady).toBe(true))
      expect(boot).not.toHaveBeenCalled()

      useAuthStore().isInitialized = true
      await vi.waitFor(() => expect(boot).toHaveBeenCalledOnce())
      expect(useSettingStore().isReady).toBe(false)

      Object.assign(useCloudWebSessionStore(), {
        state: {
          phase: 'signed_in',
          session: fromPartial<WebSession>({ user: { id: 'user-a' } }),
        },
      })
      await bootstrapPromise

      expect(useSettingStore().isReady).toBe(true)
      expect(api.prefetchNodeDefs).not.toHaveBeenCalled()
      expect(api.getUserData).not.toHaveBeenCalled()
      expect(document.getElementById(USER_STYLESHEET_ID)).toBeNull()
    })

    it('traces the identity boot and the sign-in wait between Firebase init and the user store', async () => {
      const settle = vi.spyOn(bootstrapTracer, 'settle')
      const store = useBootstrapStore()
      const bootstrapPromise = store.startStoreBootstrap()

      useAuthStore().isInitialized = true
      await vi.waitFor(() => expect(bootCloudIdentity).toHaveBeenCalledOnce())
      useAuthStore().currentUser = fromPartial({ uid: 'user-123' })
      await bootstrapPromise

      const authGatePhases = settle.mock.calls
        .map(([phase]) => phase)
        .filter((phase) => phase.startsWith('auth-gate/'))
      expect(authGatePhases).toEqual([
        'auth-gate/initialized',
        'auth-gate/identity',
        'auth-gate/sign-in',
        'auth-gate/user-store',
        'auth-gate/needs-login',
      ])
    })

    it('retries once and keeps authenticated stores gated if Firebase resolves signed out', async () => {
      vi.useFakeTimers()
      try {
        const store = useBootstrapStore()
        const settingStore = useSettingStore()
        void store.startStoreBootstrap()

        await vi.advanceTimersByTimeAsync(AUTH_WAIT_TIMEOUT_MS + 1)
        expect(
          settingStore.isReady,
          'the first auth wait times out with Firebase still not initialized',
        ).toBe(false)

        useAuthStore().isInitialized = true
        await vi.advanceTimersByTimeAsync(AUTH_WAIT_RETRY_DELAY_MS + 1)

        expect(settingStore.isReady).toBe(false)
        expect(mockReportError).not.toHaveBeenCalled()
      } finally {
        vi.useRealTimers()
      }
    })

    it('gives up after a second timeout, reports it, and keeps authenticated stores gated', async () => {
      vi.useFakeTimers()
      try {
        const store = useBootstrapStore()
        const settingStore = useSettingStore()
        void store.startStoreBootstrap()

        await vi.advanceTimersByTimeAsync(
          AUTH_WAIT_TIMEOUT_MS +
            AUTH_WAIT_RETRY_DELAY_MS +
            AUTH_WAIT_TIMEOUT_MS +
            1,
        )

        expect(mockReportError).toHaveBeenCalledOnce()
        expect(mockReportError).toHaveBeenCalledWith(expect.anything(), {
          surface: 'platform',
          errorType: 'bootstrap_auth_wait_timeout',
        })
        expect(console.error).not.toHaveBeenCalled()
        expect(settingStore.isReady).toBe(false)
      } finally {
        vi.useRealTimers()
      }
    })
  })
})
