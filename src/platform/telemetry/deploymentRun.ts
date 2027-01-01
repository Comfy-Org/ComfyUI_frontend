import type { PromptExecutionError } from '@comfyorg/api-client/ComfyApi'
import { useTelemetry } from '@comfyorg/telemetry'
import { watch } from 'vue'
import type { ComputedRef } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { isCloud } from '@/platform/distribution/types'
import { useDeploymentSelection } from '@/platform/workspace/ports/deploymentSelection'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'

function enabled() {
  return isCloud && import.meta.env.VITE_DEPLOYMENT_RUN_ELIGIBILITY === 'true'
}

function selectedDeployment() {
  if (!useFeatureFlags().flags.customDeploymentsEditorEnabled) return
  const selection = useDeploymentSelection()
  return selection.ready ? selection.target : null
}

export function useDeploymentRunPresentation(
  action: () => 'run' | 'subscribe' | undefined,
  pending: ComputedRef<boolean>,
) {
  if (!enabled()) return
  const workspace = useWorkspaceIdentity()
  let last:
    | { workspaceId: string; deploymentId: string; shown: string }
    | undefined
  watch(
    [() => workspace.activeWorkspaceId, selectedDeployment, action, pending],
    ([workspaceId, deploymentId, shown, loading]) => {
      if (loading) return
      if (!workspaceId || !deploymentId || !shown) {
        last = undefined
        return
      }
      if (
        last?.workspaceId === workspaceId &&
        last.deploymentId === deploymentId &&
        last.shown === shown
      )
        return
      last = { workspaceId, deploymentId, shown }
      useTelemetry()?.trackCustomDeploymentEvent({
        name: 'platform:editor_deployment_action_shown',
        properties: {
          workspace_id: workspaceId,
          deployment_id: deploymentId,
          action: shown,
        },
      })
    },
    { immediate: true, flush: 'post' },
  )
}

function isDeploymentError(status: number | undefined, body: unknown) {
  if (!body || typeof body !== 'object') return false
  if (status === 409) return 'type' in body && body.type === 'RELEASE_CHANGED'
  if (status !== 400) return false
  return (
    ('type' in body && body.type === 'PLATFORM_REFUSED') ||
    ('details' in body && body.details === 'deployment_not_permitted')
  )
}

function isDeploymentRunRefusal({ status, response }: PromptExecutionError) {
  if (response.error_type === 'budget_check_unavailable') return false
  return (
    status === 402 ||
    status === 403 ||
    isDeploymentError(status, response.error)
  )
}

export function trackDeploymentRunAttempt(workspaceId: string | null) {
  if (!enabled() || !workspaceId) return
  const deploymentId = selectedDeployment()
  if (!deploymentId) return
  const properties = { workspace_id: workspaceId, deployment_id: deploymentId }
  const telemetry = useTelemetry()
  telemetry?.trackCustomDeploymentEvent({
    name: 'platform:editor_deployment_run_attempted',
    properties,
  })
  return (error: PromptExecutionError) => {
    if (!isDeploymentRunRefusal(error)) return
    telemetry?.trackCustomDeploymentEvent({
      name: 'platform:editor_deployment_run_refused',
      properties,
    })
  }
}
