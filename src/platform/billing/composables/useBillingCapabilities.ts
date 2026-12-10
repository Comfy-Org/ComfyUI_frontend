import {
  createSharedComposable,
  defaultDocument,
  useEventListener
} from '@vueuse/core'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'

import { receiveServerFact } from '@/platform/serverFacts/serverFact'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { onCapabilityRevision } from '@/platform/remote/ingest/capabilityRevision'
import type { BillingCapabilitiesRead } from '@comfyorg/billing-core'
import { parseBillingTopUpDenial } from '@comfyorg/billing-core'
import { billingApi } from '@/platform/billing/api/billingApi'
import { localBillingWebEnabled } from '@/platform/billing/localBillingWebEnabled'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { readOnRail } from '@/platform/billing/composables/readOnRail'
import { sessionEndedReporting } from '@/platform/billing/composables/sessionEndedReporting'
import { useBillingReadRail } from '@/platform/billing/composables/useBillingReadRail'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'
import { reportWorkspaceScopeMismatch } from '@/platform/billing/telemetry/workspaceTelemetryContext'
import { useApiKeyAuthStore } from '@/platform/auth/stores/apiKeyAuthStore'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useCloudWebSessionStore } from '@/platform/auth/session/cloudWebSessionStore'

type CapabilityReadState =
  | { status: 'idle' }
  | {
      status: 'pending'
      authUid: string
      workspaceId: string
    }
  | {
      status: 'denied'
      authUid: string
      workspaceId: string
      sessionLapsed: boolean
    }
  | {
      status: 'unavailable'
      authUid: string
      workspaceId: string
      retryAt: number
    }
  | {
      status: 'resolved'
      authUid: string
      workspaceId: string
      response: BillingCapabilitiesRead
      refreshAt: number
    }

const MIN_REFRESH_DELAY_MS = 5_000
const MAX_REFRESH_DELAY_MS = 60 * 60 * 1000
const FALLBACK_REFRESH_DELAY_MS = 60_000
const MAX_RETRY_DELAY_MS = 5 * 60 * 1000

interface ActiveCapabilityRequest {
  requestId: number
  authUid: string
  workspaceId: string
  controller: AbortController
  promise: Promise<void>
}

function readCapabilitiesResponse(
  signal: AbortSignal,
  revalidating: boolean
): Promise<BillingCapabilitiesRead | undefined> {
  const rail = useBillingReadRail()
  if (rail === null) return billingApi.getBillingCapabilities(signal)
  return readOnRail(
    () => rail.readCapabilities({ signal, forceRefresh: revalidating }),
    'getBillingCapabilities'
  )
}

function isUnansweredRead(error: unknown): boolean {
  return (
    error instanceof WorkspaceApiError &&
    error.status === undefined &&
    (error.code === undefined || error.code === 'REQUEST_FAILED')
  )
}

function useBillingCapabilitiesInternal() {
  const authStore = useAuthStore()
  const webSession = useCloudWebSessionStore()
  const { flags } = useFeatureFlags()
  function lapseRecoveryEnabled(): boolean {
    return flags.webSessionLapseRecoveryEnabled
  }
  const apiKeyAuthStore = useApiKeyAuthStore()
  const workspaceStore = useWorkspaceIdentity()
  const actorId = computed(
    () => authStore.userId ?? apiKeyAuthStore.currentUser?.id
  )
  const readState = shallowRef<CapabilityReadState>({ status: 'idle' })
  let initialized = false
  let latestRequestId = 0
  let activeRequest: ActiveCapabilityRequest | null = null
  let refreshTimer: ReturnType<typeof setTimeout> | null = null
  let readFailures = 0
  let invalidatedRequestId = 0

  const resolvedResponse = computed(() => {
    const userId = actorId.value
    const workspaceId = workspaceStore.activeWorkspaceId
    const state = readState.value
    if (
      !userId ||
      !workspaceId ||
      state.status !== 'resolved' ||
      state.authUid !== userId ||
      state.workspaceId !== workspaceId ||
      state.response.resolved_for.workspace_id !== workspaceId
    ) {
      return null
    }

    return state.response
  })
  const capabilities = computed(
    () => resolvedResponse.value?.capabilities ?? null
  )
  const hasResolvedCapabilities = computed(() => capabilities.value !== null)
  const canTopUp = computed(() => capabilities.value?.can_top_up ?? false)
  const canViewWorkspaceUsage = computed(() =>
    receiveServerFact(
      'can_view_workspace_usage',
      capabilities.value?.can_view_workspace_usage ?? false
    )
  )
  const topUpDenial = computed(() =>
    parseBillingTopUpDenial(resolvedResponse.value?.denied_reasons?.can_top_up)
  )
  const canManageBilling = computed(() =>
    receiveServerFact(
      'can_manage_billing',
      capabilities.value?.can_manage_billing ?? false
    )
  )
  const canSubscribeSelfServe = computed(
    () => capabilities.value?.can_subscribe_self_serve ?? false
  )
  const canOpenPlans = computed(() =>
    receiveServerFact(
      'can_open_plans',
      capabilities.value?.can_open_plans ?? false
    )
  )
  const openPlansDenial = computed(() =>
    receiveServerFact(
      'denied_reasons.can_open_plans',
      resolvedResponse.value?.denied_reasons?.can_open_plans
    )
  )
  const canCancel = computed(() => capabilities.value?.can_cancel ?? false)
  const canReactivate = computed(
    () => capabilities.value?.can_reactivate ?? false
  )
  const canRevertScheduledChange = computed(() =>
    receiveServerFact(
      'can_revert_scheduled_change',
      capabilities.value?.can_revert_scheduled_change ?? false
    )
  )
  const canChangeSeats = computed(
    () => capabilities.value?.can_change_seats ?? false
  )
  const canManageMembers = computed(() =>
    receiveServerFact(
      'can_manage_members',
      capabilities.value?.can_manage_members ?? false
    )
  )
  const canInviteMembers = computed(() =>
    receiveServerFact(
      'can_invite_members',
      capabilities.value?.can_invite_members ?? false
    )
  )
  const canDeleteWorkspace = computed(() =>
    receiveServerFact(
      'can_delete_workspace',
      capabilities.value?.can_delete_workspace ?? false
    )
  )
  const deleteWorkspaceDenial = computed<string | undefined>(
    () => resolvedResponse.value?.denied_reasons?.can_delete_workspace
  )
  const canEditWorkspace = computed(() =>
    receiveServerFact(
      'can_edit_workspace',
      capabilities.value?.can_edit_workspace ?? false
    )
  )
  const canLeaveWorkspace = computed(() =>
    receiveServerFact(
      'can_leave_workspace',
      capabilities.value?.can_leave_workspace ?? false
    )
  )
  const leaveWorkspaceDenial = computed<string | undefined>(
    () => resolvedResponse.value?.denied_reasons?.can_leave_workspace
  )
  const canManageSubscription = computed(() =>
    receiveServerFact(
      'can_manage_subscription',
      capabilities.value?.can_manage_subscription ?? false
    )
  )
  const canDowngradeToPersonal = computed(
    () => capabilities.value?.can_downgrade_to_personal ?? false
  )
  const canManageAutoTopUp = computed(() =>
    receiveServerFact(
      'can_manage_auto_top_up',
      capabilities.value?.can_manage_auto_top_up ?? false
    )
  )
  const canViewAutoTopUpCard = computed(() =>
    receiveServerFact(
      'can_view_auto_top_up',
      capabilities.value?.can_view_auto_top_up ?? false
    )
  )
  const canViewAutoTopUpMemberNotice = computed(() =>
    receiveServerFact(
      'can_view_auto_top_up_member_notice',
      capabilities.value?.can_view_auto_top_up_member_notice ?? false
    )
  )
  const canViewProjectsOwnerNotice = computed(() =>
    receiveServerFact(
      'can_view_projects_owner_notice',
      capabilities.value?.can_view_projects_owner_notice === true
    )
  )
  const autoTopUpEnabled = computed(() =>
    receiveServerFact(
      'auto_top_up_enabled',
      resolvedResponse.value?.auto_top_up_enabled ?? false
    )
  )
  const autoTopUpSetup = computed(
    () => resolvedResponse.value?.auto_top_up_setup ?? null
  )
  const autoTopUpMemberView = computed(() =>
    receiveServerFact(
      'auto_top_up_member_view',
      resolvedResponse.value?.auto_top_up_member_view ?? null
    )
  )
  const canSetBudgets = computed(() =>
    receiveServerFact(
      'can_set_budgets',
      capabilities.value?.can_set_budgets ?? false
    )
  )
  const canRunWorkflows = computed(
    () => capabilities.value?.can_run_workflows ?? false
  )
  const planKind = computed(() =>
    receiveServerFact('plan_kind', resolvedResponse.value?.plan_kind ?? null)
  )
  const paymentRecoveryAvailable = computed(() =>
    receiveServerFact(
      'payment_recovery_available',
      resolvedResponse.value?.payment_recovery_available ?? false
    )
  )
  const hasParkedBillingOperation = computed(() =>
    receiveServerFact(
      'has_parked_billing_operation',
      resolvedResponse.value?.has_parked_billing_operation === true
    )
  )
  const billingNoticeAudience = computed(() =>
    receiveServerFact(
      'billing_notice_audience',
      resolvedResponse.value?.billing_notice_audience ?? null
    )
  )
  const endingNoticeStartsAt = computed(() =>
    receiveServerFact(
      'ending_notice_starts_at',
      resolvedResponse.value?.ending_notice_starts_at ?? null
    )
  )
  const runWorkflowsDenial = computed(() =>
    receiveServerFact(
      'denied_reasons.can_run_workflows',
      resolvedResponse.value?.denied_reasons?.can_run_workflows
    )
  )
  const runDeniedPaymentPastDue = computed(
    () => runWorkflowsDenial.value === 'payment_past_due'
  )
  const isReady = computed(() => {
    const state = readState.value
    if (state.status === 'idle' || state.status === 'pending') return false
    return (
      state.authUid === actorId.value &&
      state.workspaceId === workspaceStore.activeWorkspaceId
    )
  })

  const snapshotAuthoritative = computed(() => {
    const state = readState.value
    if (state.status !== 'resolved' && state.status !== 'denied') return false
    return (
      state.authUid === actorId.value &&
      state.workspaceId === workspaceStore.activeWorkspaceId
    )
  })

  function trackCapabilityReadFailed(): void {
    useTelemetry()?.trackBillingEvent({
      operation: 'capability_read',
      stage: 'failed',
      outcome: 'failure'
    })
  }

  function clearRefreshTimer(): void {
    if (refreshTimer === null) return
    clearTimeout(refreshTimer)
    refreshTimer = null
  }

  function scheduledRefreshAt(state: CapabilityReadState): number | null {
    if (state.status === 'resolved') return state.refreshAt
    return state.status === 'unavailable' ? state.retryAt : null
  }

  function unavailableState(
    authUid: string,
    workspaceId: string
  ): CapabilityReadState {
    const delay = Math.min(
      FALLBACK_REFRESH_DELAY_MS * 2 ** (readFailures - 1),
      MAX_RETRY_DELAY_MS
    )
    return {
      status: 'unavailable',
      authUid,
      workspaceId,
      retryAt: Date.now() + delay / 2 + Math.random() * (delay / 2)
    }
  }

  function nextRefreshAt(response: BillingCapabilitiesRead): number {
    const now = Date.now()
    const remaining = Date.parse(response.expires_at) - now
    if (remaining >= MIN_REFRESH_DELAY_MS) {
      return now + Math.min(remaining, MAX_REFRESH_DELAY_MS)
    }
    return now + FALLBACK_REFRESH_DELAY_MS
  }

  function scheduleRefresh(): void {
    clearRefreshTimer()
    const refreshAt = scheduledRefreshAt(readState.value)
    if (refreshAt === null) return
    if (defaultDocument?.visibilityState === 'hidden') return

    const delay = Math.max(0, refreshAt - Date.now())
    refreshTimer = setTimeout(() => {
      refreshTimer = null
      void fetchCapabilities()
    }, delay)
  }

  useEventListener(defaultDocument, 'visibilitychange', () => {
    if (defaultDocument?.visibilityState === 'hidden') {
      clearRefreshTimer()
      return
    }
    const refreshAt = scheduledRefreshAt(readState.value)
    if (refreshAt === null) return
    if (refreshAt <= Date.now()) void fetchCapabilities()
    else scheduleRefresh()
  })

  const stopRevisionListener = onCapabilityRevision((revision) => {
    if (activeRequest) invalidatedRequestId = activeRequest.requestId
    const state = readState.value
    if (state.status !== 'resolved' || state.response.revision === revision) {
      return
    }
    void fetchCapabilities()
  })

  let disposed = false
  onScopeDispose(() => {
    disposed = true
    clearRefreshTimer()
    stopRevisionListener()
  })

  function cancelActiveRead(): void {
    clearRefreshTimer()
    latestRequestId++
    activeRequest?.controller.abort()
    activeRequest = null
  }

  function resetRead(): void {
    cancelActiveRead()
    readState.value = { status: 'idle' }
  }

  async function fetchCapabilities(signal?: AbortSignal): Promise<void> {
    const userId = actorId.value
    const workspaceId = workspaceStore.activeWorkspaceId
    if (!userId || !workspaceId) {
      resetRead()
      return
    }

    if (
      activeRequest?.authUid === userId &&
      activeRequest.workspaceId === workspaceId &&
      !activeRequest.controller.signal.aborted
    ) {
      return activeRequest.promise
    }

    const currentState = readState.value
    const revalidating =
      (currentState.status === 'resolved' ||
        currentState.status === 'unavailable') &&
      currentState.authUid === userId &&
      currentState.workspaceId === workspaceId
    const priorSnapshot =
      revalidating && currentState.status === 'resolved' ? currentState : null

    if (revalidating) cancelActiveRead()
    else resetRead()

    const requestId = ++latestRequestId
    const recoveryEnabledAtStart = lapseRecoveryEnabled()
    const controller = new AbortController()
    const abortRequest = () => controller.abort()
    if (signal?.aborted) controller.abort()
    else signal?.addEventListener('abort', abortRequest, { once: true })
    if (!revalidating) {
      readState.value = {
        status: 'pending',
        authUid: userId,
        workspaceId
      }
    }

    const promise = (async () => {
      let refetchAfterSettle = false
      try {
        const response = await readCapabilitiesResponse(
          controller.signal,
          revalidating
        )
        if (
          requestId !== latestRequestId ||
          userId !== actorId.value ||
          workspaceId !== workspaceStore.activeWorkspaceId
        ) {
          return
        }
        if (response === undefined) {
          readFailures++
          readState.value = priorSnapshot
            ? {
                ...priorSnapshot,
                refreshAt: Date.now() + FALLBACK_REFRESH_DELAY_MS
              }
            : unavailableState(userId, workspaceId)
          scheduleRefresh()
          return
        }

        const resolvedForScope =
          response.resolved_for.workspace_id === workspaceId
        if (resolvedForScope) {
          readFailures = 0
          readState.value = {
            status: 'resolved',
            authUid: userId,
            workspaceId,
            response,
            refreshAt: nextRefreshAt(response)
          }
        } else {
          trackCapabilityReadFailed()
          readFailures++
          readState.value = unavailableState(userId, workspaceId)
          reportWorkspaceScopeMismatch(
            workspaceId,
            response.resolved_for.workspace_id
          )
        }
        scheduleRefresh()
        refetchAfterSettle =
          resolvedForScope && invalidatedRequestId === requestId
      } catch (error) {
        if (
          requestId !== latestRequestId ||
          userId !== actorId.value ||
          workspaceId !== workspaceStore.activeWorkspaceId
        ) {
          return
        }
        if (controller.signal.aborted) {
          if (!revalidating) readState.value = { status: 'idle' }
          return
        }

        const denied =
          (error instanceof WorkspaceApiError &&
            (error.status === 401 || error.status === 403)) ||
          (error instanceof Error && error.name === 'AuthStoreError')
        const sessionLapsed =
          error instanceof WorkspaceApiError && error.status === 401
        if (!denied) trackCapabilityReadFailed()
        const firstFailure = readFailures === 0
        if (!denied) readFailures++
        if (priorSnapshot && !denied) {
          readState.value = {
            ...priorSnapshot,
            refreshAt: Date.now() + FALLBACK_REFRESH_DELAY_MS
          }
        } else {
          readState.value = denied
            ? { status: 'denied', authUid: userId, workspaceId, sessionLapsed }
            : unavailableState(userId, workspaceId)
        }
        scheduleRefresh()
        refetchAfterSettle =
          sessionLapsed &&
          !recoveryEnabledAtStart &&
          lapseRecoveryEnabled() &&
          webSession.state.phase === 'signed_in'
        if (!denied && !firstFailure) return
        reportError(error, {
          surface: 'workspace',
          errorType: 'billing_capabilities_read_failure',
          level: 'warning',
          sentryMode: isUnansweredRead(error) ? 'never' : 'always',
          tags: {
            status:
              error instanceof WorkspaceApiError
                ? (error.status ?? 'unknown')
                : 'unknown',
            outcome: denied ? 'denied' : 'unavailable'
          },
          ...sessionEndedReporting(error)
        })
      } finally {
        signal?.removeEventListener('abort', abortRequest)
        if (activeRequest?.requestId === requestId) {
          activeRequest = null
          if (refetchAfterSettle && !disposed) void fetchCapabilities()
        }
      }
    })()

    activeRequest = {
      requestId,
      authUid: userId,
      workspaceId,
      controller,
      promise
    }
    return promise
  }

  async function initialize(signal?: AbortSignal): Promise<void> {
    initialized = true
    do {
      await fetchCapabilities(signal)
    } while (
      !signal?.aborted &&
      !!actorId.value &&
      !!workspaceStore.activeWorkspaceId &&
      !isReady.value
    )
  }

  async function refresh(): Promise<void> {
    const requestIdAtCall = latestRequestId
    await initialize()
    if (!localBillingWebEnabled.value || disposed) return
    const noReadStartedSinceCall = latestRequestId === requestIdAtCall
    if (noReadStartedSinceCall) await initialize()
    else await activeRequest?.promise
  }

  watch(
    [
      () => actorId.value,
      () => workspaceStore.activeWorkspaceId,
      () => workspaceStore.activeWorkspace?.role
    ],
    () => {
      readFailures = 0
      resetRead()
      if (initialized) void fetchCapabilities()
    }
  )

  watch(
    [() => webSession.state, lapseRecoveryEnabled],
    ([state, recoveryEnabled]) => {
      const read = readState.value
      if (
        state.phase === 'signed_in' &&
        read.status === 'denied' &&
        read.sessionLapsed &&
        recoveryEnabled
      ) {
        void fetchCapabilities()
      }
    }
  )

  return {
    canTopUp,
    canViewWorkspaceUsage,
    topUpDenial,
    canManageBilling,
    canSubscribeSelfServe,
    canOpenPlans,
    openPlansDenial,
    canCancel,
    canReactivate,
    canRevertScheduledChange,
    canChangeSeats,
    canInviteMembers,
    canManageMembers,
    canDeleteWorkspace,
    deleteWorkspaceDenial,
    canEditWorkspace,
    canLeaveWorkspace,
    leaveWorkspaceDenial,
    canManageSubscription,
    canDowngradeToPersonal,
    canManageAutoTopUp,
    canViewAutoTopUpCard,
    canViewAutoTopUpMemberNotice,
    canViewProjectsOwnerNotice,
    autoTopUpEnabled,
    autoTopUpSetup,
    autoTopUpMemberView,
    canSetBudgets,
    canRunWorkflows,
    planKind,
    paymentRecoveryAvailable,
    runWorkflowsDenial,
    hasParkedBillingOperation,
    billingNoticeAudience,
    endingNoticeStartsAt,
    runDeniedPaymentPastDue,
    isReady,
    hasResolvedCapabilities,
    snapshotAuthoritative,
    initialize,
    refresh
  }
}

export const useBillingCapabilities = createSharedComposable(
  useBillingCapabilitiesInternal
)
