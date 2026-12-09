import type { MockInstance } from 'vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { reportError } from '@comfyorg/telemetry/reportError'
import { api } from '@/scripts/api'

import {
  createEmptyIndex,
  upsertEntry
} from '@/platform/workflow/persistence/base/draftCacheV2'
import { MAX_DRAFTS } from '@/platform/workflow/persistence/base/draftTypes'
import { hashPath } from '@/platform/workflow/persistence/base/hashUtil'
import {
  readIndex,
  resetStorageAvailable
} from '@/platform/workflow/persistence/base/storageIO'
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { useWorkflowDraftStoreV2 } from './workflowDraftStoreV2'

vi.mock(import('@/scripts/api'))

beforeEach(() => {
  api.clientId = 'test-client'
  api.initialClientId = 'test-client'
})

vi.mock(import('@/scripts/app'))

const reportErrorMock = vi.hoisted(() => vi.fn<typeof reportError>())
vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: reportErrorMock
}))

const WORKSPACE = 'personal'
const COLLIDING_PATH_A = 'workflows/ewip.json'
const COLLIDING_PATH_B = 'workflows/4hbab.json'
const INDEX_KEY = StorageKeys.draftIndex(WORKSPACE)
const PAYLOAD_PREFIX = `${StorageKeys.prefixes.draftPayload}${WORKSPACE}:`

function payloadKey(path: string): string {
  return `${PAYLOAD_PREFIX}${hashPath(path)}`
}

function quotaError(): DOMException {
  return new DOMException('Quota exceeded', 'QuotaExceededError')
}

let activeSpy: MockInstance | null = null

function withQuotaMock(
  predicate: (key: string, value: string) => boolean
): MockInstance {
  const realSetItem = localStorage.setItem.bind(localStorage)
  activeSpy = vi
    .spyOn(localStorage, 'setItem')
    .mockImplementation((key: string, value: string) => {
      if (predicate(key, value)) throw quotaError()
      return realSetItem(key, value)
    })
  return activeSpy
}

function failPayloadWrites(failTimes = Infinity): MockInstance {
  let failed = 0
  return withQuotaMock((key) => {
    if (key.startsWith(PAYLOAD_PREFIX) && failed < failTimes) {
      failed++
      return true
    }
    return false
  })
}

function saveNumberedDrafts(
  store: ReturnType<typeof useWorkflowDraftStoreV2>,
  count: number
): void {
  Array.from({ length: count }, (_, i) => i).forEach((i) => {
    expect(
      store.saveDraft(`workflows/draft${i}.json`, `{"id":${i}}`, {
        name: `draft${i}`,
        isTemporary: true
      })
    ).toBe(true)
  })
}

describe('workflowDraftStoreV2', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    resetStorageAvailable()
    activeSpy = null
  })

  afterEach(() => {
    activeSpy = null
    localStorage.clear()
    sessionStorage.clear()
  })

  it('does not rewrite the persisted index during a fresh read of a missing payload', () => {
    const store = useWorkflowDraftStoreV2()
    const path = 'workflows/missing.json'
    store.saveDraft(path, '{}', { name: 'missing', isTemporary: true })
    localStorage.removeItem(payloadKey(path))
    const { index } = upsertEntry(
      readIndex(WORKSPACE) ?? createEmptyIndex(),
      'workflows/another-tab.json',
      { name: 'another-tab', isTemporary: true, updatedAt: Date.now() }
    )
    localStorage.setItem(INDEX_KEY, JSON.stringify(index))
    const persistedIndex = localStorage.getItem(INDEX_KEY)

    expect(store.getDraft(path, { fresh: true })).toBeNull()
    expect(localStorage.getItem(INDEX_KEY)).toBe(persistedIndex)
  })

  describe('saveDraft', () => {
    it('saves draft to localStorage with separate payload', () => {
      const store = useWorkflowDraftStoreV2()

      const result = store.saveDraft('workflows/test.json', '{"nodes":[]}', {
        name: 'test',
        isTemporary: true
      })

      expect(result).toBe(true)

      const index = readIndex(WORKSPACE)
      expect(index?.v).toBe(2)
      expect(index?.order).toHaveLength(1)

      const payloadKeys = Object.keys(localStorage).filter((k) =>
        k.startsWith(PAYLOAD_PREFIX)
      )
      expect(payloadKeys).toHaveLength(1)
    })

    it('refuses to save when no native storage can be read', () => {
      const denied = () => {
        throw new DOMException('Access is denied', 'SecurityError')
      }
      const local = vi
        .spyOn(window, 'localStorage', 'get')
        .mockImplementation(denied)
      const session = vi
        .spyOn(window, 'sessionStorage', 'get')
        .mockImplementation(denied)
      const store = useWorkflowDraftStoreV2()

      const saved = store.saveDraft('workflows/volatile.json', '{"nodes":[]}', {
        name: 'volatile',
        isTemporary: true
      })
      local.mockRestore()
      session.mockRestore()

      expect(saved).toBe(false)
    })

    it('updates existing draft', () => {
      const store = useWorkflowDraftStoreV2()

      store.saveDraft('workflows/test.json', '{"nodes":[]}', {
        name: 'test',
        isTemporary: true
      })

      store.saveDraft('workflows/test.json', '{"nodes":[1,2,3]}', {
        name: 'test-updated',
        isTemporary: false
      })

      const draft = store.getDraft('workflows/test.json')
      expect(draft).not.toBeNull()
      expect(draft!.data).toBe('{"nodes":[1,2,3]}')
      expect(draft!.name).toBe('test-updated')
      expect(draft!.isTemporary).toBe(false)
      expect(draft!.updatedAt).toEqual(expect.any(Number))
    })

    it('retains CRDT lineage when draft content changes', () => {
      const store = useWorkflowDraftStoreV2()
      const path = 'workflows/test.json'

      store.saveDraft(path, '{"nodes":[]}', {
        name: 'test',
        isTemporary: true
      })
      store.setLineage(path, { workflowId: 'wf-1', lineageSeq: 12 })
      store.saveDraft(path, '{"nodes":[1]}', {
        name: 'test',
        isTemporary: true
      })

      expect(store.getDraft(path)?.lineage).toEqual({
        workflowId: 'wf-1',
        lineageSeq: 12
      })
    })

    it('keeps each colliding path on its own draft', () => {
      const store = useWorkflowDraftStoreV2()

      store.saveDraft(COLLIDING_PATH_A, '{"nodes":["a"]}', {
        name: 'a',
        isTemporary: false
      })
      store.saveDraft(COLLIDING_PATH_B, '{"nodes":["b"]}', {
        name: 'b',
        isTemporary: false
      })

      store.reset()

      expect(store.getDraft(COLLIDING_PATH_A)).toMatchObject({
        data: '{"nodes":["a"]}',
        name: 'a'
      })
      expect(store.getDraft(COLLIDING_PATH_B)).toMatchObject({
        data: '{"nodes":["b"]}',
        name: 'b'
      })
    })

    it('removes only the named draft of a colliding pair', () => {
      const store = useWorkflowDraftStoreV2()

      store.saveDraft(COLLIDING_PATH_A, '{"nodes":["a"]}', {
        name: 'a',
        isTemporary: false
      })
      store.saveDraft(COLLIDING_PATH_B, '{"nodes":["b"]}', {
        name: 'b',
        isTemporary: false
      })

      store.removeDraft(COLLIDING_PATH_A)
      store.reset()

      expect(store.getDraft(COLLIDING_PATH_A)).toBeNull()
      expect(store.getDraft(COLLIDING_PATH_B)).toMatchObject({
        data: '{"nodes":["b"]}',
        name: 'b'
      })
    })

    it('writes CRDT lineage to the colliding path it names', () => {
      const store = useWorkflowDraftStoreV2()

      store.saveDraft(COLLIDING_PATH_A, '{"nodes":["a"]}', {
        name: 'a',
        isTemporary: false
      })
      store.saveDraft(COLLIDING_PATH_B, '{"nodes":["b"]}', {
        name: 'b',
        isTemporary: false
      })

      store.setLineage(COLLIDING_PATH_B, {
        workflowId: 'wf-b',
        lineageSeq: 7
      })
      store.saveDraft(COLLIDING_PATH_B, '{"nodes":["b","b2"]}', {
        name: 'b',
        isTemporary: false
      })
      store.reset()

      expect(store.getDraft(COLLIDING_PATH_B)).toMatchObject({
        data: '{"nodes":["b","b2"]}',
        lineage: { workflowId: 'wf-b', lineageSeq: 7 }
      })
      expect(store.getDraft(COLLIDING_PATH_A)).toMatchObject({
        data: '{"nodes":["a"]}'
      })
      expect(store.getDraft(COLLIDING_PATH_A)?.lineage).toBeUndefined()
    })

    it('applies a lineage set before the first save to that path', () => {
      const store = useWorkflowDraftStoreV2()

      store.setLineage(COLLIDING_PATH_A, { workflowId: 'wf-a', lineageSeq: 3 })
      store.saveDraft(COLLIDING_PATH_A, '{"nodes":["a"]}', {
        name: 'a',
        isTemporary: false
      })
      store.reset()

      expect(store.getDraft(COLLIDING_PATH_A)).toMatchObject({
        data: '{"nodes":["a"]}',
        lineage: { workflowId: 'wf-a', lineageSeq: 3 }
      })
    })

    it('does not stamp an undrafted path lineage onto a colliding draft', () => {
      const store = useWorkflowDraftStoreV2()

      store.setLineage(COLLIDING_PATH_A, { workflowId: 'wf-a', lineageSeq: 3 })
      store.saveDraft(COLLIDING_PATH_B, '{"nodes":["b"]}', {
        name: 'b',
        isTemporary: false
      })
      store.reset()

      expect(store.getDraft(COLLIDING_PATH_B)).toMatchObject({
        data: '{"nodes":["b"]}'
      })
      expect(store.getDraft(COLLIDING_PATH_B)?.lineage).toBeUndefined()
    })

    it('leaves a renamed draft lineage off a new workflow at the old path', () => {
      const store = useWorkflowDraftStoreV2()

      store.setLineage(COLLIDING_PATH_A, { workflowId: 'wf-a', lineageSeq: 4 })
      store.saveDraft(COLLIDING_PATH_A, '{"nodes":["a"]}', {
        name: 'a',
        isTemporary: false
      })
      store.moveDraft(COLLIDING_PATH_A, 'workflows/renamed.json', 'renamed')

      store.saveDraft(COLLIDING_PATH_A, '{"nodes":["new"]}', {
        name: 'new',
        isTemporary: false
      })
      store.reset()

      expect(store.getDraft(COLLIDING_PATH_A)).toMatchObject({
        data: '{"nodes":["new"]}'
      })
      expect(store.getDraft(COLLIDING_PATH_A)?.lineage).toBeUndefined()
      expect(store.getDraft('workflows/renamed.json')?.lineage).toEqual({
        workflowId: 'wf-a',
        lineageSeq: 4
      })
    })

    it('renames onto a free same-hash path without a second payload write', () => {
      const store = useWorkflowDraftStoreV2()

      store.saveDraft(COLLIDING_PATH_A, '{"nodes":["a"]}', {
        name: 'a',
        isTemporary: false
      })

      const payloadWrites = () =>
        vi
          .mocked(localStorage.setItem)
          .mock.calls.filter(([key]) => key.startsWith(PAYLOAD_PREFIX)).length

      const realSetItem = localStorage.setItem.bind(localStorage)
      activeSpy = vi
        .spyOn(localStorage, 'setItem')
        .mockImplementation((key, value) => realSetItem(key, value))

      store.moveDraft(COLLIDING_PATH_A, COLLIDING_PATH_B, 'renamed')

      expect(payloadWrites()).toBe(0)
      store.reset()
      expect(store.getDraft(COLLIDING_PATH_B)).toMatchObject({
        data: '{"nodes":["a"]}',
        name: 'renamed'
      })
      expect(store.getDraft(COLLIDING_PATH_A)).toBeNull()
    })

    it('renames a colliding draft without disturbing its neighbour', () => {
      const store = useWorkflowDraftStoreV2()

      store.saveDraft(COLLIDING_PATH_A, '{"nodes":["a"]}', {
        name: 'a',
        isTemporary: false
      })
      store.saveDraft(COLLIDING_PATH_B, '{"nodes":["b"]}', {
        name: 'b',
        isTemporary: false
      })

      store.moveDraft(COLLIDING_PATH_B, 'workflows/renamed.json', 'renamed')
      store.reset()

      expect(store.getDraft('workflows/renamed.json')).toMatchObject({
        data: '{"nodes":["b"]}',
        name: 'renamed'
      })
      expect(store.getDraft(COLLIDING_PATH_B)).toBeNull()
      expect(store.getDraft(COLLIDING_PATH_A)).toMatchObject({
        data: '{"nodes":["a"]}',
        name: 'a'
      })
    })

    it('does not rewrite a draft when its CRDT lineage is unchanged', () => {
      const store = useWorkflowDraftStoreV2()
      const path = 'workflows/test.json'
      const lineage = { workflowId: 'wf-1', lineageSeq: 12 }
      store.saveDraft(path, '{"nodes":[]}', {
        name: 'test',
        isTemporary: true
      })
      store.setLineage(path, lineage)
      const setItemSpy = vi.spyOn(localStorage, 'setItem')

      store.setLineage(path, lineage)

      expect(setItemSpy).not.toHaveBeenCalled()
    })

    it('keeps payload updatedAt stable when only recency is refreshed', () => {
      const store = useWorkflowDraftStoreV2()

      store.saveDraft('workflows/a.json', '{"id":"a"}', {
        name: 'a',
        isTemporary: true
      })
      const initialUpdatedAt = store.getDraft('workflows/a.json')!.updatedAt

      vi.advanceTimersByTime(60_000)
      store.saveDraft('workflows/b.json', '{"id":"b"}', {
        name: 'b',
        isTemporary: true
      })
      expect(store.getMostRecentPath()).toBe('workflows/b.json')

      vi.advanceTimersByTime(60_000)
      store.markDraftUsed('workflows/a.json')

      expect(store.getDraft('workflows/a.json')!.updatedAt).toBe(
        initialUpdatedAt
      )
      expect(store.getMostRecentPath()).toBe('workflows/a.json')
    })

    it('keeps all parked workflows when saving the 33rd draft', () => {
      const store = useWorkflowDraftStoreV2()

      saveNumberedDrafts(store, MAX_DRAFTS)

      expect(
        store.saveDraft('workflows/draft32.json', '{"id":32}', {
          name: 'draft32',
          isTemporary: true
        })
      ).toBe(true)
      expect(readIndex(WORKSPACE)?.order).toHaveLength(MAX_DRAFTS + 1)
      expect(store.getDraft('workflows/draft0.json')?.data).toBe('{"id":0}')
      expect(store.getDraft('workflows/draft32.json')?.data).toBe('{"id":32}')
    })

    it('updates a recovery draft after ordinary saves exceed the legacy limit', () => {
      const store = useWorkflowDraftStoreV2()
      saveNumberedDrafts(store, MAX_DRAFTS + 1)

      expect(
        store.saveDraft(
          'workflows/draft0.json',
          '{"id":0,"checkpoint":true}',
          { name: 'draft0', isTemporary: true },
          { evict: false }
        )
      ).toBe(true)
      expect(store.getDraft('workflows/draft0.json')?.data).toBe(
        '{"id":0,"checkpoint":true}'
      )
      expect(readIndex(WORKSPACE)?.order).toHaveLength(MAX_DRAFTS + 1)
    })

    it('adds a recovery draft after ordinary saves exceed the legacy limit', () => {
      const store = useWorkflowDraftStoreV2()
      saveNumberedDrafts(store, MAX_DRAFTS + 1)

      expect(
        store.saveDraft(
          'workflows/recovery.json',
          '{"recovered":true}',
          { name: 'recovery', isTemporary: true },
          { evict: false }
        )
      ).toBe(true)
      expect(store.getDraft('workflows/recovery.json')?.data).toBe(
        '{"recovered":true}'
      )
      expect(readIndex(WORKSPACE)?.order).toHaveLength(MAX_DRAFTS + 2)
    })

    it('keeps older drafts when an incoming payload hits quota', () => {
      const store = useWorkflowDraftStoreV2()
      store.saveDraft('workflows/first.json', '{"id":"first"}', {
        name: 'first',
        isTemporary: true
      })
      store.saveDraft('workflows/second.json', '{"id":"second"}', {
        name: 'second',
        isTemporary: true
      })
      failPayloadWrites()

      const result = store.saveDraft('workflows/new.json', '{"id":"new"}', {
        name: 'new',
        isTemporary: true
      })

      expect(result).toBe(false)
      expect(store.getDraft('workflows/first.json')?.data).toBe(
        '{"id":"first"}'
      )
      expect(store.getDraft('workflows/second.json')?.data).toBe(
        '{"id":"second"}'
      )
      expect(store.getDraft('workflows/new.json')).toBeNull()
    })

    it('persists a later workflow after one quota failure', () => {
      const store = useWorkflowDraftStoreV2()
      store.saveDraft('workflows/parked.json', '{"id":"parked"}', {
        name: 'parked',
        isTemporary: true
      })
      failPayloadWrites(1)

      expect(
        store.saveDraft('workflows/failed.json', '{"id":"failed"}', {
          name: 'failed',
          isTemporary: true
        })
      ).toBe(false)
      expect(
        store.saveDraft('workflows/recovered.json', '{"id":"recovered"}', {
          name: 'recovered',
          isTemporary: true
        })
      ).toBe(true)

      expect(store.getDraft('workflows/parked.json')).not.toBeNull()
      expect(store.getDraft('workflows/failed.json')).toBeNull()
      expect(store.getDraft('workflows/recovered.json')?.data).toBe(
        '{"id":"recovered"}'
      )
    })

    it('keeps every existing draft when a new index entry cannot be written', () => {
      const store = useWorkflowDraftStoreV2()
      saveNumberedDrafts(store, MAX_DRAFTS + 1)
      let indexFailureInjected = false
      withQuotaMock((key) => {
        if (key !== INDEX_KEY || indexFailureInjected) return false
        indexFailureInjected = true
        return true
      })

      const ok = store.saveDraft('workflows/incoming.json', '{"id":"new"}', {
        name: 'incoming',
        isTemporary: true
      })
      expect(ok).toBe(false)
      expect(indexFailureInjected).toBe(true)

      expect(store.getDraft('workflows/draft0.json')).not.toBeNull()
      expect(store.getDraft('workflows/draft32.json')).not.toBeNull()
      expect(store.getDraft('workflows/incoming.json')).toBeNull()
    })

    it('restores an existing payload when its index refresh hits quota', () => {
      const store = useWorkflowDraftStoreV2()
      store.saveDraft('workflows/existing.json', '{"version":1}', {
        name: 'existing',
        isTemporary: true
      })
      let indexFailureInjected = false
      withQuotaMock((key) => {
        if (key !== INDEX_KEY || indexFailureInjected) return false
        indexFailureInjected = true
        return true
      })

      const ok = store.saveDraft('workflows/existing.json', '{"version":2}', {
        name: 'existing',
        isTemporary: true
      })
      expect(ok).toBe(false)
      expect(store.getDraft('workflows/existing.json')?.data).toBe(
        '{"version":1}'
      )
    })
  })

  describe('eviction when storage is full', () => {
    const DAY_MS = 24 * 60 * 60 * 1000
    const NOW = Date.UTC(2026, 11, 7)

    function saveAt(
      store: ReturnType<typeof useWorkflowDraftStoreV2>,
      name: string,
      at: number
    ): void {
      vi.setSystemTime(at)
      expect(
        store.saveDraft(`workflows/${name}.json`, `{"id":"${name}"}`, {
          name,
          isTemporary: true
        })
      ).toBe(true)
    }

    const keepAll = {
      matchesSaved: () => false,
      isOpen: () => false
    }

    function saveIncoming(
      store: ReturnType<typeof useWorkflowDraftStoreV2>,
      options: Parameters<
        ReturnType<typeof useWorkflowDraftStoreV2>['saveDraft']
      >[3] = { evictionPolicy: keepAll }
    ): boolean {
      vi.setSystemTime(NOW)
      return store.saveDraft(
        'workflows/incoming.json',
        '{"id":"incoming"}',
        { name: 'incoming', isTemporary: true },
        options
      )
    }

    beforeEach(() => {
      vi.useFakeTimers()
    })

    it('preserves old unsaved drafts when this tab cannot establish ownership', () => {
      const store = useWorkflowDraftStoreV2()
      saveAt(store, 'ancient', NOW - 60 * DAY_MS)
      failPayloadWrites(1)

      expect(saveIncoming(store)).toBe(false)
      expect(store.getDraft('workflows/ancient.json')?.data).toBe(
        '{"id":"ancient"}'
      )
      expect(readIndex(WORKSPACE)?.order).toContain(
        hashPath('workflows/ancient.json')
      )
    })

    it('drops a draft identical to its saved workflow and retains a stale unsaved draft', () => {
      const store = useWorkflowDraftStoreV2()
      saveAt(store, 'stale', NOW - 40 * DAY_MS)
      saveAt(store, 'saved', NOW - DAY_MS)
      failPayloadWrites(1)

      expect(
        saveIncoming(store, {
          evictionPolicy: {
            ...keepAll,
            matchesSaved: (path, data) =>
              path === 'workflows/saved.json' && data === '{"id":"saved"}'
          }
        })
      ).toBe(true)

      expect(store.getDraft('workflows/saved.json')).toBeNull()
      expect(store.getDraft('workflows/stale.json')).not.toBeNull()
    })

    it('never drops a recently edited draft', () => {
      const store = useWorkflowDraftStoreV2()
      saveAt(store, 'recent', NOW - 29 * DAY_MS)
      failPayloadWrites()

      expect(saveIncoming(store)).toBe(false)

      expect(store.getDraft('workflows/recent.json')?.data).toBe(
        '{"id":"recent"}'
      )
    })

    it('keeps an old draft whose workflow is open in a tab', () => {
      const store = useWorkflowDraftStoreV2()
      saveAt(store, 'open', NOW - 60 * DAY_MS)
      failPayloadWrites(1)

      expect(
        saveIncoming(store, {
          evictionPolicy: {
            ...keepAll,
            matchesSaved: () => true,
            isOpen: (path) => path === 'workflows/open.json'
          }
        })
      ).toBe(false)

      expect(store.getDraft('workflows/open.json')).not.toBeNull()
    })

    it('drops nothing on a recovery write that opts out of eviction', () => {
      const store = useWorkflowDraftStoreV2()
      saveAt(store, 'ancient', NOW - 60 * DAY_MS)
      failPayloadWrites(1)

      expect(
        saveIncoming(store, { evict: false, evictionPolicy: keepAll })
      ).toBe(false)

      expect(store.getDraft('workflows/ancient.json')).not.toBeNull()
    })

    it('drops nothing when the caller supplies no eviction policy', () => {
      const store = useWorkflowDraftStoreV2()
      saveAt(store, 'ancient', NOW - 60 * DAY_MS)
      failPayloadWrites(1)

      expect(saveIncoming(store, {})).toBe(false)

      expect(store.getDraft('workflows/ancient.json')).not.toBeNull()
    })

    it('keeps a draft another tab rewrote after this tab cached it as stale', () => {
      const store = useWorkflowDraftStoreV2()
      saveAt(store, 'shared', NOW - 60 * DAY_MS)
      localStorage.setItem(
        payloadKey('workflows/shared.json'),
        JSON.stringify({ data: '{"id":"edited"}', updatedAt: NOW - DAY_MS })
      )
      failPayloadWrites(1)

      expect(saveIncoming(store)).toBe(false)

      expect(
        JSON.parse(localStorage.getItem(payloadKey('workflows/shared.json'))!)
          .data
      ).toBe('{"id":"edited"}')
    })

    it('keeps a draft another tab edited away from the saved file', () => {
      const store = useWorkflowDraftStoreV2()
      saveAt(store, 'saved', NOW - DAY_MS)
      localStorage.setItem(
        payloadKey('workflows/saved.json'),
        JSON.stringify({ data: '{"id":"edited"}', updatedAt: NOW - DAY_MS })
      )
      failPayloadWrites(1)

      expect(
        saveIncoming(store, {
          evictionPolicy: {
            ...keepAll,
            matchesSaved: (_path, data) => data === '{"id":"saved"}'
          }
        })
      ).toBe(false)

      expect(
        localStorage.getItem(payloadKey('workflows/saved.json'))
      ).toContain('edited')
    })

    it('uses wall-clock age even when the incoming workflow has a future timestamp', () => {
      const store = useWorkflowDraftStoreV2()
      saveAt(store, 'recent', NOW - DAY_MS)
      failPayloadWrites(1)

      expect(
        saveIncoming(store, {
          evictionPolicy: keepAll,
          minUpdatedAt: NOW + 60 * DAY_MS
        })
      ).toBe(false)
      expect(store.getDraft('workflows/recent.json')).not.toBeNull()
    })

    it('retains an old recovered draft after a later ordinary save', () => {
      const store = useWorkflowDraftStoreV2()
      const path = 'workflows/recovered.json'
      const meta = { name: 'recovered', isTemporary: true }
      vi.setSystemTime(NOW - 60 * DAY_MS)
      expect(
        store.saveDraft(path, '{"recovered":true}', meta, { evict: false })
      ).toBe(true)
      expect(store.saveDraft(path, '{"edited":true}', meta)).toBe(true)
      failPayloadWrites(1)

      expect(saveIncoming(store)).toBe(false)
      expect(store.getDraft(path)?.data).toBe('{"edited":true}')
    })

    it('preserves a candidate rewritten during eligibility checks', () => {
      const store = useWorkflowDraftStoreV2()
      const key = payloadKey('workflows/saved.json')
      saveAt(store, 'saved', NOW - DAY_MS)
      failPayloadWrites(1)

      expect(
        saveIncoming(store, {
          evictionPolicy: {
            ...keepAll,
            matchesSaved: () => {
              localStorage.setItem(
                key,
                JSON.stringify({ data: '{"edited":true}', updatedAt: NOW })
              )
              return true
            }
          }
        })
      ).toBe(false)
      expect(store.getDraft('workflows/saved.json')?.data).toBe(
        '{"edited":true}'
      )
    })

    it('uses the slot another tab recreated after a rename', () => {
      const store = useWorkflowDraftStoreV2()
      saveAt(store, 'stale', NOW - 40 * DAY_MS)
      saveAt(store, 'original', NOW - DAY_MS)
      const oldPath = 'workflows/original.json'
      const path = 'workflows/recreated.json'
      store.moveDraft(oldPath, path, 'recreated')

      const persisted = readIndex(WORKSPACE) ?? createEmptyIndex()
      delete persisted.entries[hashPath(oldPath)]
      persisted.order = persisted.order.filter(
        (key) => key !== hashPath(oldPath)
      )
      const meta = { name: 'recreated', isTemporary: true }
      const { index } = upsertEntry(persisted, path, {
        ...meta,
        updatedAt: NOW
      })
      localStorage.setItem(INDEX_KEY, JSON.stringify(index))
      localStorage.removeItem(payloadKey(oldPath))
      localStorage.setItem(
        payloadKey(path),
        JSON.stringify({ data: '{"old":true}', updatedAt: NOW })
      )
      failPayloadWrites(1)

      expect(
        store.saveDraft(path, '{"new":true}', meta, {
          evictionPolicy: {
            ...keepAll,
            matchesSaved: (path) => path === 'workflows/stale.json'
          }
        })
      ).toBe(true)
      expect(store.getDraft(path, { fresh: true })?.data).toBe('{"new":true}')
      expect(readIndex(WORKSPACE)?.order).toEqual([hashPath(path)])
    })

    it('keeps a new owner of the cached slot when saving a recreated draft', () => {
      const store = useWorkflowDraftStoreV2()
      saveAt(store, 'original', NOW - DAY_MS)
      const oldPath = 'workflows/original.json'
      const path = 'workflows/recreated.json'
      store.moveDraft(oldPath, path, 'recreated')

      const meta = { name: 'recreated', isTemporary: true }
      const stored = upsertEntry(createEmptyIndex(), oldPath, {
        name: 'original',
        isTemporary: true,
        updatedAt: NOW
      }).index
      const { index } = upsertEntry(stored, path, { ...meta, updatedAt: NOW })
      localStorage.setItem(INDEX_KEY, JSON.stringify(index))
      localStorage.setItem(
        payloadKey(oldPath),
        JSON.stringify({ data: '{"original":true}', updatedAt: NOW })
      )
      localStorage.setItem(
        payloadKey(path),
        JSON.stringify({ data: '{"recreated":true}', updatedAt: NOW })
      )

      expect(store.saveDraft(path, '{"new":true}', meta)).toBe(true)
      expect(store.getDraft(oldPath, { fresh: true })?.data).toBe(
        '{"original":true}'
      )
      expect(store.getDraft(path, { fresh: true })?.data).toBe('{"new":true}')
    })

    it('preserves entries another tab added before failed quota retries', () => {
      const store = useWorkflowDraftStoreV2()
      saveAt(store, 'stale', NOW - 40 * DAY_MS)
      const recentPath = 'workflows/recent.json'
      const persisted = readIndex(WORKSPACE) ?? createEmptyIndex()
      const { index } = upsertEntry(persisted, recentPath, {
        name: 'recent',
        isTemporary: true,
        updatedAt: NOW
      })
      localStorage.setItem(INDEX_KEY, JSON.stringify(index))
      localStorage.setItem(
        payloadKey(recentPath),
        JSON.stringify({ data: '{"recent":true}', updatedAt: NOW })
      )
      failPayloadWrites()

      expect(
        saveIncoming(store, {
          evictionPolicy: {
            ...keepAll,
            matchesSaved: (path) => path !== 'workflows/recent.json'
          }
        })
      ).toBe(false)
      expect(store.getDraft(recentPath)?.data).toBe('{"recent":true}')
      expect(readIndex(WORKSPACE)?.order).toEqual([hashPath(recentPath)])
    })

    it('reports how many drafts it dropped when the incoming draft still does not fit', () => {
      const store = useWorkflowDraftStoreV2()
      saveAt(store, 'ancient', NOW - 60 * DAY_MS)
      saveAt(store, 'stale', NOW - 40 * DAY_MS)
      saveAt(store, 'recent', NOW - DAY_MS)
      failPayloadWrites()

      expect(
        saveIncoming(store, {
          evictionPolicy: {
            ...keepAll,
            matchesSaved: (path) => path !== 'workflows/recent.json'
          }
        })
      ).toBe(false)

      expect(store.getDraft('workflows/recent.json')).not.toBeNull()
      expect(readIndex(WORKSPACE)?.order).toEqual([
        hashPath('workflows/recent.json')
      ])
      expect(reportErrorMock).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          context: expect.objectContaining({
            evictedDrafts: 2,
            remainingDrafts: 1
          })
        })
      )
    })
  })

  describe('quota reporting', () => {
    it('reports once per draft while failed saves keep retrying', () => {
      const store = useWorkflowDraftStoreV2()
      failPayloadWrites()

      expect(
        store.saveDraft('workflows/retrying.json', '{"version":1}', {
          name: 'retrying',
          isTemporary: true
        })
      ).toBe(false)
      expect(
        store.saveDraft('workflows/retrying.json', '{"version":2}', {
          name: 'retrying',
          isTemporary: true
        })
      ).toBe(false)
      expect(
        store.saveDraft('workflows/other.json', '{"version":1}', {
          name: 'other',
          isTemporary: true
        })
      ).toBe(false)

      expect(reportErrorMock).toHaveBeenCalledTimes(2)
    })

    it('reports a new failure episode after a draft recovers', () => {
      const store = useWorkflowDraftStoreV2()
      const path = 'workflows/retrying.json'
      failPayloadWrites(1)

      expect(
        store.saveDraft(path, '{"version":1}', {
          name: 'retrying',
          isTemporary: true
        })
      ).toBe(false)
      expect(
        store.saveDraft(path, '{"version":2}', {
          name: 'retrying',
          isTemporary: true
        })
      ).toBe(true)

      activeSpy?.mockRestore()
      activeSpy = null
      failPayloadWrites()
      expect(
        store.saveDraft(path, '{"version":3}', {
          name: 'retrying',
          isTemporary: true
        })
      ).toBe(false)

      expect(reportErrorMock).toHaveBeenCalledTimes(2)
    })

    it('reports an index quota failure with its write target', () => {
      const store = useWorkflowDraftStoreV2()
      withQuotaMock((key) => key === INDEX_KEY)

      expect(
        store.saveDraft('workflows/index-failure.json', '{}', {
          name: 'index-failure',
          isTemporary: true
        })
      ).toBe(false)

      expect(reportErrorMock).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          context: expect.objectContaining({ writeTarget: 'index' })
        })
      )
    })

    it('keeps existing drafts when a payload write fails for a non-quota reason', () => {
      const store = useWorkflowDraftStoreV2()
      store.saveDraft('workflows/existing.json', '{"id":1}', {
        name: 'existing',
        isTemporary: true
      })
      const realSetItem = localStorage.setItem.bind(localStorage)
      activeSpy = vi
        .spyOn(localStorage, 'setItem')
        .mockImplementation((key, value) => {
          if (key.startsWith(PAYLOAD_PREFIX))
            throw new DOMException('Access is denied', 'SecurityError')
          return realSetItem(key, value)
        })

      expect(() =>
        store.saveDraft('workflows/incoming.json', '{"id":"new"}', {
          name: 'incoming',
          isTemporary: true
        })
      ).toThrow(DOMException)
      expect(
        localStorage.getItem(payloadKey('workflows/existing.json'))
      ).not.toBeNull()
      expect(localStorage.getItem(INDEX_KEY)).toContain(
        hashPath('workflows/existing.json')
      )
    })

    it('reports exhaustion without evicting existing drafts', () => {
      const store = useWorkflowDraftStoreV2()
      store.saveDraft('workflows/a.json', '{"id":"a"}', {
        name: 'a',
        isTemporary: true
      })
      failPayloadWrites()

      expect(
        store.saveDraft('workflows/incoming.json', '{"id":"new"}', {
          name: 'incoming',
          isTemporary: true
        })
      ).toBe(false)

      expect(reportErrorMock).toHaveBeenCalledWith(expect.any(Error), {
        surface: 'graph',
        errorType: 'storage_quota_exhausted',
        level: 'warning',
        tags: { store: 'workflowDraftStoreV2' },
        context: {
          remainingDrafts: 1,
          incomingPayloadBytes: expect.any(Number),
          writeTarget: 'payload',
          evictedDrafts: 0,
          storageTotalBytes: expect.any(Number),
          storageDraftBytes: expect.any(Number),
          storageKeyCount: 2,
          largestOtherStorageKey: null,
          largestOtherStorageKeyBytes: 0
        }
      })
    })

    it('reports storage held by drafts and by other keys', () => {
      const store = useWorkflowDraftStoreV2()
      store.saveDraft('workflows/a.json', '{"id":"a"}', {
        name: 'a',
        isTemporary: true
      })
      localStorage.setItem('Comfy.Big:client-1', 'x'.repeat(1000))
      localStorage.setItem('small', 'y')
      failPayloadWrites()

      store.saveDraft('workflows/incoming.json', '{"id":"new"}', {
        name: 'incoming',
        isTemporary: true
      })

      const draftBytes = [INDEX_KEY, payloadKey('workflows/a.json')].reduce(
        (sum, key) =>
          sum + (key.length + localStorage.getItem(key)!.length) * 2,
        0
      )
      const bigBytes = ('Comfy.Big:client-1'.length + 1000) * 2
      const smallBytes = ('small'.length + 1) * 2
      expect(reportErrorMock).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          context: expect.objectContaining({
            storageTotalBytes: draftBytes + bigBytes + smallBytes,
            storageDraftBytes: draftBytes,
            storageKeyCount: 4,
            largestOtherStorageKey: 'Comfy.Big',
            largestOtherStorageKeyBytes: bigBytes
          })
        })
      )
    })

    it('reports payload byte size measured against the serialized envelope', () => {
      const store = useWorkflowDraftStoreV2()
      const data = '{"emoji":"🚀","note":"€"}'

      failPayloadWrites()

      store.saveDraft('workflows/multibyte.json', data, {
        name: 'mb',
        isTemporary: true
      })

      const envelope = JSON.stringify({ data, updatedAt: 0 })
      const expectedBytes = new TextEncoder().encode(envelope).length
      expect(expectedBytes).toBeGreaterThan(data.length)

      expect(reportErrorMock).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          context: expect.objectContaining({
            incomingPayloadBytes: expectedBytes
          })
        })
      )
    })
  })

  describe('removeDraft', () => {
    it('removes draft from index and payload', () => {
      const store = useWorkflowDraftStoreV2()

      store.saveDraft('workflows/test.json', '{}', {
        name: 'test',
        isTemporary: true
      })
      expect(store.getDraft('workflows/test.json')).not.toBeNull()

      store.removeDraft('workflows/test.json')
      expect(store.getDraft('workflows/test.json')).toBeNull()

      const payloadKeys = Object.keys(localStorage).filter((k) =>
        k.startsWith(PAYLOAD_PREFIX)
      )
      expect(payloadKeys).toHaveLength(0)
    })

    it('clears the quota report budget for a removed path', () => {
      const store = useWorkflowDraftStoreV2()
      failPayloadWrites()

      store.saveDraft('workflows/test.json', '{}', {
        name: 'test',
        isTemporary: true
      })
      store.removeDraft('workflows/test.json')
      store.saveDraft('workflows/test.json', '{}', {
        name: 'test',
        isTemporary: true
      })

      expect(reportErrorMock).toHaveBeenCalledTimes(2)
    })
  })

  describe('moveDraft', () => {
    it('moves draft to new path with new name', () => {
      const store = useWorkflowDraftStoreV2()

      store.saveDraft('workflows/old.json', '{"data":"test"}', {
        name: 'old',
        isTemporary: true
      })

      store.moveDraft('workflows/old.json', 'workflows/new.json', 'new')

      expect(store.getDraft('workflows/old.json')).toBeNull()

      const newDraft = store.getDraft('workflows/new.json')
      expect(newDraft).not.toBeNull()
      expect(newDraft!.name).toBe('new')
      expect(newDraft!.data).toBe('{"data":"test"}')
    })

    it('keeps the draft when moved onto its own path', () => {
      const store = useWorkflowDraftStoreV2()

      store.saveDraft('workflows/same.json', '{"data":"test"}', {
        name: 'same',
        isTemporary: true
      })

      store.moveDraft('workflows/same.json', 'workflows/same.json', 'same')

      const draft = store.getDraft('workflows/same.json')
      expect(draft).not.toBeNull()
      expect(draft!.data).toBe('{"data":"test"}')
      expect(draft!.name).toBe('same')
    })

    it('preserves payload updatedAt when moving a draft', () => {
      const store = useWorkflowDraftStoreV2()

      store.saveDraft('workflows/old.json', '{"data":"test"}', {
        name: 'old',
        isTemporary: true
      })
      const originalUpdatedAt = store.getDraft('workflows/old.json')!.updatedAt

      vi.advanceTimersByTime(5 * 60_000)
      store.moveDraft('workflows/old.json', 'workflows/new.json', 'new')

      expect(store.getDraft('workflows/new.json')!.updatedAt).toBe(
        originalUpdatedAt
      )
    })

    it('preserves main rename semantics even when another tab wrote the destination to localStorage', () => {
      const store = useWorkflowDraftStoreV2()
      store.saveDraft('workflows/old.json', '{"data":"mine"}', {
        name: 'old',
        isTemporary: true
      })
      const indexKey = StorageKeys.draftIndex('personal')
      const storedIndex = JSON.parse(localStorage.getItem(indexKey)!)
      const otherKey = StorageKeys.draftKey('workflows/new.json')
      storedIndex.order.push(otherKey)
      storedIndex.entries[otherKey] = {
        path: 'workflows/new.json',
        name: 'new',
        isTemporary: true,
        updatedAt: Date.now()
      }
      localStorage.setItem(indexKey, JSON.stringify(storedIndex))

      store.moveDraft('workflows/old.json', 'workflows/new.json', 'new')

      expect(store.getDraft('workflows/old.json')).toBeNull()
      expect(store.getDraft('workflows/new.json')?.data).toBe('{"data":"mine"}')
    })
  })

  describe('tryMoveDraft', () => {
    it('refuses to move when another tab wrote the destination to localStorage', () => {
      const store = useWorkflowDraftStoreV2()
      store.saveDraft('workflows/old.json', '{"data":"mine"}', {
        name: 'old',
        isTemporary: true
      })
      const indexKey = StorageKeys.draftIndex('personal')
      const storedIndex = JSON.parse(localStorage.getItem(indexKey)!)
      const otherKey = StorageKeys.draftKey('workflows/new.json')
      storedIndex.order.push(otherKey)
      storedIndex.entries[otherKey] = {
        path: 'workflows/new.json',
        name: 'new',
        isTemporary: true,
        updatedAt: Date.now()
      }
      localStorage.setItem(indexKey, JSON.stringify(storedIndex))

      expect(
        store.tryMoveDraft('workflows/old.json', 'workflows/new.json', 'new')
      ).toBe(false)
      expect(store.getDraft('workflows/old.json')?.data).toBe('{"data":"mine"}')
    })

    it('rolls back the cached index when persisting the move fails', () => {
      const store = useWorkflowDraftStoreV2()
      store.saveDraft('workflows/old.json', '{"data":"mine"}', {
        name: 'old',
        isTemporary: true
      })
      const indexKey = StorageKeys.draftIndex('personal')
      const realSetItem = localStorage.setItem.bind(localStorage)
      vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
        if (key === indexKey) {
          throw new DOMException('Quota exceeded', 'QuotaExceededError')
        }
        realSetItem(key, value)
      })

      expect(
        store.tryMoveDraft('workflows/old.json', 'workflows/new.json', 'new')
      ).toBe(false)
      expect(store.getDraft('workflows/old.json')?.data).toBe('{"data":"mine"}')
      expect(store.getDraft('workflows/new.json')).toBeNull()
    })
  })

  describe('legacy project draft migration', () => {
    it('migrates workspace-scoped projects/<id>/ drafts into the project scope and removes them from the old index', () => {
      const store = useWorkflowDraftStoreV2()
      const projectDraftKey = 'projects/proj-studio/wf-1'
      const otherProjectDraftKey = 'projects/proj-other/wf-2'
      store.saveDraft(projectDraftKey, '{"id":"legacy-studio"}', {
        name: 'studio.json',
        isTemporary: false
      })
      store.saveDraft(otherProjectDraftKey, '{"id":"legacy-other"}', {
        name: 'other.json',
        isTemporary: false
      })

      setSelectedProjectId('proj-studio')
      try {
        expect(store.getDraft(projectDraftKey)?.data).toBe(
          '{"id":"legacy-studio"}'
        )
        expect(store.getDraft(otherProjectDraftKey)).toBeNull()
      } finally {
        setSelectedProjectId(undefined)
      }

      expect(store.getDraft(projectDraftKey)).toBeNull()
      expect(store.getDraft(otherProjectDraftKey)?.data).toBe(
        '{"id":"legacy-other"}'
      )
    })

    it('keeps the newer project-scoped draft when both scopes have an entry and cleans up the old one', () => {
      const store = useWorkflowDraftStoreV2()
      const projectDraftKey = 'projects/proj-studio/wf-1'
      store.saveDraft(projectDraftKey, '{"id":"older-legacy"}', {
        name: 'studio.json',
        isTemporary: false
      })

      vi.advanceTimersByTime(5_000)
      setSelectedProjectId('proj-studio')
      try {
        const projectScope = store.getScope()
        const payloadKey = StorageKeys.draftPayload(
          projectDraftKey,
          projectScope
        )
        const draftKey = StorageKeys.draftKey(projectDraftKey)
        const newerTimestamp = Date.now()
        localStorage.setItem(
          payloadKey,
          JSON.stringify({
            data: '{"id":"newer-scoped"}',
            updatedAt: newerTimestamp
          })
        )
        localStorage.setItem(
          StorageKeys.draftIndex(projectScope),
          JSON.stringify({
            v: 2,
            updatedAt: newerTimestamp,
            order: [draftKey],
            entries: {
              [draftKey]: {
                path: projectDraftKey,
                name: 'studio.json',
                isTemporary: false,
                updatedAt: newerTimestamp
              }
            }
          })
        )
        store.reset()

        expect(store.getDraft(projectDraftKey)?.data).toBe(
          '{"id":"newer-scoped"}'
        )
      } finally {
        setSelectedProjectId(undefined)
      }

      expect(store.getDraft(projectDraftKey)).toBeNull()
    })

    it('falls back to the legacy draft when quota blocks migration and lets a later save win', () => {
      const store = useWorkflowDraftStoreV2()
      const projectDraftKey = 'projects/proj-studio/wf-quota'
      store.saveDraft(projectDraftKey, '{"id":"survives-quota"}', {
        name: 'studio.json',
        isTemporary: false
      })

      setSelectedProjectId('proj-studio')
      const projectScope = store.getScope()
      const realSetItem = localStorage.setItem.bind(localStorage)
      const setItemSpy = vi
        .spyOn(localStorage, 'setItem')
        .mockImplementation((key, value) => {
          if (key.includes(projectScope)) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError')
          }
          realSetItem(key, value)
        })
      try {
        expect(store.getDraft(projectDraftKey)?.data).toBe(
          '{"id":"survives-quota"}'
        )

        setItemSpy.mockRestore()
        expect(
          store.saveDraft(projectDraftKey, '{"id":"newer-after-quota"}', {
            name: 'studio.json',
            isTemporary: false
          })
        ).toBe(true)
        expect(store.getDraft(projectDraftKey)?.data).toBe(
          '{"id":"newer-after-quota"}'
        )
      } finally {
        setItemSpy.mockRestore()
        setSelectedProjectId(undefined)
      }

      expect(store.getDraft(projectDraftKey)).toBeNull()
    })

    it('never reads legacy project drafts for another project or in the default project', () => {
      const store = useWorkflowDraftStoreV2()
      const studioDraftKey = 'projects/proj-studio/wf-1'
      const otherDraftKey = 'projects/proj-other/wf-2'
      store.saveDraft(otherDraftKey, '{"id":"other-project"}', {
        name: 'other.json',
        isTemporary: false
      })

      expect(store.getDraft(studioDraftKey)).toBeNull()

      setSelectedProjectId('proj-studio')
      try {
        expect(store.getDraft(otherDraftKey)).toBeNull()
      } finally {
        setSelectedProjectId(undefined)
      }

      expect(store.getDraft(otherDraftKey)?.data).toBe('{"id":"other-project"}')
    })

    it('preserves and returns the legacy draft when a cached project index entry has a missing payload', () => {
      const store = useWorkflowDraftStoreV2()
      const projectDraftKey = 'projects/proj-studio/wf-missing-payload'

      setSelectedProjectId('proj-studio')
      const projectScope = store.getScope()
      try {
        store.saveDraft(projectDraftKey, '{"id":"project-copy"}', {
          name: 'studio.json',
          isTemporary: false
        })
      } finally {
        setSelectedProjectId(undefined)
      }

      store.saveDraft(projectDraftKey, '{"id":"legacy-copy"}', {
        name: 'studio.json',
        isTemporary: false
      })
      localStorage.removeItem(
        StorageKeys.draftPayload(projectDraftKey, projectScope)
      )

      setSelectedProjectId('proj-studio')
      try {
        expect(store.getDraft(projectDraftKey)?.data).toBe(
          '{"id":"legacy-copy"}'
        )
      } finally {
        setSelectedProjectId(undefined)
      }

      expect(store.getDraft(projectDraftKey)?.data).toBe('{"id":"legacy-copy"}')
    })

    it('preserves a draft written to the legacy index by another tab mid-migration', () => {
      const store = useWorkflowDraftStoreV2()
      const projectDraftKey = 'projects/proj-studio/wf-migrate'
      const concurrentPath = 'workflows/other-tab.json'
      store.saveDraft(projectDraftKey, '{"id":"migrated"}', {
        name: 'studio.json',
        isTemporary: false
      })

      const legacyIndexKey = StorageKeys.draftIndex('personal')
      const concurrentDraftKey = StorageKeys.draftKey(concurrentPath)
      const concurrentPayloadKey = StorageKeys.draftPayload(
        concurrentPath,
        'personal'
      )
      const realSetItem = localStorage.setItem.bind(localStorage)
      let injected = false
      const setItemSpy = vi
        .spyOn(localStorage, 'setItem')
        .mockImplementation((key, value) => {
          realSetItem(key, value)
          if (!injected && key.includes('~proj-studio')) {
            injected = true
            const currentLegacy = JSON.parse(
              localStorage.getItem(legacyIndexKey)!
            )
            currentLegacy.order.push(concurrentDraftKey)
            currentLegacy.entries[concurrentDraftKey] = {
              path: concurrentPath,
              name: 'other-tab.json',
              isTemporary: true,
              updatedAt: Date.now()
            }
            realSetItem(
              concurrentPayloadKey,
              JSON.stringify({
                data: '{"id":"other-tab-save"}',
                updatedAt: Date.now()
              })
            )
            realSetItem(legacyIndexKey, JSON.stringify(currentLegacy))
          }
        })

      setSelectedProjectId('proj-studio')
      try {
        expect(store.getDraft(projectDraftKey)?.data).toBe('{"id":"migrated"}')
      } finally {
        setItemSpy.mockRestore()
        setSelectedProjectId(undefined)
      }

      store.reset()
      expect(store.getDraft(projectDraftKey)).toBeNull()
      expect(store.getDraft(concurrentPath)?.data).toBe(
        '{"id":"other-tab-save"}'
      )
    })

    it('preserves newer same-path edits written to the legacy scope mid-migration', () => {
      const store = useWorkflowDraftStoreV2()
      const projectDraftKey = 'projects/proj-studio/wf-race'
      store.saveDraft(projectDraftKey, '{"id":"older-version"}', {
        name: 'studio.json',
        isTemporary: false
      })

      const legacyPayloadKey = StorageKeys.draftPayload(
        projectDraftKey,
        'personal'
      )
      const projectPayloadKey = StorageKeys.draftPayload(
        projectDraftKey,
        'personal~proj-studio'
      )
      const realSetItem = localStorage.setItem.bind(localStorage)
      let injected = false
      const setItemSpy = vi
        .spyOn(localStorage, 'setItem')
        .mockImplementation((key, value) => {
          realSetItem(key, value)
          if (!injected && key === projectPayloadKey) {
            injected = true
            realSetItem(
              legacyPayloadKey,
              JSON.stringify({
                data: '{"id":"newer-from-older-tab"}',
                updatedAt: Date.now() + 5_000
              })
            )
          }
        })

      setSelectedProjectId('proj-studio')
      try {
        expect(store.getDraft(projectDraftKey)?.data).toBe(
          '{"id":"newer-from-older-tab"}'
        )

        store.reset()
        expect(store.getDraft(projectDraftKey)?.data).toBe(
          '{"id":"newer-from-older-tab"}'
        )
      } finally {
        setItemSpy.mockRestore()
        setSelectedProjectId(undefined)
      }
    })
  })

  describe('getMostRecentPath', () => {
    it('returns most recently saved path', () => {
      const store = useWorkflowDraftStoreV2()

      store.saveDraft('workflows/a.json', '{}', {
        name: 'a',
        isTemporary: true
      })
      store.saveDraft('workflows/b.json', '{}', {
        name: 'b',
        isTemporary: true
      })

      expect(store.getMostRecentPath()).toBe('workflows/b.json')
    })

    it('returns null when no drafts', () => {
      const store = useWorkflowDraftStoreV2()
      expect(store.getMostRecentPath()).toBeNull()
    })
  })

  describe('loadPersistedWorkflow', () => {
    it('loads from preferred path when available', async () => {
      const store = useWorkflowDraftStoreV2()

      store.saveDraft('workflows/test.json', '{"nodes":[]}', {
        name: 'test',
        isTemporary: true
      })

      const result = await store.loadPersistedWorkflow({
        preferredPath: 'workflows/test.json'
      })

      expect(result).toBe(true)
    })

    it('falls back to most recent when preferredPath missing', async () => {
      const store = useWorkflowDraftStoreV2()

      store.saveDraft('workflows/recent.json', '{"nodes":[]}', {
        name: 'recent',
        isTemporary: true
      })

      const result = await store.loadPersistedWorkflow({
        preferredPath: 'workflows/missing.json',
        fallbackToLatestDraft: true
      })

      expect(result).toBe(true)
    })

    it('returns false when no drafts available', async () => {
      const store = useWorkflowDraftStoreV2()

      const result = await store.loadPersistedWorkflow({
        fallbackToLatestDraft: true
      })

      expect(result).toBe(false)
    })

    it('does not apply a draft after its identity becomes stale', async () => {
      const store = useWorkflowDraftStoreV2()
      store.saveDraft('workflows/test.json', '{"nodes":[]}', {
        name: 'test',
        isTemporary: true
      })

      const result = await store.loadPersistedWorkflow({
        preferredPath: 'workflows/test.json',
        isCurrent: () => false
      })
      const { app } = (await vi.importMock('@/scripts/app')) as {
        app: { loadGraphData: MockInstance }
      }

      expect(result).toBe(false)
      expect(app.loadGraphData).not.toHaveBeenCalled()
    })
  })

  describe('reset', () => {
    it('clears in-memory cache', () => {
      const store = useWorkflowDraftStoreV2()

      store.saveDraft('workflows/test.json', '{}', {
        name: 'test',
        isTemporary: true
      })

      store.reset()

      // Draft should still be loadable from localStorage
      expect(store.getDraft('workflows/test.json')).not.toBeNull()
    })

    it('clears the quota report budget for the current workspace', () => {
      const store = useWorkflowDraftStoreV2()
      failPayloadWrites()

      store.saveDraft('workflows/test.json', '{}', {
        name: 'test',
        isTemporary: true
      })
      store.reset()
      store.saveDraft('workflows/test.json', '{}', {
        name: 'test',
        isTemporary: true
      })

      expect(reportErrorMock).toHaveBeenCalledTimes(2)
    })
  })
})
