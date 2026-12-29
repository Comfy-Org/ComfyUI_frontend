import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import type { Ref } from 'vue'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import {
  listSkillPacks,
  SkillPacksApiError,
} from '@/platform/skills/api/skillsApi'
import type { SkillPack } from '@/platform/skills/types'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'

import { useSkillPacksStore } from './skillPacksStore'

const mocks = vi.hoisted(() => ({
  isFeatureEnabled: vi.fn(),
  onFeatureFlags: vi.fn(),
  reportError: vi.fn(),
}))

vi.mock<unknown>(import('posthog-js'), () => ({
  default: {
    isFeatureEnabled: mocks.isFeatureEnabled,
    onFeatureFlags: mocks.onFeatureFlags,
  },
}))

vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@/scripts/api'))
vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: mocks.reportError,
}))

vi.mock(import('@/platform/skills/api/skillsApi'), { spy: true })

function makePack(overrides: Partial<SkillPack> = {}): SkillPack {
  return {
    id: 'pack-1',
    name: 'my-pack',
    description: 'load me',
    body: 'do the thing',
    body_hash: 'abc',
    created_at: '2026-08-22T00:00:00Z',
    updated_at: '2026-08-22T00:00:00Z',
    ...overrides,
  }
}

function deferredCatalog() {
  let resolve: (packs: SkillPack[]) => void = () => {}
  let reject: (error: unknown) => void = () => {}
  const promise = new Promise<SkillPack[]>((settle, fail) => {
    resolve = settle
    reject = fail
  })
  return { promise, resolve, reject }
}

describe('skillPacksStore', () => {
  beforeEach(() => {
    vi.stubGlobal('__DISTRIBUTION__', 'cloud')
    vi.mocked(listSkillPacks).mockResolvedValue([])
    mocks.isFeatureEnabled.mockReturnValue(true)
  })

  it.for(['refreshPacks', 'refreshPacksInBackground'] as const)(
    'keeps the confirmed catalog while %s is pending or fails, then applies a successful result',
    async (refresh) => {
      const store = useSkillPacksStore()
      store.flagsEnabled = true
      vi.mocked(listSkillPacks).mockResolvedValueOnce([makePack()])
      await store.refreshPacks()
      const pending = deferredCatalog()
      vi.mocked(listSkillPacks).mockReturnValueOnce(pending.promise)
      const request = store[refresh]()
      expect(store.loading).toBe(true)
      expect(store.catalogConfirmed).toBe(true)
      expect(store.packs).toEqual([makePack()])
      const replaced = makePack({ id: 'pack-2', name: 'replaced' })
      pending.resolve([replaced])
      await request
      expect(store.catalogConfirmed).toBe(true)
      expect(store.packs).toEqual([replaced])
      vi.mocked(listSkillPacks).mockRejectedValueOnce(
        new SkillPacksApiError('failed', 503),
      )
      await store[refresh]()
      expect(store.catalogConfirmed).toBe(true)
      expect(store.loadFailed).toBe(true)
      expect(store.packs).toEqual([replaced])
      expect(store.enabled).toBe(true)
    },
  )

  it.for<{
    change: string
    apply: (store: ReturnType<typeof useSkillPacksStore>) => void
    expected: string[]
  }>([
    {
      change: 'upsert',
      apply: (store) =>
        store.upsertPack(makePack({ id: 'pack-2', name: 'created' })),
      expected: ['created', 'my-pack'],
    },
    {
      change: 'remove',
      apply: (store) => store.removePack('my-pack'),
      expected: [],
    },
  ])(
    'keeps a confirmed catalog confirmed when a local $change supersedes a refresh',
    async ({ apply, expected }) => {
      const store = useSkillPacksStore()
      store.flagsEnabled = true
      vi.mocked(listSkillPacks).mockResolvedValueOnce([makePack()])
      await store.refreshPacks()
      const pending = deferredCatalog()
      vi.mocked(listSkillPacks).mockReturnValueOnce(pending.promise)
      const refresh = store.refreshPacks()
      apply(store)
      pending.resolve([makePack({ id: 'pack-3', name: 'stale' })])
      await refresh
      expect(store.catalogConfirmed).toBe(true)
      expect(store.loading).toBe(false)
      expect(store.packs.map((pack) => pack.name)).toEqual(expected)
    },
  )

  it('reconciles an unavailable catalog after a local upsert', async () => {
    vi.mocked(listSkillPacks).mockRejectedValueOnce(
      new SkillPacksApiError('unavailable', 404),
    )
    const store = useSkillPacksStore()
    store.flagsEnabled = true
    await store.refreshPacks()
    expect(store.catalogUnavailable).toBe(true)

    store.upsertPack(makePack())

    expect(store.catalogUnavailable).toBe(false)
    expect(store.loadFailed).toBe(false)
    expect(store.packs).toEqual([makePack()])
  })

  it('leaves a never-confirmed catalog unconfirmed when local CRUD supersedes its first listing', async () => {
    const store = useSkillPacksStore()
    store.flagsEnabled = true
    const pending = deferredCatalog()
    vi.mocked(listSkillPacks).mockReturnValueOnce(pending.promise)
    const refresh = store.refreshPacks()
    store.upsertPack(makePack())
    pending.resolve([makePack(), makePack({ id: 'pack-2', name: 'other' })])
    await refresh
    expect(store.catalogConfirmed).toBe(false)
    store.removePack('my-pack')
    expect(store.catalogConfirmed).toBe(false)
  })

  it('keeps a failed unconfirmed catalog retryable after a local removal', async () => {
    vi.mocked(listSkillPacks)
      .mockRejectedValueOnce(new SkillPacksApiError('unavailable', 503))
      .mockResolvedValueOnce([makePack({ id: 'pack-2', name: 'complete' })])
    const store = useSkillPacksStore()
    store.flagsEnabled = true
    store.upsertPack(makePack())
    await store.refreshPacks()
    expect(store.loadFailed).toBe(true)

    store.removePack('my-pack')

    expect(store.catalogConfirmed).toBe(false)
    expect(store.hasLoaded).toBe(false)
    expect(store.loadFailed).toBe(true)
    expect(store.loadFailureReason).toBeUndefined()

    await store.ensurePacks()

    expect(store.loadFailed).toBe(false)
    expect(store.packs).toEqual([makePack({ id: 'pack-2', name: 'complete' })])
  })

  it('keeps a confirmed catalog available after a background 404', async () => {
    const store = useSkillPacksStore()
    store.flagsEnabled = true
    vi.mocked(listSkillPacks).mockResolvedValueOnce([makePack()])
    await store.refreshPacks()
    vi.mocked(listSkillPacks).mockRejectedValueOnce(
      new SkillPacksApiError('disabled', 404),
    )
    await store.refreshPacksInBackground()
    expect(store.catalogConfirmed).toBe(true)
    expect(store.loadFailed).toBe(true)
    expect(store.enabled).toBe(true)
    expect(store.packs).toEqual([makePack()])
  })

  it('queues a terminal refresh after an earlier request and ignores a waiting refresh after scope changes', async () => {
    const store = useSkillPacksStore()
    store.flagsEnabled = true
    const first = deferredCatalog()
    vi.mocked(listSkillPacks)
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce([])
    const initial = store.refreshPacks()
    const terminal = store.refreshPacksInBackground()
    expect(listSkillPacks).toHaveBeenCalledOnce()
    first.resolve([makePack()])
    await Promise.all([initial, terminal])
    expect(listSkillPacks).toHaveBeenCalledTimes(2)
    expect(store.packs).toEqual([])
    const next = deferredCatalog()
    vi.mocked(listSkillPacks).mockReturnValueOnce(next.promise)
    const foreground = store.refreshPacks()
    const waiting = store.refreshPacksInBackground()
    Object.assign(useTeamWorkspaceStore(), { workspaceId: 'new-scope' })
    next.resolve([makePack()])
    await Promise.all([foreground, waiting])
    expect(store.catalogConfirmed).toBe(false)
    expect(store.packs).toEqual([])
    expect(listSkillPacks).toHaveBeenCalledTimes(3)
  })

  it('retries a failed refresh even when a catalog was previously loaded', async () => {
    vi.mocked(listSkillPacks)
      .mockResolvedValueOnce([makePack()])
      .mockRejectedValueOnce(new SkillPacksApiError('unavailable', 503))
      .mockResolvedValueOnce([makePack({ name: 'updated-pack' })])
    const store = useSkillPacksStore()
    store.flagsEnabled = true
    await store.ensurePacks()
    await expect(store.fetchPacks()).rejects.toThrow('unavailable')
    expect(store.loadFailed).toBe(true)
    await store.ensurePacks()
    expect(listSkillPacks).toHaveBeenCalledTimes(3)
    expect(store.loadFailed).toBe(false)
    expect(store.packs[0].name).toBe('updated-pack')
  })

  it('supports lazy composer loading and shares one concurrent catalog request with Settings', async () => {
    const deferred = deferredCatalog()
    vi.mocked(listSkillPacks).mockReturnValue(deferred.promise)
    const store = useSkillPacksStore()
    await store.startFlagGate({ fetch: false })
    expect(store.enabled).toBe(true)
    expect(listSkillPacks).not.toHaveBeenCalled()
    const composerLoad = store.ensurePacks()
    const settingsLoad = store.fetchPacks()
    expect(listSkillPacks).toHaveBeenCalledOnce()
    expect(store.loading).toBe(true)
    deferred.resolve([makePack()])
    await Promise.all([composerLoad, settingsLoad])
    expect(store.packs).toEqual([makePack()])
    expect(store.loading).toBe(false)
  })

  it.for<{
    change: string
    apply: (user: Ref<{ id: string }>) => void
  }>([
    {
      change: 'account',
      apply: (user) => {
        user.value = { id: 'user-b' }
      },
    },
    {
      change: 'workspace',
      apply: () => {
        Object.assign(useTeamWorkspaceStore(), { workspaceId: 'workspace-b' })
      },
    },
    {
      change: 'backend',
      apply: () => {
        vi.mocked(api.apiURL).mockImplementation((route) => `/other${route}`)
      },
    },
  ])(
    'unconfirms the catalog on $change change and ignores old-scope responses and CRUD',
    async ({ apply }) => {
      const user = ref({ id: 'user-a' })
      Object.assign(useCurrentUser(), { resolvedUserInfo: user })
      const store = useSkillPacksStore()
      vi.mocked(listSkillPacks).mockResolvedValueOnce([makePack()])
      await store.fetchPacks()
      const oldScope = store.scope
      const pending = deferredCatalog()
      vi.mocked(listSkillPacks).mockReturnValueOnce(pending.promise)
      const request = store.fetchPacks()
      apply(user)
      pending.resolve([makePack({ name: 'old-scope-listing' })])
      await request
      expect(store.packs).not.toContainEqual(
        makePack({ name: 'old-scope-listing' }),
      )
      store.upsertPack(makePack({ name: 'old-scope-crud' }), oldScope)
      expect(store.catalogConfirmed).toBe(false)
      expect(store.packs).toEqual([])
    },
  )

  it.for<{
    outcome: string
    settle: (listing: ReturnType<typeof deferredCatalog>) => void
  }>([
    {
      outcome: 'returns',
      settle: (listing) => listing.resolve([makePack({ name: 'old-backend' })]),
    },
    {
      outcome: 'fails',
      settle: (listing) => listing.reject(new SkillPacksApiError('down', 503)),
    },
  ])(
    'moves to the new backend scope when a listing from the old backend $outcome',
    async ({ settle }) => {
      const store = useSkillPacksStore()
      vi.mocked(listSkillPacks).mockResolvedValueOnce([makePack()])
      await store.fetchPacks()
      const oldScope = store.scope
      const listing = deferredCatalog()
      vi.mocked(listSkillPacks).mockReturnValueOnce(listing.promise)
      const request = store.fetchPacks()
      vi.mocked(api.apiURL).mockImplementation((route) => `/other${route}`)
      settle(listing)
      await request
      expect(store.scope).not.toBe(oldScope)
      expect(store.catalogConfirmed).toBe(false)
      expect(store.packs).toEqual([])
      expect(store.loading).toBe(false)
    },
  )

  it('stays disabled until the cohort flags resolve on', () => {
    const store = useSkillPacksStore()

    expect(store.enabled).toBe(false)

    store.flagsEnabled = true
    expect(store.enabled).toBe(true)
  })

  it('probes the routes when both feature flags enable the surface', async () => {
    const store = useSkillPacksStore()

    await store.startFlagGate()

    expect(mocks.isFeatureEnabled).toHaveBeenCalledWith(
      'agent-in-app-experience',
    )
    expect(mocks.isFeatureEnabled).toHaveBeenCalledWith('agent-skill-packs')
    expect(listSkillPacks).toHaveBeenCalledOnce()
  })

  it.for([
    [false, true],
    [true, false],
  ])(
    'hides the surface unless both flags enable it (%s, %s)',
    async ([parentEnabled, childEnabled]) => {
      mocks.isFeatureEnabled.mockImplementation((flag: string) =>
        flag === 'agent-in-app-experience' ? parentEnabled : childEnabled,
      )
      const store = useSkillPacksStore()

      await store.startFlagGate()

      expect(store.enabled).toBe(false)
      expect(listSkillPacks).not.toHaveBeenCalled()
    },
  )

  function hostAgent(
    state: 'starting' | 'ready' | 'failed',
  ): Ref<{ state: string; reason: null }> {
    const agent = ref({ state, reason: null })
    vi.mocked(api.getServerFeature).mockImplementation(
      <T>(name: string, fallback?: T) =>
        name === 'agent' ? agent.value : fallback,
    )
    return agent
  }

  it('enables the surface for an agent hosted by ComfyUI without PostHog flags', async () => {
    mocks.isFeatureEnabled.mockReturnValue(undefined)
    hostAgent('ready')
    const store = useSkillPacksStore()

    await store.startFlagGate()

    expect(store.enabled).toBe(true)
    expect(listSkillPacks).toHaveBeenCalledOnce()
  })

  it('skips loading PostHog outside Cloud while still enabling a hosted agent', async () => {
    vi.stubGlobal('__DISTRIBUTION__', 'localhost')
    hostAgent('ready')
    const store = useSkillPacksStore()

    await store.startFlagGate()

    expect(mocks.isFeatureEnabled).not.toHaveBeenCalled()
    expect(mocks.onFeatureFlags).not.toHaveBeenCalled()
    expect(store.enabled).toBe(true)
    expect(listSkillPacks).toHaveBeenCalledOnce()
  })

  it('probes the routes once the hosted agent becomes ready after the gate starts', async () => {
    mocks.isFeatureEnabled.mockReturnValue(undefined)
    const agent = hostAgent('starting')
    const store = useSkillPacksStore()

    await store.startFlagGate()
    expect(store.enabled).toBe(false)
    expect(listSkillPacks).not.toHaveBeenCalled()

    agent.value = { state: 'ready', reason: null }
    await nextTick()

    expect(store.enabled).toBe(true)
    expect(listSkillPacks).toHaveBeenCalledOnce()
  })

  it('lists once when the cohort flags turn on while the hosted agent is ready', async () => {
    mocks.isFeatureEnabled.mockReturnValue(undefined)
    hostAgent('ready')
    const store = useSkillPacksStore()

    await store.startFlagGate()
    await vi.waitFor(() => expect(store.hasLoaded).toBe(true))

    mocks.isFeatureEnabled.mockReturnValue(true)
    const [onFlags] = mocks.onFeatureFlags.mock.calls[0]
    onFlags([], {}, {})
    await nextTick()

    expect(store.flagsEnabled).toBe(true)
    expect(listSkillPacks).toHaveBeenCalledOnce()
  })

  it("ignores ComfyUI's agent in the standalone harness but still follows the cohort flags", async () => {
    vi.stubEnv('VITE_AGENT_STANDALONE', 'true')
    mocks.isFeatureEnabled.mockReturnValue(undefined)
    hostAgent('ready')
    const store = useSkillPacksStore()

    await store.startFlagGate()

    expect(store.enabled).toBe(false)
    expect(listSkillPacks).not.toHaveBeenCalled()

    mocks.isFeatureEnabled.mockReturnValue(true)
    const [onFlags] = mocks.onFeatureFlags.mock.calls[0]
    onFlags([], {}, {})
    await nextTick()

    expect(store.enabled).toBe(true)
    expect(listSkillPacks).toHaveBeenCalledOnce()
  })

  it('marks a hosted-agent catalog unavailable, without reporting, after a 404', async () => {
    mocks.isFeatureEnabled.mockReturnValue(undefined)
    vi.mocked(listSkillPacks).mockRejectedValue(
      new SkillPacksApiError('not found', 404),
    )
    hostAgent('ready')
    const store = useSkillPacksStore()

    await store.startFlagGate()
    await vi.waitFor(() => expect(store.catalogUnavailable).toBe(true))

    expect(store.loadFailed).toBe(false)
    expect(store.routesAvailable).toBe(true)
    expect(store.enabled).toBe(true)
    expect(mocks.reportError).not.toHaveBeenCalled()
  })

  it('allows the feature gate to retry after setup fails', async () => {
    const failure = new Error('subscription failed')
    mocks.onFeatureFlags.mockImplementationOnce(() => {
      throw failure
    })
    const store = useSkillPacksStore()

    await store.startFlagGate()
    await store.startFlagGate()

    expect(mocks.onFeatureFlags).toHaveBeenCalledTimes(2)
    expect(mocks.reportError).toHaveBeenCalledWith(failure, {
      errorType: 'agent_skill_packs_flag_gate_failure',
      surface: 'agent',
    })
    expect(listSkillPacks).toHaveBeenCalledOnce()
  })

  it('treats a first listing 404 as skills being unavailable, not as a failure', async () => {
    vi.mocked(listSkillPacks).mockRejectedValue(
      new SkillPacksApiError('not found', 404),
    )
    const store = useSkillPacksStore()
    store.flagsEnabled = true

    await expect(store.fetchPacks()).resolves.toBe(false)

    expect(store.catalogUnavailable).toBe(true)
    expect(store.loadFailed).toBe(false)
    expect(store.catalogConfirmed).toBe(false)
    expect(store.routesAvailable).toBe(true)
    expect(store.enabled).toBe(true)
    expect(store.packs).toEqual([])
  })

  it('lists again on the next open after skills were unavailable', async () => {
    vi.mocked(listSkillPacks)
      .mockRejectedValueOnce(new SkillPacksApiError('not found', 404))
      .mockResolvedValueOnce([makePack()])
    const store = useSkillPacksStore()
    store.flagsEnabled = true
    store.upsertPack(makePack({ name: 'partial-cache' }))

    await store.refreshPacks()
    expect(store.catalogUnavailable).toBe(true)
    expect(store.hasLoaded).toBe(false)
    await store.ensurePacks()

    expect(listSkillPacks).toHaveBeenCalledTimes(2)
    expect(store.catalogUnavailable).toBe(false)
    expect(store.packs).toEqual([makePack()])
    expect(mocks.reportError).not.toHaveBeenCalled()
  })

  it('keeps the host reason when the local agent refuses a non-loopback page', async () => {
    const refusal = new SkillPacksApiError(
      'Open http://127.0.0.1:8188 to use the agent.',
      403,
      'agent_loopback_only',
    )
    vi.mocked(listSkillPacks).mockRejectedValue(refusal)
    const store = useSkillPacksStore()
    store.flagsEnabled = true

    await store.refreshPacks()

    expect(store.loadFailed).toBe(true)
    expect(store.loopbackRefused).toBe(true)
    expect(store.loadFailureReason).toBe(
      'Open http://127.0.0.1:8188 to use the agent.',
    )
    expect(mocks.reportError).toHaveBeenCalledWith(refusal, {
      errorType: 'error_fetching_agent_skill_packs',
      surface: 'agent',
      sentryMode: 'never',
    })

    vi.mocked(listSkillPacks).mockResolvedValueOnce([])
    await store.ensurePacks()
    expect(store.loopbackRefused).toBe(false)
    expect(store.loadFailureReason).toBeUndefined()
  })

  it('keeps loopbackRefused and falls back to the generic error when the local refusal has no reason', async () => {
    vi.mocked(listSkillPacks).mockRejectedValueOnce(
      new SkillPacksApiError('   ', 403, 'agent_loopback_only'),
    )
    const store = useSkillPacksStore()
    store.flagsEnabled = true

    await store.refreshPacks()

    expect(store.loadFailed).toBe(true)
    expect(store.loopbackRefused).toBe(true)
    expect(store.loadFailureReason).toBeUndefined()
  })

  it.for([
    { name: '503 response', error: new SkillPacksApiError('boom', 503) },
    { name: 'network rejection', error: new TypeError('network unavailable') },
  ])('retries $name when the settings gate starts again', async ({ error }) => {
    vi.mocked(listSkillPacks)
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce([makePack()])
    const store = useSkillPacksStore()

    await store.startFlagGate()
    await vi.waitFor(() => expect(store.loadFailed).toBe(true))
    await store.startFlagGate()
    await vi.waitFor(() => expect(store.loadFailed).toBe(false))

    expect(listSkillPacks).toHaveBeenCalledTimes(2)
    expect(store.packs).toEqual([makePack()])
  })

  it('rethrows a non-404 failure rather than hiding the surface', async () => {
    vi.mocked(listSkillPacks).mockRejectedValue(
      new SkillPacksApiError('boom', 500),
    )
    const store = useSkillPacksStore()
    store.flagsEnabled = true

    await expect(store.fetchPacks()).rejects.toThrow('boom')
    expect(store.routesAvailable).toBe(true)
  })

  it('reports a background listing cut off by an ended session to Datadog only', async () => {
    const denied = new SkillPacksApiError('invalid session cookie', 401)
    vi.mocked(listSkillPacks).mockRejectedValue(denied)
    const store = useSkillPacksStore()
    store.flagsEnabled = true

    await store.refreshPacksInBackground()

    expect(mocks.reportError).toHaveBeenCalledWith(denied, {
      errorType: 'error_fetching_agent_skill_packs',
      surface: 'agent',
      sentryMode: 'never',
    })
  })

  it('keeps other background listing failures on the default reporting', async () => {
    const failure = new SkillPacksApiError('boom', 500)
    vi.mocked(listSkillPacks).mockRejectedValue(failure)
    const store = useSkillPacksStore()
    store.flagsEnabled = true

    await store.refreshPacksInBackground()

    expect(mocks.reportError).toHaveBeenCalledWith(failure, {
      errorType: 'error_fetching_agent_skill_packs',
      surface: 'agent',
    })
  })

  it('ignores a list response that started before a local update', async () => {
    let resolveList!: (packs: SkillPack[]) => void
    vi.mocked(listSkillPacks).mockReturnValue(
      new Promise((resolve) => {
        resolveList = resolve
      }),
    )
    const store = useSkillPacksStore()

    const fetchPromise = store.fetchPacks()
    store.upsertPack(makePack({ body: 'new text' }))
    resolveList([makePack({ body: 'stale text' })])
    await fetchPromise

    expect(store.packs[0].body).toBe('new text')
    expect(store.loading).toBe(false)
  })

  it('replaces a pack of the same name instead of adding a second one', () => {
    const store = useSkillPacksStore()
    store.packs = [makePack({ name: 'a' }), makePack({ id: 'p2', name: 'b' })]

    store.upsertPack(makePack({ id: 'p3', name: 'a', body: 'new text' }))

    expect(store.packs.map((pack) => pack.name)).toEqual(['a', 'b'])
    expect(store.packs[0].body).toBe('new text')
  })
})
