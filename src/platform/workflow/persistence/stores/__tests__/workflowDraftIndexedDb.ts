import { afterEach, assert, beforeEach, onTestFinished, vi } from 'vitest'

import { api } from '@/scripts/api'

import type { DraftPayloadBackend } from '@/platform/workflow/persistence/base/draftPayloadStore'
import {
  hydrateDraftPayloads,
  resetDraftPayloadStoreForTests,
} from '@/platform/workflow/persistence/base/draftPayloadStore'
import type { DraftPayloadV2 } from '@/platform/workflow/persistence/base/draftTypes'
import { isDraftIndexV2 } from '@/platform/workflow/persistence/base/draftTypes'
import { hashPath } from '@/platform/workflow/persistence/base/hashUtil'
import { resetStorageAvailable } from '@/platform/workflow/persistence/base/storageIO'
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'

export function createIndexedDbDraftHarness(localStorage: Storage) {
  const WORKSPACE = 'personal'
  const V2_INDEX_KEY = StorageKeys.draftIndex(WORKSPACE)
  const V3_INDEX_KEY = StorageKeys.draftIndexV3(WORKSPACE)
  const V2_PAYLOAD_PREFIX = `${StorageKeys.prefixes.draftPayload}${WORKSPACE}:`

  function payloadId(path: string): string {
    return `${WORKSPACE}:${hashPath(path)}`
  }

  type WriteHook = (id: string) => Promise<void>

  interface MemoryBackendOptions {
    seed?: [string, DraftPayloadV2][]
    data?: Map<string, DraftPayloadV2>
  }

  function storedEpoch(payload: DraftPayloadV2 | undefined): string | null {
    return typeof payload?.persistenceEpoch === 'string'
      ? payload.persistenceEpoch
      : null
  }

  function createMemoryBackend({
    seed = [],
    data = new Map<string, DraftPayloadV2>(seed),
  }: MemoryBackendOptions = {}) {
    const hooks: WriteHook[] = []
    const beforeWrite = async (id: string) => {
      await hooks.shift()?.(id)
    }
    const backend = {
      close: vi.fn<() => void>(),
      loadAll: vi.fn(async () => new Map(data)),
      update: vi.fn<DraftPayloadBackend['update']>(
        async (
          id,
          decide,
          operationEpoch = localStorage.getItem('Comfy.Workflow.DraftEpoch'),
        ) => {
          await beforeWrite(id)
          if (
            operationEpoch !== localStorage.getItem('Comfy.Workflow.DraftEpoch')
          )
            return undefined
          const stored = data.get(id)
          const next = decide(
            storedEpoch(stored) === operationEpoch ? stored : undefined,
          )
          if (next === null) data.delete(id)
          else if (next !== undefined)
            data.set(
              id,
              structuredClone(
                operationEpoch === null
                  ? next
                  : { ...next, persistenceEpoch: operationEpoch },
              ),
            )
          return data.get(id)
        },
      ),
      clear: vi.fn(async () => {
        for (const [id, payload] of data)
          if (
            storedEpoch(payload) !==
            localStorage.getItem('Comfy.Workflow.DraftEpoch')
          )
            data.delete(id)
      }),
    } satisfies DraftPayloadBackend
    function holdNextWrite() {
      let release = () => {}
      let fail: (error: unknown) => void = () => {}
      let started = false
      const gate = new Promise<void>((resolve, reject) => {
        release = resolve
        fail = reject
      })
      hooks.push(async () => {
        started = true
        await gate
      })
      return { release, fail, started: () => started }
    }
    function failNextWrite(
      error: unknown = new DOMException('Quota exceeded', 'QuotaExceededError'),
    ) {
      hooks.push(async () => {
        throw error
      })
    }
    function passNextWrite() {
      hooks.push(async () => {})
    }
    return { data, backend, holdNextWrite, failNextWrite, passNextWrite }
  }

  function rescueKeysFor(id: string): string[] {
    return Object.keys(localStorage).filter(
      (key) =>
        key.startsWith(StorageKeys.prefixes.draftPayloadRescue) &&
        key.endsWith(`|${id}`),
    )
  }

  function writeV3Index(entries: Record<string, string>, updatedAt = 1): void {
    localStorage.setItem(
      V3_INDEX_KEY,
      JSON.stringify({
        v: 2,
        updatedAt,
        order: Object.keys(entries),
        entries: Object.fromEntries(
          Object.entries(entries).map(([key, path]) => [
            key,
            { path, name: path, isTemporary: true, updatedAt },
          ]),
        ),
      }),
    )
  }

  async function hydrateWith(backend: DraftPayloadBackend): Promise<void> {
    resetDraftPayloadStoreForTests({ next: 'pending' })
    await hydrateDraftPayloads({ open: async () => backend })
  }

  function failLocalStorageDraftPayloadWrites(): void {
    const realSetItem = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation(
      (key: string, value: string) => {
        if (key.startsWith(StorageKeys.prefixes.draftPayload))
          throw new DOMException('Quota exceeded', 'QuotaExceededError')
        realSetItem(key, value)
      },
    )
  }

  interface LegacyDraftSeed {
    path: string
    data: string
    updatedAt: number
  }

  function seedLegacyDraft({ path, data, updatedAt }: LegacyDraftSeed): void {
    const draftKey = hashPath(path)
    const existing = localStorage.getItem(V2_INDEX_KEY)
    const index: unknown = existing
      ? JSON.parse(existing)
      : { v: 2, updatedAt, order: [], entries: {} }
    assert(isDraftIndexV2(index))
    index.order.push(draftKey)
    index.entries[draftKey] = {
      path,
      name: path,
      isTemporary: true,
      updatedAt,
    }
    localStorage.setItem(V2_INDEX_KEY, JSON.stringify(index))
    localStorage.setItem(
      `${V2_PAYLOAD_PREFIX}${draftKey}`,
      JSON.stringify({ data, updatedAt }),
    )
  }

  function legacyDraftKeys(): string[] {
    return Object.keys(localStorage).filter(
      (key) =>
        key.startsWith(StorageKeys.prefixes.draftPayload) ||
        key.startsWith(StorageKeys.prefixes.draftIndex),
    )
  }

  interface SerialLocks {
    request(name: string, run: () => Promise<unknown>): Promise<unknown>
  }

  function installLocks(locks: SerialLocks | undefined): void {
    vi.spyOn<{ locks?: SerialLocks }, 'locks'>(
      navigator,
      'locks',
      'get',
    ).mockReturnValue(locks)
  }

  function createLockManager(): SerialLocks {
    const tails = new Map<string, Promise<unknown>>()
    const request = (name: string, run: () => Promise<unknown>) => {
      const result = (tails.get(name) ?? Promise.resolve()).then(run)
      tails.set(
        name,
        result.catch(() => undefined),
      )
      return result
    }
    return { request }
  }

  beforeEach(() => {
    installLocks(createLockManager())
    api.clientId = 'test-client'
    api.initialClientId = 'test-client'
    resetStorageAvailable()
  })

  afterEach(() => {
    resetDraftPayloadStoreForTests()
  })

  const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0))

  function nextBroadcast(count = 1): Promise<void> {
    return new Promise((resolve) => {
      let seen = 0
      const probe = new BroadcastChannel('comfy-workflow-drafts')
      onTestFinished(() => probe.close())
      probe.onmessage = () => {
        if (++seen < count) return
        probe.close()
        resolve()
      }
    })
  }

  function openOtherTab(): BroadcastChannel {
    const otherTab = new BroadcastChannel('comfy-workflow-drafts')
    onTestFinished(() => otherTab.close())
    return otherTab
  }

  return {
    WORKSPACE,
    V2_INDEX_KEY,
    V3_INDEX_KEY,
    V2_PAYLOAD_PREFIX,
    payloadId,
    createMemoryBackend,
    rescueKeysFor,
    writeV3Index,
    hydrateWith,
    failLocalStorageDraftPayloadWrites,
    seedLegacyDraft,
    legacyDraftKeys,
    installLocks,
    flushPromises,
    nextBroadcast,
    openOtherTab,
  }
}
