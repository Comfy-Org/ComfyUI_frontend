import type { AxiosInstance } from 'axios'
import axios from 'axios'
import { throwIfAborted } from '@comfyorg/api-client/abortSignal'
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
import { currentProjectId, selectionSignal } from './selectedProject'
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

export async function requestAuth() {
  const projectId = currentProjectId()
  const selection = projectId ? selectionSignal() : undefined
  const headers = projectId ? { 'X-Comfy-Project-ID': projectId } : {}
  if (webSessionRequests()) {
    const send = await webSessionSend()
    throwIfAborted(selection)
    if (send) return { adapter: createWebSessionAdapter(send), headers }
  }
  const authHeader = await requireIngestApiAuth().getWorkspaceAuthHeader()
  throwIfAborted(selection)
  return { headers: { ...authHeader, ...headers } }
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
