import { describe, expect, it, vi } from 'vitest'

import { createMockLoadedWorkflow } from '@/utils/__tests__/litegraphTestUtils'
import type { CloudWorkflowRefreshOutcome } from '@/workbench/extensions/agent/composables/agent/useAgentWorkflowResolver'
import type { ThreadListing } from '@/workbench/extensions/agent/services/agent/agentRestClient'
import type { ChatSession } from '@/workbench/extensions/agent/stores/agent/agentChatHistoryStore'

import { useAgentWorkflowChatFollow } from './useAgentWorkflowChatFollow'

function chat(
  id: string,
  workflowId: string | undefined,
  lastActivityAt: number,
): ChatSession {
  return {
    id,
    title: id,
    titleSource: 'server',
    updatedAt: lastActivityAt,
    lastActivityAt,
    workflowId,
  }
}

function createHarness(
  overrides: Partial<Parameters<typeof useAgentWorkflowChatFollow>[0]> = {},
) {
  const workflowA = createMockLoadedWorkflow({
    path: 'workflows/alpha.json',
    filename: 'alpha',
    isTemporary: false,
  })
  const workflowB = createMockLoadedWorkflow({
    path: 'workflows/beta.json',
    filename: 'beta',
    isTemporary: false,
  })
  let active = workflowA
  let target: typeof workflowA | null = workflowA
  let threadId: string | null = 'th-a'
  let follows = false
  let engaged = false
  const chats = new Map<string, ChatSession[]>()
  const openChats = new Map<string, string>()
  const showBlankChat = vi.fn(() => {
    threadId = null
    follows = true
  })
  const forgetOpenChat = vi.fn((id: string) => {
    for (const [wf, remembered] of openChats)
      if (remembered === id) openChats.delete(wf)
  })
  const loadThread = vi.fn<
    Parameters<typeof useAgentWorkflowChatFollow>[0]['loadThread']
  >(async (id) => {
    threadId = id
    return true
  })
  const refreshCloudWorkflowListing = vi.fn(
    async (): Promise<CloudWorkflowRefreshOutcome> => 'complete',
  )
  const refreshHistory = vi.fn(
    async (): Promise<ThreadListing['status'] | 'superseded'> => 'complete',
  )
  const trackThreadStarted = vi.fn()
  const trackChatOpenFailed = vi.fn()
  const adoptWorkflowTarget = vi.fn()
  const adoptRestoredWorkflowTab = vi.fn()

  const follow = useAgentWorkflowChatFollow({
    activeWorkflow: () => active,
    selectedTarget: () => target,
    currentThreadId: () => threadId,
    chatsFor: (workflowId) => chats.get(workflowId) ?? [],
    openChatFor: (workflowId) => openChats.get(workflowId),
    forgetOpenChat,
    followsVisibleWorkflow: () => follows,
    userEngaged: () => engaged,
    hasBlankPendingSend: () => false,
    cloudIdFor: (workflow) =>
      workflow.path === workflowA.path ? 'wf-a' : 'wf-b',
    refreshCloudWorkflowListing,
    refreshHistory,
    loadThread,
    showBlankChat,
    trackThreadStarted,
    trackChatOpenFailed,
    restoreThreadWorkflow: () => true,
    adoptWorkflowTarget,
    adoptRestoredWorkflowTab,
    ...overrides,
  })

  return {
    workflowA,
    workflowB,
    follow,
    chats,
    openChats,
    showBlankChat,
    forgetOpenChat,
    loadThread,
    refreshCloudWorkflowListing,
    refreshHistory,
    trackThreadStarted,
    trackChatOpenFailed,
    adoptWorkflowTarget,
    adoptRestoredWorkflowTab,
    setActive: (next: typeof workflowA) => {
      active = next
    },
    setTarget: (next: typeof workflowA | null) => {
      target = next
    },
    setThreadId: (next: string | null) => {
      threadId = next
    },
    getThreadId: () => threadId,
    setFollows: (next: boolean) => {
      follows = next
    },
    setEngaged: (next: boolean) => {
      engaged = next
      follow.userEngagementChanged(next)
    },
  }
}

describe('useAgentWorkflowChatFollow', () => {
  it('T1-03: settles an unsaved tab without a binding immediately without entering a loading state', async () => {
    const unsaved = createMockLoadedWorkflow({
      path: 'Unsaved Workflow.json',
      isTemporary: true,
    })
    const seenLandings: unknown[] = []
    const h = createHarness({
      cloudIdFor: () => undefined,
    })
    h.setActive(unsaved)

    const running = h.follow.followTab(unsaved)
    seenLandings.push(h.follow.landing.value)
    await running

    expect(seenLandings).toEqual([null])
    expect(h.follow.landing.value).toBeNull()
    expect(h.showBlankChat).toHaveBeenCalledOnce()
    expect(h.refreshCloudWorkflowListing).not.toHaveBeenCalled()
    expect(h.refreshHistory).not.toHaveBeenCalled()
  })

  it('T1-04: leaves the previous chat synchronously before any lookup or transcript settles', async () => {
    const h = createHarness()
    let resolveHistory!: (status: ThreadListing['status']) => void
    h.refreshHistory.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveHistory = resolve
        }),
    )
    h.setActive(h.workflowB)

    const running = h.follow.followTab(h.workflowB)

    expect(h.showBlankChat).toHaveBeenCalledOnce()
    expect(h.getThreadId()).toBeNull()
    expect(h.follow.landing.value).toEqual({
      workflowName: 'beta',
      status: 'loading',
    })

    await vi.waitFor(() => expect(resolveHistory).toBeTypeOf('function'))
    resolveHistory('failed')
    await running

    expect(h.follow.landing.value).toEqual({
      workflowName: 'beta',
      status: 'failed',
    })
    expect(h.getThreadId()).toBeNull()
  })

  it('T1-05 T1-06: opens the most recent known chat at once and ignores newer chats arriving in the background refresh', async () => {
    const h = createHarness()
    h.chats.set('wf-b', [
      chat('th-newest', 'wf-b', 200),
      chat('th-older', 'wf-b', 100),
    ])
    let resolveBg!: (status: ThreadListing['status']) => void
    h.refreshHistory.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveBg = resolve
        }),
    )
    h.setActive(h.workflowB)

    await h.follow.followTab(h.workflowB)

    expect(h.loadThread).toHaveBeenCalledTimes(1)
    expect(h.loadThread).toHaveBeenCalledWith(
      'th-newest',
      expect.any(Function),
      { keepOpenChatUntilLoaded: true },
    )
    expect(h.trackThreadStarted).toHaveBeenCalledOnce()

    h.chats.set('wf-b', [
      chat('th-arrived-later', 'wf-b', 300),
      chat('th-newest', 'wf-b', 200),
      chat('th-older', 'wf-b', 100),
    ])
    resolveBg('complete')
    await Promise.resolve()

    expect(h.loadThread).toHaveBeenCalledTimes(1)
    expect(h.getThreadId()).toBe('th-newest')
  })

  it('T1-05: opens the bound chat of an unsaved tab that owns one', async () => {
    const unsaved = createMockLoadedWorkflow({
      path: 'Unsaved Workflow.json',
      isTemporary: true,
    })
    const h = createHarness({
      cloudIdFor: (workflow) =>
        workflow.path === unsaved.path ? 'wf-temp' : 'wf-a',
    })
    h.chats.set('wf-temp', [chat('th-temp', 'wf-temp', 100)])
    h.setActive(unsaved)

    await h.follow.followTab(unsaved)

    expect(h.loadThread).toHaveBeenCalledWith('th-temp', expect.any(Function), {
      keepOpenChatUntilLoaded: true,
    })
    expect(h.getThreadId()).toBe('th-temp')
  })

  it('T1-07: sets landing to failed with retry when opening the most recent chat fails, and retries cleanly', async () => {
    const h = createHarness()
    h.chats.set('wf-b', [chat('th-b1', 'wf-b', 100)])
    h.loadThread.mockResolvedValueOnce(false)
    h.setActive(h.workflowB)

    await h.follow.followTab(h.workflowB)

    expect(h.follow.landing.value).toEqual({
      workflowName: 'beta',
      status: 'failed',
    })
    expect(h.follow.openingWorkflowName.value).toBeUndefined()
    expect(h.trackChatOpenFailed).toHaveBeenCalledExactlyOnceWith(
      'chat_load_failed',
    )

    h.follow.retryFollow()
    await vi.waitFor(() => expect(h.getThreadId()).toBe('th-b1'))
    expect(h.follow.landing.value).toBeNull()
    expect(h.trackChatOpenFailed).toHaveBeenCalledOnce()
  })

  it.for([
    {
      name: 'complete listing with no cloud id for the tab',
      listing: 'complete' as const,
      expectedLanding: null,
      tracked: [],
    },
    {
      name: 'incomplete listing with no cloud id for the tab (LK-02)',
      listing: 'incomplete' as const,
      expectedLanding: { workflowName: 'beta', status: 'failed' },
      tracked: [['workflow_lookup_failed']],
    },
    {
      name: 'failed cloud workflow listing (LK-04)',
      listing: 'failed' as const,
      expectedLanding: { workflowName: 'beta', status: 'failed' },
      tracked: [['workflow_lookup_failed']],
    },
  ])(
    'T1-02 T1-09: handles $name',
    async ({ listing, expectedLanding, tracked }) => {
      const h = createHarness({
        cloudIdFor: (workflow) =>
          workflow.path === h.workflowA.path ? 'wf-a' : undefined,
      })
      h.refreshCloudWorkflowListing.mockResolvedValue(listing)
      h.setActive(h.workflowB)

      await h.follow.followTab(h.workflowB)

      expect(h.follow.landing.value).toEqual(expectedLanding)
      expect(h.loadThread).not.toHaveBeenCalled()
      expect(h.trackChatOpenFailed.mock.calls).toEqual(tracked)
    },
  )

  it.for([
    { outcome: 'failed' as const },
    { outcome: 'incomplete' as const },
    { outcome: 'superseded' as const },
  ])(
    'T1-09: shows failed landing when history refresh returns $outcome and retries on retryFollow',
    async ({ outcome }) => {
      const h = createHarness()
      h.refreshHistory.mockResolvedValueOnce(outcome)
      h.setActive(h.workflowB)

      await h.follow.followTab(h.workflowB)

      expect(h.follow.landing.value).toEqual({
        workflowName: 'beta',
        status: 'failed',
      })
      expect(h.trackChatOpenFailed).toHaveBeenCalledExactlyOnceWith(
        'history_incomplete',
      )

      h.chats.set('wf-b', [chat('th-b1', 'wf-b', 100)])
      h.refreshHistory.mockResolvedValueOnce('complete')
      h.follow.retryFollow()
      await vi.waitFor(() => expect(h.getThreadId()).toBe('th-b1'))
      expect(h.follow.landing.value).toBeNull()
    },
  )

  it('T1-10: resumes a chat remembered for the tab without a history refresh, and skips it in the same landing if it fails', async () => {
    const h = createHarness()
    h.openChats.set('wf-b', 'th-remembered')
    h.chats.set('wf-b', [
      chat('th-remembered', 'wf-b', 200),
      chat('th-fallback', 'wf-b', 100),
    ])
    h.loadThread.mockImplementation(async (id: string) => {
      if (id === 'th-remembered') return false
      h.setThreadId(id)
      return true
    })
    h.setActive(h.workflowB)

    await h.follow.followTab(h.workflowB)

    expect(h.forgetOpenChat).toHaveBeenCalledWith('th-remembered')
    expect(h.loadThread.mock.calls.map(([id]) => id)).toEqual([
      'th-remembered',
      'th-fallback',
    ])
    expect(h.getThreadId()).toBe('th-fallback')
  })

  it('T1-10: does not retry a failed remembered chat when it is the only chat in History, and retries it on explicit Retry', async () => {
    const h = createHarness()
    h.openChats.set('wf-b', 'th-only')
    h.chats.set('wf-b', [chat('th-only', 'wf-b', 100)])
    h.loadThread.mockResolvedValueOnce(false)
    h.setActive(h.workflowB)

    await h.follow.followTab(h.workflowB)

    expect(h.loadThread).toHaveBeenCalledTimes(1)
    expect(h.follow.landing.value).toEqual({
      workflowName: 'beta',
      status: 'failed',
    })

    h.follow.retryFollow()
    await vi.waitFor(() => expect(h.loadThread).toHaveBeenCalledTimes(2))
    expect(h.getThreadId()).toBe('th-only')
  })

  it('T1-11: does not open an older chat once a send started and created a thread during a pending lookup', async () => {
    const h = createHarness()
    let resolveRefresh!: (outcome: ThreadListing['status']) => void
    h.refreshHistory.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRefresh = resolve
        }),
    )
    h.setActive(h.workflowB)

    const following = h.follow.followTab(h.workflowB)
    await vi.waitFor(() => expect(resolveRefresh).toBeTypeOf('function'))

    h.setEngaged(true)
    h.setThreadId('th-new')
    h.setEngaged(false)

    h.chats.set('wf-b', [chat('th-old', 'wf-b', 1)])
    resolveRefresh('complete')
    await following

    expect(h.loadThread).not.toHaveBeenCalled()
    expect(h.follow.landing.value).toBeNull()
    expect(h.getThreadId()).toBe('th-new')
  })

  it('T1-11: stops a pending lookup and drops the loading state when the user starts typing', async () => {
    const h = createHarness()
    let resolveRefresh!: (outcome: ThreadListing['status']) => void
    h.refreshHistory.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRefresh = resolve
        }),
    )
    h.setActive(h.workflowB)

    const following = h.follow.followTab(h.workflowB)
    await vi.waitFor(() => expect(resolveRefresh).toBeTypeOf('function'))
    expect(h.follow.landing.value).toEqual({
      workflowName: 'beta',
      status: 'loading',
    })

    h.setEngaged(true)
    expect(h.follow.landing.value).toBeNull()

    h.chats.set('wf-b', [chat('th-old', 'wf-b', 1)])
    resolveRefresh('complete')
    await following

    expect(h.loadThread).not.toHaveBeenCalled()
    expect(h.follow.landing.value).toBeNull()
  })

  it('T1-12: drops B landing when switching to another tab or retiring while loading', async () => {
    const workflowC = createMockLoadedWorkflow({
      path: 'workflows/gamma.json',
      isTemporary: false,
    })
    const h = createHarness()
    let resolveRefresh!: (outcome: ThreadListing['status']) => void
    h.refreshHistory.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRefresh = resolve
        }),
    )
    h.setActive(h.workflowB)

    const following = h.follow.followTab(h.workflowB)
    await vi.waitFor(() => expect(resolveRefresh).toBeTypeOf('function'))

    h.setActive(workflowC)
    h.follow.activeWorkflowChanged(workflowC)
    expect(h.follow.landing.value).toBeNull()

    h.chats.set('wf-b', [chat('th-b1', 'wf-b', 100)])
    resolveRefresh('complete')
    await following

    expect(h.loadThread).not.toHaveBeenCalled()
    expect(h.follow.landing.value).toBeNull()
  })

  it('does not open a chat for a follow retired while its history refresh settles', async () => {
    const h = createHarness()
    let resolveRefresh!: (outcome: ThreadListing['status']) => void
    h.refreshHistory.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRefresh = resolve
        }),
    )
    h.setActive(h.workflowB)

    const following = h.follow.followTab(h.workflowB)
    await vi.waitFor(() => expect(resolveRefresh).toBeTypeOf('function'))
    h.chats.set('wf-b', [chat('th-b1', 'wf-b', 100)])
    h.follow.retireFollow()
    resolveRefresh('complete')
    await following

    expect(h.loadThread).not.toHaveBeenCalled()
  })

  it('PD-01: moves on while the user has typed text because a draft stays with its chat', async () => {
    const h = createHarness()
    h.chats.set('wf-b', [chat('th-b1', 'wf-b', 100)])
    h.setActive(h.workflowB)
    h.setEngaged(true)
    const showBlank = vi.fn(() => {
      h.setThreadId(null)
      h.setFollows(true)
      h.setEngaged(false)
    })
    h.showBlankChat.mockImplementation(showBlank)

    await h.follow.followTab(h.workflowB)

    expect(showBlank).toHaveBeenCalledOnce()
    expect(h.loadThread).toHaveBeenCalledWith('th-b1', expect.any(Function), {
      keepOpenChatUntilLoaded: true,
    })
  })

  it('PD-17: does not open a remembered or existing chat over text the tab new-chat screen already holds', async () => {
    const h = createHarness()
    h.openChats.set('wf-b', 'th-remembered')
    h.chats.set('wf-b', [
      chat('th-remembered', 'wf-b', 200),
      chat('th-older', 'wf-b', 100),
    ])
    h.setActive(h.workflowB)
    h.showBlankChat.mockImplementation(() => {
      h.setThreadId(null)
      h.setFollows(true)
      h.setEngaged(true)
    })

    await h.follow.followTab(h.workflowB)

    expect(h.showBlankChat).toHaveBeenCalledOnce()
    expect(h.loadThread).not.toHaveBeenCalled()
    expect(h.follow.landing.value).toBeNull()
  })

  it('T1-13: switches immediately even when userEngaged is true, and lands on a blank tab with a pending send instead of older history', async () => {
    const h = createHarness({
      hasBlankPendingSend: (workflow) =>
        workflow.path === 'workflows/beta.json',
    })
    h.chats.set('wf-b', [chat('th-b-old', 'wf-b', 100)])
    h.setEngaged(true)
    h.setActive(h.workflowB)

    await h.follow.followTab(h.workflowB)

    expect(h.showBlankChat).toHaveBeenCalledOnce()
    expect(h.loadThread).not.toHaveBeenCalled()
    expect(h.follow.landing.value).toBeNull()
  })

  it('opens the tab chat on explicit Retry even when the user has typed a draft in the failure view', async () => {
    const h = createHarness()
    h.refreshHistory.mockResolvedValueOnce('failed')
    h.setActive(h.workflowB)

    await h.follow.followTab(h.workflowB)
    expect(h.follow.landing.value).toEqual({
      workflowName: 'beta',
      status: 'failed',
    })

    h.setEngaged(true)
    h.chats.set('wf-b', [chat('th-b-retry', 'wf-b', 100)])
    h.refreshHistory.mockResolvedValueOnce('complete')

    h.follow.retryFollow()
    await vi.waitFor(() => expect(h.getThreadId()).toBe('th-b-retry'))
    expect(h.follow.landing.value).toBeNull()
  })

  it('stays on the blank chat with a pending send even when the tab also has an older remembered chat', async () => {
    const h = createHarness({
      hasBlankPendingSend: (workflow) =>
        workflow.path === 'workflows/beta.json',
    })
    h.openChats.set('wf-b', 'th-remembered')
    h.chats.set('wf-b', [chat('th-remembered', 'wf-b', 200)])
    h.setActive(h.workflowB)

    await h.follow.followTab(h.workflowB)

    expect(h.showBlankChat).toHaveBeenCalledOnce()
    expect(h.loadThread).not.toHaveBeenCalled()
    expect(h.follow.landing.value).toBeNull()
  })

  it('advances to the next refreshed chat when the cached newest chat is missing (404)', async () => {
    const missing = new Set<string>(['th-deleted'])
    const h = createHarness({
      isThreadMissing: (id) => missing.has(id),
    })
    h.chats.set('wf-b', [
      chat('th-deleted', 'wf-b', 200),
      chat('th-stale-cached', 'wf-b', 100),
    ])
    h.loadThread.mockImplementation(async (id: string) => {
      if (id === 'th-deleted') return false
      h.setThreadId(id)
      return true
    })
    h.refreshHistory.mockImplementation(async () => {
      h.chats.set('wf-b', [chat('th-refreshed', 'wf-b', 150)])
      return 'complete'
    })
    h.setActive(h.workflowB)

    await h.follow.followTab(h.workflowB)

    expect(h.loadThread.mock.calls.map(([id]) => id)).toEqual([
      'th-deleted',
      'th-refreshed',
    ])
    expect(h.getThreadId()).toBe('th-refreshed')
    expect(h.follow.landing.value).toBeNull()
  })

  it('tries the next fresh history candidate when the newest fresh chat returns 404 and stops on transient errors', async () => {
    const missing = new Set<string>(['th-fresh-deleted'])
    const h = createHarness({
      isThreadMissing: (id) => missing.has(id),
    })
    h.refreshHistory.mockImplementation(async () => {
      h.chats.set('wf-b', [
        chat('th-fresh-deleted', 'wf-b', 200),
        chat('th-fresh-live', 'wf-b', 100),
      ])
      return 'complete'
    })
    h.loadThread.mockImplementation(async (id: string) => {
      if (id === 'th-fresh-deleted') return false
      h.setThreadId(id)
      return true
    })
    h.setActive(h.workflowB)

    await h.follow.followTab(h.workflowB)

    expect(h.loadThread.mock.calls.map(([id]) => id)).toEqual([
      'th-fresh-deleted',
      'th-fresh-live',
    ])
    expect(h.getThreadId()).toBe('th-fresh-live')
    expect(h.follow.landing.value).toBeNull()

    const transient = createHarness({
      isThreadMissing: () => false,
    })
    transient.refreshHistory.mockImplementation(async () => {
      transient.chats.set('wf-b', [
        chat('th-error', 'wf-b', 200),
        chat('th-second', 'wf-b', 100),
      ])
      return 'complete'
    })
    transient.loadThread.mockResolvedValue(false)
    transient.setActive(transient.workflowB)

    await transient.follow.followTab(transient.workflowB)

    expect(transient.loadThread.mock.calls.map(([id]) => id)).toEqual([
      'th-error',
    ])
    expect(transient.follow.landing.value?.status).toBe('failed')
  })

  it('does not report a failed open for a follow the user already left', async () => {
    const h = createHarness()
    let resolveHistory!: (status: ThreadListing['status']) => void
    h.refreshHistory.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveHistory = resolve
        }),
    )
    h.setActive(h.workflowB)

    const running = h.follow.followTab(h.workflowB)
    await vi.waitFor(() => expect(resolveHistory).toBeTypeOf('function'))
    h.setActive(h.workflowA)
    void h.follow.followTab(h.workflowA)
    resolveHistory('failed')
    await running

    expect(h.trackChatOpenFailed).not.toHaveBeenCalled()
  })

  it('settles on blank when the cached newest chat is missing (404) and refresh confirms no chats remain', async () => {
    const h = createHarness({
      isThreadMissing: (id) => id === 'th-deleted',
    })
    h.chats.set('wf-b', [chat('th-deleted', 'wf-b', 200)])
    h.loadThread.mockResolvedValueOnce(false)
    h.refreshHistory.mockImplementation(async () => {
      h.chats.set('wf-b', [])
      return 'complete'
    })
    h.setActive(h.workflowB)

    await h.follow.followTab(h.workflowB)

    expect(h.getThreadId()).toBeNull()
    expect(h.follow.landing.value).toBeNull()
  })

  it('settles on blank when a superseded refresh has complete history coverage and shows Retry when coverage is incomplete', async () => {
    const covered = createHarness({
      isHistoryComplete: () => true,
    })
    covered.refreshHistory.mockResolvedValueOnce('superseded')
    covered.setActive(covered.workflowB)

    await covered.follow.followTab(covered.workflowB)

    expect(covered.getThreadId()).toBeNull()
    expect(covered.follow.landing.value).toBeNull()

    const uncovered = createHarness({
      isHistoryComplete: () => false,
    })
    uncovered.refreshHistory.mockResolvedValueOnce('superseded')
    uncovered.setActive(uncovered.workflowB)

    await uncovered.follow.followTab(uncovered.workflowB)

    expect(uncovered.follow.landing.value?.status).toBe('failed')
  })

  it('rejects a remembered chat whose loaded workflow differs from the followed workflow and falls through to blank', async () => {
    const h = createHarness()
    h.openChats.set('wf-b', 'th-from-a')
    h.loadThread.mockImplementation(async (id: string, isCurrent) => {
      h.setThreadId(id)
      const restored = await h.follow.restoreChatWorkflow('wf-a', isCurrent)
      if (!restored) {
        h.setThreadId(null)
        return false
      }
      return true
    })
    h.setActive(h.workflowB)

    await h.follow.followTab(h.workflowB)

    expect(h.adoptWorkflowTarget).not.toHaveBeenCalled()
    expect(h.adoptRestoredWorkflowTab).not.toHaveBeenCalled()
    expect(h.forgetOpenChat).toHaveBeenCalledWith('th-from-a')
    expect(h.openChats.get('wf-b')).toBeUndefined()
    expect(h.getThreadId()).toBeNull()
    expect(h.follow.landing.value).toBeNull()
    expect(h.trackThreadStarted).not.toHaveBeenCalled()
  })

  it('skips a remembered chat whose known workflow disagrees without loading it and opens a matching chat', async () => {
    const knownWorkflows = new Map([
      ['th-from-a', 'wf-a'],
      ['th-for-b', 'wf-b'],
    ])
    const h = createHarness({
      workflowIdForChat: (id) => knownWorkflows.get(id),
    })
    h.openChats.set('wf-b', 'th-from-a')
    h.chats.set('wf-b', [chat('th-for-b', 'wf-b', 200)])
    h.loadThread.mockImplementation(async (id: string, isCurrent) => {
      h.setThreadId(id)
      return await h.follow.restoreChatWorkflow(
        knownWorkflows.get(id),
        isCurrent,
      )
    })
    h.setActive(h.workflowB)

    await h.follow.followTab(h.workflowB)

    expect(h.loadThread.mock.calls.map(([id]) => id)).toEqual(['th-for-b'])
    expect(h.forgetOpenChat).toHaveBeenCalledWith('th-from-a')
    expect(h.adoptWorkflowTarget).toHaveBeenCalledWith(h.workflowB, 'wf-b')
    expect(h.getThreadId()).toBe('th-for-b')
  })

  it('skips a candidate whose session workflow differs without loading it and opens the next matching chat', async () => {
    const h = createHarness()
    h.chats.set('wf-b', [
      chat('th-wrong-session', 'wf-a', 300),
      chat('th-valid', 'wf-b', 200),
    ])
    h.loadThread.mockImplementation(async (id: string, isCurrent) => {
      h.setThreadId(id)
      return await h.follow.restoreChatWorkflow('wf-b', isCurrent)
    })
    h.setActive(h.workflowB)

    await h.follow.followTab(h.workflowB)

    expect(h.loadThread.mock.calls.map(([id]) => id)).toEqual(['th-valid'])
    expect(h.adoptWorkflowTarget).toHaveBeenCalledExactlyOnceWith(
      h.workflowB,
      'wf-b',
    )
    expect(h.getThreadId()).toBe('th-valid')
    expect(h.follow.landing.value).toBeNull()
  })

  it('skips an unconfirmed candidate whose loaded workflow disagrees and advances to the next matching chat without entering error state', async () => {
    const loadedWorkflow = new Map([
      ['th-moved', 'wf-a'],
      ['th-valid', 'wf-b'],
    ])
    const h = createHarness()
    h.chats.set('wf-b', [
      chat('th-moved', undefined, 300),
      chat('th-valid', 'wf-b', 200),
    ])
    h.loadThread.mockImplementation(async (id: string, isCurrent) => {
      h.setThreadId(id)
      const restored = await h.follow.restoreChatWorkflow(
        loadedWorkflow.get(id),
        isCurrent,
      )
      if (!restored) {
        h.setThreadId(null)
        return false
      }
      return true
    })
    h.setActive(h.workflowB)

    await h.follow.followTab(h.workflowB)

    expect(h.loadThread.mock.calls.map(([id]) => id)).toEqual([
      'th-moved',
      'th-valid',
    ])
    expect(h.adoptWorkflowTarget).toHaveBeenCalledExactlyOnceWith(
      h.workflowB,
      'wf-b',
    )
    expect(h.getThreadId()).toBe('th-valid')
    expect(h.follow.landing.value).toBeNull()
  })

  it('settles on blank when every refreshed unconfirmed candidate belongs to a different workflow', async () => {
    const h = createHarness()
    h.refreshHistory.mockImplementation(async () => {
      h.chats.set('wf-b', [chat('th-wrong', undefined, 200)])
      return 'complete'
    })
    h.loadThread.mockImplementation(async (id: string, isCurrent) => {
      h.setThreadId(id)
      const restored = await h.follow.restoreChatWorkflow('wf-a', isCurrent)
      if (!restored) {
        h.setThreadId(null)
        return false
      }
      return true
    })
    h.setActive(h.workflowB)

    await h.follow.followTab(h.workflowB)

    expect(h.adoptWorkflowTarget).not.toHaveBeenCalled()
    expect(h.getThreadId()).toBeNull()
    expect(h.follow.landing.value).toBeNull()
  })

  it('allows a candidate confirmed for the followed workflow even when its latest turn ran on another workflow', async () => {
    const h = createHarness()
    h.chats.set('wf-b', [chat('th-multi-tab', 'wf-b', 200)])
    h.loadThread.mockImplementation(async (id: string, isCurrent) => {
      h.setThreadId(id)
      return await h.follow.restoreChatWorkflow('wf-a', isCurrent)
    })
    h.setActive(h.workflowB)

    await h.follow.followTab(h.workflowB)

    expect(h.adoptWorkflowTarget).toHaveBeenCalledExactlyOnceWith(
      h.workflowB,
      'wf-b',
    )
    expect(h.getThreadId()).toBe('th-multi-tab')
    expect(h.follow.landing.value).toBeNull()
  })
})
