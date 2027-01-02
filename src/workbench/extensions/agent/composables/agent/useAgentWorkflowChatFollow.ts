import type { AgentChatOpenFailureReason } from '@comfyorg/telemetry/types'
import { computed, shallowRef } from 'vue'

import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import type { CloudWorkflowRefreshOutcome } from '@/workbench/extensions/agent/composables/agent/useAgentWorkflowResolver'
import type { ThreadListing } from '@/workbench/extensions/agent/services/agent/agentRestClient'
import type { ChatSession } from '@/workbench/extensions/agent/stores/agent/agentChatHistoryStore'

type Opening = { threadId: string; workflowId: string }

type OpeningOutcome = 'settled' | 'failed' | 'mismatched'

type ListPhase = 'hidden' | 'loading' | 'failed'

type FollowState =
  | { status: 'idle'; generation: number }
  | {
      status: 'following'
      generation: number
      workflow: ComfyWorkflow
      list: ListPhase
      opening: Opening | null
    }

type FollowOperation = Pick<
  Extract<FollowState, { status: 'following' }>,
  'generation' | 'workflow'
>

export type FollowLanding = {
  workflowName: string
  status: 'loading' | 'failed'
}

type WorkflowLookup =
  | { status: 'found'; workflowId: string }
  | { status: 'none' }
  | { status: 'unknown' }

type FollowEvent =
  | { type: 'requested'; workflow: ComfyWorkflow; heldBack: boolean }
  | {
      type: 'list_changed'
      generation: number
      list: ListPhase
    }
  | { type: 'opening_started'; generation: number; opening: Opening }
  | { type: 'opening_failed'; generation: number }
  | { type: 'opening_done'; generation: number }
  | { type: 'abandoned' }
  | { type: 'retired' }

type FollowDeps = {
  activeWorkflow: () => ComfyWorkflow | null
  selectedTarget: () => ComfyWorkflow | null
  currentThreadId: () => string | null
  chatsFor: (workflowId: string) => ChatSession[]
  openChatFor: (workflowId: string) => string | undefined
  workflowIdForChat?: (threadId: string) => string | undefined
  forgetOpenChat: (threadId: string) => void
  carriesChat?: (workflowId: string, threadId: string) => boolean
  followsVisibleWorkflow: () => boolean
  userEngaged: () => boolean
  hasBlankPendingSend: (workflow: ComfyWorkflow) => boolean
  cloudIdFor: (workflow: ComfyWorkflow) => string | undefined
  refreshCloudWorkflowListing: () => Promise<CloudWorkflowRefreshOutcome>
  refreshHistory: (
    uiTreatment?: 'error_overlay' | 'none',
    workflowId?: string,
  ) => Promise<ThreadListing['status'] | 'superseded'>
  isHistoryComplete?: (workflowId: string) => boolean
  loadThread: (
    threadId: string,
    isCurrent: () => boolean,
    options: { keepOpenChatUntilLoaded: boolean },
  ) => Promise<boolean>
  isThreadMissing?: (threadId: string) => boolean
  showBlankChat: () => void
  trackThreadStarted: () => void
  trackChatOpenFailed?: (reason: AgentChatOpenFailureReason) => void
  restoreThreadWorkflow: (
    workflowId: string | undefined,
    isCurrent: () => boolean,
  ) => Promise<boolean> | boolean
  adoptWorkflowTarget: (workflow: ComfyWorkflow, workflowId: string) => void
  adoptRestoredWorkflowTab: (workflowId: string) => void
}

function requestedState(
  state: FollowState,
  event: Extract<FollowEvent, { type: 'requested' }>,
): FollowState {
  const generation = state.generation + 1
  return event.heldBack
    ? { status: 'idle', generation }
    : {
        status: 'following',
        generation,
        workflow: event.workflow,
        list: 'hidden',
        opening: null,
      }
}

function listChangedState(
  state: FollowState,
  event: Extract<FollowEvent, { type: 'list_changed' }>,
): FollowState {
  if (state.status !== 'following' || state.generation !== event.generation)
    return state
  return { ...state, list: event.list }
}

function openingStartedState(
  state: FollowState,
  event: Extract<FollowEvent, { type: 'opening_started' }>,
): FollowState {
  if (state.status !== 'following' || state.generation !== event.generation)
    return state
  return { ...state, opening: event.opening }
}

function openingFailedState(
  state: FollowState,
  event: Extract<FollowEvent, { type: 'opening_failed' }>,
): FollowState {
  if (state.status !== 'following' || state.generation !== event.generation)
    return state
  return { ...state, opening: null }
}

function openingDoneState(
  state: FollowState,
  event: Extract<FollowEvent, { type: 'opening_done' }>,
): FollowState {
  return state.status === 'following' && state.generation === event.generation
    ? { status: 'idle', generation: state.generation }
    : state
}

function abandonedState(state: FollowState): FollowState {
  if (state.status !== 'following') return state
  if (state.list === 'failed' && state.opening === null) return state
  return { status: 'idle', generation: state.generation + 1 }
}

function describeLanding(
  followed: Extract<FollowState, { status: 'following' }>,
): FollowLanding | null {
  if (followed.list === 'hidden' || followed.opening !== null) return null
  return {
    workflowName: followed.workflow.filename,
    status: followed.list,
  }
}

function reduceFollow(state: FollowState, event: FollowEvent): FollowState {
  switch (event.type) {
    case 'requested':
      return requestedState(state, event)
    case 'list_changed':
      return listChangedState(state, event)
    case 'opening_started':
      return openingStartedState(state, event)
    case 'opening_failed':
      return openingFailedState(state, event)
    case 'opening_done':
      return openingDoneState(state, event)
    case 'abandoned':
      return abandonedState(state)
    case 'retired':
      return { status: 'idle', generation: state.generation + 1 }
  }
}

export function useAgentWorkflowChatFollow(deps: FollowDeps) {
  const state = shallowRef<FollowState>({ status: 'idle', generation: 0 })
  let rejectedOpening: { generation: number; threadId: string } | null = null

  function dispatch(event: FollowEvent): void {
    state.value = reduceFollow(state.value, event)
  }

  function consumeRejectedOpening(
    generation: number,
    threadId: string,
  ): boolean {
    if (
      rejectedOpening?.generation !== generation ||
      rejectedOpening.threadId !== threadId
    )
      return false
    rejectedOpening = null
    return true
  }

  function isConfirmedForWorkflow(
    threadId: string,
    workflowId: string,
  ): boolean {
    return (
      deps.carriesChat?.(workflowId, threadId) === true ||
      deps
        .chatsFor(workflowId)
        .some((chat) => chat.id === threadId && chat.workflowId === workflowId)
    )
  }

  function chatBelongsToOtherWorkflow(
    threadId: string,
    expectedWorkflowId: string,
    sessionWorkflowId?: string,
  ): boolean {
    if (sessionWorkflowId !== undefined)
      return sessionWorkflowId !== expectedWorkflowId
    if (isConfirmedForWorkflow(threadId, expectedWorkflowId)) return false
    const knownWorkflowId = deps.workflowIdForChat?.(threadId)
    return (
      knownWorkflowId !== undefined && knownWorkflowId !== expectedWorkflowId
    )
  }

  function heldBack(workflow: ComfyWorkflow): boolean {
    const target = deps.selectedTarget()
    return !deps.followsVisibleWorkflow() && target?.path === workflow.path
  }

  function isCurrent(operation: FollowOperation): boolean {
    return (
      state.value.generation === operation.generation &&
      deps.activeWorkflow()?.path === operation.workflow.path
    )
  }

  function canOpen(
    operation: FollowOperation,
    ignoreDraftGate = false,
  ): boolean {
    if (!isCurrent(operation) || deps.currentThreadId() !== null) return false
    return ignoreDraftGate || !deps.userEngaged()
  }

  function isOpeningWanted(
    operation: FollowOperation,
    threadId: string,
    ignoreDraftGate = false,
  ): boolean {
    if (!isCurrent(operation)) return false
    const activeThreadId = deps.currentThreadId()
    if (activeThreadId === threadId) return true
    return activeThreadId === null && (ignoreDraftGate || !deps.userEngaged())
  }

  function isUnsavedTabWithoutBinding(workflow: ComfyWorkflow): boolean {
    return workflow.isTemporary && deps.cloudIdFor(workflow) === undefined
  }

  async function lookUpWorkflow(
    workflow: ComfyWorkflow,
  ): Promise<WorkflowLookup> {
    const existing = deps.cloudIdFor(workflow)
    if (existing !== undefined) return { status: 'found', workflowId: existing }
    const listing = await deps.refreshCloudWorkflowListing()
    const refreshed = deps.cloudIdFor(workflow)
    if (refreshed !== undefined)
      return { status: 'found', workflowId: refreshed }
    return { status: listing === 'complete' ? 'none' : 'unknown' }
  }

  async function openFollowedChat(
    operation: FollowOperation,
    opening: Opening,
    isStillWanted: () => boolean,
  ): Promise<OpeningOutcome> {
    rejectedOpening = null
    dispatch({
      type: 'opening_started',
      generation: operation.generation,
      opening,
    })
    const opened = await deps.loadThread(opening.threadId, isStillWanted, {
      keepOpenChatUntilLoaded: true,
    })
    const rejected = consumeRejectedOpening(
      operation.generation,
      opening.threadId,
    )
    if (!isStillWanted()) return 'settled'
    if (rejected) {
      dispatch({
        type: 'opening_failed',
        generation: operation.generation,
      })
      return 'mismatched'
    }
    if (!opened) {
      dispatch({
        type: 'opening_failed',
        generation: operation.generation,
      })
      return 'failed'
    }
    dispatch({ type: 'opening_done', generation: operation.generation })
    deps.trackThreadStarted()
    return 'settled'
  }

  function rememberedChat(
    workflow: ComfyWorkflow,
  ): { threadId: string; workflowId: string } | undefined {
    const workflowId = deps.cloudIdFor(workflow)
    if (workflowId === undefined) return undefined
    const threadId = deps.openChatFor(workflowId)
    if (threadId === undefined) return undefined
    if (chatBelongsToOtherWorkflow(threadId, workflowId)) {
      deps.forgetOpenChat(threadId)
      return undefined
    }
    return { threadId, workflowId }
  }

  function showList(operation: FollowOperation, list: 'loading'): void {
    dispatch({
      type: 'list_changed',
      generation: operation.generation,
      list,
    })
  }

  function showFailed(
    operation: FollowOperation,
    reason: AgentChatOpenFailureReason,
  ): void {
    const before = state.value
    dispatch({
      type: 'list_changed',
      generation: operation.generation,
      list: 'failed',
    })
    const after = state.value
    if (
      after !== before &&
      after.status === 'following' &&
      describeLanding(after)?.status === 'failed'
    )
      deps.trackChatOpenFailed?.(reason)
  }

  function nextCandidateChat(
    workflowId: string,
    excludedThreadIds: ReadonlySet<string>,
  ): ChatSession | undefined {
    return deps
      .chatsFor(workflowId)
      .find(
        (chat) =>
          !excludedThreadIds.has(chat.id) &&
          !chatBelongsToOtherWorkflow(chat.id, workflowId, chat.workflowId),
      )
  }

  async function openFreshCandidates(
    operation: FollowOperation,
    workflowId: string,
    excluded: Set<string>,
    mismatched: Set<string>,
    complete: boolean,
    ignoreDraftGate = false,
  ): Promise<void> {
    for (
      let candidate = nextCandidateChat(workflowId, excluded);
      candidate !== undefined;
      candidate = nextCandidateChat(workflowId, excluded)
    ) {
      if (!canOpen(operation, ignoreDraftGate)) {
        retireIfCurrent(operation)
        return
      }
      const outcome = await openFollowedChat(
        operation,
        { threadId: candidate.id, workflowId },
        () => isOpeningWanted(operation, candidate.id, ignoreDraftGate),
      )
      if (outcome === 'settled') return
      if (outcome === 'mismatched') {
        mismatched.add(candidate.id)
        excluded.add(candidate.id)
        continue
      }
      if (!deps.isThreadMissing?.(candidate.id)) {
        showFailed(operation, 'chat_load_failed')
        return
      }
      excluded.add(candidate.id)
    }
    const hasUnconfirmed = deps
      .chatsFor(workflowId)
      .some(
        (chat) =>
          !mismatched.has(chat.id) &&
          !chatBelongsToOtherWorkflow(chat.id, workflowId, chat.workflowId) &&
          !deps.isThreadMissing?.(chat.id),
      )
    if (complete && !hasUnconfirmed)
      dispatch({ type: 'opening_done', generation: operation.generation })
    else
      showFailed(
        operation,
        complete ? 'chat_unconfirmed' : 'history_incomplete',
      )
  }

  function isRefreshComplete(
    outcome: ThreadListing['status'] | 'superseded',
    workflowId: string,
  ): boolean {
    return (
      outcome === 'complete' ||
      (outcome === 'superseded' &&
        Boolean(deps.isHistoryComplete?.(workflowId)))
    )
  }

  async function recoverMissingCachedChat(
    operation: FollowOperation,
    workflowId: string,
    missingThreadId: string,
    excluded: Set<string>,
    mismatched: Set<string>,
    refreshing: Promise<ThreadListing['status'] | 'superseded'>,
    ignoreDraftGate: boolean,
  ): Promise<void> {
    excluded.add(missingThreadId)
    showList(operation, 'loading')
    const refreshOutcome = await refreshing
    if (!isCurrent(operation)) return
    await openFreshCandidates(
      operation,
      workflowId,
      excluded,
      mismatched,
      isRefreshComplete(refreshOutcome, workflowId),
      ignoreDraftGate,
    )
  }

  async function landOnKnownChats(
    operation: FollowOperation,
    workflowId: string,
    failedThreadId?: string,
    ignoreDraftGate = false,
    mismatched = new Set<string>(),
  ): Promise<void> {
    const excluded = new Set(
      failedThreadId === undefined ? [] : [failedThreadId],
    )
    const candidate = nextCandidateChat(workflowId, excluded)
    if (candidate === undefined)
      return landOnFreshChats(
        operation,
        workflowId,
        failedThreadId,
        ignoreDraftGate,
        mismatched,
      )
    if (!canOpen(operation, ignoreDraftGate)) {
      retireIfCurrent(operation)
      return
    }
    const refreshing = deps.refreshHistory('none', workflowId)
    const outcome = await openFollowedChat(
      operation,
      { threadId: candidate.id, workflowId },
      () => isOpeningWanted(operation, candidate.id, ignoreDraftGate),
    )
    if (outcome === 'settled') return
    if (outcome === 'mismatched') mismatched.add(candidate.id)
    else if (!deps.isThreadMissing?.(candidate.id)) {
      showFailed(operation, 'chat_load_failed')
      return
    }
    await recoverMissingCachedChat(
      operation,
      workflowId,
      candidate.id,
      excluded,
      mismatched,
      refreshing,
      ignoreDraftGate,
    )
  }

  function retireIfCurrent(operation: FollowOperation): void {
    if (isCurrent(operation)) dispatch({ type: 'retired' })
  }

  async function landOnFreshChats(
    operation: FollowOperation,
    workflowId: string,
    failedThreadId?: string,
    ignoreDraftGate = false,
    mismatched = new Set<string>(),
  ): Promise<void> {
    const excluded = new Set(
      failedThreadId === undefined ? [] : [failedThreadId],
    )
    showList(operation, 'loading')
    const outcome = await deps.refreshHistory('none', workflowId)
    if (!isCurrent(operation)) return
    await openFreshCandidates(
      operation,
      workflowId,
      excluded,
      mismatched,
      isRefreshComplete(outcome, workflowId),
      ignoreDraftGate,
    )
  }

  function hasImmediateBlankLanding(workflow: ComfyWorkflow): boolean {
    return (
      isUnsavedTabWithoutBinding(workflow) || deps.hasBlankPendingSend(workflow)
    )
  }

  async function showLanding(
    workflow: ComfyWorkflow,
    operation: FollowOperation,
    failedThreadId?: string,
    ignoreDraftGate = false,
    mismatched = new Set<string>(),
  ): Promise<void> {
    if (!canOpen(operation, ignoreDraftGate)) {
      retireIfCurrent(operation)
      return
    }
    if (hasImmediateBlankLanding(workflow)) {
      dispatch({ type: 'opening_done', generation: operation.generation })
      return
    }
    let workflowId = deps.cloudIdFor(workflow)
    if (workflowId === undefined) {
      showList(operation, 'loading')
      const lookup = await lookUpWorkflow(workflow)
      if (!isCurrent(operation)) return
      if (lookup.status === 'none') {
        dispatch({ type: 'opening_done', generation: operation.generation })
        return
      }
      if (lookup.status === 'unknown')
        return showFailed(operation, 'workflow_lookup_failed')
      workflowId = lookup.workflowId
    }
    if (deps.chatsFor(workflowId).length > 0)
      return landOnKnownChats(
        operation,
        workflowId,
        failedThreadId,
        ignoreDraftGate,
        mismatched,
      )
    await landOnFreshChats(
      operation,
      workflowId,
      failedThreadId,
      ignoreDraftGate,
      mismatched,
    )
  }

  async function openRemembered(
    operation: FollowOperation,
    remembered: Opening,
  ): Promise<{ threadId: string; mismatched: boolean } | null> {
    const outcome = await openFollowedChat(operation, remembered, () =>
      isOpeningWanted(operation, remembered.threadId),
    )
    if (outcome === 'settled') return null
    deps.forgetOpenChat(remembered.threadId)
    return {
      threadId: remembered.threadId,
      mismatched: outcome === 'mismatched',
    }
  }

  async function followTab(workflow: ComfyWorkflow): Promise<void> {
    dispatch({ type: 'requested', workflow, heldBack: heldBack(workflow) })
    const operation = state.value
    if (operation.status !== 'following') return
    if (deps.hasBlankPendingSend(workflow)) {
      deps.showBlankChat()
      dispatch({ type: 'opening_done', generation: operation.generation })
      return
    }
    const remembered = rememberedChat(workflow)
    if (remembered?.threadId === deps.currentThreadId()) {
      dispatch({ type: 'retired' })
      return
    }
    deps.showBlankChat()
    let failedThreadId: string | undefined
    const mismatched = new Set<string>()
    if (remembered !== undefined && canOpen(operation)) {
      const failed = await openRemembered(operation, remembered)
      if (failed === null) return
      failedThreadId = failed.threadId
      if (failed.mismatched) mismatched.add(failed.threadId)
    }
    if (isCurrent(operation))
      await showLanding(workflow, operation, failedThreadId, false, mismatched)
  }

  function retireFollow(): void {
    dispatch({ type: 'retired' })
  }

  function retryFollow(): void {
    const failed = state.value
    if (failed.status === 'following' && failed.list === 'failed')
      void showLanding(failed.workflow, failed, undefined, true)
  }

  function activeWorkflowChanged(workflow: ComfyWorkflow | null): void {
    const current = state.value
    if (current.status !== 'idle' && current.workflow.path !== workflow?.path)
      retireFollow()
  }

  function userEngagementChanged(engaged: boolean): void {
    if (!engaged) return
    const followed = state.value
    const opening = followed.status === 'following' ? followed.opening : null
    if (opening?.threadId === deps.currentThreadId()) return
    dispatch({ type: 'abandoned' })
  }

  function isOpeningThread(id: string): boolean {
    return (
      state.value.status === 'following' && state.value.opening?.threadId === id
    )
  }

  function restoreChatWorkflow(
    workflowId: string | undefined,
    navigationCurrent: () => boolean,
  ): Promise<boolean> | boolean {
    const followed = state.value
    if (
      followed.status !== 'following' ||
      followed.opening?.threadId !== deps.currentThreadId()
    )
      return deps.restoreThreadWorkflow(workflowId, navigationCurrent)
    if (
      workflowId !== undefined &&
      workflowId !== followed.opening.workflowId &&
      !isConfirmedForWorkflow(
        followed.opening.threadId,
        followed.opening.workflowId,
      )
    ) {
      rejectedOpening = {
        generation: followed.generation,
        threadId: followed.opening.threadId,
      }
      return false
    }
    deps.adoptWorkflowTarget(followed.workflow, followed.opening.workflowId)
    deps.adoptRestoredWorkflowTab(followed.opening.workflowId)
    return true
  }

  const landing = computed<FollowLanding | null>(() => {
    const followed = state.value
    if (
      followed.status !== 'following' ||
      followed.workflow.path !== deps.activeWorkflow()?.path
    )
      return null
    return describeLanding(followed)
  })

  const openingWorkflowName = computed(() =>
    state.value.status === 'following' &&
    state.value.opening !== null &&
    state.value.workflow.path === deps.activeWorkflow()?.path
      ? state.value.workflow.filename
      : undefined,
  )

  return {
    landing,
    openingWorkflowName,
    followTab,
    retireFollow,
    retryFollow,
    activeWorkflowChanged,
    userEngagementChanged,
    isOpeningThread,
    restoreChatWorkflow,
  }
}
