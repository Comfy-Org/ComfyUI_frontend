import {
  DEPLOYMENT_LISTING_BACKSTOP_MS,
  DEPLOYMENT_LISTING_NO_HINT_WAIT_MS,
} from '@/platform/workspace/api/deploymentListingTimeouts'
import type { DeploymentHint } from '@/platform/workspace/deploymentHint'
import {
  hasDeploymentLink,
  readDeploymentHint,
} from '@/platform/workspace/deploymentHint'
import {
  peekDeploymentSwitchProject,
  takeDeploymentSwitchProject,
} from '@/platform/workspace/deploymentSwitchProject'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

function bootHint(): DeploymentHint {
  if (hasDeploymentLink()) return 'deployment'
  const workspaceId = useTeamWorkspaceStore().workspaceId
  const pending = peekDeploymentSwitchProject()
  if (pending) {
    if (pending.workspaceId !== workspaceId) return 'unknown'
    return readDeploymentHint(workspaceId, pending.projectId) === 'deployment'
      ? 'deployment'
      : 'unknown'
  }
  const projectsStore = useProjectsStore()
  const project = projectsStore.available
    ? projectsStore.selectedProject
    : undefined
  const projectId = project && !project.is_default ? project.id : undefined
  return readDeploymentHint(workspaceId, projectId)
}

/** Whether this page may boot on a deployment: the boot listing's answer, else false only for a confirmed Comfy Cloud hint. */
export function couldBootOnDeployment(): boolean {
  const { bootDeployment } = useDeploymentPickStore()
  if (bootDeployment !== undefined) return bootDeployment !== null
  return bootHint() !== 'cloud'
}

function listingWaitMs(hint: DeploymentHint): number {
  if (hint === 'deployment') return DEPLOYMENT_LISTING_BACKSTOP_MS
  if (hint === 'unconfirmed') return 0
  return DEPLOYMENT_LISTING_NO_HINT_WAIT_MS
}

/** Waits at most `ms` for the page's first deployments listing to settle. */
export function waitForDeploymentListing(
  ms = DEPLOYMENT_LISTING_BACKSTOP_MS,
): Promise<void> {
  let timeout: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    useDeploymentPickStore().loadOnce(),
    new Promise<void>((resolve) => {
      timeout = setTimeout(resolve, ms)
    }),
  ]).finally(() => clearTimeout(timeout))
}

/** Waits for the boot listing to say where this page runs; `onLateDeployment` runs if a late listing names a deployment. */
export async function waitForDeploymentPick(
  onLateDeployment: () => void = () => {},
): Promise<boolean> {
  const store = useDeploymentPickStore()
  const hint = bootHint()
  if (!couldBootOnDeployment()) {
    store.bootOnComfyCloud()
    return true
  }
  const listing = store.loadOnce()
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    const confirmed = await Promise.race([
      listing.then(() => store.bootDeployment !== undefined),
      new Promise<false>((resolve) => {
        timeout = setTimeout(() => resolve(false), listingWaitMs(hint))
      }),
    ])
    if (confirmed) return true
    takeDeploymentSwitchProject()
    store.bootOnComfyCloud()
    if (hint === 'deployment') return false
    void listing.then(() => {
      if (store.pickedDeployment !== null) onLateDeployment()
    })
    return true
  } finally {
    clearTimeout(timeout)
  }
}
