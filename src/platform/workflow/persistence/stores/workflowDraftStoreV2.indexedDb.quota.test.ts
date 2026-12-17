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
  seedLegacyDraft
} = createIndexedDbDraftHarness(localStorage)

vi.mock(import('@/scripts/api'))
vi.mock(import('@/scripts/app'))
vi.mock(import('@comfyorg/telemetry/reportError'))

const OTHER = 'other'
const BIG = 'x'.repeat(4000)
const SMALL_DRAFT_CHARS = 120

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
      entries: { [draftKey]: meta }
    })
  )
  localStorage.setItem(
    `${StorageKeys.prefixes.draftPayload}${OTHER}:${draftKey}`,
    JSON.stringify({ data, updatedAt: 1000 })
  )
}

function legacySnapshot(): Record<string, string | null> {
  return Object.fromEntries(
    Object.keys(localStorage)
      .filter(
        (key) =>
          key.startsWith(StorageKeys.prefixes.draftPayload) ||
          key.startsWith(StorageKeys.prefixes.draftIndex)
      )
      .map((key) => [key, localStorage.getItem(key)])
  )
}

function v3IndexKeys(): string[] {
  return Object.keys(localStorage).filter((key) =>
    key.startsWith(StorageKeys.prefixes.draftIndexV3)
  )
}

function legacyEntriesWithoutPayloadOrV3Index(): string[] {
  const missing: string[] = []
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(StorageKeys.prefixes.draftIndex)) continue
    const scope = key.slice(StorageKeys.prefixes.draftIndex.length)
    if (localStorage.getItem(StorageKeys.draftIndexV3(scope)) !== null) continue
    const index: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (!isDraftIndexV2(index)) continue
    for (const draftKey of index.order) {
      const payloadKey = `${StorageKeys.prefixes.draftPayload}${scope}:${draftKey}`
      if (localStorage.getItem(payloadKey) === null) missing.push(payloadKey)
    }
  }
  return missing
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

  it('keeps every legacy draft listed while IndexedDB writes are pending', async () => {
    seedLegacyDraft({ path: 'workflows/a.json', data: BIG, updatedAt: 1000 })
    seedOtherWorkspaceDraft('workflows/o.json', BIG)
    capLocalStorageAtCurrentUsage()
    const { backend, passNextWrite, failNextWrite } = createMemoryBackend()
    const update = backend.update.getMockImplementation()
    const violations: string[][] = []
    backend.update.mockImplementation(async (...args) => {
      const missing = legacyEntriesWithoutPayloadOrV3Index()
      if (missing.length > 0) violations.push(missing)
      const result = await update!(...args)
      const after = legacyEntriesWithoutPayloadOrV3Index()
      if (after.length > 0) violations.push(after)
      return result
    })
    passNextWrite()
    passNextWrite()
    failNextWrite()

    await hydrateWith(backend)

    expect(violations).toEqual([])
    expect(legacyEntriesWithoutPayloadOrV3Index()).toEqual([])
  })

  it('rolls back a workspace that made room when a later workspace fails', async () => {
    seedLegacyDraft({ path: 'workflows/a.json', data: BIG, updatedAt: 1000 })
    seedOtherWorkspaceDraft('workflows/o.json', BIG)
    const before = legacySnapshot()
    capLocalStorageAtCurrentUsage()
    const { data, backend, passNextWrite, failNextWrite } =
      createMemoryBackend()
    passNextWrite()
    passNextWrite()
    failNextWrite()
    const published: string[] = []
    const setItem = vi.mocked(localStorage.setItem)
    const limited = setItem.getMockImplementation()!
    setItem.mockImplementation((key, value) => {
      limited(key, value)
      if (key === V3_INDEX_KEY) published.push(key)
    })

    await hydrateWith(backend)

    expect(published).toEqual([V3_INDEX_KEY])
    expect(backend.update).toHaveBeenCalledWith(
      payloadId('workflows/a.json'),
      expect.any(Function),
      null
    )
    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('localStorage')
    expect(v3IndexKeys()).toEqual([])
    expect(data.size).toBe(0)
    expect(legacySnapshot()).toEqual(before)
    expect(useWorkflowDraftStoreV2().getDraft('workflows/a.json')?.data).toBe(
      BIG
    )
  })

  it('keeps a freed draft in IndexedDB when localStorage refuses to take it back', async () => {
    seedLegacyDraft({ path: 'workflows/a.json', data: BIG, updatedAt: 1000 })
    seedOtherWorkspaceDraft('workflows/o.json', BIG)
    const freedKey = `${V2_PAYLOAD_PREFIX}${hashPath('workflows/a.json')}`
    const full = capLocalStorageAtCurrentUsage()
    const { data, backend, passNextWrite, failNextWrite } =
      createMemoryBackend()
    passNextWrite()
    passNextWrite()
    failNextWrite()
    const removeItem = localStorage.removeItem.bind(localStorage)
    vi.spyOn(localStorage, 'removeItem').mockImplementation((key) => {
      if (key === freedKey) full.refuse = (name) => name === freedKey
      removeItem(key)
    })

    await hydrateWith(backend)

    expect(reportedErrorTypes()).toContain(
      'workflow_draft_localstorage_write_failed'
    )
    vi.restoreAllMocks()
    await hydrateWith(createMemoryBackend({ seed: [...data] }).backend)
    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('indexedDB')
    expect(useWorkflowDraftStoreV2().getDraft('workflows/a.json')?.data).toBe(
      BIG
    )
  })

  it('keeps every freed draft listed when another tab takes the space rollback needs', async () => {
    const SMALL = 'x'.repeat(SMALL_DRAFT_CHARS)
    seedLegacyDraft({ path: 'workflows/a.json', data: SMALL, updatedAt: 1000 })
    seedLegacyDraft({ path: 'workflows/b.json', data: SMALL, updatedAt: 2000 })
    seedOtherWorkspaceDraft('workflows/o.json', BIG)
    const writeAsOtherTab = localStorage.setItem.bind(localStorage)
    const budget = usedChars()
    capLocalStorageAtCurrentUsage(0)
    const { data, backend, passNextWrite, failNextWrite } =
      createMemoryBackend()
    let filled = false
    const freedBeforePublish: string[] = []
    const removeItem = localStorage.removeItem.bind(localStorage)
    vi.spyOn(localStorage, 'removeItem').mockImplementation((key) => {
      if (!filled && key.startsWith(V2_PAYLOAD_PREFIX))
        freedBeforePublish.push(key)
      removeItem(key)
    })
    const update = backend.update.getMockImplementation()!
    backend.update.mockImplementation(async (...args) => {
      if (!filled && localStorage.getItem(V3_INDEX_KEY) !== null) {
        filled = true
        writeAsOtherTab('other-tab', 'f'.repeat(budget - usedChars() - 9))
      }
      return update(...args)
    })
    passNextWrite()
    passNextWrite()
    passNextWrite()
    passNextWrite()
    failNextWrite()

    await hydrateWith(backend)

    expect(freedBeforePublish).toHaveLength(2)
    expect(legacyEntriesWithoutPayloadOrV3Index()).toEqual([])
    vi.restoreAllMocks()
    await hydrateWith(createMemoryBackend({ seed: [...data] }).backend)
    const store = useWorkflowDraftStoreV2()
    expect(store.getDraft('workflows/a.json')?.data).toBe(SMALL)
    expect(store.getDraft('workflows/b.json')?.data).toBe(SMALL)
  })

  it('keeps a draft deleted after a republished rollback deleted across reload', async () => {
    seedLegacyDraft({ path: 'workflows/a.json', data: BIG, updatedAt: 1000 })
    seedLegacyDraft({ path: 'workflows/b.json', data: 'b', updatedAt: 2000 })
    seedOtherWorkspaceDraft('workflows/o.json', BIG)
    const writeAsOtherTab = localStorage.setItem.bind(localStorage)
    const budget = usedChars()
    capLocalStorageAtCurrentUsage(0)
    const { data, backend, passNextWrite, failNextWrite } =
      createMemoryBackend()
    let filled = false
    const update = backend.update.getMockImplementation()!
    backend.update.mockImplementation(async (...args) => {
      if (!filled && localStorage.getItem(V3_INDEX_KEY) !== null) {
        filled = true
        writeAsOtherTab('other-tab', 'f'.repeat(budget - usedChars() - 9))
      }
      return update(...args)
    })
    passNextWrite()
    passNextWrite()
    passNextWrite()
    passNextWrite()
    failNextWrite()

    await hydrateWith(backend)
    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('localStorage')
    expect(useWorkflowDraftStoreV2().getDraft('workflows/b.json')?.data).toBe(
      'b'
    )

    useWorkflowDraftStoreV2().removeDraft('workflows/b.json')
    useWorkflowDraftStoreV2().reset()
    vi.restoreAllMocks()
    await hydrateWith(createMemoryBackend({ seed: [...data] }).backend)
    const store = useWorkflowDraftStoreV2()
    expect(store.getDraft('workflows/b.json')).toBeNull()
    expect(store.getDraft('workflows/a.json')?.data).toBe(BIG)
  })

  it('keeps a freed draft when an older tab drops it from the legacy index mid-migration', async () => {
    seedLegacyDraft({ path: 'workflows/a.json', data: BIG, updatedAt: 1000 })
    seedOtherWorkspaceDraft('workflows/o.json', BIG)
    const freedKey = `${V2_PAYLOAD_PREFIX}${hashPath('workflows/a.json')}`
    capLocalStorageAtCurrentUsage()
    const { data, backend, passNextWrite, holdNextWrite, failNextWrite } =
      createMemoryBackend()
    passNextWrite()
    const move = holdNextWrite()
    failNextWrite()
    const hydrated = hydrateWith(backend)
    await vi.waitFor(() => expect(move.started()).toBe(true))
    expect(localStorage.getItem(freedKey)).toBeNull()
    vi.mocked(localStorage.setItem).getMockImplementation()!(
      V2_INDEX_KEY,
      JSON.stringify({ v: 2, updatedAt: 3000, order: [], entries: {} })
    )
    move.release()
    await hydrated

    vi.restoreAllMocks()
    await hydrateWith(createMemoryBackend({ seed: [...data] }).backend)
    expect(useWorkflowDraftStoreV2().getDraft('workflows/a.json')?.data).toBe(
      BIG
    )
  })

  it('keeps a pruned freed draft listed when restoring its sibling is refused', async () => {
    const SMALL = 'x'.repeat(SMALL_DRAFT_CHARS)
    seedLegacyDraft({ path: 'workflows/a.json', data: SMALL, updatedAt: 1000 })
    seedLegacyDraft({ path: 'workflows/b.json', data: SMALL, updatedAt: 2000 })
    seedOtherWorkspaceDraft('workflows/o.json', BIG)
    const keyB = `${V2_PAYLOAD_PREFIX}${hashPath('workflows/b.json')}`
    const full = capLocalStorageAtCurrentUsage(0)
    const { data, backend, passNextWrite, holdNextWrite, failNextWrite } =
      createMemoryBackend()
    passNextWrite()
    passNextWrite()
    passNextWrite()
    const move = holdNextWrite()
    failNextWrite()
    const hydrated = hydrateWith(backend)
    await vi.waitFor(() => expect(move.started()).toBe(true))
    const writeAsOtherTab = vi
      .mocked(localStorage.setItem)
      .getMockImplementation()!
    writeAsOtherTab(
      V2_INDEX_KEY,
      JSON.stringify({
        v: 2,
        updatedAt: 3000,
        order: [hashPath('workflows/b.json')],
        entries: {
          [hashPath('workflows/b.json')]: {
            path: 'workflows/b.json',
            name: 'workflows/b.json',
            isTemporary: true,
            updatedAt: 2000
          }
        }
      })
    )
    full.refuse = (name) => name === keyB
    move.release()
    await hydrated

    vi.restoreAllMocks()
    await hydrateWith(createMemoryBackend({ seed: [...data] }).backend)
    expect(useWorkflowDraftStoreV2().getDraft('workflows/a.json')?.data).toBe(
      SMALL
    )
  })

  it('keeps a draft an older tab saved back deleted after a refused restore and reload', async () => {
    const SMALL = 'x'.repeat(SMALL_DRAFT_CHARS)
    seedLegacyDraft({ path: 'workflows/a.json', data: SMALL, updatedAt: 1000 })
    seedLegacyDraft({ path: 'workflows/b.json', data: SMALL, updatedAt: 2000 })
    seedOtherWorkspaceDraft('workflows/o.json', BIG)
    const keyA = `${V2_PAYLOAD_PREFIX}${hashPath('workflows/a.json')}`
    const keyB = `${V2_PAYLOAD_PREFIX}${hashPath('workflows/b.json')}`
    const rawB = localStorage.getItem(keyB)!
    const otherTabRoom = 'other-tab'
    localStorage.setItem(
      otherTabRoom,
      'f'.repeat(keyB.length + rawB.length - otherTabRoom.length)
    )
    const writeAsOtherTab = localStorage.setItem.bind(localStorage)
    const full = capLocalStorageAtCurrentUsage(0)
    const { data, backend, passNextWrite, holdNextWrite, failNextWrite } =
      createMemoryBackend()
    passNextWrite()
    passNextWrite()
    passNextWrite()
    const move = holdNextWrite()
    failNextWrite()
    const hydrated = hydrateWith(backend)
    await vi.waitFor(() => expect(move.started()).toBe(true))
    expect(localStorage.getItem(keyB)).toBeNull()
    localStorage.removeItem(otherTabRoom)
    writeAsOtherTab(keyB, rawB)
    full.refuse = (name) => name === keyA
    move.release()
    await hydrated
    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('localStorage')
    expect(useWorkflowDraftStoreV2().getDraft('workflows/b.json')?.data).toBe(
      SMALL
    )

    useWorkflowDraftStoreV2().removeDraft('workflows/b.json')
    useWorkflowDraftStoreV2().reset()
    vi.restoreAllMocks()
    await hydrateWith(createMemoryBackend({ seed: [...data] }).backend)
    const store = useWorkflowDraftStoreV2()
    expect(store.getDraft('workflows/b.json')).toBeNull()
    expect(store.getDraft('workflows/a.json')?.data).toBe(SMALL)
  })

  it('keeps a freed draft when an older tab gives its key to a colliding workflow', async () => {
    const original = 'workflows/ewip.json'
    const replacement = 'workflows/4hbab.json'
    const draftKey = hashPath(original)
    expect(hashPath(replacement)).toBe(draftKey)
    seedLegacyDraft({ path: original, data: BIG, updatedAt: 1000 })
    seedOtherWorkspaceDraft('workflows/o.json', BIG)
    const freedKey = `${V2_PAYLOAD_PREFIX}${draftKey}`
    capLocalStorageAtCurrentUsage()
    const { data, backend, passNextWrite, holdNextWrite, failNextWrite } =
      createMemoryBackend()
    passNextWrite()
    const move = holdNextWrite()
    failNextWrite()
    const hydrated = hydrateWith(backend)
    await vi.waitFor(() => expect(move.started()).toBe(true))
    expect(localStorage.getItem(freedKey)).toBeNull()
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
        entries: { [draftKey]: { ...meta, updatedAt: 3000 } }
      })
    )
    writeAsOlderTab(freedKey, JSON.stringify({ data: 'r', updatedAt: 3000 }))
    move.release()
    await hydrated

    vi.restoreAllMocks()
    await hydrateWith(createMemoryBackend({ seed: [...data] }).backend)
    const store = useWorkflowDraftStoreV2()
    expect(store.getDraft(original)?.data).toBe(BIG)
    expect(store.getDraft(replacement)?.data).toBe('r')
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
      JSON.stringify({ v: 2, updatedAt: 1000, order: [], entries: {} })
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
        entries: { [draftKey]: { ...meta, updatedAt: 3000 } }
      })
    )
    writeAsOlderTab(key, JSON.stringify({ data: 'r', updatedAt: 3000 }))
    write.release()
    await hydrated

    vi.restoreAllMocks()
    await hydrateWith(createMemoryBackend({ seed: [...data] }).backend)
    expect(useWorkflowDraftStoreV2().getDraft(replacement)?.data).toBe('r')
  })

  it('keeps a draft deleted after rollback deleted across reload', async () => {
    seedLegacyDraft({ path: 'workflows/a.json', data: BIG, updatedAt: 1000 })
    seedLegacyDraft({ path: 'workflows/b.json', data: 'b', updatedAt: 2000 })
    seedOtherWorkspaceDraft('workflows/o.json', BIG)
    capLocalStorageAtCurrentUsage()
    const { data, backend, passNextWrite, holdNextWrite, failNextWrite } =
      createMemoryBackend()
    passNextWrite()
    passNextWrite()
    const move = holdNextWrite()
    passNextWrite()
    failNextWrite()
    const hydrated = hydrateWith(backend)
    await vi.waitFor(() => expect(move.started()).toBe(true))
    const keyB = hashPath('workflows/b.json')
    const legacy: unknown = JSON.parse(localStorage.getItem(V2_INDEX_KEY)!)
    assert(isDraftIndexV2(legacy))
    vi.mocked(localStorage.setItem).getMockImplementation()!(
      V2_INDEX_KEY,
      JSON.stringify({
        ...legacy,
        order: [keyB],
        entries: { [keyB]: legacy.entries[keyB] }
      })
    )
    move.release()
    await hydrated
    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('localStorage')
    expect(useWorkflowDraftStoreV2().getDraft('workflows/b.json')?.data).toBe(
      'b'
    )

    useWorkflowDraftStoreV2().removeDraft('workflows/b.json')
    useWorkflowDraftStoreV2().reset()
    vi.restoreAllMocks()
    await hydrateWith(createMemoryBackend({ seed: [...data] }).backend)
    const store = useWorkflowDraftStoreV2()
    expect(store.getDraft('workflows/b.json')).toBeNull()
    expect(store.getDraft('workflows/a.json')?.data).toBe(BIG)
  })

  it('lets another workspace make room on reload after rollback kept an index', async () => {
    seedLegacyDraft({ path: 'workflows/a.json', data: BIG, updatedAt: 1000 })
    seedOtherWorkspaceDraft('workflows/o.json', BIG)
    capLocalStorageAtCurrentUsage()
    const { data, backend, passNextWrite, holdNextWrite, failNextWrite } =
      createMemoryBackend()
    passNextWrite()
    const move = holdNextWrite()
    failNextWrite()
    const hydrated = hydrateWith(backend)
    await vi.waitFor(() => expect(move.started()).toBe(true))
    vi.mocked(localStorage.setItem).getMockImplementation()!(
      V2_INDEX_KEY,
      JSON.stringify({ v: 2, updatedAt: 3000, order: [], entries: {} })
    )
    move.release()
    await hydrated
    expect(v3IndexKeys()).toEqual([V3_INDEX_KEY])

    vi.mocked(localStorage.setItem).mockRestore()
    capLocalStorageAtCurrentUsage()
    const reload = createMemoryBackend({ seed: [...data] })
    await hydrateWith(reload.backend)

    const otherId = `${OTHER}:${hashPath('workflows/o.json')}`
    expect(reload.data.get(otherId)?.data).toBe(BIG)
    expect(localStorage.getItem(StorageKeys.draftIndexV3(OTHER))).not.toBeNull()
    expect(localStorage.getItem(StorageKeys.draftIndex(OTHER))).toBeNull()
  })

  it('keeps the other drafts of a split rollback readable on a full reload', async () => {
    const kept = 'y'.repeat(2000)
    seedLegacyDraft({ path: 'workflows/a.json', data: BIG, updatedAt: 1000 })
    seedLegacyDraft({ path: 'workflows/b.json', data: kept, updatedAt: 2000 })
    seedOtherWorkspaceDraft('workflows/o.json', BIG)
    capLocalStorageAtCurrentUsage()
    const { data, backend, passNextWrite, holdNextWrite, failNextWrite } =
      createMemoryBackend()
    passNextWrite()
    passNextWrite()
    const move = holdNextWrite()
    passNextWrite()
    failNextWrite()
    const hydrated = hydrateWith(backend)
    await vi.waitFor(() => expect(move.started()).toBe(true))
    const keyB = hashPath('workflows/b.json')
    const legacy: unknown = JSON.parse(localStorage.getItem(V2_INDEX_KEY)!)
    assert(isDraftIndexV2(legacy))
    vi.mocked(localStorage.setItem).getMockImplementation()!(
      V2_INDEX_KEY,
      JSON.stringify({
        ...legacy,
        order: [keyB],
        entries: { [keyB]: legacy.entries[keyB] }
      })
    )
    move.release()
    await hydrated
    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('localStorage')

    useWorkflowDraftStoreV2().reset()
    vi.mocked(localStorage.setItem).mockRestore()
    localStorage.removeItem(StorageKeys.draftIndex(OTHER))
    localStorage.removeItem(
      `${StorageKeys.prefixes.draftPayload}${OTHER}:${hashPath('workflows/o.json')}`
    )
    capLocalStorageAtCurrentUsage()
    await hydrateWith(createMemoryBackend({ seed: [...data] }).backend)
    const store = useWorkflowDraftStoreV2()
    expect(store.getDraft('workflows/b.json')?.data).toBe(kept)
    expect(store.getDraft('workflows/a.json')?.data).toBe(BIG)
  })

  it('never makes room without the migration lock', async () => {
    installLocks(undefined)
    localStorage.setItem(
      StorageKeys.draftIndexV3(OTHER),
      JSON.stringify({ v: 2, updatedAt: 1, order: [], entries: {} })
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
      JSON.stringify({ v: 2, updatedAt: 1, order: [], entries: {} })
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
      seed: [[payloadId('workflows/a.json'), foreign]]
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
})
