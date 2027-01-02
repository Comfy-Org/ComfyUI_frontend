import { useTelemetry } from '@comfyorg/telemetry'
import type {
  AgentPanelAuthState,
  AgentPanelCloseSource,
  AgentPanelOpenedMetadata,
  AgentTargetUnavailableMetadata,
} from '@comfyorg/telemetry/types'
import { useEventListener, useWindowSize } from '@vueuse/core'
import { clamp } from 'es-toolkit'
import { defineStore } from 'pinia'
import { computed, onScopeDispose, ref, shallowRef, toRaw, watch } from 'vue'

import {
  CENTER_PANEL_MIN_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SIDE_TOOLBAR_WIDTH,
} from '@/constants/splitterConstants'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { isCloud } from '@/platform/distribution/types'
import { readComfyAgentFeature } from '@/platform/remoteConfig/comfyAgentFeature'
import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'
import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'
import type { AgentErrorReportProducer } from '@/platform/workflowErrors/askAgentPort'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { api } from '@/scripts/api'
import type { HeldGate } from '@/workbench/extensions/agent/composables/agent/useAgentSendGates'
import { endAutomaticActivationVisits } from '@/workbench/extensions/agent/services/agent/automaticPanelOpens'
import type { AgentNodeAsk } from '@/workbench/extensions/agent/types/agentNodeAsk'
import type { AgentPromptDraft } from '@/workbench/extensions/agent/types/agentPromptDraft'
import { agentStorageScope } from '@/workbench/extensions/agent/utils/agentStorageScope'

import type {
  CreditTransitionNoticeEvent,
  CreditTransitionNoticeState,
} from './creditTransitionNoticeState'
import { reduceCreditTransitionNotice } from './creditTransitionNoticeState'

const PANEL_MIN_WIDTH = 420
const PANEL_MAX_WIDTH = 960
const FUNDS_RECHECK_TIMEOUT_MS = 10_000
const ACCEPTANCE_BILLING_REFRESH_WINDOW_MS = 5_000

type WorkspaceReservation =
  | { kind: 'graph'; sideWidth: number }
  | { kind: 'fixed'; minWidth: number; floorWidth: number }

type TargetTracking =
  | { mode: 'uninitialized' }
  | { mode: 'following'; provisional?: true }
  | { mode: 'restoring' }
  | { mode: 'retained'; workflow: ComfyWorkflow }
  | {
      mode: 'retained'
      workflow: null
      closedPath?: never
      unavailable?: never
    }
  | {
      mode: 'retained'
      workflow: null
      closedPath: string
      unavailable?: never
    }
  | {
      mode: 'retained'
      workflow: null
      closedPath?: never
      unavailable: true
    }

interface BillingRefreshEntry {
  result: Promise<boolean>
  lateErrors: Set<(error: unknown) => void>
  lateSuccesses: Set<() => void>
}

export type AgentPanelView =
  | { screen: 'chat' }
  | { screen: 'skills' }
  | {
      screen: 'history'
      previousThreadId: string | null
      selection:
        | { status: 'idle' }
        | { status: 'loading' | 'failed'; id: string }
    }

export const useAgentPanelStore = defineStore('agentPanel', () => {
  const enabled = ref(false)
  const consentAccepted = ref(false)
  const isOpen = useSafeLocalStorage(StorageKeys.agentPanelOpen, false, {
    writeDefaults: false,
  })
  /** Whether the panel has ever been shown to this user, on any visit. */
  const hasEverOpened = useSafeLocalStorage(
    () => StorageKeys.agentPanelDiscovered(agentStorageScope()),
    false,
    { writeDefaults: false, listenToStorageChanges: false, flush: 'sync' },
  )
  const gateSettled = ref(false)
  const heldSendGate = ref<HeldGate | null>(null)
  const view = shallowRef<AgentPanelView>({ screen: 'chat' })
  const flagsSettled = computed(() => api.serverFeatureFlagsSettled.value)
  /** The server's `agent` feature; undefined unless its state is known. */
  const comfyAgent = computed(readComfyAgentFeature)
  const deploymentPick = isCloud ? useDeploymentPickStore() : null
  const onCustomDeployment = computed(() => !!deploymentPick?.bootDeployment)
  const maximized = ref(false)
  const draggedWidth = ref(PANEL_MIN_WIDTH)
  const workspaceReservation = ref<WorkspaceReservation>({
    kind: 'graph',
    sideWidth: SIDE_TOOLBAR_WIDTH + SIDEBAR_MIN_WIDTH,
  })
  const reportedExhaustionIdentity = ref<string | null>(null)
  const dismissedLowAllowanceIdentities = ref(new Set<string>())
  const reportedLowAllowanceIdentities = ref(new Set<string>())
  const billingRefreshedAcceptances = ref(0)
  const reportedFreeUseImpression = ref(false)
  const reportedCreditUsageExposure = ref(false)
  const fundsRechecks = ref(new Map<number, string>())
  const fundsRecheckTimeouts = new Map<number, ReturnType<typeof setTimeout>>()
  const fundsRecheckFinished = new Map<number, () => void>()
  let nextFundsRecheckId = 0
  const creditTransitionNotice = shallowRef<CreditTransitionNoticeState | null>(
    null,
  )
  const creditTransitionRefresh = shallowRef<{
    identity: string
    epoch: number
    ready: boolean
  } | null>(null)
  const billingRefreshes = new Map<string, BillingRefreshEntry>()
  const acceptanceBillingRefresh = shallowRef<{
    billingType: string
    identity: string
    openEpoch: number
    recordedAt: number
    read: Promise<boolean>
    settle: () => void
  } | null>(null)
  const panelOpenEpoch = ref(0)
  let latestBillingRefresh: Promise<void> | undefined
  let creditTransitionRefreshEpoch = 0
  watch(isOpen, (open, wasOpen) => {
    if (open && !wasOpen) panelOpenEpoch.value += 1
  })
  const pendingCloudHandoff = ref<string | null>(null)
  const pendingSendPrompt = shallowRef<
    (AgentPromptDraft & { tab: object | null }) | null
  >(null)
  const pendingErrorContext = shallowRef<AgentErrorContext | null>(null)
  const pendingErrorReport = shallowRef<AgentErrorReportProducer | null>(null)
  const pendingNodeAsk = shallowRef<AgentNodeAsk | null>(null)
  const dismissedSelectionSignature = ref<string | null>(null)
  const dismissedTurnWaitKeys = ref(new Set<string>())

  function dismissTurnWait(key: string): void {
    dismissedTurnWaitKeys.value.add(key)
  }

  function isTurnWaitDismissed(key: string): boolean {
    return dismissedTurnWaitKeys.value.has(key)
  }
  const workflowStore = useWorkflowStore()
  const targetTracking = ref<TargetTracking>({ mode: 'uninitialized' })
  const followsVisibleWorkflow = computed(
    () => targetTracking.value.mode === 'following',
  )
  const selectedWorkflow = computed(() => {
    const target = targetTracking.value
    if (target.mode === 'following') return workflowStore.activeWorkflow
    return target.mode === 'retained' ? target.workflow : null
  })
  const targetUnavailable = computed(
    () =>
      targetTracking.value.mode === 'retained' &&
      targetTracking.value.workflow === null &&
      targetTracking.value.unavailable === true,
  )
  const canRestoreWorkflow = computed(
    () => targetTracking.value.mode === 'restoring',
  )

  function beginWorkflowRestoration(): void {
    targetTracking.value = { mode: 'restoring' }
  }

  function interruptHistorySelection(): void {
    if (
      view.value.screen === 'history' &&
      view.value.selection.status === 'loading'
    )
      view.value = {
        ...view.value,
        selection: { status: 'failed', id: view.value.selection.id },
      }
  }

  function initializeTargetTracking(hasThread: boolean | null): void {
    const target = targetTracking.value
    if (
      target.mode === 'following'
        ? !target.provisional
        : target.mode !== 'uninitialized'
    )
      return
    targetTracking.value =
      hasThread === null
        ? { mode: 'following', provisional: true }
        : { mode: hasThread ? 'restoring' : 'following' }
  }

  function retainWorkflowTarget(): void {
    if (targetTracking.value.mode === 'retained') return
    setWorkflowTarget(selectedWorkflow.value)
  }

  function startFollowingVisibleWorkflow(): void {
    targetTracking.value = { mode: 'following' }
  }

  function setWorkflowTarget(workflow: ComfyWorkflow | null): void {
    targetTracking.value =
      workflow === null
        ? { mode: 'retained', workflow: null }
        : { mode: 'retained', workflow }
  }

  function markWorkflowTargetUnavailable(
    report: AgentTargetUnavailableMetadata,
  ): void {
    useTelemetry()?.trackAgentTargetUnavailable(report)
    targetTracking.value = {
      mode: 'retained',
      workflow: null,
      unavailable: true,
    }
  }

  function detachClosedTarget(workflow: ComfyWorkflow): void {
    targetTracking.value = workflow.isTemporary
      ? { mode: 'retained', workflow: null }
      : { mode: 'retained', workflow: null, closedPath: workflow.path }
  }

  watch(
    () => [targetTracking.value, ...workflowStore.openWorkflows],
    () => {
      const target = targetTracking.value
      if (target.mode !== 'retained') return
      if (target.workflow !== null) {
        if (!workflowStore.openWorkflows.includes(target.workflow))
          detachClosedTarget(target.workflow)
      } else if (
        workflowStore.openWorkflows.some(
          ({ path }) => path === target.closedPath,
        )
      )
        setWorkflowTarget(null)
    },
  )

  function isRetainedTarget(workflow: ComfyWorkflow): boolean {
    const target = targetTracking.value
    if (target.mode !== 'retained') return false
    return target.workflow === null
      ? target.closedPath === workflow.path
      : toRaw(target.workflow) === toRaw(workflow)
  }

  function followClosedTargetRename(oldPath: string, newPath: string): void {
    const target = targetTracking.value
    if (
      target.mode === 'retained' &&
      target.workflow === null &&
      target.closedPath === oldPath
    )
      targetTracking.value = {
        mode: 'retained',
        workflow: null,
        closedPath: newPath,
      }
  }

  workflowStore.$onAction(({ name, args, after }) => {
    if (name === 'deleteWorkflow') {
      const [workflow] = args
      if (!workflow.isTemporary)
        after(() => {
          if (isRetainedTarget(workflow))
            markWorkflowTargetUnavailable({
              cause: 'workflow_deleted',
              workflow_id: null,
              startup_tab_restore_settled: null,
            })
        })
    } else if (name === 'renameWorkflow') {
      const [workflow] = args
      const oldPath = workflow.path
      after(() => followClosedTargetRename(oldPath, workflow.path))
    }
  })

  let openedAt: number | null = null
  let teardownReported = false

  function startOpenEpoch(): void {
    openedAt = Date.now()
    teardownReported = false
    reportedFreeUseImpression.value = false
    reportedCreditUsageExposure.value = false
  }

  function currentAuthState(): AgentPanelAuthState {
    const { isAuthInitialized, isLoggedIn } = useCurrentUser()
    if (isLoggedIn.value) return 'signed_in'
    return isAuthInitialized.value ? 'signed_out' : 'unknown'
  }

  const restoredOpenHeld = ref(false)
  const isVisible = computed(
    () => enabled.value && isOpen.value && !restoredOpenHeld.value,
  )

  watch([isVisible, hasEverOpened], ([visible, seen]) => {
    if (visible && !seen) hasEverOpened.value = true
  })

  watch(isVisible, (visible) => {
    if (!visible) {
      openedAt = null
      return
    }
    if (openedAt !== null) return
    startOpenEpoch()
    useTelemetry()?.trackAgentPanelOpened({
      source: 'restored',
      auth_state: currentAuthState(),
    })
  })

  const { width: windowWidth } = useWindowSize()

  const maxWidth = computed(() => {
    const reservation = workspaceReservation.value
    const reserved =
      reservation.kind === 'graph'
        ? reservation.sideWidth
        : reservation.floorWidth
    return clamp(windowWidth.value - reserved, 0, PANEL_MAX_WIDTH)
  })

  const maxDockedWidth = computed(() => {
    const reservation = workspaceReservation.value
    if (reservation.kind === 'fixed') {
      return clamp(
        windowWidth.value - reservation.minWidth,
        PANEL_MIN_WIDTH,
        PANEL_MAX_WIDTH,
      )
    }
    return clamp(
      windowWidth.value - reservation.sideWidth - CENTER_PANEL_MIN_WIDTH,
      PANEL_MIN_WIDTH,
      PANEL_MAX_WIDTH,
    )
  })

  const dockedRequestWidth = computed(() =>
    maximized.value
      ? maxDockedWidth.value
      : Math.min(draggedWidth.value, maxDockedWidth.value),
  )
  const isOverlay = computed(() => {
    const reservation = workspaceReservation.value
    const request = dockedRequestWidth.value
    if (reservation.kind === 'fixed') {
      return windowWidth.value < request + reservation.floorWidth
    }
    if (reservation.sideWidth <= SIDE_TOOLBAR_WIDTH) {
      return (
        windowWidth.value <
        request + reservation.sideWidth + CENTER_PANEL_MIN_WIDTH
      )
    }
    return windowWidth.value <= request + reservation.sideWidth
  })
  const requestedWidth = computed(() =>
    maximized.value && isOverlay.value
      ? PANEL_MAX_WIDTH
      : dockedRequestWidth.value,
  )
  const width = computed(() => Math.min(maxWidth.value, requestedWidth.value))

  const isMaximized = computed(() => maximized.value)

  function open(
    source: AgentPanelOpenedMetadata['source'] = 'topbar_button',
  ): void {
    const wasHeld = restoredOpenHeld.value
    restoredOpenHeld.value = false
    if (isOpen.value && !wasHeld) return
    isOpen.value = true
    startOpenEpoch()
    useTelemetry()?.trackAgentPanelOpened({
      source,
      auth_state: currentAuthState(),
    })
  }

  function close(source: AgentPanelCloseSource): void {
    if (!isOpen.value) return
    isOpen.value = false
    endAutomaticActivationVisits()
    const openDurationMs = openedAt === null ? null : Date.now() - openedAt
    openedAt = null
    useTelemetry()?.trackAgentPanelClosed({
      source,
      open_duration_ms: openDurationMs,
    })
  }

  function suppressRestoredOpen(): void {
    if (!isOpen.value || isVisible.value) return
    isOpen.value = false
    restoredOpenHeld.value = false
    openedAt = null
  }

  function holdRestoredOpen(): void {
    if (isOpen.value) restoredOpenHeld.value = true
  }

  function releaseRestoredOpen(): void {
    restoredOpenHeld.value = false
  }

  useEventListener(window, 'pagehide', () => {
    if (!isVisible.value || openedAt === null || teardownReported) return
    teardownReported = true
    useTelemetry()?.trackAgentPanelClosed({
      source: 'pagehide',
      open_duration_ms: Date.now() - openedAt,
    })
  })

  useEventListener(window, 'pageshow', (event: PageTransitionEvent) => {
    if (!event.persisted || !isVisible.value) return
    openedAt = Date.now()
    teardownReported = false
  })

  function toggle(): void {
    if (isOpen.value && !restoredOpenHeld.value) close('topbar_button')
    else open()
  }

  function setReservedWorkspaceWidth(px: number): void {
    workspaceReservation.value = {
      kind: 'graph',
      sideWidth: Math.max(0, px),
    }
  }

  /** `px` sizes a maximized panel; `floorPx` is the least it may leave docked. */
  function setMinimumWorkspaceWidth(px: number, floorPx = px): void {
    workspaceReservation.value = {
      kind: 'fixed',
      minWidth: Math.max(0, px),
      floorWidth: Math.max(0, Math.min(px, floorPx)),
    }
  }

  function setWidth(px: number): void {
    maximized.value = false
    draggedWidth.value = clamp(px, PANEL_MIN_WIDTH, PANEL_MAX_WIDTH)
  }

  function toggleMaximize(): void {
    maximized.value = !maximized.value
    if (!maximized.value) draggedWidth.value = PANEL_MIN_WIDTH
  }

  function dispatchCreditTransitionNotice(
    event: CreditTransitionNoticeEvent,
  ): boolean {
    const before = creditTransitionNotice.value
    creditTransitionNotice.value = reduceCreditTransitionNotice(before, event)
    return creditTransitionNotice.value !== before
  }

  function observeAgentScopedFunds(
    identity: string,
    scopedHasFunds: boolean,
  ): void {
    dispatchCreditTransitionNotice({
      type: 'scopedRead',
      identity,
      scopedHasFunds,
    })
  }

  function claimCreditTransitionNoticeImpression(identity: string): boolean {
    return dispatchCreditTransitionNotice({
      type: 'shown',
      identity,
    })
  }

  function dismissCreditTransitionNotice(identity: string): boolean {
    return dispatchCreditTransitionNotice({ type: 'dismissed', identity })
  }

  function beginCreditTransitionRefresh(identity: string): number {
    const current = creditTransitionRefresh.value
    if (current?.identity === identity && !current.ready) return current.epoch
    const epoch = ++creditTransitionRefreshEpoch
    creditTransitionRefresh.value = { identity, epoch, ready: false }
    return epoch
  }

  function completeCreditTransitionRefresh(
    identity: string,
    epoch: number,
  ): boolean {
    const current = creditTransitionRefresh.value
    if (current?.identity !== identity || current.epoch !== epoch) return false
    creditTransitionRefresh.value = { ...current, ready: true }
    return true
  }

  function claimCompletedCreditTransitionRefresh(identity: string): boolean {
    const current = creditTransitionRefresh.value
    if (current?.identity !== identity || !current.ready) return false
    creditTransitionRefresh.value = null
    return true
  }

  function recordAcceptanceBillingRefresh(
    billingType: string,
    identity: string,
    read: Promise<boolean>,
    settle: () => void,
  ): void {
    if (isOpen.value) return
    acceptanceBillingRefresh.value = {
      billingType,
      identity,
      openEpoch: panelOpenEpoch.value + 1,
      recordedAt: Date.now(),
      read,
      settle,
    }
  }

  function acceptanceBillingRefreshForOpen(
    billingType: string,
    identity: string,
  ): { read: Promise<boolean>; settle: () => void } | null {
    const current = acceptanceBillingRefresh.value
    if (current === null) return null
    if (current.openEpoch < panelOpenEpoch.value) {
      acceptanceBillingRefresh.value = null
      return null
    }
    if (
      current.billingType !== billingType ||
      current.identity !== identity ||
      current.openEpoch !== panelOpenEpoch.value ||
      Date.now() - current.recordedAt > ACCEPTANCE_BILLING_REFRESH_WINDOW_MS
    )
      return null
    return { read: current.read, settle: current.settle }
  }

  function refreshBillingStatus(
    key: string,
    fetchStatus: () => Promise<boolean>,
    afterCurrent = false,
    onLateError?: (error: unknown) => void,
    onLateSuccess?: () => void,
  ): Promise<boolean> {
    const existing = billingRefreshes.get(key)
    if (existing) {
      if (onLateError) existing.lateErrors.add(onLateError)
      if (onLateSuccess) existing.lateSuccesses.add(onLateSuccess)
      return existing.result
    }
    const previous = afterCurrent ? latestBillingRefresh : undefined
    const lateErrors = new Set<(error: unknown) => void>()
    const lateSuccesses = new Set<() => void>()
    if (onLateError) lateErrors.add(onLateError)
    if (onLateSuccess) lateSuccesses.add(onLateSuccess)
    const notifyLateErrors = (error: unknown) => {
      for (const report of lateErrors) {
        try {
          report(error)
        } catch {
          continue
        }
      }
    }
    const fetchPromise = (previous ?? Promise.resolve()).then(fetchStatus)
    let timedOut = false
    let timeoutId: ReturnType<typeof setTimeout> | undefined
    const result = new Promise<boolean>((resolve, reject) => {
      timeoutId = setTimeout(() => {
        timedOut = true
        resolve(false)
      }, 15_000)
      fetchPromise.then(
        (adopted) => {
          if (!timedOut) resolve(adopted)
          else if (adopted) {
            for (const callback of lateSuccesses) {
              try {
                callback()
              } catch (error) {
                notifyLateErrors(error)
              }
            }
          }
        },
        (error: unknown) => {
          if (!timedOut) reject(error)
          else notifyLateErrors(error)
        },
      )
    })
    const entry = { result, lateErrors, lateSuccesses }
    const settled = fetchPromise
      .then(
        () => undefined,
        () => undefined,
      )
      .finally(() => {
        if (timeoutId !== undefined) clearTimeout(timeoutId)
        if (billingRefreshes.get(key) === entry) {
          billingRefreshes.delete(key)
        }
        if (latestBillingRefresh === settled) latestBillingRefresh = undefined
      })
    billingRefreshes.set(key, entry)
    latestBillingRefresh = settled
    return result
  }

  function beginFundsRecheck(
    identity: string,
    onFinished?: () => void,
    timeoutMs = FUNDS_RECHECK_TIMEOUT_MS,
  ): number {
    const id = ++nextFundsRecheckId
    fundsRechecks.value.set(id, identity)
    if (onFinished) fundsRecheckFinished.set(id, onFinished)
    fundsRecheckTimeouts.set(
      id,
      setTimeout(() => finishFundsRecheck(id), timeoutMs),
    )
    return id
  }

  function finishFundsRecheck(id: number): void {
    clearTimeout(fundsRecheckTimeouts.get(id))
    fundsRecheckTimeouts.delete(id)
    fundsRechecks.value.delete(id)
    fundsRecheckFinished.get(id)?.()
    fundsRecheckFinished.delete(id)
  }

  function cancelFundsRechecks(): void {
    for (const id of fundsRechecks.value.keys()) finishFundsRecheck(id)
  }

  function hasPendingFundsRecheck(identity: string): boolean {
    return [...fundsRechecks.value.values()].includes(identity)
  }

  onScopeDispose(cancelFundsRechecks)

  return {
    enabled,
    consentAccepted,
    isOpen,
    isVisible,
    hasEverOpened,
    gateSettled,
    heldSendGate,
    view,
    interruptHistorySelection,
    flagsSettled,
    comfyAgent,
    onCustomDeployment,
    reportedExhaustionIdentity,
    dismissedLowAllowanceIdentities,
    reportedLowAllowanceIdentities,
    billingRefreshedAcceptances,
    reportedFreeUseImpression,
    reportedCreditUsageExposure,
    creditTransitionNotice:
      computed<Readonly<CreditTransitionNoticeState> | null>(
        () => creditTransitionNotice.value,
      ),
    creditTransitionRefresh: computed<Readonly<{
      identity: string
      epoch: number
      ready: boolean
    }> | null>(() => creditTransitionRefresh.value),
    panelOpenEpoch: computed(() => panelOpenEpoch.value),
    observeAgentScopedFunds,
    claimCreditTransitionNoticeImpression,
    dismissCreditTransitionNotice,
    beginCreditTransitionRefresh,
    completeCreditTransitionRefresh,
    claimCompletedCreditTransitionRefresh,
    refreshBillingStatus,
    recordAcceptanceBillingRefresh,
    acceptanceBillingRefreshForOpen,
    beginFundsRecheck,
    finishFundsRecheck,
    cancelFundsRechecks,
    hasPendingFundsRecheck,
    width,
    maxDockedWidth,
    requestedWidth,
    isOverlay,
    isMaximized,
    dismissedSelectionSignature,
    dismissTurnWait,
    isTurnWaitDismissed,
    open,
    targetTracking,
    followsVisibleWorkflow,
    pendingErrorContext,
    pendingErrorReport,
    pendingNodeAsk,
    pendingCloudHandoff,
    pendingSendPrompt,
    initializeTargetTracking,
    retainWorkflowTarget,
    startFollowingVisibleWorkflow,
    selectedWorkflow,
    targetUnavailable,
    isRetainedTarget,
    markWorkflowTargetUnavailable,
    canRestoreWorkflow,
    beginWorkflowRestoration,
    setWorkflowTarget,
    toggle,
    close,
    suppressRestoredOpen,
    holdRestoredOpen,
    releaseRestoredOpen,
    setWidth,
    setReservedWorkspaceWidth,
    setMinimumWorkspaceWidth,
    toggleMaximize,
  }
})
