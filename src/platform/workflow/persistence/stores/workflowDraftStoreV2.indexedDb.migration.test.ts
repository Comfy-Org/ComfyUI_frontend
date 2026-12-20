import { assert, describe, expect, it, onTestFinished, vi } from 'vitest'

import { reportError } from '@comfyorg/telemetry/reportError'

import { createIndexedDbDraftHarness } from './__tests__/workflowDraftIndexedDb'

import type { DraftPayloadStorage } from '@/platform/workflow/persistence/base/draftPayloadStore'
import {
  draftPayloadStorage,
  isDraftPayloadStoreReady,
  hydrateDraftPayloads,
  resetDraftPayloadStoreForTests,
} from '@/platform/workflow/persistence/base/draftPayloadStore'
import { hashPath } from '@/platform/workflow/persistence/base/hashUtil'
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'
import { isDraftIndexV2 } from '@/platform/workflow/persistence/base/draftTypes'
import { useWorkflowDraftStoreV2 } from './workflowDraftStoreV2'

const {
  WORKSPACE,
  V2_INDEX_KEY,
  V3_INDEX_KEY,
  V2_PAYLOAD_PREFIX,
  payloadId,
  createMemoryBackend,
  writeV3Index,
  hydrateWith,
  seedLegacyDraft,
  legacyDraftKeys,
  installLocks,
  flushPromises,
  nextBroadcast,
  openOtherTab,
} = createIndexedDbDraftHarness(localStorage)

vi.mock(import('@/scripts/api'))
vi.mock(import('@/scripts/app'))
vi.mock(import('@comfyorg/telemetry/reportError'))

describe('IndexedDB draft migration and fallback', () => {
  it('moves localStorage drafts into IndexedDB and frees their keys', async () => {
    seedLegacyDraft({
      path: 'workflows/old1.json',
      data: '{"old":1}',
      updatedAt: 1000,
    })
    seedLegacyDraft({
      path: 'workflows/old2.json',
      data: '{"old":2}',
      updatedAt: 2000,
    })
    const { data, backend } = createMemoryBackend()

    await hydrateWith(backend)
    const store = useWorkflowDraftStoreV2()

    expect(data.get(payloadId('workflows/old1.json'))?.data).toBe('{"old":1}')
    expect(data.get(payloadId('workflows/old2.json'))?.data).toBe('{"old":2}')
    expect(legacyDraftKeys()).toEqual([])
    expect(store.getDraft('workflows/old1.json')?.data).toBe('{"old":1}')
    expect(store.getDraft('workflows/old2.json')?.data).toBe('{"old":2}')
  })

  it('keeps a newer IndexedDB payload over an older localStorage copy', async () => {
    seedLegacyDraft({
      path: 'workflows/c.json',
      data: '{"stale":true}',
      updatedAt: 1000,
    })
    const { data, backend } = createMemoryBackend({
      seed: [
        [
          payloadId('workflows/c.json'),
          { data: '{"fresh":true}', updatedAt: 5000 },
        ],
      ],
    })
    writeV3Index({ [hashPath('workflows/c.json')]: 'workflows/c.json' }, 5000)

    await hydrateWith(backend)

    expect(data.get(payloadId('workflows/c.json'))?.data).toBe('{"fresh":true}')
    expect(useWorkflowDraftStoreV2().getDraft('workflows/c.json')?.data).toBe(
      '{"fresh":true}',
    )
  })

  it('keeps localStorage drafts when the merged index cannot be written', async () => {
    seedLegacyDraft({
      path: 'workflows/d.json',
      data: '{"d":1}',
      updatedAt: 1000,
    })
    const realSetItem = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation(
      (key: string, value: string) => {
        if (key.startsWith(StorageKeys.prefixes.draftIndexV3))
          throw new DOMException('Quota exceeded', 'QuotaExceededError')
        realSetItem(key, value)
      },
    )

    const { data, backend } = createMemoryBackend()

    await hydrateWith(backend)

    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('localStorage')
    expect(data.size).toBe(0)
    expect(useWorkflowDraftStoreV2().getDraft('workflows/d.json')?.data).toBe(
      '{"d":1}',
    )
    expect(localStorage.getItem(V2_INDEX_KEY)).not.toBeNull()
    expect(
      localStorage.getItem(
        `${V2_PAYLOAD_PREFIX}${hashPath('workflows/d.json')}`,
      ),
    ).not.toBeNull()
  })

  it('falls back to the localStorage layout when IndexedDB cannot open', async () => {
    resetDraftPayloadStoreForTests({ next: 'pending' })
    await hydrateDraftPayloads({
      open: async () => {
        throw new DOMException('blocked', 'SecurityError')
      },
    })
    const store = useWorkflowDraftStoreV2()

    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('localStorage')
    expect(
      store.saveDraft('workflows/e.json', '{"e":1}', {
        name: 'e',
        isTemporary: true,
      }),
    ).toBe(true)
    expect(localStorage.getItem(V2_INDEX_KEY)).toContain('workflows/e.json')
    expect(reportError).toHaveBeenCalledWith(
      expect.any(DOMException),
      expect.objectContaining({
        errorType: 'workflow_draft_indexeddb_unavailable',
      }),
    )
  })

  it('stays pending until migrated drafts are in the index', async () => {
    seedLegacyDraft({
      path: 'workflows/j.json',
      data: '{"j":1}',
      updatedAt: 1000,
    })
    const { backend, holdNextWrite } = createMemoryBackend()
    const write = holdNextWrite()
    resetDraftPayloadStoreForTests({ next: 'pending' })
    const hydrated = hydrateDraftPayloads({ open: async () => backend })
    await vi.waitFor(() => expect(write.started()).toBe(true))

    expect(isDraftPayloadStoreReady()).toBe(false)
    expect(useWorkflowDraftStoreV2().getDraft('workflows/j.json')).toBeNull()

    write.release()
    await hydrated
    expect(isDraftPayloadStoreReady()).toBe(true)
    expect(useWorkflowDraftStoreV2().getDraft('workflows/j.json')?.data).toBe(
      '{"j":1}',
    )
  })

  it('keeps a draft an older-build tab indexes while migration runs', async () => {
    seedLegacyDraft({
      path: 'workflows/a.json',
      data: '{"a":1}',
      updatedAt: 1000,
    })
    const { data, backend, holdNextWrite } = createMemoryBackend()
    const write = holdNextWrite()
    resetDraftPayloadStoreForTests({ next: 'pending' })
    const hydrated = hydrateDraftPayloads({ open: async () => backend })
    await vi.waitFor(() => expect(write.started()).toBe(true))

    seedLegacyDraft({
      path: 'workflows/b.json',
      data: '{"b":1}',
      updatedAt: 2000,
    })
    write.release()
    await hydrated

    useWorkflowDraftStoreV2().reset()
    await hydrateWith(createMemoryBackend({ seed: [...data] }).backend)
    expect(useWorkflowDraftStoreV2().getDraft('workflows/b.json')?.data).toBe(
      '{"b":1}',
    )
    expect(useWorkflowDraftStoreV2().getDraft('workflows/a.json')?.data).toBe(
      '{"a":1}',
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
      payload: committed,
    })
    await flushPromises()
    write.release()
    await hydrated

    expect(data.get(payloadId(path))?.data).toBe('{"committed":3}')
    expect(useWorkflowDraftStoreV2().getDraft(path)?.data).toBe(
      '{"committed":3}',
    )
  })

  it('keeps a renamed draft that still holds the slot an older tab reuses', async () => {
    const slot = hashPath('workflows/a.json')
    writeV3Index({ [slot]: 'workflows/b.json' }, 5000)
    const { backend } = createMemoryBackend({
      seed: [
        [`${WORKSPACE}:${slot}`, { data: '{"renamed":"b"}', updatedAt: 5000 }],
      ],
    })
    seedLegacyDraft({
      path: 'workflows/a.json',
      data: '{"older-tab":"a"}',
      updatedAt: 9000,
    })

    await hydrateWith(backend)
    const store = useWorkflowDraftStoreV2()

    expect(store.getDraft('workflows/b.json')?.data).toBe('{"renamed":"b"}')
    expect(store.getDraft('workflows/a.json')?.data).toBe('{"older-tab":"a"}')
  })

  it('keeps legacy drafts readable when a later migration put fails', async () => {
    writeV3Index({}, 1)
    seedLegacyDraft({
      path: 'workflows/legacy.json',
      data: '{"legacy":1}',
      updatedAt: 1000,
    })
    const { backend, failNextWrite } = createMemoryBackend()
    failNextWrite()

    await hydrateWith(backend)

    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('indexedDB')
    expect(
      useWorkflowDraftStoreV2().getDraft('workflows/legacy.json')?.data,
    ).toBe('{"legacy":1}')
    expect(legacyDraftKeys()).toHaveLength(2)
  })

  it.for([
    {
      revision: 'the discarded legacy revision',
      data: '{"legacy":1}',
      updatedAt: 1000,
      expected: null,
    },
    {
      revision: "another tab's newer legacy revision",
      data: '{"legacy":2}',
      updatedAt: 2000,
      expected: '{"legacy":2}',
    },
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
        JSON.stringify({ data, updatedAt }),
      )
      store.removeDraft(path)
      await vi.waitFor(() => expect(backend.update).toHaveResolvedTimes(1))
      store.reset()
      await hydrateWith(backend)

      expect(useWorkflowDraftStoreV2().getDraft(path)?.data ?? null).toBe(
        expected,
      )
    },
  )

  it.for([
    { revision: 'the discarded revision absent', cutoff: 1000, expected: null },
    {
      revision: 'a newer revision recoverable',
      cutoff: 999,
      expected: '{"legacy":1}',
    },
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
        updatedAt: cutoff,
      })
      await received
      await flushPromises()
      store.reset()
      await hydrateWith(backend)

      expect(useWorkflowDraftStoreV2().getDraft(path)?.data ?? null).toBe(
        expected,
      )
    },
  )

  it('falls back to localStorage when the first migration put fails', async () => {
    seedLegacyDraft({
      path: 'workflows/first.json',
      data: '{"first":1}',
      updatedAt: 1000,
    })
    seedLegacyDraft({
      path: 'workflows/second.json',
      data: '{"second":2}',
      updatedAt: 2000,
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

  it('undoes a failed first migration when an older tab rewrote the legacy draft', async () => {
    const first = 'workflows/first.json'
    seedLegacyDraft({ path: first, data: '{"first":1}', updatedAt: 1000 })
    seedLegacyDraft({
      path: 'workflows/second.json',
      data: '{"second":2}',
      updatedAt: 2000,
    })
    const { data, backend, holdNextWrite, failNextWrite } =
      createMemoryBackend()
    const write = holdNextWrite()
    failNextWrite()
    resetDraftPayloadStoreForTests({ next: 'pending' })
    const hydrated = hydrateDraftPayloads({ open: async () => backend })
    await vi.waitFor(() => expect(write.started()).toBe(true))

    const legacyIndex: unknown = JSON.parse(
      localStorage.getItem(V2_INDEX_KEY) ?? '{}',
    )
    assert(isDraftIndexV2(legacyIndex))
    localStorage.setItem(
      V2_INDEX_KEY,
      JSON.stringify({ ...legacyIndex, updatedAt: 3000 }),
    )
    localStorage.setItem(
      `${V2_PAYLOAD_PREFIX}${hashPath(first)}`,
      JSON.stringify({ data: '{"first":3}', updatedAt: 3000 }),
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
      updatedAt: 1000,
    })
    seedLegacyDraft({
      path: 'workflows/b.json',
      data: '{"b":2}',
      updatedAt: 2000,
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
      updatedAt: 1000,
    })
    data.set(payloadId('workflows/b.json'), {
      data: '{"b":2}',
      updatedAt: 2000,
    })
    legacyDraftKeys().forEach((key) => localStorage.removeItem(key))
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
      open: async () => initial.backend,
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
      open: async () => overlapping.backend,
    })
    onTestFinished(async () => {
      failingWrite.release()
      secondWrite.release()
      await Promise.all([firstHydration, secondHydration])
    })
    await vi.waitFor(() =>
      expect(overlapping.backend.loadAll).toHaveBeenCalled(),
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
      updatedAt: 1000,
    })
    seedLegacyDraft({
      path: 'workflows/second.json',
      data: '{"second":2}',
      updatedAt: 2000,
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
      updatedAt: 1000,
    })
    const { data, backend } = createMemoryBackend()

    await hydrateWith(backend)

    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('localStorage')
    expect(data.size).toBe(0)
    expect(localStorage.getItem(V3_INDEX_KEY)).toBeNull()
    expect(legacyDraftKeys()).toHaveLength(2)
    expect(useWorkflowDraftStoreV2().getDraft('workflows/a.json')?.data).toBe(
      '{"a":1}',
    )
  })
})
