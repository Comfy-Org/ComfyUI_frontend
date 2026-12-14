import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi
} from 'vitest'

import type { reportError } from '@comfyorg/telemetry/reportError'
import { safeLocalStorage } from '@/base/storage/safeStorage'
import { api } from '@/scripts/api'
import { app } from '@/scripts/app'

import type {
  DraftPayloadBackend,
  DraftPayloadStorage
} from '@/platform/workflow/persistence/base/draftPayloadStore'
import {
  DRAFT_PAYLOAD_BUDGET_BYTES,
  clearMirroredPayloads,
  draftPayloadStorage,
  isDraftPayloadStoreReady,
  hydrateDraftPayloads,
  readMirroredPayload,
  resetDraftPayloadStoreForTests,
  secureUnconfirmedPayloads,
  writeMirroredPayload
} from '@/platform/workflow/persistence/base/draftPayloadStore'
import type {
  DraftIndexV2,
  DraftPayloadV2
} from '@/platform/workflow/persistence/base/draftTypes'
import { hashPath } from '@/platform/workflow/persistence/base/hashUtil'
import { resetStorageAvailable } from '@/platform/workflow/persistence/base/storageIO'
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'
import { useWorkflowDraftStoreV2 } from './workflowDraftStoreV2'

vi.mock(import('@/scripts/api'))
vi.mock(import('@/scripts/app'))

const reportErrorMock = vi.hoisted(() => vi.fn<typeof reportError>())
vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: reportErrorMock
}))

const WORKSPACE = 'personal'
const V2_INDEX_KEY = StorageKeys.draftIndex(WORKSPACE)
const V3_INDEX_KEY = StorageKeys.draftIndexV3(WORKSPACE)
const V2_PAYLOAD_PREFIX = `${StorageKeys.prefixes.draftPayload}${WORKSPACE}:`

function payloadId(path: string): string {
  return `${WORKSPACE}:${hashPath(path)}`
}

type WriteHook = (id: string) => Promise<void>

interface MemoryBackendOptions {
  seed?: [string, DraftPayloadV2][]
  data?: Map<string, DraftPayloadV2>
}

function createMemoryBackend({
  seed = [],
  data = new Map<string, DraftPayloadV2>(seed)
}: MemoryBackendOptions = {}) {
  const hooks: WriteHook[] = []
  const beforeWrite = async (id: string) => {
    await hooks.shift()?.(id)
  }
  const backend = {
    loadAll: vi.fn(async () => new Map(data)),
    update: vi.fn<DraftPayloadBackend['update']>(async (id, decide) => {
      await beforeWrite(id)
      const next = decide(data.get(id))
      if (next === null) data.delete(id)
      else if (next !== undefined) data.set(id, structuredClone(next))
      return data.get(id)
    }),
    clear: vi.fn(async (at = Infinity) => {
      for (const [id, payload] of data)
        if (payload.updatedAt <= at) data.delete(id)
    })
  } satisfies DraftPayloadBackend
  function holdNextWrite() {
    let release = () => {}
    let fail: (error: unknown) => void = () => {}
    let started = false
    const gate = new Promise<void>((resolve, reject) => {
      release = resolve
      fail = reject
    })
    hooks.push(async () => {
      started = true
      await gate
    })
    return { release, fail, started: () => started }
  }
  function failNextWrite(
    error: unknown = new DOMException('Quota exceeded', 'QuotaExceededError')
  ) {
    hooks.push(async () => {
      throw error
    })
  }
  function passNextWrite() {
    hooks.push(async () => {})
  }
  return { data, backend, holdNextWrite, failNextWrite, passNextWrite }
}

function rescueKeysFor(id: string): string[] {
  return Object.keys(localStorage).filter(
    (key) =>
      key.startsWith(StorageKeys.prefixes.draftPayloadRescue) &&
      key.endsWith(`|${id}`)
  )
}

function writeV3Index(entries: Record<string, string>, updatedAt = 1): void {
  localStorage.setItem(
    V3_INDEX_KEY,
    JSON.stringify({
      v: 2,
      updatedAt,
      order: Object.keys(entries),
      entries: Object.fromEntries(
        Object.entries(entries).map(([key, path]) => [
          key,
          { path, name: path, isTemporary: true, updatedAt }
        ])
      )
    })
  )
}

async function hydrateWith(backend: DraftPayloadBackend): Promise<void> {
  resetDraftPayloadStoreForTests({ next: 'pending' })
  await hydrateDraftPayloads({ open: async () => backend })
}

function failLocalStorageDraftPayloadWrites(): void {
  const realSetItem = localStorage.setItem.bind(localStorage)
  vi.spyOn(localStorage, 'setItem').mockImplementation(
    (key: string, value: string) => {
      if (key.startsWith(StorageKeys.prefixes.draftPayload))
        throw new DOMException('Quota exceeded', 'QuotaExceededError')
      realSetItem(key, value)
    }
  )
}

interface LegacyDraftSeed {
  path: string
  data: string
  updatedAt: number
}

function seedLegacyDraft({ path, data, updatedAt }: LegacyDraftSeed): void {
  const draftKey = hashPath(path)
  const existing = localStorage.getItem(V2_INDEX_KEY)
  const index: DraftIndexV2 = existing
    ? (JSON.parse(existing) as DraftIndexV2)
    : { v: 2, updatedAt, order: [], entries: {} }
  index.order.push(draftKey)
  index.entries[draftKey] = {
    path,
    name: path,
    isTemporary: true,
    updatedAt
  }
  localStorage.setItem(V2_INDEX_KEY, JSON.stringify(index))
  localStorage.setItem(
    `${V2_PAYLOAD_PREFIX}${draftKey}`,
    JSON.stringify({ data, updatedAt })
  )
}

function legacyDraftKeys(): string[] {
  return Object.keys(localStorage).filter(
    (key) =>
      key.startsWith(StorageKeys.prefixes.draftPayload) ||
      key.startsWith(StorageKeys.prefixes.draftIndex)
  )
}

interface SerialLocks {
  request(name: string, run: () => Promise<unknown>): Promise<unknown>
}

function installLocks(locks: SerialLocks | undefined): void {
  vi.spyOn<{ locks?: SerialLocks }, 'locks'>(
    navigator,
    'locks',
    'get'
  ).mockReturnValue(locks)
}

function createLockManager(): SerialLocks {
  const tails = new Map<string, Promise<unknown>>()
  const request = (name: string, run: () => Promise<unknown>) => {
    const result = (tails.get(name) ?? Promise.resolve()).then(run)
    tails.set(
      name,
      result.catch(() => undefined)
    )
    return result
  }
  return { request }
}

beforeEach(() => {
  installLocks(createLockManager())
  api.clientId = 'test-client'
  api.initialClientId = 'test-client'
  resetStorageAvailable()
})

afterEach(() => {
  resetDraftPayloadStoreForTests()
})

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0))

function nextBroadcast(count = 1): Promise<void> {
  return new Promise((resolve) => {
    let seen = 0
    const probe = new BroadcastChannel('comfy-workflow-drafts')
    onTestFinished(() => probe.close())
    probe.onmessage = () => {
      if (++seen < count) return
      probe.close()
      resolve()
    }
  })
}

describe('workflowDraftStoreV2 with IndexedDB payloads', () => {
  it('saves a draft while localStorage refuses draft payloads (quota full)', async () => {
    const { data, backend } = createMemoryBackend()
    await hydrateWith(backend)
    failLocalStorageDraftPayloadWrites()
    const store = useWorkflowDraftStoreV2()

    const saved = store.saveDraft('workflows/a.json', '{"nodes":[1]}', {
      name: 'a',
      isTemporary: true
    })
    await flushPromises()

    expect(saved).toBe(true)
    expect(store.getDraft('workflows/a.json')?.data).toBe('{"nodes":[1]}')
    expect(data.get(payloadId('workflows/a.json'))?.data).toBe('{"nodes":[1]}')
    expect(legacyDraftKeys()).toEqual([])
    expect(localStorage.getItem(V3_INDEX_KEY)).toContain('workflows/a.json')
    expect(reportErrorMock).not.toHaveBeenCalled()
  })

  it('restores drafts from IndexedDB after a reload', async () => {
    const first = createMemoryBackend()
    await hydrateWith(first.backend)
    useWorkflowDraftStoreV2().saveDraft('workflows/b.json', '{"b":1}', {
      name: 'b',
      isTemporary: true
    })
    await flushPromises()

    useWorkflowDraftStoreV2().reset()
    await hydrateWith(createMemoryBackend({ seed: [...first.data] }).backend)

    expect(useWorkflowDraftStoreV2().getDraft('workflows/b.json')?.data).toBe(
      '{"b":1}'
    )
  })

  it('moves localStorage drafts into IndexedDB and frees their keys', async () => {
    seedLegacyDraft({
      path: 'workflows/old1.json',
      data: '{"old":1}',
      updatedAt: 1000
    })
    seedLegacyDraft({
      path: 'workflows/old2.json',
      data: '{"old":2}',
      updatedAt: 2000
    })
    const { data, backend } = createMemoryBackend()

    await hydrateWith(backend)
    const store = useWorkflowDraftStoreV2()

    expect(data.get(payloadId('workflows/old1.json'))?.data).toBe('{"old":1}')
    expect(data.get(payloadId('workflows/old2.json'))?.data).toBe('{"old":2}')
    expect(legacyDraftKeys()).toEqual([])
    expect(store.getDraft('workflows/old1.json')?.data).toBe('{"old":1}')
    expect(store.getMostRecentPath()).toBe('workflows/old2.json')
  })

  it('keeps a newer IndexedDB payload over an older localStorage copy', async () => {
    seedLegacyDraft({
      path: 'workflows/c.json',
      data: '{"stale":true}',
      updatedAt: 1000
    })
    const { data, backend } = createMemoryBackend({
      seed: [
        [
          payloadId('workflows/c.json'),
          { data: '{"fresh":true}', updatedAt: 5000 }
        ]
      ]
    })
    localStorage.setItem(
      V3_INDEX_KEY,
      JSON.stringify({
        v: 2,
        updatedAt: 5000,
        order: [hashPath('workflows/c.json')],
        entries: {
          [hashPath('workflows/c.json')]: {
            path: 'workflows/c.json',
            name: 'c',
            isTemporary: true,
            updatedAt: 5000
          }
        }
      })
    )

    await hydrateWith(backend)

    expect(data.get(payloadId('workflows/c.json'))?.data).toBe('{"fresh":true}')
    expect(useWorkflowDraftStoreV2().getDraft('workflows/c.json')?.data).toBe(
      '{"fresh":true}'
    )
  })

  it('keeps localStorage drafts when the merged index cannot be written', async () => {
    seedLegacyDraft({
      path: 'workflows/d.json',
      data: '{"d":1}',
      updatedAt: 1000
    })
    const realSetItem = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation(
      (key: string, value: string) => {
        if (key.startsWith(StorageKeys.prefixes.draftIndexV3))
          throw new DOMException('Quota exceeded', 'QuotaExceededError')
        realSetItem(key, value)
      }
    )

    await hydrateWith(createMemoryBackend().backend)

    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('localStorage')
    expect(useWorkflowDraftStoreV2().getDraft('workflows/d.json')?.data).toBe(
      '{"d":1}'
    )
    expect(localStorage.getItem(V2_INDEX_KEY)).not.toBeNull()
    expect(
      localStorage.getItem(
        `${V2_PAYLOAD_PREFIX}${hashPath('workflows/d.json')}`
      )
    ).not.toBeNull()
  })

  it('falls back to the localStorage layout when IndexedDB cannot open', async () => {
    resetDraftPayloadStoreForTests({ next: 'pending' })
    await hydrateDraftPayloads({
      open: async () => {
        throw new DOMException('blocked', 'SecurityError')
      }
    })
    const store = useWorkflowDraftStoreV2()

    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('localStorage')
    expect(
      store.saveDraft('workflows/e.json', '{"e":1}', {
        name: 'e',
        isTemporary: true
      })
    ).toBe(true)
    expect(localStorage.getItem(V2_INDEX_KEY)).toContain('workflows/e.json')
    expect(reportErrorMock).toHaveBeenCalledWith(
      expect.any(DOMException),
      expect.objectContaining({
        errorType: 'workflow_draft_indexeddb_unavailable'
      })
    )
  })

  it('refuses draft reads and writes until payloads are hydrated', async () => {
    seedLegacyDraft({
      path: 'workflows/f.json',
      data: '{"f":1}',
      updatedAt: 1000
    })
    resetDraftPayloadStoreForTests({ next: 'pending' })
    const store = useWorkflowDraftStoreV2()

    expect(store.getMostRecentPath()).toBeNull()
    expect(
      store.saveDraft('workflows/g.json', '{}', {
        name: 'g',
        isTemporary: true
      })
    ).toBe(false)

    await hydrateDraftPayloads({
      open: async () => createMemoryBackend().backend
    })

    expect(store.getMostRecentPath()).toBe('workflows/f.json')
    expect(store.getDraft('workflows/f.json')?.data).toBe('{"f":1}')
  })

  it('keeps a localStorage copy when the IndexedDB write fails and recovers it', async () => {
    const { data, backend, failNextWrite } = createMemoryBackend()
    failNextWrite()
    await hydrateWith(backend)

    useWorkflowDraftStoreV2().saveDraft('workflows/h.json', '{"h":1}', {
      name: 'h',
      isTemporary: true
    })
    await flushPromises()

    const id = payloadId('workflows/h.json')
    expect(data.has(id)).toBe(false)

    useWorkflowDraftStoreV2().reset()
    await hydrateWith(backend)

    expect(data.get(payloadId('workflows/h.json'))?.data).toBe('{"h":1}')
    expect(rescueKeysFor(id)).toEqual([])
    expect(useWorkflowDraftStoreV2().getDraft('workflows/h.json')?.data).toBe(
      '{"h":1}'
    )
  })

  it('treats the payload budget like a full store', async () => {
    await hydrateWith(createMemoryBackend().backend)
    const store = useWorkflowDraftStoreV2()
    const huge = 'x'.repeat(DRAFT_PAYLOAD_BUDGET_BYTES / 2)

    expect(
      store.saveDraft('workflows/huge.json', huge, {
        name: 'huge',
        isTemporary: true
      })
    ).toBe(false)
    expect(reportErrorMock).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        errorType: 'storage_quota_exhausted',
        context: expect.objectContaining({ draftStorage: 'indexedDB' })
      })
    )
  })

  it('applies drafts another tab broadcasts', async () => {
    await hydrateWith(createMemoryBackend().backend)
    const store = useWorkflowDraftStoreV2()
    const path = 'workflows/other-tab.json'
    store.saveDraft(path, '{"v":1}', { name: 'other', isTemporary: true })

    const otherTab = new BroadcastChannel('comfy-workflow-drafts')
    onTestFinished(() => otherTab.close())
    otherTab.postMessage({
      type: 'put',
      id: payloadId(path),
      payload: { data: '{"v":2}', updatedAt: Date.now() + 1000 }
    })
    await vi.waitFor(() =>
      expect(store.getDraft(path, { fresh: true })?.data).toBe('{"v":2}')
    )

    otherTab.postMessage({
      type: 'put',
      id: payloadId(path),
      payload: { data: '{"v":0}', updatedAt: 1 }
    })
    otherTab.postMessage({
      type: 'put',
      id: payloadId('workflows/delivered.json'),
      payload: { data: '{}', updatedAt: 1 }
    })
    await vi.waitFor(() =>
      expect(
        readMirroredPayload(payloadId('workflows/delivered.json'))
      ).not.toBeNull()
    )
    expect(store.getDraft(path, { fresh: true })?.data).toBe('{"v":2}')
  })

  it('copies writes IndexedDB has not committed into localStorage for unload', async () => {
    const path = 'workflows/i.json'
    const { backend, holdNextWrite } = createMemoryBackend()
    const write = holdNextWrite()
    await hydrateWith(backend)
    useWorkflowDraftStoreV2().saveDraft(path, '{"i":1}', {
      name: 'i',
      isTemporary: true
    })
    await vi.waitFor(() => expect(write.started()).toBe(true))

    expect(secureUnconfirmedPayloads()).toBe(true)

    const setItem = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })
    expect(secureUnconfirmedPayloads()).toBe(true)
    setItem.mockRestore()

    useWorkflowDraftStoreV2().reset()
    await hydrateWith(backend)

    expect(useWorkflowDraftStoreV2().getDraft(path)?.data).toBe('{"i":1}')
  })

  it('keeps a draft another tab writes while this tab is hydrating', async () => {
    const path = 'workflows/during-hydration.json'
    let releaseLoad = () => {}
    const { backend } = createMemoryBackend()
    vi.mocked(backend.loadAll).mockImplementation(
      () =>
        new Promise((resolve) => {
          releaseLoad = () => resolve(new Map())
        })
    )
    resetDraftPayloadStoreForTests({ next: 'pending' })
    const hydrated = hydrateDraftPayloads({ open: async () => backend })

    await vi.waitFor(() => expect(backend.loadAll).toHaveBeenCalled())
    const received = nextBroadcast()
    const otherTab = new BroadcastChannel('comfy-workflow-drafts')
    onTestFinished(() => otherTab.close())
    otherTab.postMessage({
      type: 'put',
      id: payloadId(path),
      payload: { data: '{"late":true}', updatedAt: Date.now() }
    })
    await received
    releaseLoad()
    await hydrated

    expect(readMirroredPayload(payloadId(path))?.data).toBe('{"late":true}')
  })

  it('stays pending until migrated drafts are in the index', async () => {
    seedLegacyDraft({
      path: 'workflows/j.json',
      data: '{"j":1}',
      updatedAt: 1000
    })
    const { backend, holdNextWrite } = createMemoryBackend()
    const write = holdNextWrite()
    resetDraftPayloadStoreForTests({ next: 'pending' })
    const hydrated = hydrateDraftPayloads({ open: async () => backend })
    await vi.waitFor(() => expect(write.started()).toBe(true))

    expect(isDraftPayloadStoreReady()).toBe(false)
    expect(useWorkflowDraftStoreV2().getMostRecentPath()).toBeNull()

    write.release()
    await hydrated
    expect(isDraftPayloadStoreReady()).toBe(true)
    expect(useWorkflowDraftStoreV2().getDraft('workflows/j.json')?.data).toBe(
      '{"j":1}'
    )
  })

  it('applies a sign-out clear that lands while hydrating', async () => {
    const { data, backend } = createMemoryBackend({
      seed: [[payloadId('workflows/k.json'), { data: '{"k":1}', updatedAt: 1 }]]
    })
    let releaseLoad = () => {}
    vi.mocked(backend.loadAll).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseLoad = () => resolve(new Map(data))
        })
    )
    let releaseClear = () => {}
    const deletion = new Promise<void>((resolve) => {
      releaseClear = resolve
    })
    let markClearStarted = () => {}
    const clearStarted = new Promise<void>((resolve) => {
      markClearStarted = resolve
    })
    const clearBackend = backend.clear
    vi.mocked(backend.clear).mockImplementationOnce(async (at) => {
      markClearStarted()
      await deletion
      await clearBackend(at)
    })
    resetDraftPayloadStoreForTests({ next: 'pending' })
    const hydrated = hydrateDraftPayloads({ open: async () => backend })
    await vi.waitFor(() => expect(backend.loadAll).toHaveBeenCalled())

    let clearSettled = false
    const cleared = clearMirroredPayloads().then(() => {
      clearSettled = true
    })
    releaseLoad()
    await clearStarted
    const settledBeforeDeletion = clearSettled
    releaseClear()
    await Promise.all([hydrated, cleared])

    expect(settledBeforeDeletion).toBe(false)
    expect(readMirroredPayload(payloadId('workflows/k.json'))).toBeNull()
    expect(data.size).toBe(0)
  })

  it('clears stored drafts when hydration fails during sign-out', async () => {
    vi.stubGlobal('indexedDB', {})
    const { data, backend } = createMemoryBackend({
      seed: [[payloadId('workflows/k.json'), { data: '{"k":1}', updatedAt: 1 }]]
    })
    let failLoad = () => {}
    vi.mocked(backend.loadAll).mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          failLoad = () => reject(new DOMException('blocked', 'SecurityError'))
        })
    )
    resetDraftPayloadStoreForTests({ next: 'pending' })
    const hydrated = hydrateDraftPayloads({ open: async () => backend })
    await vi.waitFor(() => expect(backend.loadAll).toHaveBeenCalled())

    let releaseClear = () => {}
    const deletion = new Promise<void>((resolve) => {
      releaseClear = resolve
    })
    let markClearStarted = () => {}
    const clearStarted = new Promise<void>((resolve) => {
      markClearStarted = resolve
    })
    const clearBackend = backend.clear
    vi.mocked(backend.clear).mockImplementationOnce(async (at) => {
      markClearStarted()
      await deletion
      await clearBackend(at)
    })
    let finished = false
    const cleared = clearMirroredPayloads({ open: async () => backend }).then(
      () => {
        finished = true
      }
    )
    onTestFinished(async () => {
      releaseClear()
      await cleared
    })
    failLoad()
    await clearStarted
    expect(finished).toBe(false)
    releaseClear()
    await Promise.all([hydrated, cleared])

    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('localStorage')
    expect(data.size).toBe(0)
  })

  it('preserves edits committed after a clear request while hydration is pending', async () => {
    const path = 'workflows/newer-peer.json'
    const id = payloadId(path)
    writeV3Index({ [hashPath(path)]: path }, 1000)
    vi.spyOn(Date, 'now').mockReturnValue(1000)
    const { data, backend } = createMemoryBackend({
      seed: [[id, { data: '{"revision":"old"}', updatedAt: 1000 }]]
    })
    let releaseLoad = () => {}
    const loaded = new Promise<Map<string, DraftPayloadV2>>((resolve) => {
      releaseLoad = () => resolve(new Map(data))
    })
    vi.mocked(backend.loadAll).mockReturnValueOnce(loaded)
    resetDraftPayloadStoreForTests({ next: 'pending' })
    const hydrated = hydrateDraftPayloads({ open: async () => backend })
    await vi.waitFor(() => expect(backend.loadAll).toHaveBeenCalled())

    const cleared = clearMirroredPayloads()
    data.set(id, { data: '{"revision":"new peer edit"}', updatedAt: 1001 })
    releaseLoad()
    await Promise.all([hydrated, cleared])
    useWorkflowDraftStoreV2().reset()
    await hydrateWith(backend)

    expect(useWorkflowDraftStoreV2().getDraft(path)?.data).toBe(
      '{"revision":"new peer edit"}'
    )
  })

  it('reports failed durable deletion instead of successful cleanup', async () => {
    writeV3Index({
      [hashPath('workflows/private.json')]: 'workflows/private.json'
    })
    const { data, backend } = createMemoryBackend({
      seed: [
        [
          payloadId('workflows/private.json'),
          { data: '{"private":1}', updatedAt: 1 }
        ]
      ]
    })
    await hydrateWith(backend)
    vi.mocked(backend.clear).mockRejectedValueOnce(
      new DOMException('aborted', 'AbortError')
    )

    const cleared = await clearMirroredPayloads()

    expect(cleared).toBe(false)
    expect(data.size).toBe(1)
  })

  it('clears IndexedDB drafts on a sign-out before hydration starts', async () => {
    const { data, backend } = createMemoryBackend({
      seed: [[payloadId('workflows/s.json'), { data: '{"s":1}', updatedAt: 1 }]]
    })
    resetDraftPayloadStoreForTests({ next: 'pending' })

    await clearMirroredPayloads({ open: async () => backend })

    expect(data.size).toBe(0)
  })

  it('restores the newest readable draft when a newer entry has no payload', async () => {
    const kept = 'workflows/kept.json'
    const missing = 'workflows/missing-newest.json'
    writeV3Index({ [hashPath(kept)]: kept, [hashPath(missing)]: missing }, 1000)
    await hydrateWith(
      createMemoryBackend({
        seed: [[payloadId(kept), { data: '{"kept":1}', updatedAt: 1000 }]]
      }).backend
    )
    const loaded = await useWorkflowDraftStoreV2().loadPersistedWorkflow({
      fallbackToLatestDraft: true
    })

    expect(loaded).toBe(true)
    expect(vi.mocked(app.loadGraphData).mock.calls[0]?.[0]).toEqual({
      kept: 1
    })
    expect(localStorage.getItem(V3_INDEX_KEY)).toContain(missing)
  })
})

describe('IndexedDB drafts under concurrent tabs', () => {
  function openOtherTab(): BroadcastChannel {
    const otherTab = new BroadcastChannel('comfy-workflow-drafts')
    onTestFinished(() => otherTab.close())
    return otherTab
  }

  it('keeps a draft an older-build tab indexes while migration runs', async () => {
    seedLegacyDraft({
      path: 'workflows/a.json',
      data: '{"a":1}',
      updatedAt: 1000
    })
    const { data, backend, holdNextWrite } = createMemoryBackend()
    const write = holdNextWrite()
    resetDraftPayloadStoreForTests({ next: 'pending' })
    const hydrated = hydrateDraftPayloads({ open: async () => backend })
    await vi.waitFor(() => expect(write.started()).toBe(true))

    seedLegacyDraft({
      path: 'workflows/b.json',
      data: '{"b":1}',
      updatedAt: 2000
    })
    write.release()
    await hydrated

    useWorkflowDraftStoreV2().reset()
    await hydrateWith(createMemoryBackend({ seed: [...data] }).backend)
    expect(useWorkflowDraftStoreV2().getDraft('workflows/b.json')?.data).toBe(
      '{"b":1}'
    )
    expect(useWorkflowDraftStoreV2().getDraft('workflows/a.json')?.data).toBe(
      '{"a":1}'
    )
  })

  it('does not overwrite a newer payload another tab commits during migration', async () => {
    const path = 'workflows/x.json'
    seedLegacyDraft({ path, data: '{"legacy":2}', updatedAt: 2000 })
    const { data, backend, holdNextWrite } = createMemoryBackend()
    const write = holdNextWrite()
    resetDraftPayloadStoreForTests({ next: 'pending' })
    const hydrated = hydrateDraftPayloads({ open: async () => backend })
    await vi.waitFor(() => expect(write.started()).toBe(true))

    const committed = { data: '{"committed":3}', updatedAt: 3000 }
    data.set(payloadId(path), committed)
    openOtherTab().postMessage({
      type: 'put',
      id: payloadId(path),
      payload: committed
    })
    await flushPromises()
    write.release()
    await hydrated

    expect(data.get(payloadId(path))?.data).toBe('{"committed":3}')
    expect(useWorkflowDraftStoreV2().getDraft(path)?.data).toBe(
      '{"committed":3}'
    )
  })

  it('keeps a renamed draft that still holds the slot an older tab reuses', async () => {
    const slot = hashPath('workflows/a.json')
    writeV3Index({ [slot]: 'workflows/b.json' }, 5000)
    const { backend } = createMemoryBackend({
      seed: [
        [`${WORKSPACE}:${slot}`, { data: '{"renamed":"b"}', updatedAt: 5000 }]
      ]
    })
    seedLegacyDraft({
      path: 'workflows/a.json',
      data: '{"older-tab":"a"}',
      updatedAt: 9000
    })

    await hydrateWith(backend)
    const store = useWorkflowDraftStoreV2()

    expect(store.getDraft('workflows/b.json')?.data).toBe('{"renamed":"b"}')
    expect(store.getDraft('workflows/a.json')?.data).toBe('{"older-tab":"a"}')
  })

  it('ignores an older delete that arrives after a recreation', async () => {
    const path = 'workflows/recreated.json'
    await hydrateWith(createMemoryBackend().backend)
    const store = useWorkflowDraftStoreV2()
    expect(store.getMostRecentPath()).toBeNull()
    writeV3Index({ [hashPath(path)]: path }, 3000)
    store.reset()

    const otherTab = openOtherTab()
    otherTab.postMessage({
      type: 'put',
      id: payloadId(path),
      payload: { data: '{"v":3}', updatedAt: 3000 }
    })
    otherTab.postMessage({
      type: 'delete',
      id: payloadId(path),
      updatedAt: 1000
    })
    otherTab.postMessage({
      type: 'put',
      id: payloadId('workflows/marker.json'),
      payload: { data: '{}', updatedAt: 1 }
    })
    await vi.waitFor(() =>
      expect(
        readMirroredPayload(payloadId('workflows/marker.json'))
      ).not.toBeNull()
    )

    expect(store.getDraft(path)?.data).toBe('{"v":3}')
    expect(localStorage.getItem(V3_INDEX_KEY)).toContain(path)
  })

  it('keeps an index entry whose payload has not arrived yet', async () => {
    const path = 'workflows/index-first.json'
    await hydrateWith(createMemoryBackend().backend)
    const store = useWorkflowDraftStoreV2()
    writeV3Index({ [hashPath(path)]: path }, Date.now())

    expect(store.getDraft(path)).toBeNull()
    openOtherTab().postMessage({
      type: 'put',
      id: payloadId(path),
      payload: { data: '{"late":1}', updatedAt: Date.now() }
    })
    await vi.waitFor(() =>
      expect(readMirroredPayload(payloadId(path))).not.toBeNull()
    )

    expect(store.getDraft(path)?.data).toBe('{"late":1}')
  })

  it('keeps a payload whose index entry has not been written yet', async () => {
    const path = 'workflows/payload-first.json'
    writeV3Index({
      [hashPath('workflows/other.json')]: 'workflows/other.json'
    })
    const { data, backend } = createMemoryBackend({
      seed: [[payloadId('workflows/other.json'), { data: '{}', updatedAt: 1 }]]
    })
    await hydrateWith(backend)
    const payload = { data: '{"p":1}', updatedAt: Date.now() }
    data.set(payloadId(path), payload)
    openOtherTab().postMessage({ type: 'put', id: payloadId(path), payload })
    await vi.waitFor(() =>
      expect(readMirroredPayload(payloadId(path))).not.toBeNull()
    )

    expect(useWorkflowDraftStoreV2().getMostRecentPath()).toBe(
      'workflows/other.json'
    )
    await flushPromises()

    expect(readMirroredPayload(payloadId(path))).not.toBeNull()
    expect(data.has(payloadId(path))).toBe(true)
  })

  it('keeps the unload obligation when another tab broadcasts a newer copy', async () => {
    const path = 'workflows/obligation.json'
    const id = payloadId(path)
    const { backend, holdNextWrite } = createMemoryBackend()
    await hydrateWith(backend)
    holdNextWrite()
    useWorkflowDraftStoreV2().saveDraft(path, '{"mine":1}', {
      name: 'o',
      isTemporary: true
    })

    const otherTab = openOtherTab()
    const theirs = { data: '{"theirs":2}', updatedAt: Date.now() + 1000 }
    otherTab.postMessage({ type: 'put', id, payload: theirs, writer: 'other' })
    await vi.waitFor(() =>
      expect(readMirroredPayload(id)?.data).toBe('{"theirs":2}')
    )

    expect(secureUnconfirmedPayloads()).toBe(true)
    expect(
      rescueKeysFor(id).map((key): unknown =>
        JSON.parse(localStorage.getItem(key) ?? 'null')
      )
    ).toEqual([theirs] satisfies DraftPayloadV2[])

    rescueKeysFor(id).forEach((key) => localStorage.removeItem(key))
    otherTab.postMessage({
      type: 'settled',
      id,
      updatedAt: theirs.updatedAt,
      writer: 'other'
    })
    otherTab.postMessage({
      type: 'put',
      id: payloadId('workflows/marker.json'),
      payload: { data: '{}', updatedAt: 1 },
      durable: true
    })
    await vi.waitFor(() =>
      expect(
        readMirroredPayload(payloadId('workflows/marker.json'))
      ).not.toBeNull()
    )

    expect(secureUnconfirmedPayloads()).toBe(true)
    useWorkflowDraftStoreV2().reset()
    await hydrateWith(backend)

    expect(useWorkflowDraftStoreV2().getDraft(path)?.data).toBe('{"mine":1}')
  })

  it('keeps an old index entry whose payload another tab commits after this tab loaded', async () => {
    const path = 'workflows/recovered-late.json'
    writeV3Index({ [hashPath(path)]: path }, 1000)
    const { data, backend } = createMemoryBackend()
    vi.mocked(backend.loadAll).mockImplementationOnce(async () => {
      const snapshot = new Map(data)
      data.set(payloadId(path), { data: '{"recovered":1}', updatedAt: 1000 })
      return snapshot
    })

    await hydrateWith(backend)
    expect(localStorage.getItem(V3_INDEX_KEY)).toContain(path)

    await hydrateWith(backend)
    expect(useWorkflowDraftStoreV2().getDraft(path)?.data).toBe(
      '{"recovered":1}'
    )
  })

  it('keeps an old index entry whose payload is in neither the mirror nor IndexedDB', async () => {
    const path = 'workflows/gone.json'
    writeV3Index({ [hashPath(path)]: path }, 1000)

    await hydrateWith(createMemoryBackend().backend)

    expect(localStorage.getItem(V3_INDEX_KEY)).toContain(path)
  })

  it('keeps an unsettled put when another writer settles the same timestamp', async () => {
    const path = 'workflows/same-ms.json'
    const id = payloadId(path)
    writeV3Index({ [hashPath(path)]: path })
    const { backend } = createMemoryBackend()
    await hydrateWith(backend)
    const otherTab = openOtherTab()
    const updatedAt = Date.now()
    otherTab.postMessage({
      type: 'put',
      id,
      payload: { data: '{"c":1}', updatedAt },
      writer: 'tab-c'
    })
    otherTab.postMessage({
      type: 'put',
      id,
      payload: { data: '{"b":1}', updatedAt },
      writer: 'tab-b'
    })
    otherTab.postMessage({ type: 'settled', id, updatedAt, writer: 'tab-c' })
    otherTab.postMessage({
      type: 'put',
      id: payloadId('workflows/marker.json'),
      payload: { data: '{}', updatedAt: 1 },
      durable: true
    })
    await vi.waitFor(() =>
      expect(
        readMirroredPayload(payloadId('workflows/marker.json'))
      ).not.toBeNull()
    )

    expect(secureUnconfirmedPayloads()).toBe(true)
    useWorkflowDraftStoreV2().reset()
    await hydrateWith(backend)

    expect(useWorkflowDraftStoreV2().getDraft(path)?.data).toBe('{"b":1}')
  })

  it("keeps another tab's same-timestamp put when this tab's own write commits", async () => {
    const path = 'workflows/same-ms-local.json'
    const id = payloadId(path)
    writeV3Index({ [hashPath(path)]: path })
    const { backend, holdNextWrite } = createMemoryBackend()
    await hydrateWith(backend)
    const write = holdNextWrite()
    const updatedAt = Date.now()
    writeMirroredPayload(id, { data: '{"a":1}', updatedAt })
    await vi.waitFor(() => expect(write.started()).toBe(true))
    openOtherTab().postMessage({
      type: 'put',
      id,
      payload: { data: '{"b":1}', updatedAt },
      writer: 'tab-b'
    })
    await vi.waitFor(() =>
      expect(readMirroredPayload(id)?.data).toBe('{"b":1}')
    )

    write.release()
    await vi.waitFor(() =>
      expect(readMirroredPayload(id)?.data).toBe('{"a":1}')
    )

    expect(secureUnconfirmedPayloads()).toBe(true)
    useWorkflowDraftStoreV2().reset()
    await hydrateWith(backend)

    expect(useWorkflowDraftStoreV2().getDraft(path)?.data).toBe('{"b":1}')
  })

  it('keeps drafts newer than a clear another tab sends', async () => {
    const before = 'workflows/before-clear.json'
    const after = 'workflows/after-clear.json'
    const { data, backend } = createMemoryBackend()
    await hydrateWith(backend)
    const store = useWorkflowDraftStoreV2()
    const meta = { name: 'c', isTemporary: true }
    store.saveDraft(before, '{"before":1}', meta)
    store.saveDraft(after, '{"after":1}', meta, {
      minUpdatedAt: Date.now() + 60_000
    })
    await flushPromises()

    data.clear()
    openOtherTab().postMessage({ type: 'clear', at: Date.now() + 1000 })
    await vi.waitFor(() =>
      expect(readMirroredPayload(payloadId(before))).toBeNull()
    )
    await flushPromises()

    expect(readMirroredPayload(payloadId(after))?.data).toBe('{"after":1}')
    expect(data.get(payloadId(after))?.data).toBe('{"after":1}')
  })

  it('rolls the payload back when the index write for a save fails', async () => {
    const path = 'workflows/rollback.json'
    const { data, backend } = createMemoryBackend()
    await hydrateWith(backend)
    const store = useWorkflowDraftStoreV2()
    const meta = { name: 'r', isTemporary: true }
    store.saveDraft(path, '{"v":1}', meta)
    await flushPromises()
    const realSetItem = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation(
      (key: string, value: string) => {
        if (key === V3_INDEX_KEY)
          throw new DOMException('Quota exceeded', 'QuotaExceededError')
        realSetItem(key, value)
      }
    )

    expect(
      store.saveDraft(path, '{"v":2}', meta, {
        minUpdatedAt: Date.now() + 1000
      })
    ).toBe(false)
    await flushPromises()
    await flushPromises()

    expect(readMirroredPayload(payloadId(path))?.data).toBe('{"v":1}')
    expect(data.get(payloadId(path))?.data).toBe('{"v":1}')
  })

  it('serves the newest rescue copy when replaying it into IndexedDB fails', async () => {
    const path = 'workflows/rescued.json'
    writeV3Index({ [hashPath(path)]: path }, 1000)
    const { backend, failNextWrite } = createMemoryBackend({
      seed: [[payloadId(path), { data: '{"old":1}', updatedAt: 1000 }]]
    })
    localStorage.setItem(
      `${StorageKeys.prefixes.draftPayloadRescue}othertab|${payloadId(path)}`,
      JSON.stringify({ data: '{"new":2}', updatedAt: 2000 })
    )
    failNextWrite()

    await hydrateWith(backend)

    expect(useWorkflowDraftStoreV2().getDraft(path)?.data).toBe('{"new":2}')
    expect(rescueKeysFor(payloadId(path))).toHaveLength(1)
  })

  it('does not evict drafts while payloads live in IndexedDB', async () => {
    await hydrateWith(createMemoryBackend().backend)
    const store = useWorkflowDraftStoreV2()
    store.saveDraft('workflows/closed.json', '{"saved":true}', {
      name: 'closed',
      isTemporary: false
    })
    const big = 'x'.repeat(DRAFT_PAYLOAD_BUDGET_BYTES / 2 - 200)

    const saved = store.saveDraft(
      'workflows/big.json',
      big,
      { name: 'big', isTemporary: true },
      {
        evictionPolicy: {
          matchesSaved: () => true,
          isOpen: () => false
        }
      }
    )

    expect(saved).toBe(false)
    expect(store.getDraft('workflows/closed.json')?.data).toBe('{"saved":true}')
  })

  it('discards broadcasts buffered before a clear during hydration', async () => {
    const { backend } = createMemoryBackend()
    let releaseLoad = () => {}
    vi.mocked(backend.loadAll).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseLoad = () => resolve(new Map())
        })
    )
    resetDraftPayloadStoreForTests({ next: 'pending' })
    const hydrated = hydrateDraftPayloads({ open: async () => backend })
    await vi.waitFor(() => expect(backend.loadAll).toHaveBeenCalled())
    const received = nextBroadcast()
    openOtherTab().postMessage({
      type: 'put',
      id: payloadId('workflows/private.json'),
      payload: { data: '{"private":1}', updatedAt: Date.now() + 60_000 }
    })
    await received
    await flushPromises()

    void clearMirroredPayloads()
    releaseLoad()
    await hydrated

    expect(readMirroredPayload(payloadId('workflows/private.json'))).toBeNull()
  })

  it('replays a delete buffered during hydration only against older content', async () => {
    const kept = 'workflows/recreated-before-snapshot.json'
    const dropped = 'workflows/deleted-after-snapshot.json'
    writeV3Index({ [hashPath(kept)]: kept, [hashPath(dropped)]: dropped }, 1)
    const { backend } = createMemoryBackend({
      seed: [
        [payloadId(kept), { data: '{"recreated":3}', updatedAt: 3000 }],
        [payloadId(dropped), { data: '{"doomed":1}', updatedAt: 1000 }]
      ]
    })
    let releaseLoad = () => {}
    const loadAll = backend.loadAll
    vi.mocked(backend.loadAll).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseLoad = () => resolve(loadAll())
        })
    )
    resetDraftPayloadStoreForTests({ next: 'pending' })
    const hydrated = hydrateDraftPayloads({ open: async () => backend })
    await vi.waitFor(() => expect(backend.loadAll).toHaveBeenCalled())
    const otherTab = openOtherTab()
    const received = nextBroadcast(2)
    otherTab.postMessage({
      type: 'delete',
      id: payloadId(kept),
      updatedAt: 1000
    })
    otherTab.postMessage({
      type: 'delete',
      id: payloadId(dropped),
      updatedAt: 1000
    })
    await received
    await flushPromises()
    releaseLoad()
    await hydrated
    const store = useWorkflowDraftStoreV2()

    expect(store.getDraft(kept)?.data).toBe('{"recreated":3}')
    expect(store.getDraft(dropped)).toBeNull()
  })

  it('keeps legacy drafts readable when a later migration put fails', async () => {
    writeV3Index({}, 1)
    seedLegacyDraft({
      path: 'workflows/legacy.json',
      data: '{"legacy":1}',
      updatedAt: 1000
    })
    const { backend, failNextWrite } = createMemoryBackend()
    failNextWrite()

    await hydrateWith(backend)

    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('indexedDB')
    expect(
      useWorkflowDraftStoreV2().getDraft('workflows/legacy.json')?.data
    ).toBe('{"legacy":1}')
    expect(legacyDraftKeys()).toHaveLength(2)
  })

  it.for([
    {
      revision: 'the discarded legacy revision',
      data: '{"legacy":1}',
      updatedAt: 1000,
      expected: null
    },
    {
      revision: "another tab's newer legacy revision",
      data: '{"legacy":2}',
      updatedAt: 2000,
      expected: '{"legacy":2}'
    }
  ])(
    'preserves $revision correctly after discarding a failed migration and reloading',
    async ({ data, updatedAt, expected }) => {
      const path = 'workflows/legacy.json'
      writeV3Index({}, 1)
      seedLegacyDraft({ path, data: '{"legacy":1}', updatedAt: 1000 })
      const { backend, failNextWrite } = createMemoryBackend()
      failNextWrite()
      await hydrateWith(backend)
      const store = useWorkflowDraftStoreV2()
      expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('indexedDB')
      expect(store.getDraft(path)?.data).toBe('{"legacy":1}')

      localStorage.setItem(
        `${V2_PAYLOAD_PREFIX}${hashPath(path)}`,
        JSON.stringify({ data, updatedAt })
      )
      store.removeDraft(path)
      await vi.waitFor(() => expect(backend.update).toHaveResolvedTimes(1))
      store.reset()
      await hydrateWith(backend)

      expect(useWorkflowDraftStoreV2().getDraft(path)?.data ?? null).toBe(
        expected
      )
    }
  )

  it.for([
    { revision: 'the discarded revision absent', cutoff: 1000, expected: null },
    {
      revision: 'a newer revision recoverable',
      cutoff: 999,
      expected: '{"legacy":1}'
    }
  ])(
    'keeps $revision after a remote delete and reload',
    async ({ cutoff, expected }) => {
      const path = 'workflows/legacy.json'
      writeV3Index({}, 1)
      seedLegacyDraft({ path, data: '{"legacy":1}', updatedAt: 1000 })
      const { backend, failNextWrite } = createMemoryBackend()
      failNextWrite()
      await hydrateWith(backend)
      const store = useWorkflowDraftStoreV2()
      expect(store.getDraft(path)?.data).toBe('{"legacy":1}')

      const received = nextBroadcast()
      openOtherTab().postMessage({
        type: 'delete',
        id: payloadId(path),
        updatedAt: cutoff
      })
      await received
      await flushPromises()
      store.reset()
      await hydrateWith(backend)

      expect(useWorkflowDraftStoreV2().getDraft(path)?.data ?? null).toBe(
        expected
      )
    }
  )

  it('falls back to localStorage when the first migration put fails', async () => {
    seedLegacyDraft({
      path: 'workflows/first.json',
      data: '{"first":1}',
      updatedAt: 1000
    })
    seedLegacyDraft({
      path: 'workflows/second.json',
      data: '{"second":2}',
      updatedAt: 2000
    })
    const { backend, passNextWrite, failNextWrite } = createMemoryBackend()
    passNextWrite()
    failNextWrite()

    await hydrateWith(backend)
    const store = useWorkflowDraftStoreV2()

    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('localStorage')
    expect(store.getDraft('workflows/first.json')?.data).toBe('{"first":1}')
    expect(store.getDraft('workflows/second.json')?.data).toBe('{"second":2}')
    expect(legacyDraftKeys()).toHaveLength(3)
  })

  it('never sends or stores a save whose index write failed', async () => {
    const path = 'workflows/refused.json'
    const { data, backend, failNextWrite } = createMemoryBackend()
    await hydrateWith(backend)
    const store = useWorkflowDraftStoreV2()
    const meta = { name: 'f', isTemporary: true }
    store.saveDraft(path, '{"v":1}', meta)
    await flushPromises()
    const sent: unknown[] = []
    const probe = openOtherTab()
    probe.onmessage = (event: MessageEvent) => sent.push(event.data)
    const realSetItem = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation(
      (key: string, value: string) => {
        if (key === V3_INDEX_KEY)
          throw new DOMException('Quota exceeded', 'QuotaExceededError')
        realSetItem(key, value)
      }
    )
    failNextWrite()

    expect(
      store.saveDraft(path, '{"v":2}', meta, {
        minUpdatedAt: Date.now() + 1000
      })
    ).toBe(false)
    await flushPromises()
    await flushPromises()

    expect(reportErrorMock).toHaveBeenCalledWith(
      expect.any(DOMException),
      expect.objectContaining({
        errorType: 'workflow_draft_indexeddb_write_failed'
      })
    )
    expect(data.get(payloadId(path))?.data).toBe('{"v":1}')
    expect(
      rescueKeysFor(payloadId(path)).map((key) => localStorage.getItem(key))
    ).toContainEqual(expect.stringContaining('{\\"v\\":1}'))
    expect(JSON.stringify(sent)).not.toContain('v\\":2')
    expect(
      rescueKeysFor(payloadId(path)).map((key) => localStorage.getItem(key))
    ).not.toContainEqual(expect.stringContaining('{\\"v\\":2}'))
  })

  it('undoes a failed first migration when an older tab rewrote the legacy draft', async () => {
    const first = 'workflows/first.json'
    seedLegacyDraft({ path: first, data: '{"first":1}', updatedAt: 1000 })
    seedLegacyDraft({
      path: 'workflows/second.json',
      data: '{"second":2}',
      updatedAt: 2000
    })
    const { data, backend, holdNextWrite, failNextWrite } =
      createMemoryBackend()
    const write = holdNextWrite()
    failNextWrite()
    resetDraftPayloadStoreForTests({ next: 'pending' })
    const hydrated = hydrateDraftPayloads({ open: async () => backend })
    await vi.waitFor(() => expect(write.started()).toBe(true))

    const legacyIndex = JSON.parse(
      localStorage.getItem(V2_INDEX_KEY) ?? '{}'
    ) as DraftIndexV2
    localStorage.setItem(
      V2_INDEX_KEY,
      JSON.stringify({ ...legacyIndex, updatedAt: 3000 })
    )
    localStorage.setItem(
      `${V2_PAYLOAD_PREFIX}${hashPath(first)}`,
      JSON.stringify({ data: '{"first":3}', updatedAt: 3000 })
    )
    write.release()
    await hydrated
    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('localStorage')
    expect(localStorage.getItem(V3_INDEX_KEY)).toBeNull()
    expect(data.has(payloadId(first))).toBe(false)

    useWorkflowDraftStoreV2().removeDraft(first)
    useWorkflowDraftStoreV2().reset()
    await hydrateWith(createMemoryBackend({ seed: [...data] }).backend)

    expect(useWorkflowDraftStoreV2().getDraft(first)).toBeNull()
  })

  it('does not undo a migrated draft another tab adopted', async () => {
    seedLegacyDraft({
      path: 'workflows/a.json',
      data: '{"a":1}',
      updatedAt: 1000
    })
    seedLegacyDraft({
      path: 'workflows/b.json',
      data: '{"b":2}',
      updatedAt: 2000
    })
    const { data, backend, holdNextWrite, failNextWrite } =
      createMemoryBackend()
    const write = holdNextWrite()
    failNextWrite()
    resetDraftPayloadStoreForTests({ next: 'pending' })
    const hydrated = hydrateDraftPayloads({ open: async () => backend })
    await vi.waitFor(() => expect(write.started()).toBe(true))

    const adoptedIndex = localStorage.getItem(V3_INDEX_KEY)
    data.set(payloadId('workflows/a.json'), {
      data: '{"a":1}',
      updatedAt: 1000
    })
    data.set(payloadId('workflows/b.json'), {
      data: '{"b":2}',
      updatedAt: 2000
    })
    for (const key of legacyDraftKeys()) localStorage.removeItem(key)
    write.release()
    await hydrated

    expect(localStorage.getItem(V3_INDEX_KEY)).toBe(adoptedIndex)
    expect(data.get(payloadId('workflows/a.json'))?.data).toBe('{"a":1}')
    expect(data.get(payloadId('workflows/b.json'))?.data).toBe('{"b":2}')
  })

  it('recovers both drafts when a failed migration overlaps another tab starting up', async () => {
    const first = 'workflows/first.json'
    const second = 'workflows/second.json'
    seedLegacyDraft({ path: first, data: '{"first":1}', updatedAt: 1000 })
    seedLegacyDraft({ path: second, data: '{"second":2}', updatedAt: 2000 })
    const initial = createMemoryBackend()
    initial.passNextWrite()
    const failingWrite = initial.holdNextWrite()
    resetDraftPayloadStoreForTests({ next: 'pending' })
    const firstHydration = hydrateDraftPayloads({
      open: async () => initial.backend
    })
    await vi.waitFor(() => expect(failingWrite.started()).toBe(true))

    vi.resetModules()
    const otherTab =
      await import('@/platform/workflow/persistence/base/draftPayloadStore')
    onTestFinished(() => otherTab.resetDraftPayloadStoreForTests())
    otherTab.resetDraftPayloadStoreForTests({ next: 'pending' })
    const overlapping = createMemoryBackend({ data: initial.data })
    overlapping.passNextWrite()
    const secondWrite = overlapping.holdNextWrite()
    const secondHydration = otherTab.hydrateDraftPayloads({
      open: async () => overlapping.backend
    })
    onTestFinished(async () => {
      failingWrite.release()
      secondWrite.release()
      await Promise.all([firstHydration, secondHydration])
    })
    await vi.waitFor(() =>
      expect(overlapping.backend.loadAll).toHaveBeenCalled()
    )
    await flushPromises()

    failingWrite.fail(new DOMException('Quota exceeded', 'QuotaExceededError'))
    await firstHydration
    secondWrite.release()
    await secondHydration
    useWorkflowDraftStoreV2().reset()
    await hydrateWith(createMemoryBackend({ data: initial.data }).backend)

    const store = useWorkflowDraftStoreV2()
    expect(store.getDraft(first)?.data).toBe('{"first":1}')
    expect(store.getDraft(second)?.data).toBe('{"second":2}')
  })

  it('does not bring back a draft deleted after the first migration failed', async () => {
    seedLegacyDraft({
      path: 'workflows/first.json',
      data: '{"first":1}',
      updatedAt: 1000
    })
    seedLegacyDraft({
      path: 'workflows/second.json',
      data: '{"second":2}',
      updatedAt: 2000
    })
    const { data, backend, passNextWrite, failNextWrite } =
      createMemoryBackend()
    passNextWrite()
    failNextWrite()
    await hydrateWith(backend)
    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('localStorage')

    useWorkflowDraftStoreV2().removeDraft('workflows/first.json')
    useWorkflowDraftStoreV2().reset()
    await hydrateWith(createMemoryBackend({ seed: [...data] }).backend)
    const store = useWorkflowDraftStoreV2()

    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('indexedDB')
    expect(store.getDraft('workflows/first.json')).toBeNull()
    expect(store.getDraft('workflows/second.json')?.data).toBe('{"second":2}')
  })

  it('keeps the first migration in localStorage when Web Locks are unavailable', async () => {
    installLocks(undefined)
    seedLegacyDraft({
      path: 'workflows/a.json',
      data: '{"a":1}',
      updatedAt: 1000
    })
    const { data, backend } = createMemoryBackend()

    await hydrateWith(backend)

    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('localStorage')
    expect(data.size).toBe(0)
    expect(localStorage.getItem(V3_INDEX_KEY)).toBeNull()
    expect(legacyDraftKeys()).toHaveLength(2)
    expect(useWorkflowDraftStoreV2().getDraft('workflows/a.json')?.data).toBe(
      '{"a":1}'
    )
  })

  it.for([1000, 2000])(
    "keeps another tab's changed rescue copy at %i while replaying its older one",
    async (updatedAt) => {
      const path = 'workflows/r.json'
      const id = payloadId(path)
      writeV3Index({ [hashPath(path)]: path }, 1000)
      vi.resetModules()
      const otherTab =
        await import('@/platform/workflow/persistence/base/draftPayloadStore')
      otherTab.writeMirroredPayload(id, { data: '{"r":1}', updatedAt: 1000 })
      otherTab.secureUnconfirmedPayloads()
      const [olderCopy] = rescueKeysFor(id)
      const { backend, holdNextWrite } = createMemoryBackend()
      const replay = holdNextWrite()
      resetDraftPayloadStoreForTests({ next: 'pending' })
      const hydrated = hydrateDraftPayloads({ open: async () => backend })
      await vi.waitFor(() => expect(replay.started()).toBe(true))

      let raced = false
      const realGetItem = localStorage.getItem.bind(localStorage)
      vi.spyOn(localStorage, 'getItem').mockImplementation((key: string) => {
        const value = realGetItem(key)
        if (key === olderCopy && !raced) {
          raced = true
          otherTab.writeMirroredPayload(id, { data: '{"r":2}', updatedAt })
          otherTab.secureUnconfirmedPayloads()
        }
        return value
      })
      replay.release()
      await hydrated

      expect(raced).toBe(true)
      useWorkflowDraftStoreV2().reset()
      await hydrateWith(backend)

      expect(useWorkflowDraftStoreV2().getDraft(path)?.data).toBe('{"r":2}')
    }
  )

  it('recovers the latest equal-time edit after retiring its previous rescue fails', async () => {
    const path = 'workflows/interrupted-rescue.json'
    const id = payloadId(path)
    writeV3Index({ [hashPath(path)]: path }, 1000)
    writeMirroredPayload(id, { data: '{"revision":1}', updatedAt: 1000 })
    expect(secureUnconfirmedPayloads()).toBe(true)
    const removal = vi
      .spyOn(safeLocalStorage, 'removeItem')
      .mockImplementation(() => {})

    writeMirroredPayload(id, { data: '{"revision":2}', updatedAt: 1000 })
    expect(secureUnconfirmedPayloads()).toBe(true)
    removal.mockRestore()
    await hydrateWith(createMemoryBackend().backend)

    expect(useWorkflowDraftStoreV2().getDraft(path)?.data).toBe(
      '{"revision":2}'
    )
  })

  it('recovers the accepted remote edit when an equal-time own write remains pending', async () => {
    const path = 'workflows/accepted-remote.json'
    const id = payloadId(path)
    writeV3Index({ [hashPath(path)]: path }, 1000)
    const { backend, holdNextWrite } = createMemoryBackend()
    await hydrateWith(backend)
    const pending = holdNextWrite()
    writeMirroredPayload(id, { data: '{"revision":1}', updatedAt: 1000 })
    await vi.waitFor(() => expect(pending.started()).toBe(true))
    const received = nextBroadcast()
    openOtherTab().postMessage({
      type: 'put',
      id,
      payload: { data: '{"revision":2}', updatedAt: 1000 },
      writer: 'peer'
    })
    await received

    expect(readMirroredPayload(id)?.data).toBe('{"revision":2}')
    expect(secureUnconfirmedPayloads()).toBe(true)
    await hydrateWith(createMemoryBackend().backend)
    pending.release()

    expect(useWorkflowDraftStoreV2().getDraft(path)?.data).toBe(
      '{"revision":2}'
    )
  })

  it.for(['sessionStorage', 'memory'] as const)(
    'keeps the unload obligation when a rescue copy only reaches %s',
    async (fallback) => {
      const { backend, holdNextWrite } = createMemoryBackend()
      await hydrateWith(backend)
      const write = holdNextWrite()
      useWorkflowDraftStoreV2().saveDraft('workflows/m.json', '{"m":1}', {
        name: 'm',
        isTemporary: true
      })
      await vi.waitFor(() => expect(write.started()).toBe(true))

      vi.spyOn(safeLocalStorage, 'backend', 'get').mockReturnValue(fallback)
      write.fail(new DOMException('Quota exceeded', 'QuotaExceededError'))
      await flushPromises()

      expect(secureUnconfirmedPayloads()).toBe(false)
    }
  )
})
