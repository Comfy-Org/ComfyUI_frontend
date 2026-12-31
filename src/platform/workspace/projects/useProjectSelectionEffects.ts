import { watch } from 'vue'

import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { currentProjectId } from '@/platform/remote/ingest/selectedProject'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import {
  reconcileProjectDeploymentOnSwitch,
  snapshotDeploymentPick,
} from '@/platform/workspace/projects/reconcileProjectDeployment'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'
import { useExecutionStore } from '@/stores/executionStore'

/** Loads projects and reacts to project selection changes by reloading lists and reconnecting `/ws`. */
export function useProjectSelectionEffects(): void {
  const projectsStore = useProjectsStore()
  const workspaceStore = useTeamWorkspaceStore()

  watch(
    () => workspaceStore.activeWorkspaceId,
    (workspaceId) => {
      if (workspaceId) void projectsStore.load()
    },
    { immediate: true },
  )

  watch(
    [() => workspaceStore.activeWorkspaceId, () => currentProjectId()] as const,
    ([workspaceId, projectId], [previousWorkspaceId, previousProjectId]) => {
      if (!workspaceId || workspaceId !== previousWorkspaceId) return
      if (projectId === previousProjectId) return
      useExecutionStore().forgetAllJobs()
      void api.reconnectSocket()
      void useWorkflowStore().syncWorkflows()
      void useAssetsStore().invalidateAll()
      void useQueueStore().update()
      if (projectsStore.consumeRestoredProject(projectId)) {
        api.discardPrefetchedNodeDefs()
        return
      }
      void reconcileProjectDeploymentOnSwitch(
        workspaceId,
        projectId,
        snapshotDeploymentPick(),
      )
    },
  )
}
