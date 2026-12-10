import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import { currentProjectId } from '@/platform/remote/ingest/selectedProject'
import { projectLabel } from '@/platform/workspace/projects/projectLabel'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import {
  showProjectDeploymentPickDialog,
  showProjectDeploymentUnavailableDialog
} from '@/platform/workspace/showProjectDeploymentDialogs'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

export type PreviousDeploymentPick =
  | { kind: 'none' }
  | { kind: 'cloud' }
  | { kind: 'deployment'; id: string }

export function snapshotDeploymentPick(
  previousProjectId: string | undefined
): PreviousDeploymentPick {
  const store = useDeploymentPickStore()
  const projectsStore = useProjectsStore()
  const previousProject = previousProjectId
    ? projectsStore.projects.find(({ id }) => id === previousProjectId)
    : projectsStore.projects.find(({ is_default }) => is_default)
  if (store.hadNoPickIn(previousProject)) return { kind: 'none' }
  if (store.pickedDeploymentId !== null) {
    return { kind: 'deployment', id: store.pickedDeploymentId }
  }
  return { kind: 'cloud' }
}

function isPreviousPickUsable(
  previousPick: PreviousDeploymentPick,
  sharedCloudAllowed: boolean,
  pickedDeploymentId: string | null,
  deploymentIds: readonly string[]
): boolean {
  if (previousPick.kind === 'none') return false
  if (previousPick.kind === 'cloud') {
    return sharedCloudAllowed && pickedDeploymentId === null
  }
  return (
    pickedDeploymentId === previousPick.id &&
    deploymentIds.includes(previousPick.id)
  )
}

export async function reconcileProjectDeploymentOnSwitch(
  workspaceId: string,
  targetProjectId: string | undefined,
  previousPick: PreviousDeploymentPick
): Promise<void> {
  const projectsStore = useProjectsStore()
  const workspaceStore = useTeamWorkspaceStore()
  const deploymentPickStore = useDeploymentPickStore()

  if (
    !projectsStore.available ||
    (!deploymentPickStore.isVisible &&
      !deploymentPickStore.awaitingProjectListing)
  ) {
    return
  }

  await deploymentPickStore.reloadForProjectSwitch()

  if (
    workspaceStore.activeWorkspaceId !== workspaceId ||
    currentProjectId() !== targetProjectId ||
    deploymentPickStore.state.phase !== 'ready'
  ) {
    return
  }

  const project = projectsStore.selectedProject
  if (!project || project.is_default) return

  const deployments = deploymentPickStore.deployments
  const deploymentIds = deployments.map((d) => d.deployment_id)

  if (
    isPreviousPickUsable(
      previousPick,
      project.shared_cloud_allowed,
      deploymentPickStore.pickedDeploymentId,
      deploymentIds
    )
  ) {
    return
  }

  const targets: (string | null)[] = [
    ...(project.shared_cloud_allowed ? [null] : []),
    ...deploymentIds
  ]

  if (targets.length === 0) {
    await showProjectDeploymentUnavailableDialog(projectLabel(project))
    return
  }

  if (targets.length === 1) {
    const refusal = await deploymentPickStore.pickTarget(targets[0])
    if (refusal !== null) {
      useToast().error(t('deploymentSwitcher.failedToSwitch'), {
        description: refusal,
        duration: 8000
      })
    }
    return
  }

  deploymentPickStore.markNeedsPickAfterSwitch()
  const choice = await showProjectDeploymentPickDialog({
    projectName: projectLabel(project),
    sharedCloudAllowed: project.shared_cloud_allowed,
    deployments
  })

  if (
    choice === undefined ||
    workspaceStore.activeWorkspaceId !== workspaceId ||
    currentProjectId() !== targetProjectId
  ) {
    return
  }

  const refusal = await deploymentPickStore.pickTarget(choice)
  if (refusal !== null) {
    useToast().error(t('deploymentSwitcher.failedToSwitch'), {
      description: refusal,
      duration: 8000
    })
  }
}
