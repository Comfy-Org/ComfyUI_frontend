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

// Sidebar files live in the default project, and a copy must not be dropped
// if the selected project changes while it is in flight.
const defaultProjectAuth = () => requestAuth({ inSelectedProject: false })

const PAGE = 100

/**
 * The server row a saved sidebar file is mirrored into: the caller's own
 * workflow whose name is the file's path under `workflows/` without `.json`.
 */
export function mirrorNameOf(sidebarKey: string): string | undefined {
  if (!sidebarKey.endsWith('.json')) return undefined
  const name = sidebarKey.slice(0, -'.json'.length)
  const base = name.slice(name.lastIndexOf('/') + 1)
  return base === '' || base === '.' || base === '..' ? undefined : name
}

export const workflowCopyApi = {
  async findMirror(name: string): Promise<WorkflowResponse | undefined> {
    const auth = await defaultProjectAuth()
    const exact: WorkflowResponse[] = []
    try {
      // `name` is a substring filter, so page until the list ends.
      for (let offset = 0; ; offset += PAGE) {
        const response = await ingestApiClient.get<WorkflowListResponse>(
          ingestApiUrl('/workflows'),
          { ...auth, params: { name, limit: PAGE, offset } }
        )
        const { data, pagination } = response.data
        exact.push(
          ...data.filter((row) => row.name === name && !row.project_id)
        )
        if (!pagination.has_more || data.length === 0) break
      }
    } catch (err) {
      handleAxiosError(err, 'findMirror')
    }
    return exact.length === 1 ? exact[0] : undefined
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
        {
          ...auth,
          headers: { ...auth.headers, 'X-Comfy-Project-ID': projectId }
        }
      )
      return response.data
    } catch (err) {
      handleAxiosError(err, 'fork')
    }
  }
}
