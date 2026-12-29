import { beforeEach, describe, expect, it, vi } from 'vitest'

async function loadPage() {
  vi.resetModules()
  return import('./unsyncedHumanOps')
}

describe('unsyncedHumanOps', () => {
  beforeEach(() => {
    sessionStorage.clear()
  })

  it('limits pending edits to the live workflow until its last batch settles', async () => {
    const page = await loadPage()
    page.recordUnsyncedHumanOps('first', ['lost'], ['a'])
    page.recordUnsyncedHumanOps('second', [], ['a'])
    expect(page.hasPendingHumanOps('a')).toBe(true)
    expect(page.hasPendingHumanOps('b')).toBe(false)
    expect(page.hasPendingHumanOps('lost')).toBe(false)
    page.recordUnsyncedHumanOps('first', [], [])
    expect(page.hasPendingHumanOps('a')).toBe(true)
    page.recordUnsyncedHumanOps('second', [], [])
    expect(page.hasPendingHumanOps('a')).toBe(false)
  })

  it('stops holding exports once a batch has been pending past the wait limit', async () => {
    vi.useFakeTimers()
    try {
      const page = await loadPage()
      page.recordUnsyncedHumanOps('r', [], ['a'])
      vi.advanceTimersByTime(page.PENDING_EXPORT_WAIT_MS - 1)
      expect(page.hasPendingHumanOps('a')).toBe(true)
      vi.advanceTimersByTime(1)
      expect(page.hasPendingHumanOps('a')).toBe(false)
      page.recordUnsyncedHumanOps('r', [], [])
      page.recordUnsyncedHumanOps('r', [], ['a'])
      expect(page.hasPendingHumanOps('a')).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('allows export at the first deadline when neither edit settles', async () => {
    vi.useFakeTimers()
    try {
      const page = await loadPage()
      page.recordUnsyncedHumanOps('r', [], ['a'])
      vi.advanceTimersByTime(page.PENDING_EXPORT_WAIT_MS - 1_000)
      page.recordUnsyncedHumanOps('r', [], ['a', 'a'])
      expect(page.hasPendingHumanOps('a')).toBe(true)
      vi.advanceTimersByTime(1_000)
      expect(page.hasPendingHumanOps('a')).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not let an older batch expire protection for newer overlapping edits', async () => {
    vi.useFakeTimers()
    try {
      const page = await loadPage()
      page.recordUnsyncedHumanOps('r', [], ['a'])
      vi.advanceTimersByTime(page.PENDING_EXPORT_WAIT_MS - 1_000)
      page.recordUnsyncedHumanOps('r', [], ['a', 'a'])
      vi.advanceTimersByTime(2_000)
      // oldest batch is past the limit and settles; the newer one is 2s old
      page.recordUnsyncedHumanOps('r', [], ['a'])
      expect(page.hasPendingHumanOps('a')).toBe(true)
      vi.advanceTimersByTime(page.PENDING_EXPORT_WAIT_MS)
      expect(page.hasPendingHumanOps('a')).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('carries unsynced workflows across reloads until a page subscribes to them', async () => {
    const before = await loadPage()
    before.recordUnsyncedHumanOps('tab-1', ['wf-a'])

    const afterFirstReload = await loadPage()
    expect(afterFirstReload.hasUnsyncedHumanOps('wf-a')).toBe(true)
    expect(afterFirstReload.hasUnsyncedHumanOps('wf-b')).toBe(false)

    const afterSecondReload = await loadPage()
    expect(afterSecondReload.hasUnsyncedHumanOps('wf-a')).toBe(true)
    afterSecondReload.forgetUnsyncedAtLoad(null)
    expect(afterSecondReload.hasUnsyncedHumanOps('wf-a')).toBe(true)
    afterSecondReload.forgetUnsyncedAtLoad('wf-a')
    expect(afterSecondReload.hasUnsyncedHumanOps('wf-a')).toBe(false)

    expect((await loadPage()).hasUnsyncedHumanOps('wf-a')).toBe(false)
  })

  it.for([
    { stored: 'not json', carriesWfA: false },
    { stored: '"wf-a"', carriesWfA: false },
    { stored: '{ "0": "wf-a" }', carriesWfA: false },
    { stored: 'null', carriesWfA: false },
    { stored: '["wf-a", 7, null, { "id": "wf-b" }]', carriesWfA: true },
  ])(
    'reads a stored $stored as carrying wf-a: $carriesWfA, and never carries wf-b',
    async ({ stored, carriesWfA }) => {
      sessionStorage.setItem('Comfy.Agent.UnsyncedHumanOps', stored)

      const page = await loadPage()
      expect(page.hasUnsyncedHumanOps('wf-a')).toBe(carriesWfA)
      expect(page.hasUnsyncedHumanOps('wf-b')).toBe(false)
    },
  )

  it('keeps a carried workflow when this page records only its own edits', async () => {
    const before = await loadPage()
    before.recordUnsyncedHumanOps('tab-1', ['wf-a'])

    const after = await loadPage()
    after.recordUnsyncedHumanOps('tab-2', ['wf-b'])
    after.recordUnsyncedHumanOps('tab-2', [])

    expect((await loadPage()).hasUnsyncedHumanOps('wf-a')).toBe(true)
  })

  it('reports a workflow until every recorder that saw it records it synced', async () => {
    const page = await loadPage()
    page.recordUnsyncedHumanOps('tab-1', ['wf-a'])
    page.recordUnsyncedHumanOps('tab-2', ['wf-a'])
    page.recordUnsyncedHumanOps('tab-1', [])
    expect(page.hasUnsyncedHumanOps('wf-a')).toBe(true)

    page.recordUnsyncedHumanOps('tab-2', [])
    expect(page.hasUnsyncedHumanOps('wf-a')).toBe(false)
    expect((await loadPage()).hasUnsyncedHumanOps('wf-a')).toBe(false)
  })

  it("hands a disposed recorder's workflows to its successor", async () => {
    const page = await loadPage()
    page.recordUnsyncedHumanOps('tab-1', ['wf-a'])
    page.releaseUnsyncedHumanOpsRecorder('tab-1')
    page.recordUnsyncedHumanOps('tab-1', [])

    expect(page.hasUnsyncedHumanOps('wf-a')).toBe(true)
    page.forgetUnsyncedAtLoad('wf-a')
    expect(page.hasUnsyncedHumanOps('wf-a')).toBe(false)
  })

  it('treats live pending ops as non-blocking only for their own recorder until reload or disposal and persists once per update', async () => {
    const page = await loadPage()
    const setItem = vi.spyOn(sessionStorage, 'setItem')
    page.recordUnsyncedHumanOps('tab-1', [], ['wf-a'])
    expect(setItem).toHaveBeenCalledOnce()
    setItem.mockRestore()

    expect(page.hasUnsyncedHumanOps('wf-a')).toBe(true)
    expect(page.hasBlockingUnsyncedHumanOps('wf-a', 'tab-1')).toBe(false)
    expect(page.hasBlockingUnsyncedHumanOps('wf-a', 'tab-2')).toBe(true)
    expect(page.hasBlockingUnsyncedHumanOps('wf-a')).toBe(true)

    page.recordUnsyncedHumanOps('tab-1', ['wf-a'])
    expect(page.hasBlockingUnsyncedHumanOps('wf-a', 'tab-1')).toBe(true)

    page.recordUnsyncedHumanOps('tab-1', [])
    expect(page.hasBlockingUnsyncedHumanOps('wf-a', 'tab-1')).toBe(false)

    const reloaded = await loadPage()
    expect(reloaded.hasUnsyncedHumanOps('wf-a')).toBe(true)
    expect(reloaded.hasBlockingUnsyncedHumanOps('wf-a', 'tab-1')).toBe(true)
    reloaded.forgetUnsyncedAtLoad('wf-a')
    expect(reloaded.hasUnsyncedHumanOps('wf-a')).toBe(false)

    reloaded.recordUnsyncedHumanOps('tab-1', [], ['wf-b'])
    reloaded.releaseUnsyncedHumanOpsRecorder('tab-1')
    expect(reloaded.hasBlockingUnsyncedHumanOps('wf-b', 'tab-1')).toBe(true)
  })
})
