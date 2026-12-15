import { getActivePinia } from 'pinia'

import type { ReloadProjectSelection } from '@/platform/workspace/deploymentSwitchProject'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

/** Returns the active non-default project to restore across a deployment-switch reload, or null. */
export function currentReloadProjectSelection(): ReloadProjectSelection | null {
  if (!getActivePinia()) return null
  const projectsStore = useProjectsStore()
  if (!projectsStore.available) return null
  const workspaceId = useTeamWorkspaceStore().activeWorkspaceId
  const project = projectsStore.selectedProject
  if (!workspaceId || !project || project.is_default) return null
  return { workspaceId, projectId: project.id }
}
