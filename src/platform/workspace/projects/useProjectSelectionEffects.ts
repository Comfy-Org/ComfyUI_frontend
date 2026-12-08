import { watch } from 'vue'

import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { currentProjectId } from '@/platform/remote/ingest/selectedProject'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'

/** Loads projects and reacts to project selection changes by reloading lists and reconnecting `/ws`. */
export function useProjectSelectionEffects(): void {
  const projectsStore = useProjectsStore()
  const workspaceStore = useTeamWorkspaceStore()
  const workflowStore = useWorkflowStore()
  const assetsStore = useAssetsStore()
  const queueStore = useQueueStore()

  watch(
    () => workspaceStore.activeWorkspaceId,
    (workspaceId) => {
      if (workspaceId) void projectsStore.load()
    },
    { immediate: true }
  )

  watch(
    [() => workspaceStore.activeWorkspaceId, () => currentProjectId()] as const,
    ([workspaceId, projectId], [previousWorkspaceId, previousProjectId]) => {
      if (workspaceId !== previousWorkspaceId) return
      if (projectId === previousProjectId) return
      void api.reconnectSocket()
      void workflowStore.syncWorkflows()
      void assetsStore.invalidateAll()
      void queueStore.update()
    }
  )
}
