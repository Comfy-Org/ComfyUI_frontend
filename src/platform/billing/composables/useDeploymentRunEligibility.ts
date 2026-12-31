import type { BillingCapabilitiesResponse } from '@comfyorg/ingest-types'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useDocumentVisibility, useEventListener } from '@vueuse/core'
import { computed, nextTick, onScopeDispose, ref, watch } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useCloudWebSessionStore } from '@/platform/auth/session/cloudWebSessionStore'
import { billingApi } from '@/platform/billing/api/billingApi'
import { transientReadReporting } from '@/platform/billing/composables/transientReadReporting'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { onCapabilityRevision } from '@/platform/remote/ingest/capabilityRevision'
import { currentProjectId } from '@/platform/remote/ingest/selectedProject'
import { pendingServerFact } from '@/platform/serverFacts/pendingServerFact'
import { useDeploymentSelection } from '@/platform/workspace/ports/deploymentSelection'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'

type CapabilityRead = Partial<BillingCapabilitiesResponse>

function deniedOnlyForAllowance(response: CapabilityRead) {
  return pendingServerFact(
    'BE-30471',
    response.capabilities?.can_run_workflows === false &&
      response.denied_reasons?.can_run_workflows === 'free_tier_exhausted' &&
      (response.payment_recovery_available === undefined ||
        response.payment_recovery_available === false),
  )
}

function remainingValidity(
  response: CapabilityRead,
  userId: string,
  workspaceId: string,
  deploymentId: string | null,
): number {
  if (
    !deploymentId ||
    response.resolved_for?.user_id !== userId ||
    response.resolved_for.workspace_id !== workspaceId ||
    !pendingServerFact(
      'BE-30471',
      'runnable_deployment_id' in response &&
        response.runnable_deployment_id === deploymentId &&
        deniedOnlyForAllowance(response),
    ) ||
    typeof response.expires_at !== 'string'
  ) {
    return 0
  }
  return Date.parse(response.expires_at) - Date.now()
}

async function readCapabilities(signal: AbortSignal) {
  await nextTick()
  const canceled = () => signal.aborted
  if (canceled()) return
  try {
    const response = await billingApi.getBillingCapabilities(signal)
    if (!signal.aborted) return response
  } catch (error) {
    if (signal.aborted) return
    reportError(error, {
      surface: 'workspace',
      errorType: 'billing_capabilities_read_failure',
      level: 'warning',
      ...transientReadReporting(error),
    })
  }
}

export function useDeploymentRunEligibility(allowanceExhausted: () => boolean) {
  const session = useCloudWebSessionStore()
  const workspace = useWorkspaceIdentity()
  const selection = useDeploymentSelection()
  const { flags } = useFeatureFlags()
  const { can } = useProjectPermissions()
  const { runWorkflowsDenial, paymentRecoveryAvailable } =
    useBillingCapabilities()
  const visibility = useDocumentVisibility()
  const allowed = ref(false)
  let expiresAt = 0
  const refresh = ref(0)
  function invalidate() {
    refresh.value++
  }
  onScopeDispose(onCapabilityRevision(invalidate))
  useEventListener(window, 'focus', () => {
    if (!allowed.value || Date.now() >= expiresAt) invalidate()
  })

  const eligible = computed<boolean>(() =>
    pendingServerFact(
      'BE-30471',
      flags.customDeploymentsEditorEnabled &&
        allowanceExhausted() &&
        runWorkflowsDenial.value === 'free_tier_exhausted' &&
        !paymentRecoveryAvailable.value &&
        can('project.queue', 'write_own') &&
        visibility.value !== 'hidden',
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
    async (
      [ready, userId, workspaceId, deploymentId],
      [, , , previousDeploymentId],
      onCleanup,
    ) => {
      allowed.value = false
      if (!ready || !userId || !workspaceId) return
      if (!deploymentId && !previousDeploymentId) return

      const controller = new AbortController()
      onCleanup(() => controller.abort())
      const response = await readCapabilities(controller.signal)
      if (!response || controller.signal.aborted) return
      const remaining = remainingValidity(
        response,
        userId,
        workspaceId,
        deploymentId,
      )
      if (!(remaining > 0)) return
      expiresAt = Date.now() + remaining
      allowed.value = true
      const timer = setTimeout(
        () => {
          allowed.value = false
          if (remaining >= 5_000) invalidate()
        },
        Math.min(remaining, 3_600_000),
      )
      onCleanup(() => clearTimeout(timer))
    },
    { immediate: true, flush: 'sync' },
  )

  return allowed
}
