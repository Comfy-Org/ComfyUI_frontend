import type {
  ForkWorkflowRequest,
  WorkflowListResponse,
  WorkflowResponse
} from '@comfyorg/ingest-types'

import {
  handleAxiosError,
  ingestApiClient,
  requestAuth
} from '@/platform/remote/ingest/ingestApi'
import { ingestApiUrl } from '@/platform/remote/ingest/ingestApiUrl'

const PROJECT_HEADER = 'X-Comfy-Project-ID'

// Sidebar files live in the default project, so lookups never name a project.
async function defaultProjectAuth() {
  const auth = await requestAuth()
  const { [PROJECT_HEADER]: _selected, ...headers } = auth.headers
  return { ...auth, headers }
}

/**
 * The server row a saved sidebar file is mirrored into: the caller's own
 * workflow whose name is the file's path under `workflows/` without `.json`.
 */
export function mirrorNameOf(sidebarKey: string): string | undefined {
  if (!sidebarKey.endsWith('.json')) return undefined
  const name = sidebarKey.slice(0, -'.json'.length)
  return name === '' ? undefined : name
}

export const workflowCopyApi = {
  async findMirror(name: string): Promise<WorkflowResponse | undefined> {
    const auth = await defaultProjectAuth()
    try {
      const response = await ingestApiClient.get<WorkflowListResponse>(
        ingestApiUrl('/workflows'),
        { ...auth, params: { name, limit: 100 } }
      )
      const exact = response.data.data.filter((row) => row.name === name)
      return exact.length === 1 ? exact[0] : undefined
    } catch (err) {
      handleAxiosError(err, 'findMirror')
    }
  },
  async fork(
    source: WorkflowResponse,
    projectId: string
  ): Promise<WorkflowResponse> {
    const auth = await defaultProjectAuth()
    const body: ForkWorkflowRequest = { source_version: source.latest_version }
    try {
      const response = await ingestApiClient.post<WorkflowResponse>(
        ingestApiUrl(`/workflows/${encodeURIComponent(source.id)}/fork`),
        body,
        { ...auth, headers: { ...auth.headers, [PROJECT_HEADER]: projectId } }
      )
      return response.data
    } catch (err) {
      handleAxiosError(err, 'fork')
    }
  }
}
