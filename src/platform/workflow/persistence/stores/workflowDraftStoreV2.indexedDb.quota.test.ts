import { describe, expect, it, vi } from 'vitest'

import { reportError } from '@comfyorg/telemetry/reportError'

import { createIndexedDbDraftHarness } from './__tests__/workflowDraftIndexedDb'

import type { DraftPayloadStorage } from '@/platform/workflow/persistence/base/draftPayloadStore'
import { draftPayloadStorage } from '@/platform/workflow/persistence/base/draftPayloadStore'
import { isDraftIndexV2 } from '@/platform/workflow/persistence/base/draftTypes'
import { hashPath } from '@/platform/workflow/persistence/base/hashUtil'
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'
import { useWorkflowDraftStoreV2 } from './workflowDraftStoreV2'

const {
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
