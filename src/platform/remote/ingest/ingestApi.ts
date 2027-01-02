import {
  combineAbortSignals,
  throwIfAborted,
} from '@comfyorg/api-client/abortSignal'
import type { AuthHeader } from '@comfyorg/api-client/authTypes'
import {
  webSessionRequests,
  webSessionSend,
} from '@comfyorg/api-client/webSessionFetch'
import type { AxiosAdapter, AxiosInstance } from 'axios'
import axios from 'axios'

import {
  UNKNOWN_ERROR_CODE,
  errorResponseFromBody,
} from '@/platform/remote/comfyui/errors'

import { attachCapabilityRevisionInterceptor } from './capabilityRevision'
import {
  NO_WORKSPACE_ACCESS,
  NoWorkspaceAccessError,
  WorkspaceApiError,
} from './ingestApiError'
import { currentProjectScope, notifyProjectNotFound } from './selectedProject'
import type { ProjectScope } from './selectedProject'
import { createWebSessionAdapter } from './webSessionAdapter'
export interface IngestApiAuth {
  getWorkspaceAuthHeader(): Promise<AuthHeader>
  getFirebaseAuthHeader(): Promise<AuthHeader>
  attachRetryInterceptor(client: AxiosInstance): void
}

export const ingestApiClient = axios.create({
  headers: {
    'Content-Type': 'application/json',
  },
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
  { projectId, signal }: ProjectScope,
): AxiosAdapter {
  return (config) =>
    adapter({
      ...config,
      signal:
        config.signal instanceof AbortSignal
          ? combineAbortSignals([config.signal, signal])
          : signal,
    }).then(
      (response) => {
        if (response.status === 404) notifyProjectNotFound(projectId)
        return response
      },
      (error: unknown) => {
        if (axios.isAxiosError(error) && error.response?.status === 404) {
          notifyProjectNotFound(projectId)
        }
        return Promise.reject(error)
      },
    )
}

/** `inSelectedProject: false` acts in the default project and ignores selection changes. */
export async function requestAuth({
  inSelectedProject = true,
  dispatchSignal,
}: {
  inSelectedProject?: boolean
  dispatchSignal?: AbortSignal
} = {}) {
  const project = inSelectedProject ? currentProjectScope() : undefined
  const headers = project ? { 'X-Comfy-Project-ID': project.projectId } : {}
  if (webSessionRequests()) {
    const send = await webSessionSend(dispatchSignal)
    if (send) {
      const adapter = createWebSessionAdapter(send)
      return {
        adapter: project ? cancelOnProjectChange(adapter, project) : adapter,
        headers,
      }
    }
  }
  const authHeader = await requireIngestApiAuth().getWorkspaceAuthHeader()
  const config = { headers: { ...authHeader, ...headers } }
  if (!project && !dispatchSignal) return config
  const transport = axios.getAdapter(ingestApiClient.defaults.adapter)
  const send = project ? cancelOnProjectChange(transport, project) : transport
  if (!dispatchSignal) return { ...config, adapter: send }
  const adapter: AxiosAdapter = async (request) => {
    throwIfAborted(dispatchSignal)
    return send(request)
  }
  return { ...config, adapter }
}

function retryAfterSeconds(header: unknown): number | undefined {
  if (typeof header !== 'string') return undefined
  const value = header.trim()
  if (/^\d+$/.test(value)) return Number(value)
  const date = Date.parse(value)
  if (Number.isNaN(date)) return undefined
  return Math.max(0, Math.ceil((date - Date.now()) / 1000))
}

export function handleAxiosError(err: unknown, operation: string): never {
  if (axios.isAxiosError(err)) {
    const status = err.response?.status
    const { code, message, details } = errorResponseFromBody(
      err.response?.data,
      err.message,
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
      details,
      err.response?.data,
    )
  }
  throw err
}
