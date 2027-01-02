vi.mock(import('firebase/auth'))
import { provideWebSessionRequests } from '@comfyorg/api-client/webSessionFetch'
import type {
  WebSessionRequestScope,
  WebSessionRequests,
} from '@comfyorg/api-client/webSessionFetch'
import type { GlobalSetting } from '@comfyorg/ingest-types'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { computed, ref } from 'vue'

import type { AgentCredentialRail } from '@/platform/auth/agentAuth'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { AuthStoreError } from '@/platform/auth/stores/authStore'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

import {
  agentConsentErrorTags,
  agentConsentFailureReport,
  useAgentConsentStore,
} from './agentConsentStore'

const accountApi = vi.hoisted(() => ({
  get: vi.fn(),
  set: vi.fn(),
  header: vi.fn(),
  rail: vi.fn<() => AgentCredentialRail>(() => 'workspace_token'),
}))
vi.mock(import('@/platform/settings/globalSettingsApi'), () => ({
  getGlobalSetting: accountApi.get,
  setGlobalSetting: accountApi.set,
}))
vi.mock(import('@/platform/auth/agentAuth'), () => ({
  agentSettingsAuthHeader: accountApi.header,
  agentSettingsCredentialRail: accountApi.rail,
}))

vi.mock(import('@/platform/auth/composables/useCurrentUser'))
const stored: GlobalSetting = {
  key: 'Comfy.AgentPanel.ConsentAccepted',
  value: true,
  updated_at: '2026-09-09T00:00:00Z',
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const LOAD = 'agent_consent_setting_load_failure'

describe('agentConsentStore', () => {
  beforeEach(() => {
    useCurrentUser().resolvedUserInfo = computed(() => ({ id: 'account-a' }))
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'workspace-a' })
    useTeamWorkspaceStore().isSwitching = false
    Object.assign(useTeamWorkspaceStore(), { workspaceTransitionGeneration: 0 })
    vi.mocked(useTeamWorkspaceStore().initialize).mockResolvedValue(undefined)
    accountApi.header.mockResolvedValue({
      Authorization: 'Bearer account-a-token',
    })
    accountApi.get.mockReset()
    accountApi.get.mockResolvedValue(undefined)
    accountApi.set.mockReset()
    accountApi.set.mockResolvedValue(stored)
  })

  it('keeps the initial consent check pending until the response settles', async () => {
    const response = deferred<GlobalSetting | undefined>()
    accountApi.get.mockReturnValueOnce(response.promise)
    const store = useAgentConsentStore()
    expect(store).toMatchObject({ isChecking: true })

    const request = store.load()
    await vi.waitFor(() => expect(accountApi.get).toHaveBeenCalledOnce())
    expect(store).toMatchObject({ isChecking: true })
    response.resolve(undefined)
    await request
    expect(store).toMatchObject({ isChecking: false, accepted: false })
  })

  it('settles a failed check so the entry can offer a retry', async () => {
    accountApi.header.mockResolvedValueOnce(null)
    const store = useAgentConsentStore()
    await expect(store.load()).rejects.toThrow('authentication is required')
    expect(store.checkFailed).toBe(true)
    expect(store).toMatchObject({ isChecking: false })
  })

  it('names the credential rail that left the check without auth', async () => {
    accountApi.header.mockResolvedValueOnce(null)
    accountApi.rail.mockReturnValueOnce('desktop_host')
    const store = useAgentConsentStore()

    const error = await store.load().catch((caught: unknown) => caught)

    expect(agentConsentErrorTags(error)).toEqual({
      credential_rail: 'desktop_host',
    })
  })

  it('adds no rail tag to a failure that is not a missing credential', async () => {
    accountApi.get.mockRejectedValueOnce(new Error('offline'))
    const store = useAgentConsentStore()

    const error = await store.load().catch((caught: unknown) => caught)

    expect(agentConsentErrorTags(error)).toBeUndefined()
  })

  it('reports a load that never reached the consent read, because workspace setup failed, as a grouped warning', async () => {
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: null })
    vi.mocked(useTeamWorkspaceStore().initialize).mockRejectedValueOnce(
      new AuthStoreError('Пользователь не аутентифицирован'),
    )
    const store = useAgentConsentStore()

    const error = await store.load().catch((caught: unknown) => caught)

    expect(accountApi.get).not.toHaveBeenCalled()
    expect(agentConsentFailureReport(error, LOAD)).toEqual({
      level: 'warning',
      tags: {
        consent_stage: 'workspace_scope',
        failure_code: 'workspace_scope',
      },
      fingerprint: ['agent-consent-workspace-scope', LOAD, 'AuthStoreError'],
    })
  })

  it('names the workspace-scope stage in failure_code, the tag Desktop telemetry forwards', async () => {
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: null })
    vi.mocked(useTeamWorkspaceStore().initialize).mockRejectedValueOnce(
      new AuthStoreError('User not authenticated'),
    )
    const store = useAgentConsentStore()

    const error = await store.load().catch((caught: unknown) => caught)

    expect(agentConsentFailureReport(error, LOAD).tags).toMatchObject({
      failure_code: 'workspace_scope',
    })
  })

  it('keeps an unexpected workspace setup failure at error level with default grouping', async () => {
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: null })
    vi.mocked(useTeamWorkspaceStore().initialize).mockRejectedValueOnce(
      new TypeError('boom'),
    )
    const store = useAgentConsentStore()

    const error = await store.load().catch((caught: unknown) => caught)

    expect(agentConsentFailureReport(error, LOAD)).toEqual({
      tags: {
        consent_stage: 'workspace_scope',
        failure_code: 'workspace_scope',
      },
    })
  })

  it('keeps a workspace setup refused because the account is scheduled for deletion out of Sentry', async () => {
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: null })
    vi.mocked(useTeamWorkspaceStore().initialize).mockRejectedValueOnce(
      new WorkspaceApiError(
        'Account has been scheduled for deletion',
        403,
        'FORBIDDEN',
      ),
    )
    const store = useAgentConsentStore()

    const error = await store.load().catch((caught: unknown) => caught)

    expect(agentConsentFailureReport(error, LOAD)).toEqual({
      tags: {
        consent_stage: 'workspace_scope',
        failure_code: 'workspace_scope',
      },
      sentryMode: 'never',
    })
  })

  it('still reports a workspace setup 403 for another reason', async () => {
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: null })
    vi.mocked(useTeamWorkspaceStore().initialize).mockRejectedValueOnce(
      new WorkspaceApiError('Forbidden', 403, 'FORBIDDEN'),
    )
    const store = useAgentConsentStore()

    const error = await store.load().catch((caught: unknown) => caught)

    expect(agentConsentFailureReport(error, LOAD)).toEqual({
      tags: {
        consent_stage: 'workspace_scope',
        failure_code: 'workspace_scope',
      },
    })
  })

  it('keeps a failed consent read at error level with its own grouping', async () => {
    accountApi.get.mockRejectedValueOnce(new Error('offline'))
    const store = useAgentConsentStore()

    const error = await store.load().catch((caught: unknown) => caught)

    expect(agentConsentFailureReport(error, LOAD)).toEqual({
      tags: undefined,
    })
  })

  it('keeps the credential rail on a consent read left without auth', async () => {
    accountApi.header.mockResolvedValueOnce(null)
    accountApi.rail.mockReturnValueOnce('desktop_host')
    const store = useAgentConsentStore()

    const error = await store.load().catch((caught: unknown) => caught)

    expect(agentConsentFailureReport(error, LOAD)).toEqual({
      tags: { credential_rail: 'desktop_host' },
    })
  })

  it('settles a failed scope probe, so a direct caller is not reported as still checking', async () => {
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: null })
    vi.mocked(useTeamWorkspaceStore().initialize).mockRejectedValueOnce(
      new Error('offline'),
    )
    const store = useAgentConsentStore()

    await expect(store.ensureScope()).rejects.toThrow('offline')

    expect(store.checkFailed).toBe(true)
    expect(store).toMatchObject({ isChecking: false })
  })

  it('does not record a scope failure against the next workspace', async () => {
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: null })
    const initialize = deferred<undefined>()
    vi.mocked(useTeamWorkspaceStore().initialize).mockReturnValueOnce(
      initialize.promise,
    )
    const store = useAgentConsentStore()

    const probe = store.ensureScope()
    await vi.waitFor(() =>
      expect(useTeamWorkspaceStore().initialize).toHaveBeenCalledOnce(),
    )
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'workspace-b' })
    initialize.reject(new Error('offline'))

    await expect(probe).rejects.toThrow('offline')
    expect(store.checkFailed).toBe(false)
    expect(store).toMatchObject({ isChecking: true })
  })

  it('does not record a scope failure against the next account', async () => {
    const identity = ref('account-a')
    useCurrentUser().resolvedUserInfo = computed(() => ({ id: identity.value }))
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: null })
    const initialize = deferred<undefined>()
    vi.mocked(useTeamWorkspaceStore().initialize).mockReturnValueOnce(
      initialize.promise,
    )
    const store = useAgentConsentStore()

    const probe = store.ensureScope()
    await vi.waitFor(() =>
      expect(useTeamWorkspaceStore().initialize).toHaveBeenCalledOnce(),
    )
    identity.value = 'account-b'
    initialize.reject(new Error('offline'))

    await expect(probe).rejects.toThrow('offline')
    expect(store.checkFailed).toBe(false)
    expect(store).toMatchObject({ isChecking: true })
  })

  it('does not let a stale response settle the next workspace initial check', async () => {
    const response = deferred<GlobalSetting>()
    accountApi.get.mockReturnValueOnce(response.promise)
    const store = useAgentConsentStore()
    const request = store.load()
    await vi.waitFor(() => expect(accountApi.get).toHaveBeenCalledOnce())
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'workspace-b' })
    response.resolve(stored)
    await request
    expect(store).toMatchObject({ isChecking: true, accepted: false })
    await store.load()
    expect(store).toMatchObject({ isChecking: false })
  })

  it('exposes acceptance only after the current account loads true', async () => {
    accountApi.get.mockResolvedValueOnce(stored)
    const store = useAgentConsentStore()

    await expect(store.load()).resolves.toBe(true)

    expect(store.accepted).toBe(true)
    expect(accountApi.get).toHaveBeenCalledWith(
      'Comfy.AgentPanel.ConsentAccepted',
      { Authorization: 'Bearer account-a-token' },
    )
  })

  it('marks only the authenticated account accepted after a confirmed write', async () => {
    const store = useAgentConsentStore()

    await expect(store.accept()).resolves.toBe(true)

    expect(store.accepted).toBe(true)
    expect(accountApi.set).toHaveBeenCalledWith(
      { key: 'Comfy.AgentPanel.ConsentAccepted', value: true },
      { Authorization: 'Bearer account-a-token' },
    )
  })

  it('counts confirmed acceptances but not loads of stored consent', async () => {
    accountApi.get.mockResolvedValueOnce(stored)
    const store = useAgentConsentStore()

    await store.load()
    expect(store.confirmedAcceptances).toBe(0)

    await store.accept()
    expect(store.confirmedAcceptances).toBe(1)
  })

  it('does not count a write that resolves after the account changes', async () => {
    const identity = ref('account-a')
    useCurrentUser().resolvedUserInfo = computed(() => ({ id: identity.value }))
    let finishSave = (_value: GlobalSetting): void => {}
    accountApi.set.mockImplementationOnce(
      () =>
        new Promise<GlobalSetting>((resolve) => {
          finishSave = resolve
        }),
    )
    const store = useAgentConsentStore()

    const request = store.accept()
    await vi.waitFor(() => expect(accountApi.set).toHaveBeenCalledOnce())
    identity.value = 'account-b'
    finishSave(stored)
    await request

    expect(store.confirmedAcceptances).toBe(0)
  })

  it('sends on the web session in place of a workspace auth header', async () => {
    const send = vi.fn<WebSessionRequests['send']>()
    onTestFinished(
      provideWebSessionRequests(
        fromPartial<WebSessionRequests>({
          scope: async () => fromPartial<WebSessionRequestScope>({}),
          workspaceId: () => undefined,
          send,
        }),
      ),
    )
    const store = useAgentConsentStore()

    await store.load()
    await store.accept()

    expect(accountApi.header).not.toHaveBeenCalled()
    expect(accountApi.get).toHaveBeenCalledWith(
      'Comfy.AgentPanel.ConsentAccepted',
      expect.any(Function),
    )
    expect(accountApi.set).toHaveBeenCalledWith(
      { key: 'Comfy.AgentPanel.ConsentAccepted', value: true },
      expect.any(Function),
    )
  })

  it('discards a load that resolves after the account changes', async () => {
    const identity = ref('account-a')
    useCurrentUser().resolvedUserInfo = computed(() => ({ id: identity.value }))
    let finishLoad = (_value: GlobalSetting | undefined): void => {}
    accountApi.get.mockImplementationOnce(
      () =>
        new Promise<GlobalSetting | undefined>((resolve) => {
          finishLoad = resolve
        }),
    )
    const store = useAgentConsentStore()

    const request = store.load()
    await vi.waitFor(() => expect(accountApi.get).toHaveBeenCalledOnce())
    identity.value = 'account-b'
    finishLoad(stored)

    await expect(request).resolves.toBe(false)
    expect(store.accepted).toBe(false)
  })

  it('discards a confirmed write result after the account changes', async () => {
    const identity = ref('account-a')
    useCurrentUser().resolvedUserInfo = computed(() => ({ id: identity.value }))
    let finishSave = (_value: GlobalSetting): void => {}
    accountApi.set.mockImplementationOnce(
      () =>
        new Promise<GlobalSetting>((resolve) => {
          finishSave = resolve
        }),
    )
    const store = useAgentConsentStore()

    const request = store.accept()
    await vi.waitFor(() => expect(accountApi.set).toHaveBeenCalledOnce())
    identity.value = 'account-b'
    finishSave(stored)

    await expect(request).resolves.toBe(false)
    expect(store.accepted).toBe(false)
  })

  it('does not let a background load cancel an in-flight acceptance', async () => {
    let finishSave = (_value: GlobalSetting): void => {}
    accountApi.set.mockImplementationOnce(
      () =>
        new Promise<GlobalSetting>((resolve) => {
          finishSave = resolve
        }),
    )
    const store = useAgentConsentStore()

    const acceptance = store.accept()
    await vi.waitFor(() => expect(accountApi.set).toHaveBeenCalledOnce())
    const load = store.load()
    finishSave(stored)

    await expect(acceptance).resolves.toBe(true)
    await expect(load).resolves.toBe(true)
    expect(store.accepted).toBe(true)
  })

  it('keeps a confirmed acceptance when an older load resolves afterwards', async () => {
    let finishLoad = (_value: GlobalSetting | undefined): void => {}
    accountApi.get.mockImplementationOnce(
      () =>
        new Promise<GlobalSetting | undefined>((resolve) => {
          finishLoad = resolve
        }),
    )
    const store = useAgentConsentStore()

    const load = store.load()
    await vi.waitFor(() => expect(accountApi.get).toHaveBeenCalledOnce())
    await expect(store.accept()).resolves.toBe(true)
    finishLoad(undefined)

    await expect(load).resolves.toBe(true)
    expect(store.accepted).toBe(true)
  })

  it('shares one request between concurrent loads for the same account', async () => {
    accountApi.get.mockResolvedValueOnce(stored)
    const store = useAgentConsentStore()

    const results = await Promise.all([store.load(), store.load()])

    expect(results).toEqual([true, true])
    expect(accountApi.get).toHaveBeenCalledOnce()
    expect(store.accepted).toBe(true)
  })

  it('fails closed without an authenticated account', async () => {
    useCurrentUser().resolvedUserInfo = computed(() => null)
    const store = useAgentConsentStore()

    await expect(store.load()).rejects.toThrow(
      'Comfy account authentication is required',
    )
    expect(accountApi.get).not.toHaveBeenCalled()
    expect(store.accepted).toBe(false)
  })
  it('reloads acceptance when the same user moves to another workspace', async () => {
    accountApi.get.mockResolvedValueOnce(stored)
    const store = useAgentConsentStore()
    await store.load()
    expect(store.accepted).toBe(true)

    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'workspace-b' })
    expect(store.accepted).toBe(false)
    await expect(store.load()).resolves.toBe(false)
    expect(accountApi.get).toHaveBeenCalledTimes(2)
  })

  it('invalidates acceptance as soon as a workspace transition starts', async () => {
    const store = useAgentConsentStore()
    await store.accept()
    expect(store.accepted).toBe(true)
    Object.assign(useTeamWorkspaceStore(), {
      workspaceTransitionGeneration:
        useTeamWorkspaceStore().workspaceTransitionGeneration + 1,
    })
    useTeamWorkspaceStore().isSwitching = true
    expect(store.accepted).toBe(false)
  })

  it('does not reuse an open decision after switching away and back', async () => {
    const store = useAgentConsentStore()
    const decisionIdentity = store.identity
    Object.assign(useTeamWorkspaceStore(), {
      workspaceTransitionGeneration:
        useTeamWorkspaceStore().workspaceTransitionGeneration + 1,
    })
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'workspace-b' })
    Object.assign(useTeamWorkspaceStore(), {
      workspaceTransitionGeneration:
        useTeamWorkspaceStore().workspaceTransitionGeneration + 1,
    })
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'workspace-a' })
    await expect(store.accept(decisionIdentity ?? undefined)).resolves.toBe(
      false,
    )
    expect(accountApi.set).not.toHaveBeenCalled()
  })

  it('does not write when workspace scope changes while acquiring a token', async () => {
    const token = deferred<{ Authorization: `Bearer ${string}` }>()
    accountApi.header.mockReturnValueOnce(token.promise)
    const store = useAgentConsentStore()
    const request = store.accept()
    await vi.waitFor(() => expect(accountApi.header).toHaveBeenCalledOnce())
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'workspace-b' })
    token.resolve({ Authorization: 'Bearer workspace-b-token' })
    await expect(request).resolves.toBe(false)
    expect(accountApi.set).not.toHaveBeenCalled()
  })

  it.for(['load', 'accept'] as const)(
    'discards stale %s results after a workspace switch',
    async (method) => {
      const response = deferred<GlobalSetting>()
      const operation = method === 'load' ? accountApi.get : accountApi.set
      operation.mockReturnValueOnce(response.promise)
      const store = useAgentConsentStore()
      const request = store[method]()
      await vi.waitFor(() => expect(operation).toHaveBeenCalledOnce())
      Object.assign(useTeamWorkspaceStore(), {
        activeWorkspaceId: 'workspace-b',
      })
      response.resolve(stored)
      await expect(request).resolves.toBe(false)
      expect(store.accepted).toBe(false)
    },
  )

  it('resolves the workspace after sign-in before saving', async () => {
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: null })
    vi.mocked(useTeamWorkspaceStore().initialize).mockImplementationOnce(
      async () => {
        Object.assign(useTeamWorkspaceStore(), {
          activeWorkspaceId: 'workspace-a',
        })
      },
    )
    const store = useAgentConsentStore()
    await expect(store.accept()).resolves.toBe(true)
    expect(useTeamWorkspaceStore().initialize).toHaveBeenCalledOnce()
    expect(accountApi.set).toHaveBeenCalledOnce()
  })

  it('does not report another workspace’s stale request failure', async () => {
    const response = deferred<GlobalSetting>()
    accountApi.get.mockReturnValueOnce(response.promise)
    const store = useAgentConsentStore()
    const request = store.load()
    await vi.waitFor(() => expect(accountApi.get).toHaveBeenCalledOnce())
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'workspace-b' })
    response.reject(new Error('offline'))
    await expect(request).resolves.toBe(false)
  })
})
