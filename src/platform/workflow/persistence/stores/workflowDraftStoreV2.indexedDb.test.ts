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

  it('keeps a registered displaced graph past the orphan grace and restores it', async () => {
    const first = createMemoryBackend()
    await hydrateWith(first.backend)
    useWorkflowDraftStoreV2().saveDraft('workflows/d.json', '{"d":1}', {
      name: 'd',
      isTemporary: true,
    })
    await flushPromises()
    writeV3Index({})

    useWorkflowDraftStoreV2().reset()
    vi.setSystemTime(Date.now() + 2 * 60 * 60 * 1000)
    const second = createMemoryBackend({ seed: [...first.data] })
    await hydrateWith(second.backend)
    await flushPromises()
    expect(second.data.get(payloadId('workflows/d.json'))?.data).toBe('{"d":1}')

    const reader = useWorkflowDraftStoreV2()
    reader.getDraft('workflows/other.json')
    await flushPromises()
    expect(reader.getDraft('workflows/d.json')?.data).toBe('{"d":1}')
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

  it.for([
    { isModified: true, evict: true },
    { isModified: false, evict: false },
  ])(
    'preserves dirty and checkpoint drafts after hydration (modified: $isModified)',
    async ({ isModified, evict }) => {
      const { data, backend } = createMemoryBackend()
      await hydrateWith(backend)
      const store = useWorkflowDraftStoreV2()
      const path = 'workflows/protected.json'
      const graph = '{"nodes":[]}'
      expect(
        store.saveDraft(
          path,
          graph,
          {
            name: 'protected',
            isTemporary: false,
            isModified,
          },
          { evict },
        ),
      ).toBe(true)
      await flushPromises()
      store.reset()
      await hydrateWith(backend)

      expect(
        await store.reclaimDraftSpace({
          path: 'workflows/new.json',
          policy: { matchesSaved: () => true, isOpen: () => false },
        }),
      ).toBe(false)
      expect(data.get(payloadId(path))?.data).toBe(graph)
      expect(store.getDraft(path)?.isModified).toBe(isModified)
    },
  )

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
