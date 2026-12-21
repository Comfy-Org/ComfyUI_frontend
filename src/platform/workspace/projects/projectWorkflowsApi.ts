import type {
  CreateWorkflowRequest,
  CreateWorkflowVersionRequest,
  ForkWorkflowRequest,
  UpdateWorkflowRequest,
  WorkflowListResponse,
  WorkflowResponse,
  WorkflowVersionContentResponse,
  WorkflowVersionResponse,
} from '@comfyorg/ingest-types'
import axios from 'axios'

import {
  handleAxiosError,
  ingestApiClient,
  requestAuth,
} from '@/platform/remote/ingest/ingestApi'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { ingestApiUrl } from '@/platform/remote/ingest/ingestApiUrl'
import { projectChangedAbort } from '@/platform/remote/ingest/selectedProject'
import { trackProjectActionRefusedFromError } from '@/platform/workspace/projects/projectsTelemetry'

const PAGE_LIMIT = 100

const MUTATION_REFUSAL_SURFACE: Partial<
  Record<string, 'workflows' | 'workflow_copy'>
> = {
  createProjectWorkflow: 'workflows',
  renameProjectWorkflow: 'workflows',
  saveProjectWorkflowVersion: 'workflows',
  deleteProjectWorkflow: 'workflows',
  forkProjectWorkflow: 'workflow_copy',
}

function workflowPathId(id: string): string | undefined {
  if (id === '' || id === '.' || id === '..') return undefined
  return encodeURIComponent(id)
}

function invalidWorkflowId(): Promise<never> {
  return Promise.reject(
    new WorkspaceApiError('Invalid id for a workflow request path'),
  )
}

export function formatProjectWorkflowError(error: unknown): unknown {
  if (!(error instanceof WorkspaceApiError) || !error.code) return error
  const message = !error.message
    ? error.code
    : error.message.includes(error.code)
      ? error.message
      : `${error.message} (${error.code})`
  if (message === error.message) return error
  return new WorkspaceApiError(
    message,
    error.status,
    error.code,
    error.failureCategory,
    error.operation,
    error.retryAfterSeconds,
    error.details,
    error.response,
  )
}

function handleWorkflowError(err: unknown, operation: string): Promise<never> {
  if (axios.isCancel(err)) {
    return Promise.reject(
      err.message
        ? new DOMException(err.message, 'AbortError')
        : projectChangedAbort(),
    )
  }
  try {
    handleAxiosError(err, operation)
  } catch (handled) {
    const formatted = formatProjectWorkflowError(handled)
    const surface = MUTATION_REFUSAL_SURFACE[operation]
    if (surface) trackProjectActionRefusedFromError(formatted, surface)
    return Promise.reject(formatted)
  }
}

export const projectWorkflowsApi = {
  async list(): Promise<WorkflowResponse[]> {
    const auth = await requestAuth()
    const workflows: WorkflowResponse[] = []
    try {
      for (let offset = 0; ; offset += PAGE_LIMIT) {
        const response = await ingestApiClient.get<WorkflowListResponse>(
          ingestApiUrl('/workflows'),
          { ...auth, params: { limit: PAGE_LIMIT, offset } },
        )
        const { data, pagination } = response.data
        workflows.push(...data)
        if (!pagination.has_more || data.length === 0) break
      }
      return workflows
    } catch (err) {
      return handleWorkflowError(err, 'listProjectWorkflows')
    }
  },

  async create(payload: CreateWorkflowRequest): Promise<WorkflowResponse> {
    const auth = await requestAuth()
    try {
      const response = await ingestApiClient.post<WorkflowResponse>(
        ingestApiUrl('/workflows'),
        payload,
        auth,
      )
      return response.data
    } catch (err) {
      return handleWorkflowError(err, 'createProjectWorkflow')
    }
  },

  async get(workflowId: string): Promise<WorkflowResponse> {
    const idPath = workflowPathId(workflowId)
    if (idPath === undefined) return invalidWorkflowId()
    const auth = await requestAuth({ inSelectedProject: false })
    try {
      const response = await ingestApiClient.get<WorkflowResponse>(
        ingestApiUrl(`/workflows/${idPath}`),
        auth,
      )
      return response.data
    } catch (err) {
      return handleWorkflowError(err, 'getProjectWorkflow')
    }
  },

  async getContent(
    workflowId: string,
  ): Promise<WorkflowVersionContentResponse> {
    const idPath = workflowPathId(workflowId)
    if (idPath === undefined) return invalidWorkflowId()
    const auth = await requestAuth({ inSelectedProject: false })
    try {
      const response =
        await ingestApiClient.get<WorkflowVersionContentResponse>(
          ingestApiUrl(`/workflows/${idPath}/content`),
          auth,
        )
      return response.data
    } catch (err) {
      return handleWorkflowError(err, 'getProjectWorkflowContent')
    }
  },

  async rename(
    workflowId: string,
    payload: UpdateWorkflowRequest,
  ): Promise<WorkflowResponse> {
    const idPath = workflowPathId(workflowId)
    if (idPath === undefined) return invalidWorkflowId()
    const auth = await requestAuth({ inSelectedProject: false })
    try {
      const response = await ingestApiClient.patch<WorkflowResponse>(
        ingestApiUrl(`/workflows/${idPath}`),
        payload,
        auth,
      )
      return response.data
    } catch (err) {
      return handleWorkflowError(err, 'renameProjectWorkflow')
    }
  },

  async saveVersion(
    workflowId: string,
    payload: CreateWorkflowVersionRequest,
  ): Promise<WorkflowVersionResponse> {
    const idPath = workflowPathId(workflowId)
    if (idPath === undefined) return invalidWorkflowId()
    const auth = await requestAuth({ inSelectedProject: false })
    try {
      const response = await ingestApiClient.post<WorkflowVersionResponse>(
        ingestApiUrl(`/workflows/${idPath}/versions`),
        payload,
        auth,
      )
      return response.data
    } catch (err) {
      return handleWorkflowError(err, 'saveProjectWorkflowVersion')
    }
  },

  async remove(workflowId: string): Promise<void> {
    const idPath = workflowPathId(workflowId)
    if (idPath === undefined) return invalidWorkflowId()
    const auth = await requestAuth({ inSelectedProject: false })
    try {
      await ingestApiClient.delete(ingestApiUrl(`/workflows/${idPath}`), auth)
    } catch (err) {
      return handleWorkflowError(err, 'deleteProjectWorkflow')
    }
  },

  async fork(
    workflowId: string,
    payload: ForkWorkflowRequest,
    projectId: string,
  ): Promise<WorkflowResponse> {
    const idPath = workflowPathId(workflowId)
    if (idPath === undefined) return invalidWorkflowId()
    const auth = await requestAuth({ inSelectedProject: false })
    try {
      const response = await ingestApiClient.post<WorkflowResponse>(
        ingestApiUrl(`/workflows/${idPath}/fork`),
        payload,
        {
          ...auth,
          headers: { ...auth.headers, 'X-Comfy-Project-ID': projectId },
        },
      )
      return response.data
    } catch (err) {
      return handleWorkflowError(err, 'forkProjectWorkflow')
    }
  },
}
