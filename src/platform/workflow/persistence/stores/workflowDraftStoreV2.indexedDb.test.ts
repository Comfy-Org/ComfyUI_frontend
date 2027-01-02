import { reportError } from '@comfyorg/telemetry/reportError'
import { describe, expect, it, vi } from 'vitest'

import {
  DRAFT_PAYLOAD_BUDGET_BYTES,
  hydrateDraftPayloads,
  readMirroredPayload,
  resetDraftPayloadStoreForTests,
} from '@/platform/workflow/persistence/base/draftPayloadStore'
import { hashPath } from '@/platform/workflow/persistence/base/hashUtil'
import { app } from '@/scripts/app'

import { createIndexedDbDraftHarness } from './__tests__/workflowDraftIndexedDb'
import { useWorkflowDraftStoreV2 } from './workflowDraftStoreV2'

const {
  V3_INDEX_KEY,
  payloadId,
  createMemoryBackend,
  rescueKeysFor,
  writeV3Index,
  hydrateWith,
  failLocalStorageDraftPayloadWrites,
  seedLegacyDraft,
  legacyDraftKeys,
  flushPromises,
  openOtherTab,
} = createIndexedDbDraftHarness(localStorage)

vi.mock(import('@/scripts/api'))
vi.mock(import('@/scripts/app'))
vi.mock(import('@comfyorg/telemetry/reportError'))

describe('workflowDraftStoreV2 with IndexedDB payloads', () => {
  it('saves a draft while localStorage refuses draft payloads (quota full)', async () => {
    const { data, backend } = createMemoryBackend()
    await hydrateWith(backend)
    failLocalStorageDraftPayloadWrites()
    const store = useWorkflowDraftStoreV2()

    const saved = store.saveDraft('workflows/a.json', '{"nodes":[1]}', {
      name: 'a',
      isTemporary: true,
    })
    await flushPromises()

    expect(saved).toBe(true)
    expect(store.getDraft('workflows/a.json')?.data).toBe('{"nodes":[1]}')
    expect(data.get(payloadId('workflows/a.json'))?.data).toBe('{"nodes":[1]}')
    expect(legacyDraftKeys()).toEqual([])
    expect(localStorage.getItem(V3_INDEX_KEY)).toContain('workflows/a.json')
    expect(reportError).not.toHaveBeenCalled()
  })

  it('restores drafts from IndexedDB after a reload', async () => {
    const first = createMemoryBackend()
    await hydrateWith(first.backend)
    useWorkflowDraftStoreV2().saveDraft('workflows/b.json', '{"b":1}', {
      name: 'b',
      isTemporary: true,
    })
    await flushPromises()

    useWorkflowDraftStoreV2().reset()
    await hydrateWith(createMemoryBackend({ seed: [...first.data] }).backend)

    expect(useWorkflowDraftStoreV2().getDraft('workflows/b.json')?.data).toBe(
      '{"b":1}',
    )
  })

  it('refuses draft reads and writes until payloads are hydrated', async () => {
    seedLegacyDraft({
      path: 'workflows/f.json',
      data: '{"f":1}',
      updatedAt: 1000,
    })
    resetDraftPayloadStoreForTests({ next: 'pending' })
    const store = useWorkflowDraftStoreV2()

    expect(store.getDraft('workflows/f.json')).toBeNull()
    expect(
      store.saveDraft('workflows/g.json', '{}', {
        name: 'g',
        isTemporary: true,
      }),
    ).toBe(false)

    await hydrateDraftPayloads({
      open: async () => createMemoryBackend().backend,
    })

    expect(store.getDraft('workflows/f.json')?.data).toBe('{"f":1}')
  })

  it('treats the payload budget like a full store', async () => {
    await hydrateWith(createMemoryBackend().backend)
    const store = useWorkflowDraftStoreV2()
    const huge = 'x'.repeat(DRAFT_PAYLOAD_BUDGET_BYTES / 2)

    expect(
      store.saveDraft('workflows/huge.json', huge, {
        name: 'huge',
        isTemporary: true,
      }),
    ).toBe(false)
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        errorType: 'storage_quota_exhausted',
        context: expect.objectContaining({ draftStorage: 'indexedDB' }),
      }),
    )
  })

  it('reports a draft write refused for an unreadable epoch as not quota', async () => {
    const { data, backend } = createMemoryBackend()
    await hydrateWith(backend)
    const store = useWorkflowDraftStoreV2()
    store.saveDraft('workflows/kept.json', '{"kept":1}', {
      name: 'kept',
      isTemporary: true,
    })
    await flushPromises()
    vi.mocked(reportError).mockClear()
    const getItem = localStorage.getItem.bind(localStorage)
    vi.spyOn(localStorage, 'getItem').mockImplementation((key) => {
      if (key === 'Comfy.Workflow.DraftEpoch')
        throw { name: 'UnknownError', message: 'backing store failed' }
      return getItem(key)
    })

    expect(
      store.saveDraft('workflows/new.json', '{"new":1}', {
        name: 'new',
        isTemporary: true,
      }),
    ).toBe(false)

    const calls = vi.mocked(reportError).mock.calls
    expect(calls.map(([, options]) => options.errorType)).toEqual([
      'workflow_draft_localstorage_write_failed',
      'workflow_draft_write_refused',
    ])
    expect(calls[0][0]).toEqual(
      new Error(
        'localStorage draft access failed: UnknownError: backing store failed',
      ),
    )
    expect(calls[1][1]).toEqual(
      expect.objectContaining({
        context: { reason: 'epoch-unreadable', draftStorage: 'indexedDB' },
      }),
    )
    expect(data.get(payloadId('workflows/kept.json'))?.data).toBe('{"kept":1}')
  })

  it('does not reclaim other drafts after a write refused for an unreadable epoch', async () => {
    const { backend, data } = createMemoryBackend()
    await hydrateWith(backend)
    const store = useWorkflowDraftStoreV2()
    store.saveDraft('workflows/closed.json', '{"saved":true}', {
      name: 'closed',
      isTemporary: false,
    })
    await flushPromises()
    const policy = { matchesSaved: () => true, isOpen: () => false }
    const getItem = localStorage.getItem.bind(localStorage)
    const epochRead = vi
      .spyOn(localStorage, 'getItem')
      .mockImplementation((key) => {
        if (key === 'Comfy.Workflow.DraftEpoch')
          throw new DOMException('Storage denied', 'SecurityError')
        return getItem(key)
      })

    expect(
      store.saveDraft(
        'workflows/new.json',
        '{"new":1}',
        { name: 'new', isTemporary: true },
        { evictionPolicy: policy },
      ),
    ).toBe(false)
    epochRead.mockRestore()

    expect(
      await store.reclaimDraftSpace({ path: 'workflows/new.json', policy }),
    ).toBe(false)
    expect(data.get(payloadId('workflows/closed.json'))?.data).toBe(
      '{"saved":true}',
    )
  })

  it('still reports quota for a draft whose earlier write was refused for an unreadable epoch', async () => {
    await hydrateWith(createMemoryBackend().backend)
    const store = useWorkflowDraftStoreV2()
    const path = 'workflows/huge.json'
    const getItem = localStorage.getItem.bind(localStorage)
    const epochRead = vi
      .spyOn(localStorage, 'getItem')
      .mockImplementation((key) => {
        if (key === 'Comfy.Workflow.DraftEpoch')
          throw new DOMException('Storage denied', 'SecurityError')
        return getItem(key)
      })
    store.saveDraft(path, '{}', { name: 'huge', isTemporary: true })
    epochRead.mockRestore()

    store.saveDraft(path, 'x'.repeat(DRAFT_PAYLOAD_BUDGET_BYTES / 2), {
      name: 'huge',
      isTemporary: true,
    })

    expect(
      vi.mocked(reportError).mock.calls.map(([, options]) => options.errorType),
    ).toContain('storage_quota_exhausted')
  })

  it('reports whether the browser could move drafts to IndexedDB with a quota warning', async () => {
    await hydrateWith(createMemoryBackend().backend)
    vi.stubGlobal('isSecureContext', false)
    const huge = 'x'.repeat(DRAFT_PAYLOAD_BUDGET_BYTES / 2)

    useWorkflowDraftStoreV2().saveDraft('workflows/huge.json', huge, {
      name: 'huge',
      isTemporary: true,
    })

    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        errorType: 'storage_quota_exhausted',
        context: expect.objectContaining({
          secureContext: false,
          webLocks: true,
        }),
      }),
    )
  })

  it('restores the newest readable draft when a newer entry has no payload', async () => {
    const kept = 'workflows/kept.json'
    const missing = 'workflows/missing-newest.json'
    writeV3Index({ [hashPath(kept)]: kept, [hashPath(missing)]: missing }, 1000)
    await hydrateWith(
      createMemoryBackend({
        seed: [[payloadId(kept), { data: '{"kept":1}', updatedAt: 1000 }]],
      }).backend,
    )
    const loaded = await useWorkflowDraftStoreV2().loadPersistedWorkflow({
      fallbackToLatestDraft: true,
    })

    expect(loaded).toBe(true)
    expect(vi.mocked(app.loadGraphData).mock.calls[0]?.[0]).toEqual({
      kept: 1,
    })
    expect(localStorage.getItem(V3_INDEX_KEY)).toContain(missing)
  })

  function refuseIndexWrites() {
    const realSetItem = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation(
      (key: string, value: string) => {
        if (key === V3_INDEX_KEY)
          throw new DOMException('Quota exceeded', 'QuotaExceededError')
        realSetItem(key, value)
      },
    )
  }

  it('keeps an unconfirmed draft pending after index refusal', async () => {
    const path = 'workflows/previous.json'
    const { backend } = createMemoryBackend()
    await hydrateWith(backend)
    const store = useWorkflowDraftStoreV2()
    const meta = { name: 'previous', isTemporary: true }
    expect(store.saveDraft(path, '{}', meta)).toBe(true)
    refuseIndexWrites()
    expect(store.saveDraft(path, '{}', meta)).toBe(false)
    await flushPromises()
  })

  it('accepts only an unchanged confirmed draft after index refusal', async () => {
    const path = 'workflows/previous.json'
    const { backend } = createMemoryBackend()
    await hydrateWith(backend)
    const store = useWorkflowDraftStoreV2()
    const meta = { name: 'previous', isTemporary: true }
    expect(store.saveDraft(path, '{}', meta)).toBe(true)
    await flushPromises()
    refuseIndexWrites()
    expect(store.saveDraft(path, '{}', meta)).toBe(true)
    expect(store.saveDraft(path, '{}', { ...meta, name: 'renamed' })).toBe(
      false,
    )
    expect(
      store.saveDraft(path, '{}', meta, { minUpdatedAt: Date.now() + 1000 }),
    ).toBe(false)
    await flushPromises()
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
      },
    )

    expect(
      store.saveDraft(path, '{"v":2}', meta, {
        minUpdatedAt: Date.now() + 1000,
      }),
    ).toBe(false)
    await flushPromises()
    await flushPromises()

    expect(readMirroredPayload(payloadId(path))?.data).toBe('{"v":1}')
    expect(data.get(payloadId(path))?.data).toBe('{"v":1}')
  })

  it('makes room for new edits by reclaiming a committed saved-identical closed draft', async () => {
    const { backend, data } = createMemoryBackend()
    await hydrateWith(backend)
    const store = useWorkflowDraftStoreV2()
    store.saveDraft('workflows/closed.json', '{"saved":true}', {
      name: 'closed',
      isTemporary: false,
    })
    await flushPromises()
    const big = 'x'.repeat(DRAFT_PAYLOAD_BUDGET_BYTES / 2 - 200)
    const policy = {
      matchesSaved: () => true,
      isOpen: () => false,
    }

    const saved = store.saveDraft(
      'workflows/big.json',
      big,
      { name: 'big', isTemporary: true },
      {
        evictionPolicy: policy,
      },
    )

    expect(saved).toBe(false)
    expect(store.getDraft('workflows/closed.json')?.data).toBe('{"saved":true}')

    expect(
      await store.reclaimDraftSpace({ path: 'workflows/big.json', policy }),
    ).toBe(true)
    expect(
      store.saveDraft('workflows/big.json', big, {
        name: 'big',
        isTemporary: true,
      }),
    ).toBe(true)
    await flushPromises()

    expect(data.has(payloadId('workflows/closed.json'))).toBe(false)
    store.reset()
    await hydrateWith(backend)
    expect(store.getDraft('workflows/big.json')?.data).toBe(big)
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
    probe.onmessage = (event: MessageEvent<unknown>) => sent.push(event.data)
    const realSetItem = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation(
      (key: string, value: string) => {
        if (key === V3_INDEX_KEY)
          throw new DOMException('Quota exceeded', 'QuotaExceededError')
        realSetItem(key, value)
      },
    )
    failNextWrite()

    expect(
      store.saveDraft(path, '{"v":2}', meta, {
        minUpdatedAt: Date.now() + 1000,
      }),
    ).toBe(false)
    await vi.waitFor(() =>
      expect(sent).toContainEqual(
        expect.objectContaining({
          type: 'put',
          id: payloadId(path),
          payload: expect.objectContaining({ data: '{"v":1}' }),
        }),
      ),
    )

    expect(reportError).toHaveBeenCalledWith(
      expect.any(DOMException),
      expect.objectContaining({
        errorType: 'workflow_draft_indexeddb_write_failed',
      }),
    )
    expect(data.get(payloadId(path))?.data).toBe('{"v":1}')
    expect(
      rescueKeysFor(payloadId(path)).map((key) => localStorage.getItem(key)),
    ).toContainEqual(expect.stringContaining('{\\"v\\":1}'))
    expect(JSON.stringify(sent)).not.toContain('v\\":2')
    expect(
      rescueKeysFor(payloadId(path)).map((key) => localStorage.getItem(key)),
    ).not.toContainEqual(expect.stringContaining('{\\"v\\":2}'))
  })
})
