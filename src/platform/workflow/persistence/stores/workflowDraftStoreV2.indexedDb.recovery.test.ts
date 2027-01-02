import { reportError } from '@comfyorg/telemetry/reportError'
import { describe, expect, it, vi } from 'vitest'

import type { DraftPayloadStorage } from '@/platform/workflow/persistence/base/draftPayloadStore'
import {
  draftPayloadStorage,
  hydrateDraftPayloads,
  resetDraftPayloadStoreForTests,
} from '@/platform/workflow/persistence/base/draftPayloadStore'
import { hashPath } from '@/platform/workflow/persistence/base/hashUtil'
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'

import { createIndexedDbDraftHarness } from './__tests__/workflowDraftIndexedDb'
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
} = createIndexedDbDraftHarness(localStorage)

vi.mock(import('@/scripts/api'))
vi.mock(import('@/scripts/app'))
vi.mock(import('@comfyorg/telemetry/reportError'))

function quota(): DOMException {
  return new DOMException('The quota has been exceeded.', 'QuotaExceededError')
}

function isLegacyPayloadKey(key: string): boolean {
  return key.startsWith(V2_PAYLOAD_PREFIX)
}

function legacyPayloadKeys(): string[] {
  return Object.keys(localStorage).filter(isLegacyPayloadKey)
}

function refuseIndexWhileLegacyPayloadsRemain(): void {
  const realSetItem = localStorage.setItem.bind(localStorage)
  vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
    if (
      key.startsWith(StorageKeys.prefixes.draftIndexV3) &&
      legacyPayloadKeys().length > 0
    )
      throw quota()
    realSetItem(key, value)
  })
}

function reportedErrorType([, options]: Parameters<
  typeof reportError
>): string {
  return options.errorType
}

function reportedErrorTypes(): string[] {
  return vi.mocked(reportError).mock.calls.map(reportedErrorType)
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
  let refusePut = false
  let refuseNextOpen = false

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
          if (refusePut) {
            refusePut = false
            throw new DOMException('Inactive', 'TransactionInactiveError')
          }
          if (!failWithNull) data.set(id, structuredClone(value))
        },
        delete: (id: string) => {
          if (!failWithNull) data.delete(id)
        },
        openCursor: () => request(() => null),
      }),
    }
    function request(compute: () => unknown): FakeRequest {
      const req: FakeRequest = {
        result: undefined,
        error: null,
        onsuccess: null,
        onerror: null,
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
        onupgradeneeded: null,
      }
      setTimeout(() => {
        if (refuseNextOpen) {
          refuseNextOpen = false
          req.error = new DOMException('Open refused', 'UnknownError')
          req.onerror?.()
          return
        }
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
                'InvalidStateError',
              )
            return transaction()
          },
        }
        connections.push(db)
        req.result = db
        req.onsuccess?.()
      })
      return req
    },
  }

  return {
    factory,
    data,
    connections,
    refuseNextPut: () => {
      refusePut = true
    },
    failNextTransactionWithNullError: () => {
      failNextWithNullError = true
    },
    refuseNextOpen: () => {
      refuseNextOpen = true
    },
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
  it('rescues an edit when put throws after the read but the transaction completes', async () => {
    const fake = await hydrateWithFakeIndexedDb()
    const path = 'workflows/inactive.json'
    const id = payloadId(path)
    const store = useWorkflowDraftStoreV2()
    const meta = { name: 'inactive', isTemporary: true }
    store.saveDraft(path, '{"v":1}', meta)
    await vi.waitFor(() =>
      expect(fake.data.get(id)).toMatchObject({ data: '{"v":1}' }),
    )
    fake.refuseNextPut()
    store.saveDraft(path, '{"v":2}', meta)
    await vi.waitFor(() => expect(rescueKeysFor(id)).toHaveLength(1))
    expect(fake.data.get(id)).toMatchObject({ data: '{"v":1}' })
    expect(store.getDraft(path)?.data).toBe('{"v":2}')
    store.saveDraft(path, '{"v":3}', meta)
    await vi.waitFor(() =>
      expect(fake.data.get(id)).toMatchObject({ data: '{"v":3}' }),
    )
  })

  it('keeps a draft readable when its copy fails before making room', async () => {
    const path = 'workflows/first.json'
    seedLegacyDraft({ path, data: '{}', updatedAt: 1 })
    localStorage.setItem(
      StorageKeys.draftIndex('other'),
      localStorage.getItem(V2_INDEX_KEY) ?? '',
    )
    localStorage.setItem(
      StorageKeys.prefixes.draftPayload + 'other:' + hashPath(path),
      JSON.stringify({ data: '{}', updatedAt: 1 }),
    )
    const { backend, passNextWrite, failNextWrite } = createMemoryBackend()
    passNextWrite()
    failNextWrite()
    refuseIndexWhileLegacyPayloadsRemain()
    await hydrateWith(backend)
    expect(draftPayloadStorage()).toBe('indexedDB')
    expect(useWorkflowDraftStoreV2().getDraft(path)?.data).toBe('{}')
  })

  it('keeps colliding owners through failed rollback and a checkpoint reorder', async () => {
    const first = 'workflows/ewip.json'
    const second = 'workflows/4hbab.json'
    const key = hashPath(first)
    expect(hashPath(second)).toBe(key)
    const suffix = key + ':' + second
    const meta = { name: 'draft', isTemporary: true, updatedAt: 1 }
    localStorage.setItem(
      V2_INDEX_KEY,
      JSON.stringify({
        v: 2,
        updatedAt: 1,
        order: [key, suffix],
        entries: {
          [key]: { ...meta, path: first },
          [suffix]: { ...meta, path: second },
        },
      }),
    )
    localStorage.setItem(
      `${V2_PAYLOAD_PREFIX}${key}`,
      JSON.stringify({ data: '{"owner":"a"}', updatedAt: 1 }),
    )
    localStorage.setItem(
      `${V2_PAYLOAD_PREFIX}${suffix}`,
      JSON.stringify({ data: '{"owner":"b"}', updatedAt: 1 }),
    )
    const put = localStorage.setItem.bind(localStorage)
    const spy = vi
      .spyOn(localStorage, 'setItem')
      .mockImplementation((name, value) => {
        if (name === V3_INDEX_KEY || isLegacyPayloadKey(name)) throw quota()
        put(name, value)
      })
    const { backend } = createMemoryBackend()
    await hydrateWith(backend)
    spy.mockRestore()
    const store = useWorkflowDraftStoreV2()
    expect(store.saveDraft(first, '{"new":true}', meta, { evict: false })).toBe(
      true,
    )
    store.reset()
    await hydrateWith(backend)
    expect(store.getDraft(second)?.data).toBe('{"owner":"b"}')
    expect(store.getDraft(first)?.data).toBe('{"new":true}')
  })

  it('keeps legacy payloads when a later migration cannot publish the index', async () => {
    writeV3Index({}, 1)
    seedLegacyDraft({
      path: 'workflows/later.json',
      data: '{"later":1}',
      updatedAt: 1000,
    })
    const realSetItem = localStorage.setItem.bind(localStorage)
    const refuseIndex = vi
      .spyOn(localStorage, 'setItem')
      .mockImplementation((key, value) => {
        if (key === V3_INDEX_KEY) throw quota()
        realSetItem(key, value)
      })
    const { backend } = createMemoryBackend()

    await hydrateWith(backend)

    expect(
      localStorage.getItem(
        `${V2_PAYLOAD_PREFIX}${hashPath('workflows/later.json')}`,
      ),
    ).not.toBeNull()
    refuseIndex.mockRestore()
    await hydrateWith(backend)
    expect(
      useWorkflowDraftStoreV2().getDraft('workflows/later.json')?.data,
    ).toBe('{"later":1}')
  })

  it('keeps a draft readable when its legacy key and the index are both refused', async () => {
    seedLegacyDraft({
      path: 'workflows/lost.json',
      data: '{"lost":1}',
      updatedAt: 1000,
    })
    const realSetItem = localStorage.setItem.bind(localStorage)
    const refuse = vi
      .spyOn(localStorage, 'setItem')
      .mockImplementation((key, value) => {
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
    const store = useWorkflowDraftStoreV2()
    expect(store.getDraft('workflows/lost.json')?.data).toBe('{"lost":1}')
    expect(
      store.saveDraft('workflows/next.json', '{}', {
        name: 'next',
        isTemporary: true,
      }),
    ).toBe(true)
    store.reset()
    await hydrateWith(backend)

    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('indexedDB')
    expect(
      useWorkflowDraftStoreV2().getDraft('workflows/lost.json')?.data,
    ).toBe('{"lost":1}')
  })

  it('preserves a suffixed legacy slot after a failed migration', async () => {
    const path = 'workflows/4hbab.json'
    const suffixedKey = `${hashPath(path)}:${path}`
    localStorage.setItem(
      V2_INDEX_KEY,
      JSON.stringify({
        v: 2,
        updatedAt: 2,
        order: [suffixedKey],
        entries: {
          [suffixedKey]: { path, name: 'b', isTemporary: true, updatedAt: 2 },
        },
      }),
    )
    localStorage.setItem(
      `${V2_PAYLOAD_PREFIX}${suffixedKey}`,
      JSON.stringify({ data: '{"b":2}', updatedAt: 2 }),
    )
    const realSetItem = localStorage.setItem.bind(localStorage)
    const refuse = vi
      .spyOn(localStorage, 'setItem')
      .mockImplementation((key, value) => {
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
      updatedAt: 1000,
    })
    const realSetItem = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key.startsWith(StorageKeys.prefixes.draftIndexV3)) throw quota()
      realSetItem(key, value)
    })

    await hydrateWith(createMemoryBackend().backend)

    expect(reportedErrorTypes()).toContain(
      'workflow_draft_localstorage_write_failed',
    )
    expect(reportedErrorTypes()).not.toContain(
      'workflow_draft_indexeddb_write_failed',
    )
  })

  it('reopens a closed IndexedDB connection instead of failing the save', async () => {
    const fake = await hydrateWithFakeIndexedDb()
    fake.connections[0].close()

    const saved = useWorkflowDraftStoreV2().saveDraft(
      'workflows/reopen.json',
      '{"reopen":1}',
      { name: 'reopen', isTemporary: true },
    )

    expect(saved).toBe(true)
    await vi.waitFor(() =>
      expect(fake.data.get(payloadId('workflows/reopen.json'))).toMatchObject({
        data: '{"reopen":1}',
      }),
    )
    expect(fake.connections).toHaveLength(2)
    expect(rescueKeysFor(payloadId('workflows/reopen.json'))).toEqual([])
    expect(reportError).not.toHaveBeenCalled()
  })

  it('does not reopen an owner-disposed backend for a started save', async () => {
    const fake = await hydrateWithFakeIndexedDb()
    expect(
      useWorkflowDraftStoreV2().saveDraft('workflows/disposed.json', '{}', {
        name: 'disposed',
        isTemporary: true,
      }),
    ).toBe(true)
    await Promise.resolve()
    resetDraftPayloadStoreForTests()
    await vi.runAllTimersAsync()
    expect(fake.data.size).toBe(0)
    expect(fake.connections).toHaveLength(1)
  })

  it('returns to IndexedDB after one refused reopen', async () => {
    const fake = await hydrateWithFakeIndexedDb()
    const store = useWorkflowDraftStoreV2()
    const path = 'workflows/refused.json'
    const meta = { name: 'refused', isTemporary: true }
    fake.connections[0].close()
    fake.refuseNextOpen()

    expect(store.saveDraft(path, '{"first":1}', meta)).toBe(true)
    await vi.waitFor(() =>
      expect(rescueKeysFor(payloadId(path))).toHaveLength(1),
    )
    expect(store.saveDraft(path, '{"second":2}', meta)).toBe(true)

    await vi.waitFor(() =>
      expect(fake.data.get(payloadId(path))).toMatchObject({
        data: '{"second":2}',
      }),
    )
    expect(fake.connections).toHaveLength(2)
  })

  it('reports a real error when IndexedDB fails a write with a null error', async () => {
    const fake = await hydrateWithFakeIndexedDb()
    fake.failNextTransactionWithNullError()

    useWorkflowDraftStoreV2().saveDraft('workflows/null.json', '{"null":1}', {
      name: 'null',
      isTemporary: true,
    })

    await vi.waitFor(() => expect(reportError).toHaveBeenCalled())
    const [error, options] = vi.mocked(reportError).mock.calls[0]
    expect(error).toBeInstanceOf(Error)
    expect(options.errorType).toBe('workflow_draft_indexeddb_write_failed')
    await vi.waitFor(() =>
      expect(rescueKeysFor(payloadId('workflows/null.json'))).toHaveLength(1),
    )
  })
})
