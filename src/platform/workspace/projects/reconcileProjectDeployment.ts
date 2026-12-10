import { until } from '@vueuse/core'

import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import { isCloud } from '@/platform/distribution/types'
import { currentProjectId } from '@/platform/remote/ingest/selectedProject'
import { skipLeavePromptOnce } from '@/platform/workflow/management/leavePrompt'
import { fullDeploymentLabel } from '@/platform/workspace/composables/useDeploymentLabels'
import { confirmUnsavedWorkBeforeSwitch } from '@/platform/workspace/confirmUnsavedWorkBeforeSwitch'
import { projectLabel } from '@/platform/workspace/projects/projectLabel'
import { useProjectSwitchStore } from '@/platform/workspace/projects/projectSwitchStore'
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
  if (store.bootDeployment === undefined) return { kind: 'none' }
  if (store.bootDeployment !== null) {
    return { kind: 'deployment', id: store.bootDeployment.deployment_id }
  }
  return store.hadNoPickIn(previousProject)
    ? { kind: 'none' }
    : { kind: 'cloud' }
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

function targetLabelFor(deploymentId: string | null): string {
  if (deploymentId === null) return t('deploymentSwitcher.comfyCloud')
  const deployment = useDeploymentPickStore().deployments.find(
    (d) => d.deployment_id === deploymentId
  )
  return deployment
    ? fullDeploymentLabel(deployment)
    : t('deploymentSwitcher.comfyCloud')
}

async function pickTargetWithGuard(
  workspaceId: string,
  targetProjectId: string | undefined,
  deploymentId: string | null
): Promise<void> {
  const store = useDeploymentPickStore()
  if (!(await confirmUnsavedWorkBeforeSwitch(targetLabelFor(deploymentId)))) {
    store.markNeedsPickAfterSwitch()
    return
  }
  if (
    useTeamWorkspaceStore().activeWorkspaceId !== workspaceId ||
    currentProjectId() !== targetProjectId
  ) {
    return
  }
  const keepLeavePrompt = skipLeavePromptOnce()
  const refusal = await store.pickTarget(deploymentId)
  if (!store.isSwitching) keepLeavePrompt()
  if (refusal !== null) {
    useToast().error(t('deploymentSwitcher.failedToSwitch'), {
      description: refusal,
      duration: 8000
    })
  }
}

async function waitForTabSwap(): Promise<void> {
  const switchStore = useProjectSwitchStore()
  if (switchStore.isSwitching) {
    await until(() => !switchStore.isSwitching).toBe(true)
  }
}

async function resolveProjectTargets(
  workspaceId: string,
  targetProjectId: string | undefined,
  projectName: string,
  sharedCloudAllowed: boolean
): Promise<void> {
  const workspaceStore = useTeamWorkspaceStore()
  const deploymentPickStore = useDeploymentPickStore()
  const deployments = deploymentPickStore.deployments
  const targets: (string | null)[] = [
    ...(sharedCloudAllowed ? [null] : []),
    ...deployments.map((d) => d.deployment_id)
  ]

  if (targets.length === 0) {
    await showProjectDeploymentUnavailableDialog(projectName)
    return
  }

  if (targets.length === 1) {
    await pickTargetWithGuard(workspaceId, targetProjectId, targets[0])
    return
  }

  deploymentPickStore.markNeedsPickAfterSwitch()
  const choice = await showProjectDeploymentPickDialog({
    projectName,
    sharedCloudAllowed,
    deployments
  })

  if (
    choice === undefined ||
    workspaceStore.activeWorkspaceId !== workspaceId ||
    currentProjectId() !== targetProjectId
  ) {
    return
  }

  await pickTargetWithGuard(workspaceId, targetProjectId, choice)
}

function prepareTargetResolution(
  workspaceId: string,
  targetProjectId: string | undefined,
  previousPick: PreviousDeploymentPick
): { projectName: string; sharedCloudAllowed: boolean } | null {
  const projectsStore = useProjectsStore()
  const workspaceStore = useTeamWorkspaceStore()
  const deploymentPickStore = useDeploymentPickStore()
  if (
    workspaceStore.activeWorkspaceId !== workspaceId ||
    currentProjectId() !== targetProjectId ||
    deploymentPickStore.state.phase !== 'ready'
  ) {
    return null
  }

  const project = projectsStore.selectedProject
  if (!project || project.is_default) return null

  const deploymentIds = deploymentPickStore.deployments.map(
    (d) => d.deployment_id
  )
  if (
    isPreviousPickUsable(
      previousPick,
      project.shared_cloud_allowed,
      deploymentPickStore.pickedDeploymentId,
      deploymentIds
    )
  ) {
    return null
  }

  const targetCount =
    (project.shared_cloud_allowed ? 1 : 0) + deploymentIds.length
  if (targetCount >= 1) {
    deploymentPickStore.markNeedsPickAfterSwitch()
  }

  return {
    projectName: projectLabel(project),
    sharedCloudAllowed: project.shared_cloud_allowed
  }
}

export async function reconcileProjectDeploymentOnSwitch(
  workspaceId: string,
  targetProjectId: string | undefined,
  previousPick: PreviousDeploymentPick
): Promise<void> {
  const projectsStore = useProjectsStore()
  const workspaceStore = useTeamWorkspaceStore()
  const deploymentPickStore = useDeploymentPickStore()

  if (!isCloud || !projectsStore.available) return

  await deploymentPickStore.reloadForProjectSwitch()

  if (
    workspaceStore.activeWorkspaceId !== workspaceId ||
    currentProjectId() !== targetProjectId
  ) {
    return
  }

  if (deploymentPickStore.state.phase !== 'ready') {
    if (deploymentPickStore.awaitingProjectListing) {
      deploymentPickStore.onNextProjectListingReady(() => {
        const pending = prepareTargetResolution(
          workspaceId,
          targetProjectId,
          previousPick
        )
        if (!pending) return
        void waitForTabSwap().then(() => {
          if (
            workspaceStore.activeWorkspaceId !== workspaceId ||
            currentProjectId() !== targetProjectId
          ) {
            return
          }
          return resolveProjectTargets(
            workspaceId,
            targetProjectId,
            pending.projectName,
            pending.sharedCloudAllowed
          )
        })
      })
    }
    return
  }

  await waitForTabSwap()

  const pending = prepareTargetResolution(
    workspaceId,
    targetProjectId,
    previousPick
  )
  if (!pending) return

  await resolveProjectTargets(
    workspaceId,
    targetProjectId,
    pending.projectName,
    pending.sharedCloudAllowed
  )
}
