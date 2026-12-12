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
import { api } from '@/scripts/api'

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
  secureUnconfirmedPayloads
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

function createMemoryBackend(seed: [string, DraftPayloadV2][] = []) {
  const data = new Map<string, DraftPayloadV2>(seed)
  const backend: DraftPayloadBackend = {
    loadAll: vi.fn(async () => new Map(data)),
    put: vi.fn(async (id: string, payload: DraftPayloadV2) => {
      data.set(id, structuredClone(payload))
    }),
    delete: vi.fn(async (id: string) => {
      data.delete(id)
    }),
    clear: vi.fn(async () => {
      data.clear()
    })
  }
  return { data, backend }
}

async function hydrateWith(backend: DraftPayloadBackend): Promise<void> {
  resetDraftPayloadStoreForTests('pending')
  await hydrateDraftPayloads(async () => backend)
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

function seedLegacyDraft(path: string, data: string, updatedAt: number): void {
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

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('workflowDraftStoreV2 with IndexedDB payloads', () => {
  beforeEach(() => {
    api.clientId = 'test-client'
    api.initialClientId = 'test-client'
    localStorage.clear()
    sessionStorage.clear()
    resetStorageAvailable()
  })

  afterEach(() => {
    resetDraftPayloadStoreForTests()
    localStorage.clear()
  })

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
    await hydrateWith(createMemoryBackend([...first.data]).backend)

    expect(useWorkflowDraftStoreV2().getDraft('workflows/b.json')?.data).toBe(
      '{"b":1}'
    )
  })

  it('moves localStorage drafts into IndexedDB and frees their keys', async () => {
    seedLegacyDraft('workflows/old1.json', '{"old":1}', 1000)
    seedLegacyDraft('workflows/old2.json', '{"old":2}', 2000)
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
    seedLegacyDraft('workflows/c.json', '{"stale":true}', 1000)
    const { data, backend } = createMemoryBackend([
      [
        payloadId('workflows/c.json'),
        { data: '{"fresh":true}', updatedAt: 5000 }
      ]
    ])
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
    seedLegacyDraft('workflows/d.json', '{"d":1}', 1000)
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
    resetDraftPayloadStoreForTests('pending')
    await hydrateDraftPayloads(async () => {
      throw new DOMException('blocked', 'SecurityError')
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
    seedLegacyDraft('workflows/f.json', '{"f":1}', 1000)
    resetDraftPayloadStoreForTests('pending')
    const store = useWorkflowDraftStoreV2()

    expect(store.getMostRecentPath()).toBeNull()
    expect(
      store.saveDraft('workflows/g.json', '{}', {
        name: 'g',
        isTemporary: true
      })
    ).toBe(false)

    await hydrateDraftPayloads(async () => createMemoryBackend().backend)

    expect(store.getMostRecentPath()).toBe('workflows/f.json')
    expect(store.getDraft('workflows/f.json')?.data).toBe('{"f":1}')
  })

  it('keeps a localStorage copy when the IndexedDB write fails and recovers it', async () => {
    const { data, backend } = createMemoryBackend()
    vi.mocked(backend.put).mockRejectedValueOnce(
      new DOMException('Quota exceeded', 'QuotaExceededError')
    )
    await hydrateWith(backend)

    useWorkflowDraftStoreV2().saveDraft('workflows/h.json', '{"h":1}', {
      name: 'h',
      isTemporary: true
    })
    await flushPromises()

    const rescueKey = `${StorageKeys.prefixes.draftPayloadRescue}${payloadId('workflows/h.json')}`
    expect(data.has(payloadId('workflows/h.json'))).toBe(false)
    expect(localStorage.getItem(rescueKey)).toContain('{\\"h\\":1}')

    useWorkflowDraftStoreV2().reset()
    await hydrateWith(backend)

    expect(data.get(payloadId('workflows/h.json'))?.data).toBe('{"h":1}')
    expect(localStorage.getItem(rescueKey)).toBeNull()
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
    const { backend } = createMemoryBackend()
    vi.mocked(backend.put).mockReturnValue(new Promise<void>(() => {}))
    await hydrateWith(backend)
    useWorkflowDraftStoreV2().saveDraft('workflows/i.json', '{"i":1}', {
      name: 'i',
      isTemporary: true
    })
    const rescueKey = `${StorageKeys.prefixes.draftPayloadRescue}${payloadId('workflows/i.json')}`
    expect(localStorage.getItem(rescueKey)).toBeNull()

    expect(secureUnconfirmedPayloads()).toBe(true)
    expect(localStorage.getItem(rescueKey)).toContain('{\\"i\\":1}')

    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })
    expect(secureUnconfirmedPayloads()).toBe(false)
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
    resetDraftPayloadStoreForTests('pending')
    const hydrated = hydrateDraftPayloads(async () => backend)

    const otherTab = new BroadcastChannel('comfy-workflow-drafts')
    onTestFinished(() => otherTab.close())
    otherTab.postMessage({
      type: 'put',
      id: payloadId(path),
      payload: { data: '{"late":true}', updatedAt: Date.now() }
    })
    await vi.waitFor(() => expect(backend.loadAll).toHaveBeenCalled())
    await flushPromises()
    await flushPromises()
    releaseLoad()
    await hydrated

    expect(readMirroredPayload(payloadId(path))?.data).toBe('{"late":true}')
  })

  it('stays pending until migrated drafts are in the index', async () => {
    seedLegacyDraft('workflows/j.json', '{"j":1}', 1000)
    const { backend } = createMemoryBackend()
    let releasePut = () => {}
    vi.mocked(backend.put).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releasePut = resolve
        })
    )
    resetDraftPayloadStoreForTests('pending')
    const hydrated = hydrateDraftPayloads(async () => backend)
    await vi.waitFor(() => expect(backend.put).toHaveBeenCalled())

    expect(isDraftPayloadStoreReady()).toBe(false)
    expect(useWorkflowDraftStoreV2().getMostRecentPath()).toBeNull()

    releasePut()
    await hydrated
    expect(isDraftPayloadStoreReady()).toBe(true)
    expect(useWorkflowDraftStoreV2().getDraft('workflows/j.json')?.data).toBe(
      '{"j":1}'
    )
  })

  it('applies a sign-out clear that lands while hydrating', async () => {
    const { data, backend } = createMemoryBackend([
      [payloadId('workflows/k.json'), { data: '{"k":1}', updatedAt: 1 }]
    ])
    let releaseLoad = () => {}
    vi.mocked(backend.loadAll).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseLoad = () => resolve(new Map(data))
        })
    )
    resetDraftPayloadStoreForTests('pending')
    const hydrated = hydrateDraftPayloads(async () => backend)
    await vi.waitFor(() => expect(backend.loadAll).toHaveBeenCalled())

    clearMirroredPayloads()
    releaseLoad()
    await hydrated

    expect(readMirroredPayload(payloadId('workflows/k.json'))).toBeNull()
    expect(data.size).toBe(0)
  })
})
