import { describe, expect, it, vi } from 'vitest'

import { reportError } from '@comfyorg/telemetry/reportError'

import { createIndexedDbDraftHarness } from './__tests__/workflowDraftIndexedDb'

import type { DraftPayloadStorage } from '@/platform/workflow/persistence/base/draftPayloadStore'
import {
  draftPayloadStorage,
  hydrateDraftPayloads,
  resetDraftPayloadStoreForTests
} from '@/platform/workflow/persistence/base/draftPayloadStore'
import { hashPath } from '@/platform/workflow/persistence/base/hashUtil'
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'
import { useWorkflowDraftStoreV2 } from './workflowDraftStoreV2'

const {
  V2_INDEX_KEY,
  V3_INDEX_KEY,
  writeV3Index,
  V2_PAYLOAD_PREFIX,
  payloadId,
  createMemoryBackend,
  rescueKeysFor,
  hydrateWith,
  seedLegacyDraft,
  legacyDraftKeys
} = createIndexedDbDraftHarness(localStorage)

vi.mock(import('@/scripts/api'))
vi.mock(import('@/scripts/app'))
vi.mock(import('@comfyorg/telemetry/reportError'))

function quota(): DOMException {
  return new DOMException('The quota has been exceeded.', 'QuotaExceededError')
}

function legacyPayloadKeys(): string[] {
  return Object.keys(localStorage).filter((key) =>
    key.startsWith(V2_PAYLOAD_PREFIX)
  )
}

function refuseIndexWhileLegacyPayloadsRemain(): void {
  const realSetItem = localStorage.setItem.bind(localStorage)
  vi.spyOn(localStorage, 'setItem').mockImplementation(
    (key: string, value: string) => {
      if (
        key.startsWith(StorageKeys.prefixes.draftIndexV3) &&
        legacyPayloadKeys().length > 0
      )
        throw quota()
      realSetItem(key, value)
    }
  )
}

function reportedErrorTypes(): string[] {
  return vi
    .mocked(reportError)
    .mock.calls.map(([, options]) => options.errorType)
}

type Listener = (() => void) | null

interface FakeRequest {
  result: unknown
  error: DOMException | null
  onsuccess: Listener
  onerror: Listener
}

function createFakeIndexedDb() {
  const data = new Map<string, unknown>()
  const connections: { closed: boolean; close(): void }[] = []
  let failNextWithNullError = false

  function transaction() {
    const failWithNull = failNextWithNullError
    failNextWithNullError = false
    let pending = 0
    const tx = {
      error: null as DOMException | null,
      oncomplete: null as Listener,
      onerror: null as Listener,
      onabort: null as Listener,
      abort: () => setTimeout(() => tx.onabort?.()),
      objectStore: () => ({
        get: (id: string) => request(() => structuredClone(data.get(id))),
        getAllKeys: () => request(() => [...data.keys()]),
        getAll: () => request(() => [...data.values()]),
        put: (value: unknown, id: string) => {
          if (!failWithNull) data.set(id, structuredClone(value))
        },
        delete: (id: string) => {
          if (!failWithNull) data.delete(id)
        },
        openCursor: () => request(() => null)
      })
    }
    function request(compute: () => unknown): FakeRequest {
      const req: FakeRequest = {
        result: undefined,
        error: null,
        onsuccess: null,
        onerror: null
      }
      pending++
      setTimeout(() => {
        req.result = compute()
        req.onsuccess?.()
        if (--pending > 0) return
        setTimeout(() => (failWithNull ? tx.onerror?.() : tx.oncomplete?.()))
      })
      return req
    }
    return tx
  }

  const factory = {
    open: () => {
      const req: FakeRequest & { onupgradeneeded: Listener } = {
        result: undefined,
        error: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null
      }
      setTimeout(() => {
        const db = {
          closed: false,
          onversionchange: null as Listener,
          onclose: null as Listener,
          objectStoreNames: { contains: () => true },
          close() {
            db.closed = true
          },
          transaction() {
            if (db.closed)
              throw new DOMException(
                "IDBDatabase.transaction: Can't start a transaction on a closed database",
                'InvalidStateError'
              )
            return transaction()
          }
        }
        connections.push(db)
        req.result = db
        req.onsuccess?.()
      })
      return req
    }
  }

  return {
    factory,
    data,
    connections,
    failNextTransactionWithNullError: () => {
      failNextWithNullError = true
    }
  }
}

async function hydrateWithFakeIndexedDb() {
  const fake = createFakeIndexedDb()
  vi.stubGlobal('indexedDB', fake.factory)
  resetDraftPayloadStoreForTests({ next: 'pending' })
  await hydrateDraftPayloads()
  expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('indexedDB')
  return fake
}

describe('IndexedDB draft store recovery', () => {
  it('migrates legacy drafts when the new index only fits after their payloads move', async () => {
    seedLegacyDraft({
      path: 'workflows/full1.json',
      data: '{"full":1}',
      updatedAt: 1000
    })
    seedLegacyDraft({
      path: 'workflows/full2.json',
      data: '{"full":2}',
      updatedAt: 2000
    })
    refuseIndexWhileLegacyPayloadsRemain()
    const { data, backend } = createMemoryBackend()

    await hydrateWith(backend)
    const store = useWorkflowDraftStoreV2()

    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('indexedDB')
    expect(data.get(payloadId('workflows/full1.json'))?.data).toBe('{"full":1}')
    expect(legacyDraftKeys()).toEqual([])
    expect(store.getDraft('workflows/full1.json')?.data).toBe('{"full":1}')
    expect(store.getDraft('workflows/full2.json')?.data).toBe('{"full":2}')
  })

  it('puts freed legacy payloads back when the new index still does not fit', async () => {
    seedLegacyDraft({
      path: 'workflows/stuck.json',
      data: '{"stuck":1}',
      updatedAt: 1000
    })
    const realSetItem = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation(
      (key: string, value: string) => {
        if (key.startsWith(StorageKeys.prefixes.draftIndexV3)) throw quota()
        realSetItem(key, value)
      }
    )
    const { data, backend } = createMemoryBackend()

    await hydrateWith(backend)

    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('localStorage')
    expect(localStorage.getItem(V2_INDEX_KEY)).not.toBeNull()
    expect(
      localStorage.getItem(
        `${V2_PAYLOAD_PREFIX}${hashPath('workflows/stuck.json')}`
      )
    ).not.toBeNull()
    expect(data.size).toBe(0)
    expect(
      useWorkflowDraftStoreV2().getDraft('workflows/stuck.json')?.data
    ).toBe('{"stuck":1}')
  })

  it('keeps restored legacy payloads when a later migration cannot publish the index', async () => {
    writeV3Index({}, 1)
    seedLegacyDraft({
      path: 'workflows/later.json',
      data: '{"later":1}',
      updatedAt: 1000
    })
    const realSetItem = localStorage.setItem.bind(localStorage)
    const refuseIndex = vi
      .spyOn(localStorage, 'setItem')
      .mockImplementation((key: string, value: string) => {
        if (key === V3_INDEX_KEY) throw quota()
        realSetItem(key, value)
      })
    const { backend } = createMemoryBackend()

    await hydrateWith(backend)

    expect(
      localStorage.getItem(
        `${V2_PAYLOAD_PREFIX}${hashPath('workflows/later.json')}`
      )
    ).not.toBeNull()
    refuseIndex.mockRestore()
    await hydrateWith(backend)
    expect(
      useWorkflowDraftStoreV2().getDraft('workflows/later.json')?.data
    ).toBe('{"later":1}')
  })

  it('recovers a moved draft whose legacy payload could not be put back', async () => {
    seedLegacyDraft({
      path: 'workflows/lost.json',
      data: '{"lost":1}',
      updatedAt: 1000
    })
    const realSetItem = localStorage.setItem.bind(localStorage)
    const refuse = vi
      .spyOn(localStorage, 'setItem')
      .mockImplementation((key: string, value: string) => {
        if (
          key.startsWith(StorageKeys.prefixes.draftIndexV3) ||
          key.startsWith(V2_PAYLOAD_PREFIX)
        )
          throw quota()
        realSetItem(key, value)
      })
    const { backend } = createMemoryBackend()

    await hydrateWith(backend)
    refuse.mockRestore()
    await hydrateWith(backend)

    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('indexedDB')
    expect(
      useWorkflowDraftStoreV2().getDraft('workflows/lost.json')?.data
    ).toBe('{"lost":1}')
  })

  it('recovers a moved draft whose slot key changed during the failed migration', async () => {
    const path = 'workflows/4hbab.json'
    const suffixedKey = `${hashPath(path)}:${path}`
    localStorage.setItem(
      V2_INDEX_KEY,
      JSON.stringify({
        v: 2,
        updatedAt: 2,
        order: [suffixedKey],
        entries: {
          [suffixedKey]: { path, name: 'b', isTemporary: true, updatedAt: 2 }
        }
      })
    )
    localStorage.setItem(
      `${V2_PAYLOAD_PREFIX}${suffixedKey}`,
      JSON.stringify({ data: '{"b":2}', updatedAt: 2 })
    )
    const realSetItem = localStorage.setItem.bind(localStorage)
    const refuse = vi
      .spyOn(localStorage, 'setItem')
      .mockImplementation((key: string, value: string) => {
        if (
          key.startsWith(StorageKeys.prefixes.draftIndexV3) ||
          key.startsWith(V2_PAYLOAD_PREFIX)
        )
          throw quota()
        realSetItem(key, value)
      })
    const { backend } = createMemoryBackend()

    await hydrateWith(backend)
    refuse.mockRestore()
    await hydrateWith(backend)

    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('indexedDB')
    expect(useWorkflowDraftStoreV2().getDraft(path)?.data).toBe('{"b":2}')
  })

  it('reports a full localStorage during migration as a localStorage failure', async () => {
    seedLegacyDraft({
      path: 'workflows/label.json',
      data: '{"label":1}',
      updatedAt: 1000
    })
    const realSetItem = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation(
      (key: string, value: string) => {
        if (key.startsWith(StorageKeys.prefixes.draftIndexV3)) throw quota()
        realSetItem(key, value)
      }
    )

    await hydrateWith(createMemoryBackend().backend)

    expect(reportedErrorTypes()).toContain(
      'workflow_draft_localstorage_write_failed'
    )
    expect(reportedErrorTypes()).not.toContain(
      'workflow_draft_indexeddb_write_failed'
    )
  })

  it('reopens a closed IndexedDB connection instead of failing the save', async () => {
    const fake = await hydrateWithFakeIndexedDb()
    fake.connections[0].close()

    const saved = useWorkflowDraftStoreV2().saveDraft(
      'workflows/reopen.json',
      '{"reopen":1}',
      { name: 'reopen', isTemporary: true }
    )

    expect(saved).toBe(true)
    await vi.waitFor(() =>
      expect(
        (
          fake.data.get(payloadId('workflows/reopen.json')) as
            | { data: string }
            | undefined
        )?.data
      ).toBe('{"reopen":1}')
    )
    expect(fake.connections).toHaveLength(2)
    expect(rescueKeysFor(payloadId('workflows/reopen.json'))).toEqual([])
    expect(reportError).not.toHaveBeenCalled()
  })

  it('reports a real error when IndexedDB fails a write with a null error', async () => {
    const fake = await hydrateWithFakeIndexedDb()
    fake.failNextTransactionWithNullError()

    useWorkflowDraftStoreV2().saveDraft('workflows/null.json', '{"null":1}', {
      name: 'null',
      isTemporary: true
    })

    await vi.waitFor(() => expect(reportError).toHaveBeenCalled())
    const [error, options] = vi.mocked(reportError).mock.calls[0]
    expect(error).toBeInstanceOf(Error)
    expect(options.errorType).toBe('workflow_draft_indexeddb_write_failed')
    await vi.waitFor(() =>
      expect(rescueKeysFor(payloadId('workflows/null.json'))).toHaveLength(1)
    )
  })
})
