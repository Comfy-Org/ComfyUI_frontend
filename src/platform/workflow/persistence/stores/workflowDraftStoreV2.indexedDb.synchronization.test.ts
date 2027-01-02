import { assert, describe, expect, it, onTestFinished, vi } from 'vitest'

import { safeLocalStorage } from '@/base/storage/safeStorage'
import { useToast } from '@/components/ui/toast/toastStore'
import type { DraftPayloadStorage } from '@/platform/workflow/persistence/base/draftPayloadStore'
import {
  clearMirroredPayloads,
  draftPayloadStorage,
  hydrateDraftPayloads,
  readMirroredPayload,
  resetDraftPayloadStoreForTests,
  secureUnconfirmedPayloads,
  writeMirroredPayload,
} from '@/platform/workflow/persistence/base/draftPayloadStore'
import type { DraftPayloadV2 } from '@/platform/workflow/persistence/base/draftTypes'
import { hashPath } from '@/platform/workflow/persistence/base/hashUtil'
import {
  clearAllWorkflowStorage,
  readPayload,
  writePayload,
} from '@/platform/workflow/persistence/base/storageIO'
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'

import { createIndexedDbDraftHarness } from './__tests__/workflowDraftIndexedDb'
import { useWorkflowDraftStoreV2 } from './workflowDraftStoreV2'

const {
  V3_INDEX_KEY,
  payloadId,
  createMemoryBackend,
  rescueKeysFor,
  writeV3Index,
  hydrateWith,
  flushPromises,
  nextBroadcast,
  openOtherTab,
} = createIndexedDbDraftHarness(localStorage)

vi.mock(import('@/scripts/api'))
vi.mock(import('@/scripts/app'))
vi.mock(import('@comfyorg/telemetry/reportError'))

describe('IndexedDB draft synchronization and recovery', () => {
  it.for([
    {
      name: 'different content at the same timestamp',
      replacement: { data: '{"unsaved":true}' },
    },
    {
      name: 'new recovery protection',
      replacement: { protectedFromEviction: true },
    },
    {
      name: 'different lineage',
      replacement: { lineage: { workflowId: 'peer', lineageSeq: 2 } },
    },
  ] as const)(
    'preserves $name that the eviction mirror has not received',
    async ({ replacement }) => {
      const path = 'workflows/closed.json'
      const { backend, data } = createMemoryBackend()
      await hydrateWith(backend)
      const store = useWorkflowDraftStoreV2()
      store.saveDraft(path, '{"saved":true}', {
        name: 'closed',
        isTemporary: false,
      })
      await flushPromises()
      const current = data.get(payloadId(path))
      assert.isDefined(current)
      const peerCopy = { ...current, ...replacement }
      data.set(payloadId(path), peerCopy)

      expect(
        await store.reclaimDraftSpace({
          path: 'workflows/incoming.json',
          policy: { matchesSaved: () => true, isOpen: () => false },
        }),
      ).toBe(false)

      expect(data.get(payloadId(path))).toEqual(peerCopy)
      expect(store.getDraft(path)?.data).toBe('{"saved":true}')
    },
  )

  it('preserves a candidate opened before reclamation commits', async () => {
    const path = 'workflows/closed.json'
    const { backend, data, holdNextWrite } = createMemoryBackend()
    await hydrateWith(backend)
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(path, '{"saved":true}', {
      name: 'closed',
      isTemporary: false,
    })
    await flushPromises()
    let open = false
    const gate = holdNextWrite()
    const reclaimed = store.reclaimDraftSpace({
      path: 'workflows/incoming.json',
      policy: { matchesSaved: () => true, isOpen: () => open },
    })
    await vi.waitFor(() => expect(gate.started()).toBe(true))
    open = true
    gate.release()

    expect(await reclaimed).toBe(false)
    expect(store.getDraft(path)?.data).toBe('{"saved":true}')
    expect(data.get(payloadId(path))?.data).toBe('{"saved":true}')
  })

  it('preserves recovery when a reclamation transaction is refused', async () => {
    const path = 'workflows/closed.json'
    const { backend, data, failNextWrite } = createMemoryBackend()
    await hydrateWith(backend)
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(path, '{"saved":true}', {
      name: 'closed',
      isTemporary: false,
    })
    await flushPromises()
    failNextWrite()

    expect(
      await store.reclaimDraftSpace({
        path: 'workflows/incoming.json',
        policy: { matchesSaved: () => true, isOpen: () => false },
      }),
    ).toBe(false)
    expect(store.getDraft(path)?.data).toBe('{"saved":true}')
    expect(data.get(payloadId(path))?.data).toBe('{"saved":true}')
  })

  it.for([0, -1])(
    'keeps a new edit with timestamp offset %s after a delayed eviction message',
    async (offset) => {
      const path = 'workflows/closed.json'
      const { backend, data } = createMemoryBackend()
      await hydrateWith(backend)
      const store = useWorkflowDraftStoreV2()
      store.saveDraft(path, '{"saved":true}', {
        name: 'closed',
        isTemporary: false,
      })
      await flushPromises()
      const old = readMirroredPayload(payloadId(path))
      assert.isNotNull(old)
      expect(
        await store.reclaimDraftSpace({
          path: 'workflows/incoming.json',
          policy: { matchesSaved: () => true, isOpen: () => false },
        }),
      ).toBe(true)
      vi.spyOn(Date, 'now').mockReturnValue(old.updatedAt + offset)
      store.saveDraft(path, '{"unsaved":true}', {
        name: 'closed',
        isTemporary: false,
      })
      await flushPromises()
      const received = nextBroadcast(2)
      const peer = new BroadcastChannel('comfy-workflow-drafts')
      onTestFinished(() => peer.close())
      peer.postMessage({ type: 'evict', id: payloadId(path), payload: old })
      peer.postMessage({ type: 'evict', id: payloadId(path), payload: old })
      await received

      expect(store.getDraft(path)?.data).toBe('{"unsaved":true}')
      expect(data.get(payloadId(path))?.data).toBe('{"unsaved":true}')
      store.reset()
      await hydrateWith(backend)
      expect(store.getDraft(path)?.data).toBe('{"unsaved":true}')
    },
  )

  it('releases obsolete hydration connections before reopening draft storage', async () => {
    const path = 'workflows/current-session.json'
    writeV3Index({ [hashPath(path)]: path })
    const { backend } = createMemoryBackend({
      seed: [
        [
          payloadId(path),
          {
            data: '{"current":true}',
            updatedAt: 1,
            persistenceEpoch: 'signed-out',
          },
        ],
      ],
    })
    let activeConnections = 0
    let peakConnections = 0
    backend.close.mockImplementation(() => {
      activeConnections--
    })
    backend.loadAll.mockImplementationOnce(async () => {
      localStorage.setItem('Comfy.Workflow.DraftEpoch', 'signed-out')
      return new Map()
    })
    resetDraftPayloadStoreForTests({ next: 'pending' })

    await hydrateDraftPayloads({
      open: async () => {
        activeConnections++
        peakConnections = Math.max(peakConnections, activeConnections)
        return backend
      },
    })

    expect(readMirroredPayload(payloadId(path))?.data).toBe('{"current":true}')
    expect(peakConnections).toBe(1)
  })

  it.for(['pending', 'localStorage'] as const)(
    'does not turn a copied pre-sign-out draft into a new save in %s mode',
    async (next) => {
      const path = 'workflows/private.json'
      const draftKey = hashPath(path)
      const { backend } = createMemoryBackend()
      resetDraftPayloadStoreForTests({ next })
      await hydrateDraftPayloads({ open: async () => backend })
      const store = useWorkflowDraftStoreV2()
      expect(
        store.saveDraft(path, '{"private":true}', {
          name: 'private',
          isTemporary: true,
        }),
      ).toBe(true)
      const beforeSignOut = readPayload('personal', draftKey)
      assert.isNotNull(beforeSignOut)

      expect(await clearAllWorkflowStorage()).toBe(true)
      expect(
        writePayload('personal', draftKey, {
          ...beforeSignOut,
          lineage: { workflowId: 'private-workflow', lineageSeq: 2 },
        }),
      ).toBe(false)
      await flushPromises()
      expect(secureUnconfirmedPayloads()).toBe(true)
      expect(rescueKeysFor(payloadId(path))).toEqual([])
      expect(readPayload('personal', draftKey)).toBeNull()

      expect(
        store.saveDraft(path, '{"new":true}', {
          name: 'new',
          isTemporary: true,
        }),
      ).toBe(true)
      await flushPromises()
      store.reset()
      await hydrateWith(backend)
      expect(store.getDraft(path)?.data).toBe('{"new":true}')
    },
  )

  it('removes a rescue written at the sign-out boundary without deleting a new fallback edit', async () => {
    resetDraftPayloadStoreForTests({ next: 'localStorage' })
    const path = 'workflows/shared.json'
    const draftKey = hashPath(path)
    const store = useWorkflowDraftStoreV2()
    expect(
      writePayload('personal', draftKey, {
        data: '{"private":true}',
        updatedAt: Date.now() + 60_000,
      }),
    ).toBe(true)
    const rescueKey = `${StorageKeys.prefixes.draftPayloadRescue}peer.1.1|personal:${draftKey}`
    const setItem = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key === 'Comfy.Workflow.DraftEpoch')
        setItem(rescueKey, '{"data":"private rescue","updatedAt":1}')
      setItem(key, value)
    })
    const removeItem = localStorage.removeItem.bind(localStorage)
    vi.spyOn(localStorage, 'removeItem').mockImplementation((key) => {
      if (key === rescueKey)
        store.saveDraft(path, '{"new":true}', {
          name: 'new',
          isTemporary: true,
        })
      removeItem(key)
    })

    expect(await clearAllWorkflowStorage()).toBe(true)

    store.reset()
    expect(rescueKeysFor(`personal:${draftKey}`)).toEqual([])
    expect(store.getDraft(path)?.data).toBe('{"new":true}')
    expect(Object.values(localStorage).join('')).not.toContain('private')
  })

  it.for([
    { failure: 'transient', remaining: 1 },
    { failure: 'persistent', remaining: Infinity },
  ])(
    'reports incomplete cleanup after a $failure enumeration failure',
    async ({ remaining }) => {
      await hydrateWith(createMemoryBackend().backend)
      localStorage.setItem(
        'Comfy.Workflow.Drafts',
        '{"private":"legacy workflow"}',
      )
      const key = localStorage.key.bind(localStorage)
      vi.spyOn(localStorage, 'key').mockImplementation((index) => {
        if (remaining-- > 0)
          throw new DOMException('Storage denied', 'SecurityError')
        return key(index)
      })

      expect(await clearAllWorkflowStorage()).toBe(false)
      expect(localStorage.getItem('Comfy.Workflow.Drafts')).toContain('private')
    },
  )

  it.for([
    'Comfy.Workflow.Drafts',
    `${StorageKeys.prefixes.draftPayloadRescue}peer.1.1|personal:private`,
  ])(
    'reports incomplete cleanup when removing %s fails',
    async (refusedKey) => {
      await hydrateWith(createMemoryBackend().backend)
      localStorage.setItem(
        refusedKey,
        '{"data":"private workflow","updatedAt":1}',
      )
      const removeItem = localStorage.removeItem.bind(localStorage)
      vi.spyOn(localStorage, 'removeItem').mockImplementation((key) => {
        if (key === refusedKey)
          throw new DOMException('Storage denied', 'SecurityError')
        removeItem(key)
      })

      expect(await clearAllWorkflowStorage()).toBe(false)
      expect(localStorage.getItem(refusedKey)).toContain('private workflow')
    },
  )

  it('does not delete a new recovery copy when validating its generation fails', async () => {
    await hydrateWith(createMemoryBackend().backend)
    const rescueKey = `${StorageKeys.prefixes.draftPayloadRescue}peer.1.1|personal:new`
    const setItem = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      setItem(key, value)
      if (key === 'Comfy.Workflow.DraftEpoch')
        setItem(
          rescueKey,
          JSON.stringify({
            data: '{"new":true}',
            updatedAt: 1,
            persistenceEpoch: value,
          }),
        )
    })
    const getItem = localStorage.getItem.bind(localStorage)
    let failGenerationRead = false
    vi.spyOn(localStorage, 'getItem').mockImplementation((key) => {
      if (key === rescueKey) failGenerationRead = true
      if (key === 'Comfy.Workflow.DraftEpoch' && failGenerationRead) {
        failGenerationRead = false
        throw new DOMException('Storage denied', 'SecurityError')
      }
      return getItem(key)
    })

    expect(await clearAllWorkflowStorage()).toBe(false)
    expect(JSON.parse(localStorage.getItem(rescueKey) ?? 'null')).toMatchObject(
      {
        data: '{"new":true}',
      },
    )
  })

  it('keeps a localStorage copy when the IndexedDB write fails and recovers it', async () => {
    const { data, backend, failNextWrite } = createMemoryBackend()
    failNextWrite()
    await hydrateWith(backend)

    useWorkflowDraftStoreV2().saveDraft('workflows/h.json', '{"h":1}', {
      name: 'h',
      isTemporary: true,
    })
    await flushPromises()

    const id = payloadId('workflows/h.json')
    expect(data.has(id)).toBe(false)

    useWorkflowDraftStoreV2().reset()
    await hydrateWith(backend)

    expect(data.get(payloadId('workflows/h.json'))?.data).toBe('{"h":1}')
    expect(rescueKeysFor(id)).toEqual([])
    expect(useWorkflowDraftStoreV2().getDraft('workflows/h.json')?.data).toBe(
      '{"h":1}',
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
      payload: { data: '{"v":2}', updatedAt: Date.now() + 1000 },
    })
    await vi.waitFor(() =>
      expect(store.getDraft(path, { fresh: true })?.data).toBe('{"v":2}'),
    )

    otherTab.postMessage({
      type: 'put',
      id: payloadId(path),
      payload: { data: '{"v":0}', updatedAt: 1 },
    })
    otherTab.postMessage({
      type: 'put',
      id: payloadId('workflows/delivered.json'),
      payload: { data: '{}', updatedAt: 1 },
    })
    await vi.waitFor(() =>
      expect(
        readMirroredPayload(payloadId('workflows/delivered.json')),
      ).not.toBeNull(),
    )
    expect(store.getDraft(path, { fresh: true })?.data).toBe('{"v":2}')
  })

  it('copies writes IndexedDB has not committed into localStorage for unload', async () => {
    const path = 'workflows/i.json'
    const { backend, holdNextWrite } = createMemoryBackend()
    const write = holdNextWrite()
    await hydrateWith(backend)
    useWorkflowDraftStoreV2().saveDraft(path, '{"i":1}', {
      name: 'i',
      isTemporary: true,
    })
    await vi.waitFor(() => expect(write.started()).toBe(true))

    expect(secureUnconfirmedPayloads()).toBe(true)

    const setItem = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })
    expect(secureUnconfirmedPayloads()).toBe(true)
    setItem.mockRestore()

    useWorkflowDraftStoreV2().reset()
    await hydrateWith(backend)

    expect(useWorkflowDraftStoreV2().getDraft(path)?.data).toBe('{"i":1}')
  })

  it('keeps a draft another tab writes while this tab is hydrating', async () => {
    const path = 'workflows/during-hydration.json'
    let releaseLoad = () => {}
    const { backend } = createMemoryBackend()
    vi.mocked(backend.loadAll).mockImplementation(
      () =>
        new Promise((resolve) => {
          releaseLoad = () => resolve(new Map())
        }),
    )
    resetDraftPayloadStoreForTests({ next: 'pending' })
    const hydrated = hydrateDraftPayloads({ open: async () => backend })

    await vi.waitFor(() => expect(backend.loadAll).toHaveBeenCalled())
    const received = nextBroadcast()
    const otherTab = new BroadcastChannel('comfy-workflow-drafts')
    onTestFinished(() => otherTab.close())
    otherTab.postMessage({
      type: 'put',
      id: payloadId(path),
      payload: { data: '{"late":true}', updatedAt: Date.now() },
    })
    await received
    releaseLoad()
    await hydrated

    expect(readMirroredPayload(payloadId(path))?.data).toBe('{"late":true}')
  })

  it('applies a sign-out clear that lands while hydrating', async () => {
    const { data, backend } = createMemoryBackend({
      seed: [
        [payloadId('workflows/k.json'), { data: '{"k":1}', updatedAt: 1 }],
      ],
    })
    let releaseLoad = () => {}
    vi.mocked(backend.loadAll).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseLoad = () => resolve(new Map(data))
        }),
    )
    let releaseClear = () => {}
    const deletion = new Promise<void>((resolve) => {
      releaseClear = resolve
    })
    let markClearStarted = () => {}
    const clearStarted = new Promise<void>((resolve) => {
      markClearStarted = resolve
    })
    const clearBackend = backend.clear
    vi.mocked(backend.clear).mockImplementationOnce(async () => {
      markClearStarted()
      await deletion
      await clearBackend()
    })
    resetDraftPayloadStoreForTests({ next: 'pending' })
    const hydrated = hydrateDraftPayloads({ open: async () => backend })
    await vi.waitFor(() => expect(backend.loadAll).toHaveBeenCalled())

    let clearSettled = false
    const cleared = clearMirroredPayloads().then(() => {
      clearSettled = true
    })
    releaseLoad()
    await clearStarted
    const settledBeforeDeletion = clearSettled
    releaseClear()
    await Promise.all([hydrated, cleared])

    expect(settledBeforeDeletion).toBe(false)
    expect(readMirroredPayload(payloadId('workflows/k.json'))).toBeNull()
    expect(data.size).toBe(0)
  })

  it('clears stored drafts when hydration fails during sign-out', async () => {
    vi.stubGlobal('indexedDB', {})
    const { data, backend } = createMemoryBackend({
      seed: [
        [payloadId('workflows/k.json'), { data: '{"k":1}', updatedAt: 1 }],
      ],
    })
    let failLoad = () => {}
    vi.mocked(backend.loadAll).mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          failLoad = () => reject(new DOMException('blocked', 'SecurityError'))
        }),
    )
    resetDraftPayloadStoreForTests({ next: 'pending' })
    const hydrated = hydrateDraftPayloads({ open: async () => backend })
    await vi.waitFor(() => expect(backend.loadAll).toHaveBeenCalled())

    let releaseClear = () => {}
    const deletion = new Promise<void>((resolve) => {
      releaseClear = resolve
    })
    let markClearStarted = () => {}
    const clearStarted = new Promise<void>((resolve) => {
      markClearStarted = resolve
    })
    const clearBackend = backend.clear
    vi.mocked(backend.clear).mockImplementationOnce(async () => {
      markClearStarted()
      await deletion
      await clearBackend()
    })
    let finished = false
    const cleared = clearMirroredPayloads({ open: async () => backend }).then(
      () => {
        finished = true
      },
    )
    onTestFinished(async () => {
      releaseClear()
      await cleared
    })
    failLoad()
    await clearStarted
    expect(finished).toBe(false)
    releaseClear()
    await Promise.all([hydrated, cleared])

    expect(draftPayloadStorage()).toBe<DraftPayloadStorage>('localStorage')
    expect(data.size).toBe(0)
  })

  it('preserves edits committed after a clear request while hydration is pending', async () => {
    const path = 'workflows/newer-peer.json'
    const id = payloadId(path)
    writeV3Index({ [hashPath(path)]: path }, 1000)
    vi.spyOn(Date, 'now').mockReturnValue(1000)
    const { data, backend } = createMemoryBackend({
      seed: [[id, { data: '{"revision":"old"}', updatedAt: 1000 }]],
    })
    let releaseLoad = () => {}
    const loaded = new Promise<Map<string, DraftPayloadV2>>((resolve) => {
      releaseLoad = () => resolve(new Map(data))
    })
    vi.mocked(backend.loadAll).mockReturnValueOnce(loaded)
    resetDraftPayloadStoreForTests({ next: 'pending' })
    const hydrated = hydrateDraftPayloads({ open: async () => backend })
    await vi.waitFor(() => expect(backend.loadAll).toHaveBeenCalled())

    const cleared = clearMirroredPayloads()
    await backend.update(id, () => ({
      data: '{"revision":"new peer edit"}',
      updatedAt: 999,
    }))
    releaseLoad()
    await Promise.all([hydrated, cleared])
    useWorkflowDraftStoreV2().reset()
    await hydrateWith(backend)

    expect(useWorkflowDraftStoreV2().getDraft(path)?.data).toBe(
      '{"revision":"new peer edit"}',
    )
  })

  it('reports failed durable deletion instead of successful cleanup', async () => {
    writeV3Index({
      [hashPath('workflows/private.json')]: 'workflows/private.json',
    })
    const { data, backend } = createMemoryBackend({
      seed: [
        [
          payloadId('workflows/private.json'),
          { data: '{"private":1}', updatedAt: 1 },
        ],
      ],
    })
    await hydrateWith(backend)
    vi.mocked(backend.clear).mockRejectedValueOnce(
      new DOMException('aborted', 'AbortError'),
    )

    const cleared = await clearMirroredPayloads()

    expect(cleared).toBe(false)
    expect(data.size).toBe(1)
  })

  it.for(['release', 'fail'] as const)(
    'does not recover a pre-sign-out write after its delayed %s',
    async (finish) => {
      const path = 'workflows/private.json'
      const { backend, holdNextWrite } = createMemoryBackend()
      await hydrateWith(backend)
      const held = holdNextWrite()
      const store = useWorkflowDraftStoreV2()
      expect(
        store.saveDraft(
          path,
          '{"private":true}',
          { name: 'private', isTemporary: true },
          {
            minUpdatedAt: Date.now() + 60_000,
          },
        ),
      ).toBe(true)
      await vi.waitFor(() => expect(held.started()).toBe(true))

      expect(await clearMirroredPayloads()).toBe(true)
      held[finish](new DOMException('Storage refused', 'QuotaExceededError'))
      await flushPromises()
      expect(secureUnconfirmedPayloads()).toBe(true)
      expect(rescueKeysFor(payloadId(path))).toEqual([])
      store.reset()
      await hydrateWith(backend)

      expect(store.getDraft(path)).toBeNull()
    },
  )

  it('reports cleanup failure when its shared generation cannot be persisted', async () => {
    const { data, backend } = createMemoryBackend({
      seed: [
        [
          payloadId('workflows/private.json'),
          { data: '{"private":true}', updatedAt: Date.now() + 60_000 },
        ],
      ],
    })
    await hydrateWith(backend)
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage refused', 'QuotaExceededError')
    })

    expect(await clearMirroredPayloads()).toBe(false)
    expect(data.get(payloadId('workflows/private.json'))?.data).toBe(
      '{"private":true}',
    )
  })

  it('clears IndexedDB drafts on a sign-out before hydration starts', async () => {
    const { data, backend } = createMemoryBackend({
      seed: [
        [payloadId('workflows/s.json'), { data: '{"s":1}', updatedAt: 1 }],
      ],
    })
    resetDraftPayloadStoreForTests({ next: 'pending' })

    await clearMirroredPayloads({ open: async () => backend })

    expect(data.size).toBe(0)
  })

  it('ignores an older delete that arrives after a recreation', async () => {
    const path = 'workflows/recreated.json'
    await hydrateWith(createMemoryBackend().backend)
    const store = useWorkflowDraftStoreV2()
    expect(store.getDraft(path)).toBeNull()
    writeV3Index({ [hashPath(path)]: path }, 3000)
    store.reset()

    const otherTab = openOtherTab()
    otherTab.postMessage({
      type: 'put',
      id: payloadId(path),
      payload: { data: '{"v":3}', updatedAt: 3000 },
    })
    otherTab.postMessage({
      type: 'delete',
      id: payloadId(path),
      updatedAt: 1000,
    })
    otherTab.postMessage({
      type: 'put',
      id: payloadId('workflows/marker.json'),
      payload: { data: '{}', updatedAt: 1 },
    })
    await vi.waitFor(() =>
      expect(
        readMirroredPayload(payloadId('workflows/marker.json')),
      ).not.toBeNull(),
    )

    expect(store.getDraft(path)?.data).toBe('{"v":3}')
    expect(localStorage.getItem(V3_INDEX_KEY)).toContain(path)
  })

  it('keeps an index entry whose payload has not arrived yet', async () => {
    const path = 'workflows/index-first.json'
    await hydrateWith(createMemoryBackend().backend)
    const store = useWorkflowDraftStoreV2()
    writeV3Index({ [hashPath(path)]: path }, Date.now())

    expect(store.getDraft(path)).toBeNull()
    openOtherTab().postMessage({
      type: 'put',
      id: payloadId(path),
      payload: { data: '{"late":1}', updatedAt: Date.now() },
    })
    await vi.waitFor(() =>
      expect(readMirroredPayload(payloadId(path))).not.toBeNull(),
    )

    expect(store.getDraft(path)?.data).toBe('{"late":1}')
  })

  it('keeps a payload whose index entry has not been written yet', async () => {
    const path = 'workflows/payload-first.json'
    writeV3Index({
      [hashPath('workflows/other.json')]: 'workflows/other.json',
    })
    const { data, backend } = createMemoryBackend({
      seed: [[payloadId('workflows/other.json'), { data: '{}', updatedAt: 1 }]],
    })
    await hydrateWith(backend)
    const payload = { data: '{"p":1}', updatedAt: Date.now() }
    data.set(payloadId(path), payload)
    openOtherTab().postMessage({ type: 'put', id: payloadId(path), payload })
    await vi.waitFor(() =>
      expect(readMirroredPayload(payloadId(path))).not.toBeNull(),
    )

    expect(
      useWorkflowDraftStoreV2().getDraft('workflows/other.json')?.data,
    ).toBe('{}')
    await flushPromises()

    expect(readMirroredPayload(payloadId(path))).not.toBeNull()
    expect(data.has(payloadId(path))).toBe(true)
  })

  it('keeps the unload obligation when another tab broadcasts a newer copy', async () => {
    const path = 'workflows/obligation.json'
    const id = payloadId(path)
    const { backend, holdNextWrite } = createMemoryBackend()
    await hydrateWith(backend)
    holdNextWrite()
    useWorkflowDraftStoreV2().saveDraft(path, '{"mine":1}', {
      name: 'o',
      isTemporary: true,
    })

    const otherTab = openOtherTab()
    const theirs = { data: '{"theirs":2}', updatedAt: Date.now() + 1000 }
    otherTab.postMessage({ type: 'put', id, payload: theirs, writer: 'other' })
    await vi.waitFor(() =>
      expect(readMirroredPayload(id)?.data).toBe('{"theirs":2}'),
    )

    expect(secureUnconfirmedPayloads()).toBe(true)
    expect(
      rescueKeysFor(id).map((key): unknown =>
        JSON.parse(localStorage.getItem(key) ?? 'null'),
      ),
    ).toEqual([theirs] satisfies DraftPayloadV2[])

    rescueKeysFor(id).forEach((key) => localStorage.removeItem(key))
    otherTab.postMessage({
      type: 'settled',
      id,
      updatedAt: theirs.updatedAt,
      writer: 'other',
    })
    otherTab.postMessage({
      type: 'put',
      id: payloadId('workflows/marker.json'),
      payload: { data: '{}', updatedAt: 1 },
      durable: true,
    })
    await vi.waitFor(() =>
      expect(
        readMirroredPayload(payloadId('workflows/marker.json')),
      ).not.toBeNull(),
    )

    expect(secureUnconfirmedPayloads()).toBe(true)
    useWorkflowDraftStoreV2().reset()
    await hydrateWith(backend)

    expect(useWorkflowDraftStoreV2().getDraft(path)?.data).toBe('{"mine":1}')
  })

  it('keeps an old index entry whose payload another tab commits after this tab loaded', async () => {
    const path = 'workflows/recovered-late.json'
    writeV3Index({ [hashPath(path)]: path }, 1000)
    const { data, backend } = createMemoryBackend()
    vi.mocked(backend.loadAll).mockImplementationOnce(async () => {
      const snapshot = new Map(data)
      data.set(payloadId(path), { data: '{"recovered":1}', updatedAt: 1000 })
      return snapshot
    })

    await hydrateWith(backend)
    expect(localStorage.getItem(V3_INDEX_KEY)).toContain(path)

    await hydrateWith(backend)
    expect(useWorkflowDraftStoreV2().getDraft(path)?.data).toBe(
      '{"recovered":1}',
    )
  })

  it('keeps an old index entry whose payload is in neither the mirror nor IndexedDB', async () => {
    const path = 'workflows/gone.json'
    writeV3Index({ [hashPath(path)]: path }, 1000)

    await hydrateWith(createMemoryBackend().backend)

    expect(localStorage.getItem(V3_INDEX_KEY)).toContain(path)
  })

  it('keeps an unsettled put when another writer settles the same timestamp', async () => {
    const path = 'workflows/same-ms.json'
    const id = payloadId(path)
    writeV3Index({ [hashPath(path)]: path })
    const { backend } = createMemoryBackend()
    await hydrateWith(backend)
    const otherTab = openOtherTab()
    const updatedAt = Date.now()
    otherTab.postMessage({
      type: 'put',
      id,
      payload: { data: '{"c":1}', updatedAt },
      writer: 'tab-c',
    })
    otherTab.postMessage({
      type: 'put',
      id,
      payload: { data: '{"b":1}', updatedAt },
      writer: 'tab-b',
    })
    otherTab.postMessage({ type: 'settled', id, updatedAt, writer: 'tab-c' })
    otherTab.postMessage({
      type: 'put',
      id: payloadId('workflows/marker.json'),
      payload: { data: '{}', updatedAt: 1 },
      durable: true,
    })
    await vi.waitFor(() =>
      expect(
        readMirroredPayload(payloadId('workflows/marker.json')),
      ).not.toBeNull(),
    )

    expect(secureUnconfirmedPayloads()).toBe(true)
    useWorkflowDraftStoreV2().reset()
    await hydrateWith(backend)

    expect(useWorkflowDraftStoreV2().getDraft(path)?.data).toBe('{"b":1}')
  })

  it("keeps another tab's same-timestamp put when this tab's own write commits", async () => {
    const path = 'workflows/same-ms-local.json'
    const id = payloadId(path)
    writeV3Index({ [hashPath(path)]: path })
    const { backend, holdNextWrite } = createMemoryBackend()
    await hydrateWith(backend)
    const write = holdNextWrite()
    const updatedAt = Date.now()
    writeMirroredPayload(id, { data: '{"a":1}', updatedAt })
    await vi.waitFor(() => expect(write.started()).toBe(true))
    openOtherTab().postMessage({
      type: 'put',
      id,
      payload: { data: '{"b":1}', updatedAt },
      writer: 'tab-b',
    })
    await vi.waitFor(() =>
      expect(readMirroredPayload(id)?.data).toBe('{"b":1}'),
    )

    write.release()
    await vi.waitFor(() =>
      expect(readMirroredPayload(id)?.data).toBe('{"a":1}'),
    )

    expect(secureUnconfirmedPayloads()).toBe(true)
    useWorkflowDraftStoreV2().reset()
    await hydrateWith(backend)

    expect(useWorkflowDraftStoreV2().getDraft(path)?.data).toBe('{"b":1}')
  })

  it('discards private future-dated content and keeps an edit written after a remote clear', async () => {
    const before = 'workflows/before-clear.json'
    const after = 'workflows/after-clear.json'
    const { data, backend } = createMemoryBackend()
    await hydrateWith(backend)
    const store = useWorkflowDraftStoreV2()
    const meta = { name: 'c', isTemporary: true }
    store.saveDraft(before, '{"before":1}', meta, {
      minUpdatedAt: Date.now() + 60_000,
    })
    await flushPromises()

    localStorage.setItem('Comfy.Workflow.DraftEpoch', 'signed-out')
    data.clear()
    const otherTab = openOtherTab()
    otherTab.postMessage({ type: 'clear', epoch: 'signed-out' })
    await vi.waitFor(() =>
      expect(readMirroredPayload(payloadId(before))).toBeNull(),
    )
    expect(store.saveDraft(after, '{"after":1}', meta)).toBe(true)
    await vi.waitFor(() =>
      expect(data.get(payloadId(after))?.data).toBe('{"after":1}'),
    )
    otherTab.postMessage({
      type: 'put',
      id: payloadId(before),
      payload: { data: '{"before":1}', updatedAt: Date.now() + 60_000 },
    })
    otherTab.postMessage({
      type: 'put',
      id: payloadId('workflows/delivered.json'),
      payload: { data: '{}', updatedAt: 1 },
      epoch: 'signed-out',
    })
    await vi.waitFor(() =>
      expect(
        readMirroredPayload(payloadId('workflows/delivered.json')),
      ).not.toBeNull(),
    )

    expect(readMirroredPayload(payloadId(before))).toBeNull()
    expect(readMirroredPayload(payloadId(after))?.data).toBe('{"after":1}')
    expect(data.get(payloadId(after))?.data).toBe('{"after":1}')
  })

  it('serves the newest rescue copy when replaying it into IndexedDB fails', async () => {
    const path = 'workflows/rescued.json'
    writeV3Index({ [hashPath(path)]: path }, 1000)
    const { backend, failNextWrite } = createMemoryBackend({
      seed: [[payloadId(path), { data: '{"old":1}', updatedAt: 1000 }]],
    })
    localStorage.setItem(
      `${StorageKeys.prefixes.draftPayloadRescue}othertab|${payloadId(path)}`,
      JSON.stringify({ data: '{"new":2}', updatedAt: 2000 }),
    )
    failNextWrite()

    await hydrateWith(backend)

    expect(useWorkflowDraftStoreV2().getDraft(path)?.data).toBe('{"new":2}')
    expect(rescueKeysFor(payloadId(path))).toHaveLength(1)
  })

  it('discards broadcasts buffered before a clear during hydration', async () => {
    const { backend } = createMemoryBackend()
    let releaseLoad = () => {}
    vi.mocked(backend.loadAll).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseLoad = () => resolve(new Map())
        }),
    )
    resetDraftPayloadStoreForTests({ next: 'pending' })
    const hydrated = hydrateDraftPayloads({ open: async () => backend })
    await vi.waitFor(() => expect(backend.loadAll).toHaveBeenCalled())
    const received = nextBroadcast()
    openOtherTab().postMessage({
      type: 'put',
      id: payloadId('workflows/private.json'),
      payload: { data: '{"private":1}', updatedAt: Date.now() + 60_000 },
    })
    await received
    await flushPromises()

    void clearMirroredPayloads()
    releaseLoad()
    await hydrated

    expect(readMirroredPayload(payloadId('workflows/private.json'))).toBeNull()
  })

  it('replays a delete buffered during hydration only against older content', async () => {
    const kept = 'workflows/recreated-before-snapshot.json'
    const dropped = 'workflows/deleted-after-snapshot.json'
    writeV3Index({ [hashPath(kept)]: kept, [hashPath(dropped)]: dropped }, 1)
    const { backend } = createMemoryBackend({
      seed: [
        [payloadId(kept), { data: '{"recreated":3}', updatedAt: 3000 }],
        [payloadId(dropped), { data: '{"doomed":1}', updatedAt: 1000 }],
      ],
    })
    let releaseLoad = () => {}
    const loadAll = backend.loadAll
    vi.mocked(backend.loadAll).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseLoad = () => resolve(loadAll())
        }),
    )
    resetDraftPayloadStoreForTests({ next: 'pending' })
    const hydrated = hydrateDraftPayloads({ open: async () => backend })
    await vi.waitFor(() => expect(backend.loadAll).toHaveBeenCalled())
    const otherTab = openOtherTab()
    const received = nextBroadcast(2)
    otherTab.postMessage({
      type: 'delete',
      id: payloadId(kept),
      updatedAt: 1000,
    })
    otherTab.postMessage({
      type: 'delete',
      id: payloadId(dropped),
      updatedAt: 1000,
    })
    await received
    await flushPromises()
    releaseLoad()
    await hydrated
    const store = useWorkflowDraftStoreV2()

    expect(store.getDraft(kept)?.data).toBe('{"recreated":3}')
    expect(store.getDraft(dropped)).toBeNull()
  })

  it.for([1000, 2000])(
    "keeps another tab's changed rescue copy at %i while replaying its older one",
    async (updatedAt) => {
      const path = 'workflows/r.json'
      const id = payloadId(path)
      writeV3Index({ [hashPath(path)]: path }, 1000)
      vi.resetModules()
      const otherTab =
        await import('@/platform/workflow/persistence/base/draftPayloadStore')
      otherTab.writeMirroredPayload(id, { data: '{"r":1}', updatedAt: 1000 })
      otherTab.secureUnconfirmedPayloads()
      const [olderCopy] = rescueKeysFor(id)
      const { backend, holdNextWrite } = createMemoryBackend()
      const replay = holdNextWrite()
      resetDraftPayloadStoreForTests({ next: 'pending' })
      const hydrated = hydrateDraftPayloads({ open: async () => backend })
      await vi.waitFor(() => expect(replay.started()).toBe(true))

      let raced = false
      const realGetItem = localStorage.getItem.bind(localStorage)
      vi.spyOn(localStorage, 'getItem').mockImplementation((key: string) => {
        const value = realGetItem(key)
        if (key === olderCopy && !raced) {
          raced = true
          otherTab.writeMirroredPayload(id, { data: '{"r":2}', updatedAt })
          otherTab.secureUnconfirmedPayloads()
        }
        return value
      })
      replay.release()
      await hydrated

      expect(raced).toBe(true)
      useWorkflowDraftStoreV2().reset()
      await hydrateWith(backend)

      expect(useWorkflowDraftStoreV2().getDraft(path)?.data).toBe('{"r":2}')
    },
  )

  it('recovers the latest equal-time edit after retiring its previous rescue fails', async () => {
    const path = 'workflows/interrupted-rescue.json'
    const id = payloadId(path)
    writeV3Index({ [hashPath(path)]: path }, 1000)
    writeMirroredPayload(id, { data: '{"revision":1}', updatedAt: 1000 })
    expect(secureUnconfirmedPayloads()).toBe(true)
    const removal = vi
      .spyOn(safeLocalStorage, 'removeItem')
      .mockImplementation(() => {})

    writeMirroredPayload(id, { data: '{"revision":2}', updatedAt: 1000 })
    expect(secureUnconfirmedPayloads()).toBe(true)
    removal.mockRestore()
    await hydrateWith(createMemoryBackend().backend)

    expect(useWorkflowDraftStoreV2().getDraft(path)?.data).toBe(
      '{"revision":2}',
    )
  })

  it('recovers the accepted remote edit when an equal-time own write remains pending', async () => {
    const path = 'workflows/accepted-remote.json'
    const id = payloadId(path)
    writeV3Index({ [hashPath(path)]: path }, 1000)
    const { backend, holdNextWrite } = createMemoryBackend()
    await hydrateWith(backend)
    const pending = holdNextWrite()
    writeMirroredPayload(id, { data: '{"revision":1}', updatedAt: 1000 })
    await vi.waitFor(() => expect(pending.started()).toBe(true))
    const received = nextBroadcast()
    openOtherTab().postMessage({
      type: 'put',
      id,
      payload: { data: '{"revision":2}', updatedAt: 1000 },
      writer: 'peer',
    })
    await received

    expect(readMirroredPayload(id)?.data).toBe('{"revision":2}')
    expect(secureUnconfirmedPayloads()).toBe(true)
    await hydrateWith(createMemoryBackend().backend)
    pending.release()

    expect(useWorkflowDraftStoreV2().getDraft(path)?.data).toBe(
      '{"revision":2}',
    )
  })

  it('warns once per failed draft until a durable write recovers it', async () => {
    const { backend, failNextWrite } = createMemoryBackend()
    await hydrateWith(backend)
    const store = useWorkflowDraftStoreV2()
    const toast = useToast()
    const save = async (revision: number) => {
      store.saveDraft('workflows/example.json', JSON.stringify({ revision }), {
        name: 'Example',
        isTemporary: true,
      })
      await flushPromises()
    }
    failNextWrite()
    await save(1)
    expect(toast.toasts).toHaveLength(0)

    const setItem = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key.startsWith(StorageKeys.prefixes.draftPayloadRescue))
        throw new DOMException('Full', 'QuotaExceededError')
      setItem(key, value)
    })
    failNextWrite()
    await save(2)
    expect(toast.toasts.map((item) => item.title)).toEqual(['Example'])
    expect(secureUnconfirmedPayloads()).toBe(false)
    failNextWrite()
    await save(3)
    expect(toast.toasts).toHaveLength(1)
    await save(4)
    expect(secureUnconfirmedPayloads()).toBe(true)
    failNextWrite()
    await save(5)
    expect(toast.toasts).toHaveLength(2)
  })

  describe('draft save warning', () => {
    const blockRescue = () => {
      const setItem = localStorage.setItem.bind(localStorage)
      return vi
        .spyOn(localStorage, 'setItem')
        .mockImplementation((key, value) => {
          if (key.startsWith(StorageKeys.prefixes.draftPayloadRescue))
            throw new DOMException('Full', 'QuotaExceededError')
          setItem(key, value)
        })
    }

    it('keeps the warning when lineage replaces the pending payload', async () => {
      const { backend, failNextWrite } = createMemoryBackend()
      await hydrateWith(backend)
      const store = useWorkflowDraftStoreV2()
      const toast = useToast()
      const path = 'workflows/lineage.json'
      store.saveDraft(path, '{"a":1}', { name: 'Lineage', isTemporary: true })
      await flushPromises()
      blockRescue()
      failNextWrite()
      store.saveDraft(path, '{"a":2}', { name: 'Lineage', isTemporary: true })
      store.setLineage(path, { workflowId: 'w1', lineageSeq: 1 })
      await flushPromises()

      expect(toast.toasts.map((item) => item.title)).toEqual(['Lineage'])
    })

    it('names the draft by its current name when the failure settles', async () => {
      const { backend, failNextWrite } = createMemoryBackend()
      await hydrateWith(backend)
      const store = useWorkflowDraftStoreV2()
      const toast = useToast()
      store.saveDraft('workflows/old.json', '{"a":1}', {
        name: 'Old',
        isTemporary: true,
      })
      await flushPromises()
      blockRescue()
      failNextWrite()
      store.saveDraft('workflows/old.json', '{"a":2}', {
        name: 'Old',
        isTemporary: true,
      })
      store.moveDraft('workflows/old.json', 'workflows/new.json', 'New')
      await flushPromises()

      expect(toast.toasts.map((item) => item.title)).toEqual(['New'])
    })

    it.for(['delete', 'overwrite'] as const)(
      'does not confirm a stale checkpoint after peer %s',
      async (action) => {
        using clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now())
        const path = 'workflows/stale.json'
        const id = payloadId(path)
        const { backend, failNextWrite } = createMemoryBackend()
        await hydrateWith(backend)
        const store = useWorkflowDraftStoreV2()
        const toast = useToast()
        const peer = openOtherTab()
        const fail = async () => {
          const refusal = blockRescue()
          failNextWrite()
          store.saveDraft(path, '{"a":1}', { name: 'Stale', isTemporary: true })
          await flushPromises()
          refusal.mockRestore()
        }
        await fail()
        expect(toast.toasts).toHaveLength(1)
        const updatedAt = Date.now() + 1000
        const received = nextBroadcast()
        peer.postMessage(
          {
            delete: { type: 'delete', id, updatedAt },
            overwrite: {
              type: 'put',
              id,
              payload: { data: '{"b":1}', updatedAt },
              durable: true,
              writer: 'peer',
            },
          }[action],
        )
        await received
        expect(secureUnconfirmedPayloads()).toBe(true)
        clock.mockReturnValue(updatedAt + 1000)
        await fail()
        expect(toast.toasts).toHaveLength(2)
      },
    )

    const modes = [
      'durable',
      'settled',
      'pending',
      'stale',
      'hydrated',
      'retained',
      'checkpoint',
    ] as const
    async function prepareFailure(mode: (typeof modes)[number]) {
      const path = 'workflows/peer.json'
      const id = payloadId(path)
      const meta = { name: 'Peer', isTemporary: true }
      const a = '{"a":1}'
      const b = '{"b":1}'
      const { backend, data, failNextWrite } = createMemoryBackend()
      writeV3Index({ [hashPath(path)]: path })
      const payload = { data: b, updatedAt: Date.now() + 1000 }
      if (mode === 'hydrated') data.set(id, payload)
      await hydrateWith(backend)
      const store = useWorkflowDraftStoreV2()
      const toast = useToast()
      if (mode !== 'hydrated') {
        if (mode === 'retained') data.set(id, payload)
        store.saveDraft(path, a, meta)
        await flushPromises()
        if (mode !== 'retained') {
          const peer = openOtherTab()
          const settle = mode === 'settled' || mode === 'stale'
          const received = nextBroadcast(settle ? 2 : 1)
          if (mode === 'settled' || mode === 'durable') data.set(id, payload)
          peer.postMessage({
            type: 'put',
            id,
            payload,
            writer: 'peer',
            durable: mode === 'durable',
          })
          if (settle)
            peer.postMessage({
              type: 'settled',
              id,
              writer: 'peer',
              updatedAt: payload.updatedAt - Number(mode === 'stale'),
            })
          await received
        }
      }
      const secured =
        mode === 'checkpoint' ? secureUnconfirmedPayloads() : undefined
      expect(secured).not.toBe(false)
      blockRescue()
      const persisted =
        mode === 'pending' || mode === 'stale' || mode === 'checkpoint' ? a : b
      expect(data.get(id)?.data).toBe(persisted)
      const saved = mode === 'checkpoint' ? b : persisted
      async function fail(value: string) {
        failNextWrite()
        store.saveDraft(path, value, meta)
        await flushPromises()
      }
      return { toast, saved, other: saved === a ? b : a, fail }
    }

    it.for(modes)(
      'compares failures with the durable version after %s',
      async (mode) => {
        using clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now())
        const { toast, saved, other, fail } = await prepareFailure(mode)
        clock.mockReturnValue(Date.now() + 2000)
        await fail(saved)
        expect(toast.toasts).toHaveLength(0)
        await fail(other)
        expect(toast.toasts).toHaveLength(1)
      },
    )

    it('does not warn when a failed re-save carries already-saved data', async () => {
      const { backend, failNextWrite } = createMemoryBackend()
      await hydrateWith(backend)
      const store = useWorkflowDraftStoreV2()
      const toast = useToast()
      const meta = { name: 'Same', isTemporary: true }
      store.saveDraft('workflows/same.json', '{"a":1}', meta)
      await flushPromises()
      blockRescue()
      failNextWrite()
      store.saveDraft('workflows/same.json', '{"a":1}', meta)
      await flushPromises()

      expect(toast.toasts).toHaveLength(0)
    })
  })

  it.for(['sessionStorage', 'memory'] satisfies (
    | 'sessionStorage'
    | 'memory'
  )[])(
    'keeps the unload obligation when a rescue copy only reaches %s',
    async (fallback) => {
      const { backend, holdNextWrite } = createMemoryBackend()
      await hydrateWith(backend)
      const write = holdNextWrite()
      useWorkflowDraftStoreV2().saveDraft('workflows/m.json', '{"m":1}', {
        name: 'm',
        isTemporary: true,
      })
      await vi.waitFor(() => expect(write.started()).toBe(true))

      vi.spyOn(safeLocalStorage, 'backend', 'get').mockReturnValue(fallback)
      write.fail(new DOMException('Quota exceeded', 'QuotaExceededError'))
      await flushPromises()

      expect(secureUnconfirmedPayloads()).toBe(false)
    },
  )
})

it('ignores a delayed deletion for a different allocation at the same timestamp', async () => {
  await hydrateWith(createMemoryBackend().backend)
  const id = payloadId('workflows/reused.json')
  const peer = openOtherTab()
  peer.postMessage({
    type: 'put',
    id,
    payload: { generation: 'second', updatedAt: 10, data: '{"new":true}' },
  })
  peer.postMessage({ type: 'delete', id, generation: 'first', updatedAt: 10 })
  const marker = payloadId('workflows/delivered.json')
  peer.postMessage({
    type: 'put',
    id: marker,
    payload: { updatedAt: 11, data: '{}' },
  })
  await vi.waitFor(() => expect(readMirroredPayload(marker)).not.toBeNull())
  expect(readMirroredPayload(id)?.data).toBe('{"new":true}')
})
