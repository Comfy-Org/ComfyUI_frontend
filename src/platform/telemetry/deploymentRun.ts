import { useTelemetry } from '@comfyorg/telemetry'
import { watch } from 'vue'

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
) {
  if (!enabled()) return
  const workspace = useWorkspaceIdentity()
  watch(
    [() => workspace.activeWorkspaceId, selectedDeployment, action],
    ([workspaceId, deploymentId, shown]) => {
      if (!workspaceId || !deploymentId || !shown) return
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
  return () =>
    telemetry?.trackCustomDeploymentEvent({
      name: 'platform:editor_deployment_run_refused',
      properties,
    })
}
