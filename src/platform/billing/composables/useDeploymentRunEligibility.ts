import type { BillingCapabilitiesResponse } from '@comfyorg/ingest-types'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useDocumentVisibility, useEventListener } from '@vueuse/core'
import { computed, nextTick, onScopeDispose, ref, watch } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useCloudWebSessionStore } from '@/platform/auth/session/cloudWebSessionStore'
import { billingApi } from '@/platform/billing/api/billingApi'
import {
  isUnansweredRead,
  transientReadReporting,
} from '@/platform/billing/composables/transientReadReporting'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useFreeTierQuota } from '@/platform/billing/subscription/composables/useFreeTierQuota'
import { onCapabilityRevision } from '@/platform/remote/ingest/capabilityRevision'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { currentProjectId } from '@/platform/remote/ingest/selectedProject'
import { pendingServerFact } from '@/platform/serverFacts/pendingServerFact'
import { useDeploymentSelection } from '@/platform/workspace/ports/deploymentSelection'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'

type CapabilityRead = Partial<BillingCapabilitiesResponse>

const HTTP_DATE_PRECISION_MS = 1_000
const MIN_REFRESH_DELAY_MS = 5_000
const FALLBACK_REFRESH_DELAY_MS = 60_000
const MAX_REFRESH_DELAY_MS = 3_600_000

function renewalDelay(remaining: number, previousShort: boolean) {
  if (previousShort && remaining < MIN_REFRESH_DELAY_MS)
    return FALLBACK_REFRESH_DELAY_MS
  return Math.min(
    MAX_REFRESH_DELAY_MS,
    Math.max(MIN_REFRESH_DELAY_MS, remaining - MIN_REFRESH_DELAY_MS),
  )
}

function deniedOnlyForAllowance(response: CapabilityRead) {
  return pendingServerFact(
    'BE-30651',
    response.capabilities?.can_run_workflows === false &&
      response.denied_reasons?.can_run_workflows === 'free_tier_exhausted' &&
      (response.payment_recovery_available === undefined ||
        !response.payment_recovery_available),
  )
}

function remainingValidity(
  response: CapabilityRead,
  now: number,
  userId: string,
  workspaceId: string,
  deploymentId: string,
): number {
  if (
    response.resolved_for?.user_id !== userId ||
    response.resolved_for.workspace_id !== workspaceId ||
    !pendingServerFact(
      'BE-30651',
      'runnable_deployment_id' in response &&
        response.runnable_deployment_id === deploymentId &&
        deniedOnlyForAllowance(response),
    ) ||
    typeof response.expires_at !== 'string'
  ) {
    return 0
  }
  return Date.parse(response.expires_at) - now
}

function isTransientFailure(error: unknown) {
  return (
    isUnansweredRead(error) ||
    (error instanceof WorkspaceApiError && (error.status ?? 0) >= 500)
  )
}

async function readTimedCapabilities(signal: AbortSignal) {
  const wallStart = Date.now()
  const monotonicStart = performance.now()
  let serverDate = Number.NaN
  const response = await billingApi.getBillingCapabilities(signal, (date) => {
    serverDate = Date.parse(date)
  })
  const elapsed = Math.max(
    performance.now() - monotonicStart,
    Date.now() - wallStart,
  )
  const now = Number.isFinite(serverDate)
    ? serverDate + HTTP_DATE_PRECISION_MS + elapsed
    : Date.now()
  return { response, now }
}

function createCapabilityReader() {
  let failureReported = false
  return async (signal: AbortSignal) => {
    await nextTick()
    const canceled = () => signal.aborted
    if (canceled()) return
    try {
      const response = await readTimedCapabilities(signal)
      if (canceled()) return
      failureReported = false
      return response
    } catch (error) {
      if (
        canceled() ||
        (error instanceof DOMException && error.name === 'AbortError')
      ) {
        return
      }
      if (!failureReported) {
        failureReported = true
        reportError(error, {
          surface: 'workspace',
          errorType: 'billing_capabilities_read_failure',
          level: 'warning',
          ...transientReadReporting(error),
        })
      }
      if (isTransientFailure(error)) return 'retry' as const
    }
  }
}

export function useDeploymentRunEligibility(allowanceExhausted: () => boolean) {
  const session = useCloudWebSessionStore()
  const workspace = useWorkspaceIdentity()
  const selection = useDeploymentSelection()
  const { flags } = useFeatureFlags()
  const { can } = useProjectPermissions()
  const {
    isReady,
    runWorkflowsDenial,
    paymentRecoveryAvailable,
    refresh: refreshCapabilities,
  } = useBillingCapabilities()
  const refreshingAllowance = ref(false)
  watch(
    useFreeTierQuota().available,
    async (remaining, previous, onCleanup) => {
      if (
        previous > 0 &&
        remaining === 0 &&
        flags.customDeploymentsEditorEnabled &&
        allowanceExhausted()
      ) {
        refreshingAllowance.value = true
        const superseded = new AbortController()
        onCleanup(() => {
          superseded.abort()
          refreshingAllowance.value = false
        })
        try {
          await refreshCapabilities()
        } finally {
          if (!superseded.signal.aborted) refreshingAllowance.value = false
        }
      }
    },
  )
  const readCapabilities = createCapabilityReader()
  const visibility = useDocumentVisibility()
  const allowed = ref(false)
  const checking = ref(false)
  const pending = computed(
    () => !isReady.value || refreshingAllowance.value || checking.value,
  )
  let expiresAt = 0
  let resumeRefresh: (() => void) | undefined
  const refresh = ref(0)
  function invalidate() {
    refresh.value++
  }
  onScopeDispose(onCapabilityRevision(invalidate))
  function refreshIfStale() {
    if (visibility.value === 'hidden') return
    if (!allowed.value || Date.now() >= expiresAt) invalidate()
    else resumeRefresh?.()
  }
  useEventListener(window, 'focus', refreshIfStale)
  watch(visibility, refreshIfStale, { flush: 'sync' })

  const eligible = computed<boolean>(() =>
    pendingServerFact(
      'BE-30651',
      flags.customDeploymentsEditorEnabled &&
        allowanceExhausted() &&
        runWorkflowsDenial.value === 'free_tier_exhausted' &&
        !paymentRecoveryAvailable.value &&
        can('project.queue', 'write_own'),
    ),
  )
  watch(
    [
      () => eligible.value && selection.ready,
      () => session.signedInUser?.id,
      () => workspace.activeWorkspaceId,
      () => selection.target,
      () => selection.source,
      () => selection.defaultId,
      () => selection.releaseId,
      () => workspace.activeWorkspace?.role,
      () => workspace.identityGeneration,
      () => workspace.workspaceTransitionGeneration,
      currentProjectId,
      refresh,
    ],
    ([ready, userId, workspaceId, deploymentId], _previous, onCleanup) => {
      allowed.value = false
      checking.value = false
      if (!ready || !userId || !workspaceId || !deploymentId) return

      const controller = new AbortController()
      let expiry: ReturnType<typeof setTimeout> | undefined
      let timer: ReturnType<typeof setTimeout> | undefined
      let previousShort = false
      onCleanup(() => {
        controller.abort()
        clearTimeout(expiry)
        clearTimeout(timer)
        resumeRefresh = undefined
      })
      const update = async (canRetry: boolean) => {
        checking.value = true
        if (visibility.value === 'hidden') {
          resumeRefresh = () => void update(canRetry)
          return
        }
        resumeRefresh = undefined
        const snapshot = await readCapabilities(controller.signal)
        if (controller.signal.aborted) return
        if (snapshot === 'retry' && canRetry) {
          timer = setTimeout(() => void update(false), MIN_REFRESH_DELAY_MS)
          return
        }
        checking.value = false
        if (snapshot === 'retry') return
        clearTimeout(expiry)
        if (!snapshot) {
          allowed.value = false
          return
        }
        const remaining = remainingValidity(
          snapshot.response,
          snapshot.now,
          userId,
          workspaceId,
          deploymentId,
        )
        allowed.value = remaining > 0
        if (!allowed.value) return
        expiresAt = Date.now() + remaining
        expiry = setTimeout(
          () => {
            allowed.value = false
          },
          Math.min(remaining, MAX_REFRESH_DELAY_MS + MIN_REFRESH_DELAY_MS),
        )
        timer = setTimeout(
          () => void update(true),
          renewalDelay(remaining, previousShort),
        )
        previousShort = remaining < MIN_REFRESH_DELAY_MS
      }
      void update(true)
    },
    { immediate: true, flush: 'sync' },
  )

  return { allowed, pending }
}
