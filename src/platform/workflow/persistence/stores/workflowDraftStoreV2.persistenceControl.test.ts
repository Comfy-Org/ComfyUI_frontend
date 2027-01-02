import { beforeEach, describe, expect, it } from 'vitest'

import { useWorkflowDraftStoreV2 } from './workflowDraftStoreV2'

describe('workflowDraftStoreV2 persistence control', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('supports nested idempotent persistence pauses', () => {
    const store = useWorkflowDraftStoreV2()
    const resumeOuter = store.pausePersistence()
    const resumeInner = store.pausePersistence()

    expect(store.isPersistencePaused()).toBe(true)
    resumeInner()
    expect(store.isPersistencePaused()).toBe(true)
    resumeInner()
    expect(store.isPersistencePaused()).toBe(true)
    resumeOuter()
    expect(store.isPersistencePaused()).toBe(false)
  })

  it('deduplicates one continuous save-failure episode', () => {
    const store = useWorkflowDraftStoreV2()

    expect(store.shouldNotifySaveFailure()).toBe(true)
    expect(store.shouldNotifySaveFailure()).toBe(false)

    store.markSaveSucceeded()
    expect(store.shouldNotifySaveFailure()).toBe(true)
    expect(store.shouldNotifySaveFailure()).toBe(false)

    store.reset()
    expect(store.shouldNotifySaveFailure()).toBe(true)
  })

  it('round-trips persisted graph modification metadata', () => {
    const store = useWorkflowDraftStoreV2()
    const path = 'workflows/dirty-metadata.json'

    function checkRoundTrip(isModified: boolean) {
      expect(
        store.saveDraft(path, '{"nodes":[]}', {
          name: 'dirty-metadata.json',
          isTemporary: false,
          isModified,
        }),
      ).toBe(true)

      expect(store.getDraft(path)?.isModified).toBe(isModified)
    }
    checkRoundTrip(false)
    checkRoundTrip(true)
  })
})
