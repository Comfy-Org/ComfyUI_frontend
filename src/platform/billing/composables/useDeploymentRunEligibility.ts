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
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'

function deniedOnlyForAllowance(response: BillingCapabilitiesResponse) {
  return (
    response.capabilities?.can_run_workflows === false &&
    response.denied_reasons?.can_run_workflows === 'free_tier_exhausted' &&
    (response.payment_recovery_available === undefined ||
      response.payment_recovery_available === false)
  )
}

function remainingValidity(
  response: BillingCapabilitiesResponse,
  userId: string,
  workspaceId: string,
  deploymentId: string | null,
): number {
  if (
    !deploymentId ||
    response.resolved_for?.user_id !== userId ||
    response.resolved_for.workspace_id !== workspaceId ||
    !('runnable_deployment_id' in response) ||
    response.runnable_deployment_id !== deploymentId ||
    !deniedOnlyForAllowance(response) ||
    typeof response.expires_at !== 'string'
  ) {
    return 0
  }
  return Date.parse(response.expires_at) - Date.now()
}

async function readCapabilities(signal: AbortSignal) {
  await nextTick()
  if (signal.aborted) return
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
  const pick = useDeploymentPickStore()
  const { flags } = useFeatureFlags()
  const { can } = useProjectPermissions()
  const { runWorkflowsDenial, paymentRecoveryAvailable } =
    useBillingCapabilities()
  const visibility = useDocumentVisibility()
  const allowed = ref(false)
  const refresh = ref(0)
  function invalidate() {
    refresh.value++
  }
  onScopeDispose(onCapabilityRevision(invalidate))
  useEventListener(window, 'focus', invalidate)

  const eligible = computed(
    () =>
      flags.customDeploymentsEditorEnabled &&
      allowanceExhausted() &&
      runWorkflowsDenial.value === 'free_tier_exhausted' &&
      !paymentRecoveryAvailable.value &&
      can('project.queue', 'write_own') &&
      visibility.value !== 'hidden',
  )
  const selectionReady = computed(
    () =>
      pick.state.phase === 'ready' &&
      !pick.state.pickRequired &&
      !pick.listingRefused &&
      !pick.awaitingProjectListing &&
      pick.noPickReason === null,
  )
  const target = computed(() =>
    pick.pickedDeployment?.status === 'ready'
      ? pick.pickedDeployment.deployment_id
      : null,
  )

  watch(
    [
      () => eligible.value && selectionReady.value,
      () => session.signedInUser?.id,
      () => workspace.activeWorkspaceId,
      target,
      () => pick.pickSource,
      () => pick.defaultDeploymentId,
      () => pick.pickedDeployment?.release_id,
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
      let timer: ReturnType<typeof setTimeout> | undefined
      onCleanup(() => {
        controller.abort()
        clearTimeout(timer)
      })
      const response = await readCapabilities(controller.signal)
      if (!response || controller.signal.aborted) return
      const remaining = remainingValidity(
        response,
        userId,
        workspaceId,
        deploymentId,
      )
      if (!(remaining > 0)) return
      allowed.value = true
      timer = setTimeout(() => {
        allowed.value = false
        if (remaining >= 5_000) invalidate()
      }, Math.min(remaining, 3_600_000))
    },
    { immediate: true, flush: 'sync' },
  )

  return allowed
}
