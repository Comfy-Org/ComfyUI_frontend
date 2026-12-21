import type { WorkspaceDeployment } from '@comfyorg/ingest-types'

const NOW = '2026-01-01T00:00:00Z'

type PendingBackendDeployment = WorkspaceDeployment & {
  project_id: string
}

export const pendingBackendMocks = {
  listDeploymentsByProjectId: async (
    projectId: string,
  ): Promise<PendingBackendDeployment[]> => {
    return [
      {
        can_start: false,
        created_at: NOW,
        deployment_id: 'dep-1',
        release_id: 'rel-1',
        status: 'ready',
        project_id: projectId,
      },
    ]
  },
}
