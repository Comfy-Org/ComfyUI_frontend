import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { nextTick } from 'vue'

import { isWorkspaceBoundCredential } from '@/platform/auth/agentAuth'
import {
  setStorageAccountSubject,
  StorageKeys,
} from '@/platform/workflow/persistence/base/storageKeys'
import { workspaceApi } from '@/platform/workspace/api/workspaceApi'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'
import {
  initializeApiKeyTeamWorkspace,
  signInWithApiKey,
} from '@/workbench/extensions/agent/__tests__/apiKeyTeamWorkspace'

const distribution = vi.hoisted(() => ({ isCloud: false }))
vi.mock(import('@/platform/distribution/types'), () => distribution)

vi.mock(import('firebase/auth'))
vi.mock(import('@/scripts/api'))
vi.mock(import('@/platform/auth/agentAuth'))

import { useAgentComposerStore } from './agentComposerStore'
import { useAgentRunModeStore } from './agentRunModeStore'
import { useAgentSendGateStore } from './agentSendGateStore'

const STORAGE_KEY = StorageKeys.agentRunModePreference('personal')

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('agentRunModeStore', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(api.fetchApi).mockReset()
  })

  it('uses the safe fallback when loading gets 404 with invalid local state', async () => {
    localStorage.setItem(STORAGE_KEY, '{invalid')
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      jsonResponse(404, { error: 'not found' }),
    )

    const store = useAgentRunModeStore()
    await store.load()

    expect(store.mode).toBe('ask_approval')
    expect(store.creditLimit).toBeNull()
  })

  it('reports a user save but not a load from the server', async () => {
    vi.mocked(api.fetchApi)
      .mockResolvedValueOnce(
        jsonResponse(200, { mode: 'auto', credit_limit: null }),
      )
      .mockResolvedValueOnce(
        jsonResponse(200, { mode: 'auto', credit_limit: null }),
      )
    const store = useAgentRunModeStore()
    const saved = vi.fn()
    store.onUserSaved(saved)

    await store.load()
    expect(store.mode).toBe('auto')
    expect(saved).not.toHaveBeenCalled()

    await store.save('auto', null)
    expect(saved).toHaveBeenCalledExactlyOnceWith({
      mode: 'auto',
      credit_limit: null,
    })
  })

  it('refuses an unowned legacy preference when loading gets 404', async () => {
    localStorage.setItem('Comfy.Agent.RunMode', 'auto-limit')
    localStorage.setItem('Comfy.Agent.RunCreditLimit', '75')
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      jsonResponse(404, { error: 'not found' }),
    )

    const store = useAgentRunModeStore()
    await store.load()

    expect(store.mode).toBe('ask_approval')
    expect(store.creditLimit).toBeNull()
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
    expect(localStorage.getItem('Comfy.Agent.RunMode')).toBeNull()
    expect(localStorage.getItem('Comfy.Agent.RunCreditLimit')).toBeNull()
  })

  it('does not grant automatic execution from a legacy mode without a limit', () => {
    localStorage.setItem('Comfy.Agent.RunMode', 'auto-limit')

    const store = useAgentRunModeStore()

    expect(store.mode).toBe('ask_approval')
    expect(store.creditLimit).toBeNull()
  })

  it('removes invalid unowned legacy preferences', () => {
    localStorage.setItem('Comfy.Agent.RunMode', 'unsupported')
    localStorage.setItem('Comfy.Agent.RunCreditLimit', '75')

    useAgentRunModeStore()

    expect(localStorage.getItem('Comfy.Agent.RunMode')).toBeNull()
    expect(localStorage.getItem('Comfy.Agent.RunCreditLimit')).toBeNull()
  })

  it.for([
    { operation: 'load', run: (store) => store.load() },
    { operation: 'save', run: (store) => store.save('auto', null) },
  ] satisfies {
    operation: string
    run: (store: ReturnType<typeof useAgentRunModeStore>) => Promise<void>
  }[])(
    'does not apply a previous account response from $operation',
    async ({ run }) => {
      distribution.isCloud = true
      setStorageAccountSubject('user-1')
      onTestFinished(() => {
        distribution.isCloud = false
        setStorageAccountSubject(undefined)
      })
      let complete!: (response: Response) => void
      vi.mocked(api.fetchApi).mockReturnValue(
        new Promise((resolve) => {
          complete = resolve
        }),
      )
      const store = useAgentRunModeStore()
      const pending = run(store)
      await vi.waitFor(() => expect(api.fetchApi).toHaveBeenCalled())
      setStorageAccountSubject('user-2')
      complete(jsonResponse(200, { mode: 'auto', credit_limit: null }))
      await pending
      await nextTick()
      expect(store.mode).toBe('ask_approval')
      expect(
        localStorage.getItem(
          StorageKeys.agentRunModePreference('user-2:personal'),
        ),
      ).toBeNull()
    },
  )

  it('writes a saved preference to the account that saved it when the account switches in the same tick', async () => {
    distribution.isCloud = true
    setStorageAccountSubject('user-1')
    onTestFinished(() => {
      distribution.isCloud = false
      setStorageAccountSubject(undefined)
    })
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      jsonResponse(404, { error: 'not found' }),
    )
    const store = useAgentRunModeStore()
    store.onUserSaved(() => setStorageAccountSubject('user-2'))

    await store.save('auto', null)
    await nextTick()

    expect(
      JSON.parse(
        localStorage.getItem(
          StorageKeys.agentRunModePreference('user-1:personal'),
        ) ?? 'null',
      ),
    ).toEqual({ mode: 'auto', credit_limit: null })
    expect(
      localStorage.getItem(
        StorageKeys.agentRunModePreference('user-2:personal'),
      ),
    ).toBeNull()
  })

  it('saves an API-key team preference to that team, not to personal storage', async () => {
    distribution.isCloud = true
    setStorageAccountSubject('user-1')
    onTestFinished(() => {
      distribution.isCloud = false
      setStorageAccountSubject(undefined)
    })
    const personalKey = StorageKeys.agentRunModePreference('user-1:personal')
    localStorage.setItem(
      personalKey,
      JSON.stringify({ mode: 'ask_approval', credit_limit: null }),
    )
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      jsonResponse(404, { error: 'not found' }),
    )
    const store = useAgentRunModeStore()
    expect(store.mode).toBe('ask_approval')

    await initializeApiKeyTeamWorkspace('ws-team', 'user-1')
    await store.save('auto', null)

    expect(JSON.parse(localStorage.getItem(personalKey) ?? 'null')).toEqual({
      mode: 'ask_approval',
      credit_limit: null,
    })
    expect(
      JSON.parse(
        localStorage.getItem(
          StorageKeys.agentRunModePreference('user-1:ws-team'),
        ) ?? 'null',
      ),
    ).toEqual({ mode: 'auto', credit_limit: null })
  })

  it.for([
    { case: 'follows', scope: 'user-1:personal', mode: 'ask_approval' },
    { case: 'ignores', scope: 'user-2:personal', mode: 'auto' },
  ])(
    '$case another tab changing the run mode for $scope',
    async ({ scope, mode }) => {
      setStorageAccountSubject('user-1')
      onTestFinished(() => setStorageAccountSubject(undefined))
      const ownKey = StorageKeys.agentRunModePreference('user-1:personal')
      localStorage.setItem(
        ownKey,
        JSON.stringify({ mode: 'auto', credit_limit: null }),
      )
      const store = useAgentRunModeStore()
      expect(store.mode).toBe('auto')

      const key = StorageKeys.agentRunModePreference(scope)
      const newValue = JSON.stringify({
        mode: 'ask_approval',
        credit_limit: null,
      })
      localStorage.setItem(key, newValue)
      window.dispatchEvent(
        new StorageEvent('storage', {
          key,
          newValue,
          storageArea: localStorage,
        }),
      )
      await nextTick()

      expect(store.mode).toBe(mode)
    },
  )

  it.for([
    { operation: 'load', run: (store) => store.load() },
    { operation: 'save', run: (store) => store.save('auto', null) },
  ] satisfies {
    operation: string
    run: (store: ReturnType<typeof useAgentRunModeStore>) => Promise<void>
  }[])(
    'keeps another tab switching to ask approval during an in-flight $operation',
    async ({ run }) => {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ mode: 'auto', credit_limit: null }),
      )
      let complete!: (response: Response) => void
      vi.mocked(api.fetchApi).mockReturnValue(
        new Promise((resolve) => {
          complete = resolve
        }),
      )
      const store = useAgentRunModeStore()
      const saved = vi.fn()
      store.onUserSaved(saved)
      const pending = run(store)
      await vi.waitFor(() => expect(api.fetchApi).toHaveBeenCalled())

      const newValue = JSON.stringify({
        mode: 'ask_approval',
        credit_limit: null,
      })
      localStorage.setItem(STORAGE_KEY, newValue)
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: STORAGE_KEY,
          newValue,
          storageArea: localStorage,
        }),
      )
      complete(jsonResponse(200, { mode: 'auto', credit_limit: null }))
      await pending
      await nextTick()

      expect(store.mode).toBe('ask_approval')
      expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')).toEqual({
        mode: 'ask_approval',
        credit_limit: null,
      })
      expect(saved).not.toHaveBeenCalled()
    },
  )

  it.for([
    { operation: 'load', run: (store) => store.load() },
    { operation: 'save', run: (store) => store.save('auto', null) },
  ] satisfies {
    operation: string
    run: (store: ReturnType<typeof useAgentRunModeStore>) => Promise<void>
  }[])(
    'keeps another tab disarming the account while this tab was away during an in-flight $operation',
    async ({ run }) => {
      distribution.isCloud = true
      setStorageAccountSubject('user-1')
      onTestFinished(() => {
        distribution.isCloud = false
        setStorageAccountSubject(undefined)
      })
      const ownKey = StorageKeys.agentRunModePreference('user-1:personal')
      localStorage.setItem(
        ownKey,
        JSON.stringify({ mode: 'auto', credit_limit: null }),
      )
      let complete!: (response: Response) => void
      vi.mocked(api.fetchApi)
        .mockReturnValueOnce(
          new Promise((resolve) => {
            complete = resolve
          }),
        )
        .mockResolvedValue(
          jsonResponse(200, { mode: 'ask_approval', credit_limit: null }),
        )
      const store = useAgentRunModeStore()
      const saved = vi.fn()
      store.onUserSaved(saved)
      const pending = run(store)
      await vi.waitFor(() => expect(api.fetchApi).toHaveBeenCalled())

      setStorageAccountSubject('user-2')
      const newValue = JSON.stringify({
        mode: 'ask_approval',
        credit_limit: null,
      })
      localStorage.setItem(ownKey, newValue)
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: ownKey,
          newValue,
          storageArea: localStorage,
        }),
      )
      setStorageAccountSubject('user-1')
      complete(jsonResponse(200, { mode: 'auto', credit_limit: null }))
      await pending
      await nextTick()

      expect(store.mode).toBe('ask_approval')
      expect(JSON.parse(localStorage.getItem(ownKey) ?? 'null')).toEqual({
        mode: 'ask_approval',
        credit_limit: null,
      })
      expect(saved).not.toHaveBeenCalled()
    },
  )

  it('keeps the newer of two overlapping loads when the older one resolves last', async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ mode: 'auto', credit_limit: null }),
    )
    let completeFirst!: (response: Response) => void
    vi.mocked(api.fetchApi)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          completeFirst = resolve
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(200, { mode: 'ask_approval', credit_limit: null }),
      )
    const store = useAgentRunModeStore()

    const first = store.load()
    await store.load()
    completeFirst(jsonResponse(200, { mode: 'auto', credit_limit: null }))
    await first

    expect(store.mode).toBe('ask_approval')
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')).toEqual({
      mode: 'ask_approval',
      credit_limit: null,
    })
  })

  it('does not file a load that resolves during the workspace lookup under the personal scope', async () => {
    signInWithApiKey('user-1')
    const personalKey = StorageKeys.agentRunModePreference('user-1:personal')
    localStorage.setItem(
      personalKey,
      JSON.stringify({ mode: 'ask_approval', credit_limit: null }),
    )
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      jsonResponse(200, { mode: 'auto', credit_limit: null }),
    )
    vi.spyOn(workspaceApi, 'getCurrentWorkspace').mockReturnValue(
      new Promise(() => {}),
    )
    const store = useAgentRunModeStore()

    const load = store.load()
    void useTeamWorkspaceStore().initialize()
    await load

    expect(workspaceApi.getCurrentWorkspace).toHaveBeenCalled()
    expect(store.mode).toBe('ask_approval')
    expect(JSON.parse(localStorage.getItem(personalKey) ?? 'null')).toEqual({
      mode: 'ask_approval',
      credit_limit: null,
    })
  })

  it.for(['uninitialized', 'error'] as const)(
    'does not file an API-key load under the personal scope while the workspace lookup is %s',
    async (initState) => {
      vi.mocked(isWorkspaceBoundCredential).mockReturnValue(true)
      useTeamWorkspaceStore().initState = initState
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ mode: 'ask_approval', credit_limit: null }),
      )
      vi.mocked(api.fetchApi).mockResolvedValue(
        jsonResponse(200, { mode: 'auto', credit_limit: null }),
      )
      const store = useAgentRunModeStore()

      await store.load()

      expect(store.mode).toBe('ask_approval')
      expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')).toEqual({
        mode: 'ask_approval',
        credit_limit: null,
      })
    },
  )

  it.for(['uninitialized', 'error', 'ready'] as const)(
    'neither shows nor stores the personal run mode for a workspace-bound credential while the workspace lookup is %s without an active workspace',
    async (initState) => {
      vi.mocked(isWorkspaceBoundCredential).mockReturnValue(true)
      useTeamWorkspaceStore().initState = initState
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ mode: 'auto', credit_limit: null }),
      )
      vi.mocked(api.fetchApi).mockResolvedValue(
        jsonResponse(404, { error: 'not found' }),
      )
      const store = useAgentRunModeStore()

      expect(store.mode).toBe('ask_approval')
      await store.save('ask_approval', null)

      expect(store.mode).toBe('ask_approval')
      expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')).toEqual({
        mode: 'auto',
        credit_limit: null,
      })
    },
  )

  it('shows an API-key save made before the workspace resolves once a load that read the older mode settles', async () => {
    vi.mocked(isWorkspaceBoundCredential).mockReturnValue(true)
    let completePut!: (response: Response) => void
    vi.mocked(api.fetchApi)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          completePut = resolve
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(200, { mode: 'ask_approval', credit_limit: null }),
      )
      .mockResolvedValueOnce(
        jsonResponse(200, { mode: 'auto', credit_limit: null }),
      )
    const store = useAgentRunModeStore()

    const save = store.save('auto', null)
    await initializeApiKeyTeamWorkspace('ws-team', 'user-1')
    await store.load()
    expect(store.mode).toBe('ask_approval')
    completePut(jsonResponse(200, { mode: 'auto', credit_limit: null }))
    await save

    expect(store.mode).toBe('auto')
  })

  it('sends an API-key save made before the workspace lookup settles without filing it under the personal scope', async () => {
    vi.mocked(isWorkspaceBoundCredential).mockReturnValue(true)
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ mode: 'ask_approval', credit_limit: null }),
    )
    vi.mocked(api.fetchApi).mockResolvedValue(
      jsonResponse(200, { mode: 'auto', credit_limit: null }),
    )
    const store = useAgentRunModeStore()
    const saved = vi.fn()
    store.onUserSaved(saved)

    await store.save('auto', null)

    expect(api.fetchApi).toHaveBeenCalledWith(
      '/agent/run-mode',
      expect.objectContaining({ method: 'PUT' }),
    )
    expect(store.mode).toBe('ask_approval')
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')).toEqual({
      mode: 'ask_approval',
      credit_limit: null,
    })
    expect(saved).not.toHaveBeenCalled()
  })

  it('stores the latest of two saves that apply in the same tick', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(
      jsonResponse(404, { error: 'not found' }),
    )
    const store = useAgentRunModeStore()

    await Promise.all([
      store.save('auto_limited', 20),
      store.save('auto', null),
    ])
    await nextTick()

    expect(store.mode).toBe('auto')
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')).toEqual({
      mode: 'auto',
      credit_limit: null,
    })
  })

  it('falls back to ask approval without rewriting storage when another tab clears it', async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ mode: 'auto', credit_limit: null }),
    )
    const store = useAgentRunModeStore()
    expect(store.mode).toBe('auto')

    localStorage.clear()
    window.dispatchEvent(
      new StorageEvent('storage', { key: null, storageArea: localStorage }),
    )
    await nextTick()

    expect(store.mode).toBe('ask_approval')
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
  })

  it('loads the server preference as the source of truth', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      jsonResponse(200, { mode: 'auto_limited', credit_limit: 25 }),
    )

    const store = useAgentRunModeStore()
    await store.load()

    expect(api.fetchApi).toHaveBeenCalledWith(
      '/agent/run-mode',
      expect.objectContaining({ method: 'GET' }),
    )
    expect(store.mode).toBe('auto_limited')
    expect(store.creditLimit).toBe(25)
  })

  it('does not let a delayed load overwrite a later save', async () => {
    let resolveGet!: (response: Response) => void
    const getResponse = new Promise<Response>((resolve) => {
      resolveGet = resolve
    })
    vi.mocked(api.fetchApi).mockImplementation((_route, init) => {
      if (init?.method === 'GET') return getResponse
      return Promise.resolve(
        jsonResponse(200, { mode: 'auto_limited', credit_limit: 20 }),
      )
    })
    const store = useAgentRunModeStore()

    const load = store.load()
    await vi.waitFor(() =>
      expect(api.fetchApi).toHaveBeenCalledWith(
        '/agent/run-mode',
        expect.objectContaining({ method: 'GET' }),
      ),
    )
    await store.save('auto_limited', 20)
    resolveGet(jsonResponse(200, { mode: 'ask_approval', credit_limit: null }))
    await load

    expect(store.mode).toBe('auto_limited')
    expect(store.creditLimit).toBe(20)
  })

  it('invalidates a pending load as soon as a save starts', async () => {
    let resolveGet!: (response: Response) => void
    let resolvePut!: (response: Response) => void
    const getResponse = new Promise<Response>((resolve) => {
      resolveGet = resolve
    })
    const putResponse = new Promise<Response>((resolve) => {
      resolvePut = resolve
    })
    vi.mocked(api.fetchApi).mockImplementation((_route, init) =>
      init?.method === 'GET' ? getResponse : putResponse,
    )
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ mode: 'auto', credit_limit: null }),
    )
    const store = useAgentRunModeStore()

    const load = store.load()
    const save = store.save('auto_limited', 20)
    resolveGet(jsonResponse(200, { mode: 'ask_approval', credit_limit: null }))
    await load

    expect(store.mode).toBe('auto')
    resolvePut(jsonResponse(200, { mode: 'auto_limited', credit_limit: 20 }))
    await save
    expect(store.mode).toBe('auto_limited')
  })

  it('keeps the latest save when an earlier PUT resolves last', async () => {
    let resolveFirst!: (response: Response) => void
    let resolveSecond!: (response: Response) => void
    vi.mocked(api.fetchApi)
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveFirst = resolve
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveSecond = resolve
          }),
      )
    const store = useAgentRunModeStore()

    const first = store.save('auto_limited', 20)
    const second = store.save('auto', null)
    await vi.waitFor(() => expect(api.fetchApi).toHaveBeenCalledTimes(2))
    resolveSecond(jsonResponse(200, { mode: 'auto', credit_limit: null }))
    await second
    resolveFirst(jsonResponse(200, { mode: 'auto_limited', credit_limit: 20 }))
    await first

    expect(store.mode).toBe('auto')
    expect(store.creditLimit).toBeNull()
  })

  it('applies an earlier save when the latest one fails', async () => {
    let resolveFirst!: (response: Response) => void
    let resolveSecond!: (response: Response) => void
    vi.mocked(api.fetchApi)
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveFirst = resolve
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveSecond = resolve
          }),
      )
    const store = useAgentRunModeStore()

    const first = store.save('auto_limited', 20)
    const second = store.save('auto', null)
    await vi.waitFor(() => expect(api.fetchApi).toHaveBeenCalledTimes(2))

    resolveSecond(jsonResponse(500, { error: 'boom' }))
    await expect(second).rejects.toThrow()
    resolveFirst(jsonResponse(200, { mode: 'auto_limited', credit_limit: 20 }))
    await first

    expect(store.mode).toBe('auto_limited')
    expect(store.creditLimit).toBe(20)
  })

  it('keeps a valid local preference when the endpoint is unavailable', async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ mode: 'auto_limited', credit_limit: 50 }),
    )
    localStorage.setItem('Comfy.Agent.RunMode', 'ask')
    localStorage.setItem('Comfy.Agent.RunCreditLimit', '300')
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      jsonResponse(404, { error: 'not found' }),
    )

    const store = useAgentRunModeStore()
    await store.load()

    expect(store.mode).toBe('auto_limited')
    expect(store.creditLimit).toBe(50)
    expect(localStorage.getItem('Comfy.Agent.RunMode')).toBeNull()
    expect(localStorage.getItem('Comfy.Agent.RunCreditLimit')).toBeNull()
  })

  it('saves through the endpoint and applies its canonical response', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      jsonResponse(200, { mode: 'auto_limited', credit_limit: 20 }),
    )

    const store = useAgentRunModeStore()
    await store.save('auto_limited', 20)

    const [route, init] = vi.mocked(api.fetchApi).mock.calls[0]
    expect(route).toBe('/agent/run-mode')
    expect(init?.method).toBe('PUT')
    expect(JSON.parse(init?.body as string)).toEqual({
      mode: 'auto_limited',
      credit_limit: 20,
    })
    expect(store.mode).toBe('auto_limited')
    expect(store.creditLimit).toBe(20)
  })

  it('keeps a saved choice locally when the endpoint returns 404', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      jsonResponse(404, { error: 'not found' }),
    )

    const store = useAgentRunModeStore()
    await store.save('auto', null)

    expect(store.mode).toBe('auto')
    expect(store.creditLimit).toBeNull()
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!)).toEqual({
      mode: 'auto',
      credit_limit: null,
    })
  })

  it.for([
    ['ask_approval', 1],
    ['auto', 1],
    ['auto_limited', null],
    ['auto_limited', 0],
    ['auto_limited', 1.5],
  ] as const)(
    'rejects mode %s with credit limit %s before sending',
    async ([mode, creditLimit]) => {
      const store = useAgentRunModeStore()

      await expect(store.save(mode, creditLimit)).rejects.toThrow()
      expect(api.fetchApi).not.toHaveBeenCalled()
    },
  )

  // PM-1660: the composer clears on the send click but the POST waits on the
  // cloud-workflow refresh, so a mode saved in that window used to reach the
  // server first and re-authorize the turn the user had already sent.
  it('saves a mode change held behind a send to the API-key workspace that resolves meanwhile', async () => {
    vi.mocked(isWorkspaceBoundCredential).mockReturnValue(true)
    vi.mocked(api.fetchApi).mockResolvedValue(
      jsonResponse(200, { mode: 'auto', credit_limit: null }),
    )
    const releaseSend = useAgentSendGateStore().begin()
    const store = useAgentRunModeStore()

    const save = store.save('auto', null)
    await initializeApiKeyTeamWorkspace('ws-team', 'user-1')
    releaseSend()
    await save

    expect(api.fetchApi).toHaveBeenCalledWith(
      '/agent/run-mode',
      expect.objectContaining({ method: 'PUT' }),
    )
    expect(store.mode).toBe('auto')
    expect(
      JSON.parse(
        localStorage.getItem(
          StorageKeys.agentRunModePreference('user-1:ws-team'),
        ) ?? 'null',
      ),
    ).toEqual({ mode: 'auto', credit_limit: null })
  })

  it.for([
    {
      case: 'keeps the new mode',
      otherTabScope: 'user-2:personal',
      mode: 'auto',
    },
    {
      case: 'keeps a mode another tab wrote meanwhile',
      otherTabScope: 'user-1:personal',
      mode: 'auto_limited',
    },
  ] as const)(
    '$case when the account is left and re-entered during a save that falls back to local storage',
    async ({ otherTabScope, mode }) => {
      setStorageAccountSubject('user-1')
      onTestFinished(() => setStorageAccountSubject(undefined))
      const ownKey = StorageKeys.agentRunModePreference('user-1:personal')
      localStorage.setItem(
        ownKey,
        JSON.stringify({ mode: 'ask_approval', credit_limit: null }),
      )
      let completePut!: (response: Response) => void
      vi.mocked(api.fetchApi)
        .mockReturnValueOnce(
          new Promise((resolve) => {
            completePut = resolve
          }),
        )
        .mockResolvedValue(jsonResponse(404, { error: 'not found' }))
      const store = useAgentRunModeStore()

      const save = store.save('auto', null)
      await vi.waitFor(() => expect(api.fetchApi).toHaveBeenCalledOnce())
      setStorageAccountSubject('user-2')
      setStorageAccountSubject('user-1')
      const otherTabKey = StorageKeys.agentRunModePreference(otherTabScope)
      const newValue = JSON.stringify({
        mode: 'auto_limited',
        credit_limit: 25,
      })
      localStorage.setItem(otherTabKey, newValue)
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: otherTabKey,
          newValue,
          storageArea: localStorage,
        }),
      )
      completePut(jsonResponse(404, { error: 'not found' }))
      await save

      expect(store.mode).toBe(mode)
      expect(JSON.parse(localStorage.getItem(ownKey) ?? 'null')).toMatchObject({
        mode,
      })
    },
  )

  it('shows a save whose account was left and re-entered once the server holds it, after a return load read the older mode', async () => {
    setStorageAccountSubject('user-1')
    onTestFinished(() => setStorageAccountSubject(undefined))
    let completePut!: (response: Response) => void
    vi.mocked(api.fetchApi)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          completePut = resolve
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(200, { mode: 'ask_approval', credit_limit: null }),
      )
      .mockResolvedValueOnce(
        jsonResponse(200, { mode: 'auto', credit_limit: null }),
      )
    const store = useAgentRunModeStore()

    const save = store.save('auto', null)
    await vi.waitFor(() => expect(api.fetchApi).toHaveBeenCalledOnce())
    setStorageAccountSubject('user-2')
    setStorageAccountSubject('user-1')
    await store.load()
    expect(store.mode).toBe('ask_approval')
    completePut(jsonResponse(200, { mode: 'auto', credit_limit: null }))
    await save

    expect(store.mode).toBe('auto')
  })

  it('holds a mode change back until the in-flight send settles', async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ mode: 'auto', credit_limit: null }),
    )
    vi.mocked(api.fetchApi).mockResolvedValue(
      jsonResponse(200, { mode: 'ask_approval', credit_limit: null }),
    )
    const sendGate = useAgentSendGateStore()
    const releaseSend = sendGate.begin()
    const store = useAgentRunModeStore()

    const save = store.save('ask_approval', null)
    await nextTick()

    expect(api.fetchApi).not.toHaveBeenCalled()
    expect(store.mode).toBe('auto')

    releaseSend()
    await save

    expect(api.fetchApi).toHaveBeenCalledWith(
      '/agent/run-mode',
      expect.objectContaining({ method: 'PUT' }),
    )
    expect(store.mode).toBe('ask_approval')
  })

  // Abandoning the VIEW does not abandon the turn: newChat/loadThread clear the
  // composer's submission but stash the turn, which keeps running and keeps
  // spending. Keying the wait on the draft let a later mode change overtake it.
  it('keeps holding a mode change after the composer submission is discarded', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(
      jsonResponse(200, { mode: 'auto', credit_limit: null }),
    )
    const composer = useAgentComposerStore()
    composer.startGateHold('cm-1')
    const sendGate = useAgentSendGateStore()
    const releaseSend = sendGate.begin()
    const store = useAgentRunModeStore()

    composer.cancelGateHold()
    const save = store.save('auto', null)
    await nextTick()

    expect(api.fetchApi).not.toHaveBeenCalled()

    releaseSend()
    await save

    expect(api.fetchApi).toHaveBeenCalledOnce()
  })

  // A send is only bounded as far as its response HEADERS, so a stalled body
  // would hold the gate for the page's lifetime. The gate's own backstop is
  // the only thing that ends such a hold, so this is what keeps the control
  // usable without a reload. The assertion on isSending comes BEFORE the
  // await: a missing backstop then fails here rather than by test timeout.
  it('recovers the run-mode control from a send that never settles', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(
      jsonResponse(200, { mode: 'ask_approval', credit_limit: null }),
    )
    const sendGate = useAgentSendGateStore()
    sendGate.begin()
    const store = useAgentRunModeStore()

    const save = store.save('ask_approval', null)
    await vi.runAllTimersAsync()

    expect(sendGate.isSending).toBe(false)
    await save
    expect(store.mode).toBe('ask_approval')
  })

  // A save that parks on the gate does not bump saveRevision again while it
  // waits, so load()'s revision check alone still matches when the PUT lands
  // first — and a GET taken before that write would put the old mode back
  // while the server enforces the new one. The hold widens that window from
  // one PUT round trip to the length of a send.
  it('does not let a load started during the hold undo the saved mode', async () => {
    let resolveGet!: (response: Response) => void
    vi.mocked(api.fetchApi).mockImplementation((_route, init) => {
      if (init?.method === 'GET')
        return new Promise<Response>((resolve) => {
          resolveGet = resolve
        })
      return Promise.resolve(jsonResponse(200, JSON.parse(String(init?.body))))
    })
    const releaseSend = useAgentSendGateStore().begin()
    const store = useAgentRunModeStore()

    const save = store.save('auto_limited', 40)
    const load = store.load()
    await nextTick()
    releaseSend()
    await save

    resolveGet(jsonResponse(200, { mode: 'ask_approval', credit_limit: null }))
    await load

    expect(store.mode).toBe('auto_limited')
    expect(store.creditLimit).toBe(40)
  })

  // Two picks can park on one hold (two popover instances, or one remounted
  // mid-write) and both wake on the same release, so without the superseded-
  // revision check both PUTs go out and the server keeps whichever landed
  // last — which is not necessarily the mode the user picked last.
  it('sends only the latest of two picks parked on one send', async () => {
    vi.mocked(api.fetchApi).mockImplementation(async (_route, init) =>
      jsonResponse(200, JSON.parse(String(init?.body))),
    )
    const releaseSend = useAgentSendGateStore().begin()
    const store = useAgentRunModeStore()

    const first = store.save('auto', null)
    const second = store.save('auto_limited', 40)
    await nextTick()
    releaseSend()
    await Promise.all([first, second])

    expect(
      vi
        .mocked(api.fetchApi)
        .mock.calls.map(([, init]) => JSON.parse(String(init?.body))),
    ).toEqual([{ mode: 'auto_limited', credit_limit: 40 }])
    expect(store.mode).toBe('auto_limited')
  })

  it('surfaces non-404 failures without changing the saved preference', async () => {
    vi.mocked(api.fetchApi).mockResolvedValueOnce(
      jsonResponse(500, { error: 'failed' }),
    )
    const store = useAgentRunModeStore()

    await expect(store.save('auto', null)).rejects.toThrow('failed')
    expect(store.mode).toBe('ask_approval')
    expect(store.creditLimit).toBeNull()
  })
})
