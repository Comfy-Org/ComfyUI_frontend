import { assert, describe, expect, it, vi } from 'vitest'

import { reportError } from '@comfyorg/telemetry/reportError'

import { createIndexedDbDraftHarness } from './__tests__/workflowDraftIndexedDb'

import type { DraftPayloadStorage } from '@/platform/workflow/persistence/base/draftPayloadStore'
import { draftPayloadStorage } from '@/platform/workflow/persistence/base/draftPayloadStore'
import { isDraftIndexV2 } from '@/platform/workflow/persistence/base/draftTypes'
import { hashPath } from '@/platform/workflow/persistence/base/hashUtil'
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'
import { useWorkflowDraftStoreV2 } from './workflowDraftStoreV2'

const {
  installLocks,
  V2_INDEX_KEY,
  V3_INDEX_KEY,
  V2_PAYLOAD_PREFIX,
  payloadId,
  createMemoryBackend,
  hydrateWith,
  seedLegacyDraft,
} = createIndexedDbDraftHarness(localStorage)

vi.mock(import('@/scripts/api'))
vi.mock(import('@/scripts/app'))
vi.mock(import('@comfyorg/telemetry/reportError'))

const OTHER = 'other'
const BIG = 'x'.repeat(4000)

function quota(): DOMException {
  return new DOMException('The quota has been exceeded.', 'QuotaExceededError')
}

function usedChars(except?: string): number {
  let total = 0
  for (const key of Object.keys(localStorage)) {
    if (key === except) continue
    total += key.length + (localStorage.getItem(key)?.length ?? 0)
  }
  return total
}

interface FullStorage {
  refuse: (key: string) => boolean
}

function capLocalStorageAtCurrentUsage(spare = 50): FullStorage {
  const budget = usedChars() + spare
  const options: FullStorage = { refuse: () => false }
  const realSetItem = localStorage.setItem.bind(localStorage)
  vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
    if (options.refuse(key)) throw quota()
    if (usedChars(key) + key.length + value.length > budget) throw quota()
    realSetItem(key, value)
  })
  return options
}

function seedOtherWorkspaceDraft(path: string, data: string): void {
  const draftKey = hashPath(path)
  const meta = { path, name: path, isTemporary: true, updatedAt: 1000 }
  localStorage.setItem(
    StorageKeys.draftIndex(OTHER),
    JSON.stringify({
      v: 2,
      updatedAt: 1000,
      order: [draftKey],
      entries: { [draftKey]: meta },
    }),
  )
  localStorage.setItem(
    `${StorageKeys.prefixes.draftPayload}${OTHER}:${draftKey}`,
    JSON.stringify({ data, updatedAt: 1000 }),
  )
}

function legacySnapshot(): Record<string, string | null> {
  return Object.fromEntries(
    Object.keys(localStorage)
      .filter(
        (key) =>
          key.startsWith(StorageKeys.prefixes.draftPayload) ||
          key.startsWith(StorageKeys.prefixes.draftIndex),
      )
      .map((key) => [key, localStorage.getItem(key)]),
  )
}

function v3IndexKeys(): string[] {
  return Object.keys(localStorage).filter((key) =>
    key.startsWith(StorageKeys.prefixes.draftIndexV3),
  )
}

function reportedErrorTypes(): string[] {
  return vi
    .mocked(reportError)
    .mock.calls.map(([, options]) => options.errorType)
}

describe('IndexedDB draft migration with a full localStorage', () => {
  it('moves drafts to IndexedDB when the new index only fits after the move', async () => {
    seedLegacyDraft({ path: 'workflows/a.json', data: BIG, updatedAt: 1000 })
    seedLegacyDraft({ path: 'workflows/b.json', data: BIG, updatedAt: 2000 })
    capLocalStorageAtCurrentUsage()
    const { data, backend } = createMemoryBackend()

    await hydrateWith(backend)

    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('indexedDB')
    expect(data.get(payloadId('workflows/a.json'))?.data).toBe(BIG)
    expect(data.get(payloadId('workflows/b.json'))?.data).toBe(BIG)
    expect(Object.keys(legacySnapshot())).toEqual([])
    expect(localStorage.getItem(V3_INDEX_KEY)).not.toBeNull()
    const store = useWorkflowDraftStoreV2()
    expect(store.getDraft('workflows/a.json')?.data).toBe(BIG)
    expect(store.getDraft('workflows/b.json')?.data).toBe(BIG)
    expect(reportedErrorTypes()).toEqual([])
  })

  it('never frees a legacy draft while IndexedDB writes are pending', async () => {
    seedLegacyDraft({ path: 'workflows/a.json', data: 'a', updatedAt: 1000 })
    seedOtherWorkspaceDraft('workflows/o.json', 'o')
    const before = legacySnapshot()
    capLocalStorageAtCurrentUsage(0)
    const { data, backend } = createMemoryBackend()
    const update = backend.update.getMockImplementation()!
    const seen: Record<string, string | null>[] = []
    backend.update.mockImplementation(async (...args) => {
      seen.push(legacySnapshot())
      const result = await update(...args)
      seen.push(legacySnapshot())
      return result
    })

    await hydrateWith(backend)

    expect(seen.length).toBeGreaterThan(0)
    for (const snapshot of seen) expect(snapshot).toEqual(before)
    expect(legacySnapshot()).toEqual(before)
    expect(v3IndexKeys()).toEqual([])
    expect(data.size).toBe(0)
    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('localStorage')
  })

  it('frees nothing another tab could cache until every copy is durable', async () => {
    seedLegacyDraft({ path: 'workflows/a.json', data: BIG, updatedAt: 1000 })
    seedLegacyDraft({ path: 'workflows/b.json', data: 'b', updatedAt: 2000 })
    seedOtherWorkspaceDraft('workflows/o.json', BIG)
    const before = legacySnapshot()
    capLocalStorageAtCurrentUsage()
    const { data, backend } = createMemoryBackend()
    const update = backend.update.getMockImplementation()!
    const seenByOlderTab: Record<string, string | null>[] = []
    backend.update.mockImplementation(async (...args) => {
      seenByOlderTab.push(legacySnapshot())
      return update(...args)
    })

    await hydrateWith(backend)

    expect(seenByOlderTab.length).toBeGreaterThan(0)
    for (const snapshot of seenByOlderTab) expect(snapshot).toEqual(before)
    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('indexedDB')
    expect(data.get(payloadId('workflows/a.json'))?.data).toBe(BIG)
    expect(data.get(payloadId('workflows/b.json'))?.data).toBe('b')
    expect(Object.keys(legacySnapshot())).toEqual([])
  })

  it('rolls back without making room when another workspace fails to move', async () => {
    seedLegacyDraft({ path: 'workflows/a.json', data: BIG, updatedAt: 1000 })
    seedOtherWorkspaceDraft('workflows/o.json', 'o')
    const before = legacySnapshot()
    const full = capLocalStorageAtCurrentUsage(1000)
    full.refuse = (key) => key === V3_INDEX_KEY
    const { data, backend, failNextWrite } = createMemoryBackend()
    failNextWrite()

    await hydrateWith(backend)

    expect(backend.update).not.toHaveBeenCalledWith(
      payloadId('workflows/a.json'),
      expect.any(Function),
      null,
    )
    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('localStorage')
    expect(v3IndexKeys()).toEqual([])
    expect(data.size).toBe(0)
    expect(legacySnapshot()).toEqual(before)
    expect(useWorkflowDraftStoreV2().getDraft('workflows/a.json')?.data).toBe(
      BIG,
    )
  })

  it('keeps a freed draft listed when localStorage refuses to take it back', async () => {
    seedLegacyDraft({ path: 'workflows/a.json', data: BIG, updatedAt: 1000 })
    seedOtherWorkspaceDraft('workflows/o.json', BIG)
    const freedKey = `${V2_PAYLOAD_PREFIX}${hashPath('workflows/a.json')}`
    const otherIndexKey = StorageKeys.draftIndexV3(OTHER)
    const full = capLocalStorageAtCurrentUsage()
    let freed = false
    full.refuse = (key) => key === otherIndexKey || (freed && key === freedKey)
    const { data, backend, passNextWrite, failNextWrite } =
      createMemoryBackend()
    passNextWrite()
    failNextWrite()
    const removeItem = localStorage.removeItem.bind(localStorage)
    vi.spyOn(localStorage, 'removeItem').mockImplementation((key) => {
      if (key === freedKey) freed = true
      removeItem(key)
    })

    await hydrateWith(backend)

    expect(freed).toBe(true)
    expect(reportedErrorTypes()).toContain(
      'workflow_draft_localstorage_write_failed',
    )
    expect(localStorage.getItem(freedKey)).toBeNull()
    expect(localStorage.getItem(V3_INDEX_KEY)).not.toBeNull()
    vi.restoreAllMocks()
    await hydrateWith(createMemoryBackend({ seed: [...data] }).backend)
    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('indexedDB')
    const store = useWorkflowDraftStoreV2()
    expect(store.getDraft('workflows/a.json')?.data).toBe(BIG)
    expect(store.getDraft('workflows/o.json')).toBeNull()
  })

  it('keeps an older tab edit made during the copy and drops the staged copies', async () => {
    seedLegacyDraft({ path: 'workflows/a.json', data: BIG, updatedAt: 1000 })
    seedLegacyDraft({ path: 'workflows/b.json', data: 'b', updatedAt: 2000 })
    const keyB = `${V2_PAYLOAD_PREFIX}${hashPath('workflows/b.json')}`
    capLocalStorageAtCurrentUsage()
    const { data, backend, holdNextWrite } = createMemoryBackend()
    const copy = holdNextWrite()
    const hydrated = hydrateWith(backend)
    await vi.waitFor(() => expect(copy.started()).toBe(true))
    const writeAsOlderTab = vi
      .mocked(localStorage.setItem)
      .getMockImplementation()!
    const legacy: unknown = JSON.parse(localStorage.getItem(V2_INDEX_KEY)!)
    assert(isDraftIndexV2(legacy))
    const entryB = legacy.entries[hashPath('workflows/b.json')]
    writeAsOlderTab(
      V2_INDEX_KEY,
      JSON.stringify({
        ...legacy,
        updatedAt: 3000,
        entries: {
          ...legacy.entries,
          [hashPath('workflows/b.json')]: { ...entryB, updatedAt: 3000 },
        },
      }),
    )
    writeAsOlderTab(keyB, JSON.stringify({ data: 'edited', updatedAt: 3000 }))
    copy.release()
    await hydrated

    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('localStorage')
    expect(v3IndexKeys()).toEqual([])
    expect(data.size).toBe(0)
    vi.restoreAllMocks()
    await hydrateWith(createMemoryBackend({ seed: [...data] }).backend)
    const store = useWorkflowDraftStoreV2()
    expect(store.getDraft('workflows/a.json')?.data).toBe(BIG)
    expect(store.getDraft('workflows/b.json')?.data).toBe('edited')
  })

  it('keeps a draft deleted after a refused make-room deleted across reload', async () => {
    seedLegacyDraft({ path: 'workflows/a.json', data: 'a', updatedAt: 1000 })
    seedLegacyDraft({ path: 'workflows/b.json', data: 'b', updatedAt: 2000 })
    seedOtherWorkspaceDraft('workflows/o.json', 'o')
    capLocalStorageAtCurrentUsage(0)
    const { data, backend, holdNextWrite } = createMemoryBackend()
    const copy = holdNextWrite()
    const hydrated = hydrateWith(backend)
    await vi.waitFor(() => expect(copy.started()).toBe(true))
    const cachedByOlderTab = localStorage.getItem(V2_INDEX_KEY)
    copy.release()
    await hydrated
    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('localStorage')
    expect(localStorage.getItem(V2_INDEX_KEY)).toBe(cachedByOlderTab)
    expect(useWorkflowDraftStoreV2().getDraft('workflows/b.json')?.data).toBe(
      'b',
    )

    useWorkflowDraftStoreV2().removeDraft('workflows/b.json')
    useWorkflowDraftStoreV2().reset()
    vi.restoreAllMocks()
    await hydrateWith(createMemoryBackend({ seed: [...data] }).backend)
    const store = useWorkflowDraftStoreV2()
    expect(store.getDraft('workflows/b.json')).toBeNull()
    expect(store.getDraft('workflows/a.json')?.data).toBe('a')
  })

  it('drops the copy of a draft an older tab deletes while it is copied', async () => {
    seedLegacyDraft({ path: 'workflows/a.json', data: BIG, updatedAt: 1000 })
    const key = `${V2_PAYLOAD_PREFIX}${hashPath('workflows/a.json')}`
    capLocalStorageAtCurrentUsage()
    const { data, backend, holdNextWrite } = createMemoryBackend()
    const copy = holdNextWrite()
    const hydrated = hydrateWith(backend)
    await vi.waitFor(() => expect(copy.started()).toBe(true))
    expect(localStorage.getItem(key)).not.toBeNull()
    vi.mocked(localStorage.setItem).getMockImplementation()!(
      V2_INDEX_KEY,
      JSON.stringify({ v: 2, updatedAt: 3000, order: [], entries: {} }),
    )
    localStorage.removeItem(key)
    copy.release()
    await hydrated

    expect(data.has(payloadId('workflows/a.json'))).toBe(false)
    expect(v3IndexKeys()).toEqual([])
    vi.restoreAllMocks()
    await hydrateWith(createMemoryBackend({ seed: [...data] }).backend)
    expect(useWorkflowDraftStoreV2().getDraft('workflows/a.json')).toBeNull()
  })

  it('never lets a staged copy shadow a colliding draft written while it was copied', async () => {
    const original = 'workflows/ewip.json'
    const replacement = 'workflows/4hbab.json'
    const draftKey = hashPath(original)
    expect(hashPath(replacement)).toBe(draftKey)
    seedLegacyDraft({ path: original, data: BIG, updatedAt: 5000 })
    seedOtherWorkspaceDraft('workflows/o.json', BIG)
    const key = `${V2_PAYLOAD_PREFIX}${draftKey}`
    capLocalStorageAtCurrentUsage()
    const { data, backend, holdNextWrite } = createMemoryBackend()
    const copy = holdNextWrite()
    const hydrated = hydrateWith(backend)
    await vi.waitFor(() => expect(copy.started()).toBe(true))
    const writeAsOlderTab = vi
      .mocked(localStorage.setItem)
      .getMockImplementation()!
    const meta = { path: replacement, name: replacement, isTemporary: true }
    writeAsOlderTab(
      V2_INDEX_KEY,
      JSON.stringify({
        v: 2,
        updatedAt: 3000,
        order: [draftKey],
        entries: { [draftKey]: { ...meta, updatedAt: 3000 } },
      }),
    )
    writeAsOlderTab(key, JSON.stringify({ data: 'r', updatedAt: 3000 }))
    copy.release()
    await hydrated

    expect(data.has(payloadId(original))).toBe(false)
    vi.restoreAllMocks()
    await hydrateWith(createMemoryBackend({ seed: [...data] }).backend)
    expect(useWorkflowDraftStoreV2().getDraft(replacement)?.data).toBe('r')
  })

  it('never lets a retained copy of a replaced draft shadow its colliding replacement', async () => {
    const original = 'workflows/ewip.json'
    const replacement = 'workflows/4hbab.json'
    const draftKey = hashPath(original)
    expect(hashPath(replacement)).toBe(draftKey)
    seedLegacyDraft({ path: original, data: BIG, updatedAt: 5000 })
    const key = `${V2_PAYLOAD_PREFIX}${draftKey}`
    localStorage.setItem(
      StorageKeys.draftIndexV3(OTHER),
      JSON.stringify({ v: 2, updatedAt: 1000, order: [], entries: {} }),
    )
    capLocalStorageAtCurrentUsage()
    const { data, backend, holdNextWrite } = createMemoryBackend()
    const write = holdNextWrite()
    const hydrated = hydrateWith(backend)
    await vi.waitFor(() => expect(write.started()).toBe(true))
    const writeAsOlderTab = vi
      .mocked(localStorage.setItem)
      .getMockImplementation()!
    const meta = { path: replacement, name: replacement, isTemporary: true }
    writeAsOlderTab(
      V2_INDEX_KEY,
      JSON.stringify({
        v: 2,
        updatedAt: 3000,
        order: [draftKey],
        entries: { [draftKey]: { ...meta, updatedAt: 3000 } },
      }),
    )
    writeAsOlderTab(key, JSON.stringify({ data: 'r', updatedAt: 3000 }))
    write.release()
    await hydrated

    vi.restoreAllMocks()
    await hydrateWith(createMemoryBackend({ seed: [...data] }).backend)
    expect(useWorkflowDraftStoreV2().getDraft(replacement)?.data).toBe('r')
  })

  it('never makes room without the migration lock', async () => {
    installLocks(undefined)
    localStorage.setItem(
      StorageKeys.draftIndexV3(OTHER),
      JSON.stringify({ v: 2, updatedAt: 1, order: [], entries: {} }),
    )
    seedLegacyDraft({ path: 'workflows/a.json', data: BIG, updatedAt: 1000 })
    const before = legacySnapshot()
    capLocalStorageAtCurrentUsage()

    await hydrateWith(createMemoryBackend().backend)

    expect(legacySnapshot()).toEqual(before)
    expect(localStorage.getItem(V3_INDEX_KEY)).toBeNull()
  })

  it('leaves no IndexedDB copy behind when a later migration cannot make room', async () => {
    localStorage.setItem(
      StorageKeys.draftIndexV3(OTHER),
      JSON.stringify({ v: 2, updatedAt: 1, order: [], entries: {} }),
    )
    seedLegacyDraft({ path: 'workflows/a.json', data: BIG, updatedAt: 1000 })
    const before = legacySnapshot()
    const full = capLocalStorageAtCurrentUsage()
    full.refuse = (key) => key === V3_INDEX_KEY
    const { data, backend } = createMemoryBackend()

    await hydrateWith(backend)

    expect(legacySnapshot()).toEqual(before)
    expect(localStorage.getItem(V3_INDEX_KEY)).toBeNull()
    expect(data.has(payloadId('workflows/a.json'))).toBe(false)
  })

  function seedUnrelatedV3Index(): void {
    localStorage.setItem(
      StorageKeys.draftIndexV3('unrelated'),
      JSON.stringify({ v: 2, updatedAt: 1, order: [], entries: {} }),
    )
  }

  function otherWorkspaceLegacy(): Record<string, string | null> {
    return Object.fromEntries(
      Object.entries(legacySnapshot()).filter(([key]) => key.includes(OTHER)),
    )
  }

  it('migrates a workspace that fits when another cannot and a v3 index exists', async () => {
    seedUnrelatedV3Index()
    seedLegacyDraft({ path: 'workflows/a.json', data: BIG, updatedAt: 1000 })
    seedOtherWorkspaceDraft('workflows/o.json', 'o')
    const otherIndexKey = StorageKeys.draftIndexV3(OTHER)
    const otherBefore = otherWorkspaceLegacy()
    const full = capLocalStorageAtCurrentUsage()
    full.refuse = (key) => key === otherIndexKey
    const { data, backend } = createMemoryBackend()

    await hydrateWith(backend)

    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('indexedDB')
    expect(localStorage.getItem(V3_INDEX_KEY)).not.toBeNull()
    expect(localStorage.getItem(otherIndexKey)).toBeNull()
    expect(data.get(payloadId('workflows/a.json'))?.data).toBe(BIG)
    expect(data.has(`${OTHER}:${hashPath('workflows/o.json')}`)).toBe(false)
    expect(legacySnapshot()).toEqual(otherBefore)
    expect(useWorkflowDraftStoreV2().getDraft('workflows/a.json')?.data).toBe(
      BIG,
    )

    await hydrateWith(createMemoryBackend({ seed: [...data] }).backend)
    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('indexedDB')
    expect(useWorkflowDraftStoreV2().getDraft('workflows/a.json')?.data).toBe(
      BIG,
    )
  })

  it('migrates a workspace that fits when another changes during the copy and a v3 index exists', async () => {
    seedUnrelatedV3Index()
    seedLegacyDraft({ path: 'workflows/a.json', data: BIG, updatedAt: 1000 })
    seedOtherWorkspaceDraft('workflows/o.json', 'o')
    const otherId = `${OTHER}:${hashPath('workflows/o.json')}`
    const otherKey = `${StorageKeys.prefixes.draftPayload}${otherId}`
    capLocalStorageAtCurrentUsage()
    const { data, backend } = createMemoryBackend()
    const update = backend.update.getMockImplementation()!
    const edit = JSON.stringify({ data: 'p', updatedAt: 1000 })
    backend.update.mockImplementation(async (id, ...rest) => {
      if (id === otherId)
        vi.mocked(localStorage.setItem).getMockImplementation()!(otherKey, edit)
      return update(id, ...rest)
    })

    await hydrateWith(backend)

    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('indexedDB')
    expect(localStorage.getItem(V3_INDEX_KEY)).not.toBeNull()
    expect(data.get(payloadId('workflows/a.json'))?.data).toBe(BIG)
    expect(localStorage.getItem(otherKey)).toBe(edit)
    expect(localStorage.getItem(StorageKeys.draftIndexV3(OTHER))).toBeNull()
    expect(data.has(otherId)).toBe(false)
    expect(useWorkflowDraftStoreV2().getDraft('workflows/a.json')?.data).toBe(
      BIG,
    )
  })

  it('keeps a later legacy edit with a lower timestamp across a quota retry', async () => {
    const path = 'workflows/o.json'
    const id = `${OTHER}:${hashPath(path)}`
    const key = `${StorageKeys.prefixes.draftPayload}${id}`
    seedOtherWorkspaceDraft(path, 'o')
    seedLegacyDraft({ path: 'workflows/a.json', data: BIG, updatedAt: 1000 })
    const full = capLocalStorageAtCurrentUsage()
    const { data, backend } = createMemoryBackend()
    const edit = { data: 'y', updatedAt: 1 }
    full.refuse = (candidate) => {
      if (candidate === V3_INDEX_KEY && localStorage.getItem(key)) {
        full.refuse = () => false
        localStorage.setItem(key, JSON.stringify(edit))
      }
      return false
    }

    await hydrateWith(backend)

    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('localStorage')
    expect(localStorage.getItem(key)).toBe(JSON.stringify(edit))
    expect(data.has(id)).toBe(false)
  })

  it('migrates a workspace that only fits after a later workspace makes room', async () => {
    seedOtherWorkspaceDraft('workflows/o.json', 'o')
    seedLegacyDraft({ path: 'workflows/a.json', data: BIG, updatedAt: 1000 })
    capLocalStorageAtCurrentUsage()
    const { data, backend } = createMemoryBackend()

    await hydrateWith(backend)

    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('indexedDB')
    expect(data.get(`${OTHER}:${hashPath('workflows/o.json')}`)?.data).toBe('o')
    expect(data.get(payloadId('workflows/a.json'))?.data).toBe(BIG)
    expect(Object.keys(legacySnapshot())).toEqual([])
  })

  it('never frees a draft whose slot holds a different IndexedDB record', async () => {
    seedLegacyDraft({ path: 'workflows/a.json', data: BIG, updatedAt: 5000 })
    const before = legacySnapshot()
    const foreign = { data: '{"foreign":true}', updatedAt: 1000 }
    capLocalStorageAtCurrentUsage()
    const { data, backend } = createMemoryBackend({
      seed: [[payloadId('workflows/a.json'), foreign]],
    })

    await hydrateWith(backend)

    expect(data.get(payloadId('workflows/a.json'))).toEqual(foreign)
    expect(legacySnapshot()).toEqual(before)
    expect(v3IndexKeys()).toEqual([])
    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('localStorage')
  })

  it('never frees a draft that an older tab rewrote while it was copied', async () => {
    seedLegacyDraft({ path: 'workflows/a.json', data: BIG, updatedAt: 1000 })
    const key = `${V2_PAYLOAD_PREFIX}${hashPath('workflows/a.json')}`
    capLocalStorageAtCurrentUsage()
    const { data, backend, holdNextWrite } = createMemoryBackend()
    const write = holdNextWrite()
    const hydrated = hydrateWith(backend)
    await vi.waitFor(() => expect(write.started()).toBe(true))
    const rewritten = JSON.stringify({ data: 'y'.repeat(4000), updatedAt: 1 })
    vi.mocked(localStorage.setItem).getMockImplementation()!(key, rewritten)
    write.release()
    await hydrated

    expect(localStorage.getItem(key)).toBe(rewritten)
    expect(localStorage.getItem(V2_INDEX_KEY)).not.toBeNull()
    expect(data.size).toBe(0)
  })

  function seedWorkspace(scope: string, path: string, data: string): void {
    const draftKey = hashPath(path)
    const meta = { path, name: path, isTemporary: true, updatedAt: 1000 }
    localStorage.setItem(
      StorageKeys.draftIndex(scope),
      JSON.stringify({
        v: 2,
        updatedAt: 1000,
        order: [draftKey],
        entries: { [draftKey]: meta },
      }),
    )
    localStorage.setItem(
      `${StorageKeys.prefixes.draftPayload}${scope}:${draftKey}`,
      JSON.stringify({ data, updatedAt: 1000 }),
    )
  }

  function v3IndexChars(scope: string): number {
    return (
      StorageKeys.draftIndexV3(scope).length +
      (localStorage.getItem(StorageKeys.draftIndex(scope))?.length ?? 0)
    )
  }

  it.for([
    ['large', 'short'],
    ['short', 'large'],
  ])(
    'migrates when there is room for exactly one index (%s workspace first)',
    async (order) => {
      const drafts: Record<string, string> = { large: BIG, short: 's' }
      for (const scope of order)
        seedWorkspace(scope, 'workflows/w.json', drafts[scope])
      capLocalStorageAtCurrentUsage(v3IndexChars('large') + 5)
      const { data, backend } = createMemoryBackend()

      await hydrateWith(backend)

      expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('indexedDB')
      for (const scope of order)
        expect(data.get(`${scope}:${hashPath('workflows/w.json')}`)?.data).toBe(
          drafts[scope],
        )
      expect(Object.keys(legacySnapshot())).toEqual([])
    },
  )

  it.for([
    ['a', 'b', 'c'],
    ['c', 'b', 'a'],
    ['b', 'a', 'c'],
  ])(
    'pools room across three workspaces in any order (%s, %s, %s)',
    async (order) => {
      const drafts: Record<string, string> = {
        a: 'a'.repeat(300),
        b: 'b'.repeat(1000),
        c: 'c'.repeat(520),
      }
      for (const scope of order)
        seedWorkspace(scope, 'workflows/w.json', drafts[scope])
      capLocalStorageAtCurrentUsage(0)
      const { data, backend } = createMemoryBackend()

      await hydrateWith(backend)

      expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('indexedDB')
      for (const scope of order)
        expect(data.get(`${scope}:${hashPath('workflows/w.json')}`)?.data).toBe(
          drafts[scope],
        )
      expect(v3IndexKeys()).toHaveLength(3)
    },
  )

  it.for([
    ['a', 'b', 'c'],
    ['c', 'b', 'a'],
    ['b', 'a', 'c'],
  ])(
    'pools room across workspaces when a v3 index exists (%s, %s, %s)',
    async (order) => {
      seedUnrelatedV3Index()
      const drafts: Record<string, string> = {
        a: 'a'.repeat(300),
        b: 'b'.repeat(1000),
        c: 'c'.repeat(520),
      }
      for (const scope of order)
        seedWorkspace(scope, 'workflows/w.json', drafts[scope])
      capLocalStorageAtCurrentUsage(0)
      const { data, backend } = createMemoryBackend()

      await hydrateWith(backend)

      expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('indexedDB')
      for (const scope of order)
        expect(data.get(`${scope}:${hashPath('workflows/w.json')}`)?.data).toBe(
          drafts[scope],
        )
      expect(v3IndexKeys()).toHaveLength(4)
      expect(Object.keys(legacySnapshot())).toEqual([])
    },
  )
})
