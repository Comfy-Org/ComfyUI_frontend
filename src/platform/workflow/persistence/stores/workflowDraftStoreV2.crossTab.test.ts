import type { MockInstance } from 'vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  moveEntry,
  upsertEntry,
} from '@/platform/workflow/persistence/base/draftCacheV2'
import type { DraftIndexV2 } from '@/platform/workflow/persistence/base/draftTypes'
import { hashPath } from '@/platform/workflow/persistence/base/hashUtil'
import {
  readIndex,
  readPayload,
  resetStorageAvailable,
  writeIndex,
  writePayload,
} from '@/platform/workflow/persistence/base/storageIO'
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'
import { api } from '@/scripts/api'

import { useWorkflowDraftStoreV2 } from './workflowDraftStoreV2'

vi.mock(import('@/scripts/api'))
vi.mock(import('@/scripts/app'))

const WORKSPACE = 'personal'
const PATH_A = 'workflows/alpha.json'
const PATH_B = 'workflows/beta.json'
const PATH_C = 'workflows/gamma.json'
const SLOT_A = hashPath(PATH_A)
const SLOT_A_FALLBACK = `${SLOT_A}:${PATH_A}`
const PAYLOAD_PREFIX = `${StorageKeys.prefixes.draftPayload}${WORKSPACE}:`

const GRAPH_A = '{"nodes":["a"]}'
const GRAPH_A_EDITED = '{"nodes":["a","a2"]}'
const GRAPH_C = '{"nodes":["c"]}'
const META_A = { name: 'alpha', isTemporary: false }

function indexAfterOtherTabRenames(): DraftIndexV2 {
  const moved = moveEntry(readIndex(WORKSPACE)!, PATH_A, PATH_B, 'beta')
  return moved!.index
}

function indexAfterOtherTabRenameChain(): DraftIndexV2 {
  const resaved = upsertEntry(indexAfterOtherTabRenames(), PATH_A, {
    ...META_A,
    updatedAt: Date.now(),
  }).index
  return moveEntry(resaved, PATH_A, PATH_C, 'gamma')!.index
}

function indexAfterOtherTabSaves(stale: DraftIndexV2): DraftIndexV2 {
  return upsertEntry(stale, PATH_A, { ...META_A, updatedAt: Date.now() }).index
}

let setItemSpy: MockInstance | null = null

function countPayloadWrites(): number {
  return (
    setItemSpy?.mock.calls.filter(([key]) =>
      String(key).startsWith(PAYLOAD_PREFIX),
    ).length ?? 0
  )
}

beforeEach(() => {
  api.clientId = 'test-client'
  api.initialClientId = 'test-client'
  localStorage.clear()
  sessionStorage.clear()
  resetStorageAvailable()
  setItemSpy = null
})

afterEach(() => {
  setItemSpy = null
  localStorage.clear()
  sessionStorage.clear()
})

describe('workflowDraftStoreV2 across two live tabs', () => {
  it('does not overwrite a renamed draft when autosaving the old path', () => {
    const store = useWorkflowDraftStoreV2()
    expect(store.saveDraft(PATH_A, GRAPH_A, META_A)).toBe(true)

    writeIndex(WORKSPACE, indexAfterOtherTabRenames())

    expect(store.saveDraft(PATH_A, GRAPH_A_EDITED, META_A)).toBe(true)

    expect(readPayload(WORKSPACE, SLOT_A)?.data).toBe(GRAPH_A)
    store.reset()
    expect(store.getDraft(PATH_B)).toMatchObject({
      data: GRAPH_A,
      name: 'beta',
    })
    expect(store.getDraft(PATH_A)).toMatchObject({ data: GRAPH_A_EDITED })
  })

  it('does not overwrite a draft parked on the fallback slot', () => {
    const store = useWorkflowDraftStoreV2()
    expect(store.saveDraft(PATH_A, GRAPH_A, META_A)).toBe(true)

    writeIndex(WORKSPACE, indexAfterOtherTabRenameChain())
    writePayload(WORKSPACE, SLOT_A_FALLBACK, {
      data: GRAPH_C,
      updatedAt: Date.now(),
    })

    expect(store.saveDraft(PATH_A, GRAPH_A_EDITED, META_A)).toBe(true)

    expect(readPayload(WORKSPACE, SLOT_A)?.data).toBe(GRAPH_A)
    expect(readPayload(WORKSPACE, SLOT_A_FALLBACK)?.data).toBe(GRAPH_C)
    store.reset()
    expect(store.getDraft(PATH_B)).toMatchObject({
      data: GRAPH_A,
      name: 'beta',
    })
    expect(store.getDraft(PATH_C)).toMatchObject({
      data: GRAPH_C,
      name: 'gamma',
    })
    expect(store.getDraft(PATH_A)).toMatchObject({ data: GRAPH_A_EDITED })
  })

  it('does not stamp a renamed draft with the old path lineage', () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)

    writeIndex(WORKSPACE, indexAfterOtherTabRenames())

    store.setLineage(PATH_A, { workflowId: 'wf-a', lineageSeq: 9 })
    store.saveDraft(PATH_A, GRAPH_A_EDITED, META_A)

    expect(readPayload(WORKSPACE, SLOT_A)?.lineage).toBeUndefined()
    store.reset()
    expect(store.getDraft(PATH_B)?.lineage).toBeUndefined()
    expect(store.getDraft(PATH_A)?.lineage).toEqual({
      workflowId: 'wf-a',
      lineageSeq: 9,
    })
  })

  it('does not delete a renamed draft when removing the old path', () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)

    writeIndex(WORKSPACE, indexAfterOtherTabRenames())

    store.removeDraft(PATH_A)

    expect(readPayload(WORKSPACE, SLOT_A)?.data).toBe(GRAPH_A)
  })

  it('refuses a renamed draft whose slot another tab took back', async () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)
    const beforeRename = readIndex(WORKSPACE)!

    store.moveDraft(PATH_A, PATH_B, 'beta')

    writePayload(WORKSPACE, SLOT_A, {
      data: GRAPH_A_EDITED,
      updatedAt: Date.now(),
    })
    writeIndex(WORKSPACE, indexAfterOtherTabSaves(beforeRename))

    expect(store.getDraft(PATH_B)).toBeNull()

    const { app } = await import('@/scripts/app')
    vi.mocked(app.loadGraphData).mockClear()
    expect(await store.loadPersistedWorkflow({ preferredPath: PATH_B })).toBe(
      false,
    )
    expect(app.loadGraphData).not.toHaveBeenCalled()
  })

  it('does not claim a renamed draft slot when renaming the old path', () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)

    writeIndex(WORKSPACE, indexAfterOtherTabRenames())

    store.moveDraft(PATH_A, PATH_C, 'gamma')

    expect(readIndex(WORKSPACE)?.entries[SLOT_A]?.path).toBe(PATH_B)
    expect(readPayload(WORKSPACE, SLOT_A)?.data).toBe(GRAPH_A)
  })

  it('moves a parked lineage with the rename, not onto the next workflow', () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)

    writeIndex(WORKSPACE, indexAfterOtherTabRenames())

    store.setLineage(PATH_A, { workflowId: 'wf-a', lineageSeq: 9 })
    store.moveDraft(PATH_A, PATH_C, 'gamma')

    store.saveDraft(PATH_C, GRAPH_A, { name: 'gamma', isTemporary: false })
    store.saveDraft(PATH_A, GRAPH_A_EDITED, { name: 'new', isTemporary: false })

    expect(store.getDraft(PATH_A)?.lineage).toBeUndefined()
    expect(store.getDraft(PATH_C)?.lineage).toEqual({
      workflowId: 'wf-a',
      lineageSeq: 9,
    })
  })

  it('allocates no payload when an ordinary rename keeps its slot', () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)

    const realSetItem = localStorage.setItem.bind(localStorage)
    setItemSpy = vi
      .spyOn(localStorage, 'setItem')
      .mockImplementation((key: string, value: string) =>
        realSetItem(key, value),
      )

    store.moveDraft(PATH_A, PATH_B, 'beta')

    expect(countPayloadWrites()).toBe(0)
  })
})

describe('shared draft index mutations', () => {
  const lineage = { workflowId: 'wf-a', lineageSeq: 7 }

  function publishTemporaryDraft() {
    const current = readIndex(WORKSPACE)!
    const updatedAt = Date.now()
    const { index } = upsertEntry(current, PATH_B, {
      name: 'beta',
      isTemporary: true,
      updatedAt,
    })
    expect(
      writePayload(WORKSPACE, hashPath(PATH_B), { data: GRAPH_C, updatedAt }),
    ).toBe(true)
    expect(writeIndex(WORKSPACE, index)).toBe(true)
  }

  type Store = ReturnType<typeof useWorkflowDraftStoreV2>
  const mutations: Record<string, (store: Store) => void> = {
    touch: (store) => store.markDraftUsed(PATH_A),
    remove: (store) => expect(store.removeDraft(PATH_A)).toBe(true),
    rename: (store) => store.moveDraft(PATH_A, PATH_C, 'gamma'),
    tryRename: (store) =>
      expect(store.tryMoveDraft(PATH_A, PATH_C, 'gamma')).toBe(true),
    save: (store) =>
      expect(store.saveDraft(PATH_A, GRAPH_A_EDITED, META_A)).toBe(true),
    prune: (store) => {
      localStorage.removeItem(PAYLOAD_PREFIX + SLOT_A)
      expect(store.getDraft(PATH_A)).toBeNull()
    },
  }

  it.for(Object.keys(mutations))(
    'keeps a peer temporary draft across %s and a cold read',
    (operation) => {
      const store = useWorkflowDraftStoreV2()
      expect(store.saveDraft(PATH_A, GRAPH_A, META_A)).toBe(true)
      publishTemporaryDraft()
      mutations[operation](store)
      store.reset()
      expect(store.getDraft(PATH_B)).toMatchObject({
        data: GRAPH_C,
        isTemporary: true,
      })
    },
  )

  it('refuses to replace an unreadable index with a single entry', () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)
    const key = StorageKeys.draftIndex(WORKSPACE)
    localStorage.setItem(key, '{')
    expect(store.saveDraft(PATH_B, GRAPH_C, META_A)).toBe(false)
    expect(localStorage.getItem(key)).toBe('{')
    expect(readPayload(WORKSPACE, SLOT_A)?.data).toBe(GRAPH_A)
  })

  it('reads a scoped legacy confirmation before the storage event arrives', () => {
    const store = useWorkflowDraftStoreV2()
    store.setAuthSubject('account')
    store.saveDraft(PATH_A, GRAPH_A, META_A)
    const key = StorageKeys.draftPayload(PATH_A, store.getScope())
    localStorage.setItem(
      key,
      JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), lineage }),
    )
    expect(store.saveDraft(PATH_A, GRAPH_A_EDITED, META_A)).toBe(true)
    expect(store.getDraft(PATH_A)?.lineage).toEqual(lineage)
  })

  it('refuses to rename over another tab’s temporary graph', () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)
    publishTemporaryDraft()
    store.moveDraft(PATH_A, PATH_B, 'beta')
    expect(store.getDraft(PATH_A)?.data).toBe(GRAPH_A)
    expect(store.getDraft(PATH_B)?.data).toBe(GRAPH_C)
  })

  function seedLineage(store: Store, lineageSeq?: number) {
    if (lineageSeq) store.setLineage(PATH_A, { ...lineage, lineageSeq })
  }

  it.for([undefined, 2])(
    'keeps a payload-only confirmation after previously observing sequence %s',
    (lineageSeq) => {
      const store = useWorkflowDraftStoreV2()
      seedLineage(store, lineageSeq)
      store.saveDraft(PATH_A, GRAPH_A, META_A)
      expect(store.getDraft(PATH_A)?.lineage?.lineageSeq).toBe(lineageSeq)
      const previous = readPayload(WORKSPACE, SLOT_A)!
      writePayload(WORKSPACE, SLOT_A, { ...previous, lineage })
      expect(store.saveDraft(PATH_A, GRAPH_A_EDITED, META_A)).toBe(true)
      expect(readPayload(WORKSPACE, SLOT_A)?.lineage).toEqual(lineage)
    },
  )

  it('keeps checkpoint protection when opening and autosaving after a peer checkpoint', () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)
    const index = readIndex(WORKSPACE)!
    index.entries[SLOT_A].protectedFromEviction = true
    writeIndex(WORKSPACE, index)
    writePayload(WORKSPACE, SLOT_A, {
      ...readPayload(WORKSPACE, SLOT_A)!,
      protectedFromEviction: true,
    })
    store.markDraftUsed(PATH_A)
    expect(readIndex(WORKSPACE)?.entries[SLOT_A].protectedFromEviction).toBe(
      true,
    )
    store.saveDraft(PATH_A, GRAPH_A_EDITED, META_A)
    expect(readPayload(WORKSPACE, SLOT_A)?.protectedFromEviction).toBe(true)
  })

  it('leaves a valid payload between publication and the index commit intact', () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)
    writePayload(WORKSPACE, hashPath(PATH_B), {
      data: GRAPH_C,
      updatedAt: Date.now(),
    })
    store.reset()
    expect(store.getDraft(PATH_A)?.data).toBe(GRAPH_A)
    expect(readPayload(WORKSPACE, hashPath(PATH_B))?.data).toBe(GRAPH_C)
  })

  it('does not republish a removed entry on a stale touch or rename', () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)
    writeIndex(WORKSPACE, {
      v: 2,
      entries: {},
      order: [],
      updatedAt: Date.now(),
    })
    store.markDraftUsed(PATH_A)
    store.moveDraft(PATH_A, PATH_C, 'gamma')
    expect(readIndex(WORKSPACE)?.order).toEqual([])
  })
})

describe('delayed registration checks', () => {
  it('re-applies a rename that a stale concurrent insert reverted', async () => {
    const store = useWorkflowDraftStoreV2()
    expect(store.saveDraft(PATH_A, GRAPH_A, META_A)).toBe(true)
    const preRename = readIndex(WORKSPACE)!
    store.moveDraft(PATH_A, PATH_B, 'beta')
    const renamed = readIndex(WORKSPACE)!
    const now = Date.now()
    expect(
      writePayload(WORKSPACE, hashPath(PATH_C), {
        data: GRAPH_C,
        updatedAt: now,
      }),
    ).toBe(true)
    const stale = upsertEntry(
      preRename,
      PATH_C,
      { name: 'gamma', isTemporary: true, updatedAt: now },
      Number.POSITIVE_INFINITY,
    ).index
    writeIndex(WORKSPACE, stale)
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: StorageKeys.draftIndex(WORKSPACE),
        oldValue: JSON.stringify(renamed),
        newValue: JSON.stringify(stale),
      }),
    )

    await vi.waitFor(() =>
      expect(readIndex(WORKSPACE)?.entries).toMatchObject({
        [SLOT_A]: { path: PATH_B },
        [hashPath(PATH_C)]: { path: PATH_C },
      }),
    )
    expect(readIndex(WORKSPACE)!.order).toHaveLength(2)
    expect(store.getDraft(PATH_B, { fresh: true })?.data).toBe(GRAPH_A)
  })

  it('repairs a displaced new slot when Web Locks are unavailable', async () => {
    // Chromium exposes no Web Lock manager on insecure origins such as LAN
    // HTTP installs; registration recovery must not depend on one.
    expect(navigator.locks).toBeFalsy()
    const store = useWorkflowDraftStoreV2()
    expect(store.saveDraft(PATH_A, GRAPH_A, META_A)).toBe(true)
    const withA = readIndex(WORKSPACE)!
    publishStaleCompetingIndex()

    await vi.waitFor(() => expect(readIndex(WORKSPACE)?.order).toHaveLength(2))
    expect(readIndex(WORKSPACE)!.order).toEqual(
      expect.arrayContaining([hashPath(PATH_A), hashPath(PATH_B)]),
    )
    expect(store.getDraft(PATH_A, { fresh: true })?.data).toBe(GRAPH_A)
    expect(store.getDraft(PATH_B, { fresh: true })?.data).toBe(GRAPH_C)
    // The event handler observed A drop out and back in; the queue converged.
    expect(withA.order).toEqual([hashPath(PATH_A)])
  })

  function publishStaleCompetingIndex() {
    const withA = readIndex(WORKSPACE)!
    const updatedAt = Date.now()
    const { index } = upsertEntry(
      { v: 2, order: [], entries: {}, updatedAt },
      PATH_B,
      { name: 'beta', isTemporary: true, updatedAt },
    )
    writePayload(WORKSPACE, hashPath(PATH_B), { data: GRAPH_C, updatedAt })
    writeIndex(WORKSPACE, index)
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: StorageKeys.draftIndex(WORKSPACE),
        oldValue: JSON.stringify(withA),
        newValue: JSON.stringify(index),
      }),
    )
  }

  it('keeps a deleted draft deleted when its slot was displaced first', async () => {
    const store = useWorkflowDraftStoreV2()
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.stubGlobal('navigator', {
      locks: {
        request: async (_name: string, run: () => void) => {
          await held
          run()
        },
      },
    })
    expect(store.saveDraft(PATH_A, GRAPH_A, META_A)).toBe(true)
    // A concurrent stale write drops the entry while the payload survives;
    // deletion must still clear the payload so the held repair cannot return
    // the draft.
    writeIndex(WORKSPACE, {
      v: 2,
      order: [],
      entries: {},
      updatedAt: Date.now(),
    })
    expect(store.removeDraft(PATH_A)).toBe(true)
    release()
    await new Promise((resolve) => setTimeout(resolve, 10))
    vi.unstubAllGlobals()

    expect(readIndex(WORKSPACE)?.order).toEqual([])
    expect(readPayload(WORKSPACE, SLOT_A)).toBeNull()
  })

  it('does not replace an equal-revision mutation with a queued observation', async () => {
    const store = useWorkflowDraftStoreV2()
    expect(store.saveDraft(PATH_A, GRAPH_A, META_A)).toBe(true)
    const preRename = readIndex(WORKSPACE)!
    const renamed = moveEntry(preRename, PATH_A, PATH_B, 'beta')!
    writeIndex(WORKSPACE, renamed.index)
    writeIndex(WORKSPACE, preRename)
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: StorageKeys.draftIndex(WORKSPACE),
        oldValue: JSON.stringify(renamed.index),
        newValue: JSON.stringify(preRename),
      }),
    )
    // The queued pass drains after this synchronous turn: a newer legitimate
    // mutation (same-millisecond revisions tie against the queued
    // observation) must win: repair only replaces strictly older revisions.
    store.moveDraft(PATH_A, PATH_C, 'gamma')
    await new Promise((resolve) => setTimeout(resolve, 10))

    expect(
      Object.values(readIndex(WORKSPACE)!.entries).map((entry) => entry.path),
    ).toEqual([PATH_C])
    expect(store.getDraft(PATH_C, { fresh: true })?.data).toBe(GRAPH_A)
  })

  function holdVerification() {
    const request = vi.fn((_name: string, run: () => void) =>
      Promise.resolve().then(run),
    )
    vi.stubGlobal('navigator', { locks: { request } })
    return async () => {
      expect(request).toHaveBeenCalledOnce()
      await request.mock.results[0].value
    }
  }

  it('restores a displaced slot without disturbing the concurrent insertion', async () => {
    const store = useWorkflowDraftStoreV2()
    const release = holdVerification()
    expect(store.saveDraft(PATH_A, GRAPH_A, META_A)).toBe(true)
    publishCompetingIndex()
    await release()
    expect(store.getDraft(PATH_A, { fresh: true })?.data).toBe(GRAPH_A)
    expect(store.getDraft(PATH_B, { fresh: true })?.data).toBe(GRAPH_C)
  })

  it('does not republish a removed draft when the lock becomes available', async () => {
    const store = useWorkflowDraftStoreV2()
    const release = holdVerification()
    store.saveDraft(PATH_A, GRAPH_A, META_A)
    expect(store.removeDraft(PATH_A)).toBe(true)
    await release()
    expect(readIndex(WORKSPACE)?.order).toEqual([])
  })

  it('completes a queued repair after the account changes and changes back', async () => {
    // A queued repair is unacknowledged work, not account-scoped cache. Every
    // pass re-validates the scope, storage state, the payload gate, and the
    // per-entry revision, so keeping it across an auth round trip cannot apply
    // stale state to the wrong scope. Dropping it lost the draft permanently
    // because no later path repairs that scope.
    const store = useWorkflowDraftStoreV2()
    const release = holdVerification()
    store.saveDraft(PATH_A, GRAPH_A, META_A)
    publishCompetingIndex()
    store.setAuthSubject('other')
    store.setAuthSubject(undefined)
    await release()
    expect(readIndex(WORKSPACE)?.order).toEqual([
      hashPath(PATH_B),
      hashPath(PATH_A),
    ])
  })

  it('re-arms a repair that fired while the scope was not current', async () => {
    // The pass runs while the scope is away, keeps the batch, and a later
    // touch of the scope re-schedules it.
    const store = useWorkflowDraftStoreV2()
    const release = holdVerification()
    store.saveDraft(PATH_A, GRAPH_A, META_A)
    publishCompetingIndex()
    store.setAuthSubject('away-account')
    await release()
    store.setAuthSubject(undefined)
    // Any store read of the scope re-arms the queued pass.
    store.getDraft(PATH_B)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(
      Object.values(readIndex(WORKSPACE)!.entries).map((entry) => entry.path),
    ).toEqual(expect.arrayContaining([PATH_A, PATH_B]))
  })

  function publishCompetingIndex() {
    const updatedAt = Date.now()
    const { index } = upsertEntry(
      { v: 2, order: [], entries: {}, updatedAt },
      PATH_B,
      { name: 'beta', isTemporary: true, updatedAt },
    )
    writePayload(WORKSPACE, hashPath(PATH_B), { data: GRAPH_C, updatedAt })
    writeIndex(WORKSPACE, index)
  }
})

describe('draft ownership during reconciliation', () => {
  const empty = (): DraftIndexV2 => ({
    v: 2,
    updatedAt: Date.now(),
    entries: {},
    order: [],
  })
  function publish(before: DraftIndexV2, after: DraftIndexV2) {
    expect(writeIndex(WORKSPACE, after)).toBe(true)
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: StorageKeys.draftIndex(WORKSPACE),
        oldValue: JSON.stringify(before),
        newValue: JSON.stringify(after),
      }),
    )
  }
  async function removeAfterMove(path: string) {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A, { evict: false })
    const lineage = { workflowId: 'workflow', lineageSeq: 3 }
    store.setLineage(PATH_A, lineage)
    const timestamp = readPayload(WORKSPACE, SLOT_A)!.updatedAt
    store.moveDraft(PATH_A, PATH_B, 'beta')
    publish(readIndex(WORKSPACE)!, empty())
    expect(store.removeDraft(path)).toBe(true)
    await Promise.resolve()
    expect(store.getDraft(PATH_A)).toBeNull()
    return { store, timestamp, lineage }
  }
  it('deletes a displaced draft by its current path', async () => {
    const { store } = await removeAfterMove(PATH_B)
    expect(readPayload(WORKSPACE, SLOT_A)).toBeNull()
    expect(store.getDraft(PATH_B)).toBeNull()
  })
  it('keeps graph, lineage and protection when the obsolete path is deleted', async () => {
    const { store, timestamp, lineage } = await removeAfterMove(PATH_A)
    expect(store.getDraft(PATH_B)).toMatchObject({
      name: 'beta',
      data: GRAPH_A,
      updatedAt: timestamp,
      lineage,
    })
    expect(readPayload(WORKSPACE, SLOT_A)?.protectedFromEviction).toBe(true)
  })
  it('recovers a legacy rename whose earlier metadata is newer than its graph', async () => {
    const store = useWorkflowDraftStoreV2()
    const original = upsertEntry(empty(), PATH_A, {
      ...META_A,
      updatedAt: 11,
    }).index
    writePayload(WORKSPACE, SLOT_A, { updatedAt: 5, data: GRAPH_A })
    writeIndex(WORKSPACE, original)
    store.moveDraft(PATH_A, PATH_B, 'beta')
    publish(readIndex(WORKSPACE)!, empty())
    await Promise.resolve()
    expect(store.getDraft(PATH_B)?.data).toBe(GRAPH_A)
  })

  it('falls back to the lockless pass when the lock request rejects', async () => {
    vi.stubGlobal('navigator', {
      locks: { request: () => Promise.reject(new Error('unavailable')) },
    })
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)
    publish(readIndex(WORKSPACE)!, empty())
    await vi.waitFor(() =>
      expect(store.getDraft(PATH_A, { fresh: true })?.data).toBe(GRAPH_A),
    )
  })

  it('reserves an unindexed renamed slot when the old path is reused', async () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)
    store.moveDraft(PATH_A, PATH_B, 'beta')
    publish(readIndex(WORKSPACE)!, empty())
    expect(store.saveDraft(PATH_A, GRAPH_C, META_A)).toBe(true)
    await Promise.resolve()
    expect(store.getDraft(PATH_A)?.data).toBe(GRAPH_C)
    expect(store.getDraft(PATH_B)?.data).toBe(GRAPH_A)
  })
  it('recovers the latest edit across successive regressions and complete removal', async () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)
    const original = readIndex(WORKSPACE)!
    store.moveDraft(PATH_A, PATH_B, 'beta')
    const intermediate = readIndex(WORKSPACE)!
    store.moveDraft(PATH_B, PATH_C, 'gamma')
    store.saveDraft(PATH_C, GRAPH_A_EDITED, { ...META_A, name: 'gamma' })
    publish(readIndex(WORKSPACE)!, intermediate)
    publish(intermediate, original)
    publish(original, empty())
    await Promise.resolve()
    expect(store.getDraft(PATH_C)).toMatchObject({
      name: 'gamma',
      data: GRAPH_A_EDITED,
    })
    expect(readIndex(WORKSPACE)?.order).toEqual([SLOT_A])
  })
  it('preserves an unregistered legacy graph without inferring ownership from its key', () => {
    const store = useWorkflowDraftStoreV2()
    const legacy = { data: GRAPH_A, updatedAt: 1 }
    writePayload(WORKSPACE, SLOT_A, legacy)
    store.removeDraft(PATH_A)
    expect(readPayload(WORKSPACE, SLOT_A)?.data).toBe(GRAPH_A)
    store.saveDraft(PATH_A, GRAPH_C, META_A)
    expect(readPayload(WORKSPACE, SLOT_A)?.data).toBe(GRAPH_A)
    expect(store.getDraft(PATH_A)?.data).toBe(GRAPH_C)
  })
  it('keeps the active destination when a delayed rename competes with a new graph', async () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)
    const before = readIndex(WORKSPACE)!
    store.moveDraft(PATH_A, PATH_B, 'beta')
    publish(readIndex(WORKSPACE)!, before)
    store.saveDraft(PATH_B, GRAPH_C, META_A)
    await Promise.resolve()
    expect(
      Object.values(readIndex(WORKSPACE)!.entries).filter(
        (e) => e.path === PATH_B,
      ),
    ).toHaveLength(1)
    expect(store.getDraft(PATH_B)?.data).toBe(GRAPH_C)
    expect(readPayload(WORKSPACE, SLOT_A)?.data).toBe(GRAPH_A)
  })
  it('recovers a displaced rename after the writer and its queue are gone', async () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)
    store.moveDraft(PATH_A, PATH_B, 'beta')
    store.$dispose()
    writeIndex(WORKSPACE, empty())
    const reader = useWorkflowDraftStoreV2()
    reader.getDraft(PATH_B)
    await Promise.resolve()
    expect(reader.getDraft(PATH_B)?.data).toBe(GRAPH_A)
  })
  it('retries a failed publication once and resumes on later access', async () => {
    vi.useFakeTimers()
    try {
      const store = useWorkflowDraftStoreV2()
      store.saveDraft(PATH_A, GRAPH_A, META_A)
      publish(readIndex(WORKSPACE)!, empty())
      const write = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
        throw new DOMException('full', 'QuotaExceededError')
      })
      await vi.advanceTimersByTimeAsync(5000)
      expect(write).toHaveBeenCalledTimes(2)
      write.mockRestore()
      store.getDraft(PATH_A)
      await Promise.resolve()
      expect(store.getDraft(PATH_A)?.data).toBe(GRAPH_A)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('ownership with older clients and repeated allocation', () => {
  const OTHER = 'workflows/other.json'
  const SLOT_OTHER = hashPath(OTHER)
  const paths = () =>
    Object.values(readIndex(WORKSPACE)?.entries ?? {})
      .map((entry) => entry.path)
      .sort((a, b) => a.localeCompare(b))

  function publishWithout(path: string) {
    const before = readIndex(WORKSPACE)!
    const updatedAt = Date.now()
    writePayload(WORKSPACE, SLOT_OTHER, { data: GRAPH_C, updatedAt })
    const after = upsertEntry(
      { v: 2, updatedAt, entries: {}, order: [] },
      OTHER,
      { name: 'other', isTemporary: true, updatedAt },
    ).index
    expect(Object.values(after.entries).some((e) => e.path === path)).toBe(
      false,
    )
    expect(writeIndex(WORKSPACE, after)).toBe(true)
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: StorageKeys.draftIndex(WORKSPACE),
        oldValue: JSON.stringify(before),
        newValue: JSON.stringify(after),
      }),
    )
  }

  /** A client without generations rewrites the entry and graph of a path. */
  function writeAsOlderClient(data: string) {
    const updatedAt = Date.now() + 5
    writePayload(WORKSPACE, SLOT_A, { data, updatedAt })
    const index = readIndex(WORKSPACE) ?? {
      v: 2 as const,
      updatedAt,
      entries: {},
      order: [],
    }
    writeIndex(WORKSPACE, {
      ...index,
      entries: {
        ...index.entries,
        [SLOT_A]: {
          path: PATH_A,
          name: 'alpha',
          isTemporary: false,
          updatedAt,
        },
      },
      order: [...index.order.filter((key) => key !== SLOT_A), SLOT_A],
    })
  }

  function holdLock() {
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    vi.stubGlobal('navigator', {
      locks: {
        request: async (_name: string, run: () => void) => {
          await held
          run()
        },
      },
    })
    return async () => {
      release()
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }

  function reopen(store: { $dispose(): void }) {
    store.$dispose()
    return useWorkflowDraftStoreV2()
  }

  it('deletes a draft that an older client rewrote', () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)
    writeAsOlderClient(GRAPH_A_EDITED)
    expect(store.getDraft(PATH_A, { fresh: true })?.data).toBe(GRAPH_A_EDITED)
    expect(store.removeDraft(PATH_A)).toBe(true)
    expect(paths()).toEqual([])
    expect(readPayload(WORKSPACE, SLOT_A)).toBeNull()
  })

  it('recovers a displaced draft whose graph an older client rewrote', async () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)
    writePayload(WORKSPACE, SLOT_A, {
      data: GRAPH_A_EDITED,
      updatedAt: Date.now() + 5,
    })
    publishWithout(PATH_A)
    await Promise.resolve()
    expect(reopen(store).getDraft(PATH_A)?.data).toBe(GRAPH_A_EDITED)
  })

  it('keeps a displaced older-client draft deleted when its repair was queued', async () => {
    const store = useWorkflowDraftStoreV2()
    writeAsOlderClient(GRAPH_A)
    expect(store.getDraft(PATH_A)?.data).toBe(GRAPH_A)
    const release = holdLock()
    publishWithout(PATH_A)
    expect(store.removeDraft(PATH_A)).toBe(true)
    await release()
    expect(paths()).toEqual([OTHER])
  })

  it('supersedes a displaced allocation when the same path is saved again', async () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)
    const release = holdLock()
    publishWithout(PATH_A)
    store.saveDraft(PATH_A, GRAPH_A_EDITED, META_A)
    await release()
    expect(paths()).toEqual([PATH_A, OTHER])
    expect(store.removeDraft(PATH_A)).toBe(true)
    const reader = reopen(store)
    reader.getDraft(OTHER)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(paths()).toEqual([OTHER])
    expect(reader.getDraft(PATH_A)).toBeNull()
  })

  it('reads, saves and deletes after two allocations of one path interleaved', () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)
    const ownerKey = `${StorageKeys.prefixes.draftOwner}${WORKSPACE}:${SLOT_A}`
    const owner = JSON.parse(localStorage.getItem(ownerKey)!)
    const updatedAt = owner.updatedAt + 1
    const generation = 'f'.repeat(24)
    localStorage.setItem(
      ownerKey,
      JSON.stringify({
        ...owner,
        generation,
        updatedAt,
        payloadUpdatedAt: updatedAt,
      }),
    )
    writePayload(WORKSPACE, SLOT_A, { data: GRAPH_C, updatedAt, generation })
    const reader = reopen(store)
    expect(reader.getDraft(PATH_A)?.data).toBe(GRAPH_C)
    expect(reader.saveDraft(PATH_A, GRAPH_A_EDITED, META_A)).toBe(true)
    expect(reader.getDraft(PATH_A, { fresh: true })?.data).toBe(GRAPH_A_EDITED)
    expect(reader.removeDraft(PATH_A)).toBe(true)
    expect(paths()).toEqual([])
    expect(localStorage.getItem(ownerKey)).toBeNull()
  })
})
