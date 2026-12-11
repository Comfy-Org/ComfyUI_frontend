import { currentProjectId } from '@/platform/remote/ingest/selectedProject'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

/** Queue and history snapshots are authoritative only within their request scope. */
export function currentQueueScope(): string {
  const workspace = useTeamWorkspaceStore()
  return JSON.stringify([
    workspace.identityGeneration,
    workspace.activeWorkspaceId,
    currentProjectId()
  ])
}
