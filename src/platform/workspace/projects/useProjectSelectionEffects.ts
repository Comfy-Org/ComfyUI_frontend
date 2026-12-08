import { watch } from 'vue'

import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { currentProjectId } from '@/platform/remote/ingest/selectedProject'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'

/** Reloads project-scoped lists and reconnects `/ws` when the selected project changes. */
export function useProjectSelectionEffects(): void {
  const workspaceStore = useTeamWorkspaceStore()
  const workflowStore = useWorkflowStore()
  const assetsStore = useAssetsStore()
  const queueStore = useQueueStore()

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
