import { PromptExecutionError } from '@comfyorg/api-client/ComfyApi'

import { isCloud } from '@/platform/distribution/types'
import { currentProjectId } from '@/platform/remote/ingest/selectedProject'
import { useUnreadyDeploymentRun } from '@/platform/workspace/composables/useUnreadyDeploymentRun'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'

export type DeploymentNotPermittedRefusal =
  | { kind: 'shared_cloud' }
  | { kind: 'deployment'; deploymentId: string }

export function deploymentNotPermittedRefusal(
  error: unknown,
): DeploymentNotPermittedRefusal | null {
  if (!(error instanceof PromptExecutionError) || error.status !== 400) {
    return null
  }
  const body: unknown = error.response.error
  if (typeof body !== 'object' || body === null) return null
  if (!('details' in body) || body.details !== 'deployment_not_permitted') {
    return null
  }
  if ('target' in body && body.target === 'shared_cloud') {
    return { kind: 'shared_cloud' }
  }
  if ('deployment_id' in body && typeof body.deployment_id === 'string') {
    return { kind: 'deployment', deploymentId: body.deployment_id }
  }
  return null
}

/** Handles a 400 deployment_not_permitted run refusal by refreshing the project's deployments and opening the Run on menu when on screen. */
export function handledDeploymentNotPermitted(
  error: unknown,
  submittedProjectId: string | undefined,
): boolean {
  if (!isCloud || !useProjectsStore().available) return false
  if (submittedProjectId !== currentProjectId()) return false
  const refusal = deploymentNotPermittedRefusal(error)
  if (!refusal) return false
  const store = useDeploymentPickStore()
  if (!store.isNonDefaultProject) return false
  if (
    refusal.kind === 'deployment' &&
    refusal.deploymentId !== store.pickedDeploymentId
  ) {
    return false
  }
  store.notePickNotPermitted({
    sharedCloudRefused: refusal.kind === 'shared_cloud',
  })
  void store.load()
  if (
    store.noPickReason === null ||
    !useUnreadyDeploymentRun().isSwitcherOnScreen.value
  ) {
    return false
  }
  store.requestSwitcherOpen()
  return true
}
