import type { AxiosAdapter, AxiosInstance } from 'axios'
import axios from 'axios'
import { combineAbortSignals } from '@comfyorg/api-client/abortSignal'
import {
  webSessionRequests,
  webSessionSend
} from '@comfyorg/api-client/webSessionFetch'
import {
  UNKNOWN_ERROR_CODE,
  errorResponseFromBody
} from '@/platform/remote/comfyui/errors'
import type { AuthHeader } from '@comfyorg/api-client/authTypes'
import { createWebSessionAdapter } from './webSessionAdapter'
import { attachCapabilityRevisionInterceptor } from './capabilityRevision'
import { currentProjectScope } from './selectedProject'
import type { ProjectScope } from './selectedProject'
import {
  NO_WORKSPACE_ACCESS,
  NoWorkspaceAccessError,
  WorkspaceApiError
} from './ingestApiError'
export interface IngestApiAuth {
  getWorkspaceAuthHeader(): Promise<AuthHeader>
  getFirebaseAuthHeader(): Promise<AuthHeader>
  attachRetryInterceptor(client: AxiosInstance): void
}

export const ingestApiClient = axios.create({
  headers: {
    'Content-Type': 'application/json'
  }
})

attachCapabilityRevisionInterceptor(ingestApiClient)

let ingestApiAuth: IngestApiAuth | undefined

export function setIngestApiAuth(auth: IngestApiAuth): void {
  ingestApiAuth = auth
  auth.attachRetryInterceptor(ingestApiClient)
}

export function requireIngestApiAuth(): IngestApiAuth {
  if (!ingestApiAuth) {
    throw new WorkspaceApiError('Workspace API auth is not installed', 401)
  }
  return ingestApiAuth
}

function cancelOnProjectChange(
  adapter: AxiosAdapter,
  { signal }: ProjectScope
): AxiosAdapter {
  return (config) =>
    adapter({
      ...config,
      signal:
        config.signal instanceof AbortSignal
          ? combineAbortSignals([config.signal, signal])
          : signal
    })
}

/**
 * `inSelectedProject: false` sends the request in the default project and does
 * not cancel it when the selected project changes.
 */
export async function requestAuth({ inSelectedProject = true } = {}) {
  const project = inSelectedProject ? currentProjectScope() : undefined
  const headers = project ? { 'X-Comfy-Project-ID': project.projectId } : {}
  if (webSessionRequests()) {
    const send = await webSessionSend()
    if (send) {
      const adapter = createWebSessionAdapter(send)
      return {
        adapter: project ? cancelOnProjectChange(adapter, project) : adapter,
        headers
      }
    }
  }
  const authHeader = await requireIngestApiAuth().getWorkspaceAuthHeader()
  return {
    headers: { ...authHeader, ...headers },
    ...(project && {
      adapter: cancelOnProjectChange(
        axios.getAdapter(ingestApiClient.defaults.adapter),
        project
      )
    })
  }
}

function retryAfterSeconds(header: unknown): number | undefined {
  return typeof header === 'string' && /^\d+$/.test(header.trim())
    ? Number(header)
    : undefined
}

export function handleAxiosError(err: unknown, operation: string): never {
  if (axios.isAxiosError(err)) {
    const status = err.response?.status
    const { code, message, details } = errorResponseFromBody(
      err.response?.data,
      err.message
    )
    if (status === 403 && code === NO_WORKSPACE_ACCESS) {
      throw new NoWorkspaceAccessError(message, status, operation)
    }

    throw new WorkspaceApiError(
      message,
      status,
      code === UNKNOWN_ERROR_CODE ? undefined : code,
      undefined,
      operation,
      retryAfterSeconds(err.response?.headers['retry-after']),
      details
    )
  }
  throw err
}
