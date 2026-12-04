import type { UserId } from '@comfyorg/api-client/authTypes'
import type {
  CreateProjectRequest,
  ListAccessEventsResponse,
  ListProjectMemberCandidatesResponse,
  ListProjectMembersResponse,
  ListProjectsResponse,
  Member,
  Project,
  ProjectMember,
  SetProjectMemberRequest,
  UpdateProjectRequest
} from '@comfyorg/ingest-types'

import {
  handleAxiosError,
  ingestApiClient,
  requestAuth
} from '@/platform/remote/ingest/ingestApi'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { ingestApiUrl } from '@/platform/remote/ingest/ingestApiUrl'

// Returns undefined for an id that would change the request path; callers
// reject with invalidPathId() before any auth call.
function pathId(id: string): string | undefined {
  if (id === '' || id === '.' || id === '..') return undefined
  return encodeURIComponent(id)
}

function invalidPathId(): Promise<never> {
  return Promise.reject(
    new WorkspaceApiError('Invalid id for a projects request path')
  )
}

export const projectsApi = {
  async list(): Promise<ListProjectsResponse> {
    const auth = await requestAuth()
    try {
      const response = await ingestApiClient.get<ListProjectsResponse>(
        ingestApiUrl('/projects'),
        auth
      )
      return response.data
    } catch (err) {
      handleAxiosError(err, 'list')
    }
  },
  async get(projectId: string): Promise<Project> {
    const projectIdPath = pathId(projectId)
    if (projectIdPath === undefined) return invalidPathId()
    const auth = await requestAuth()
    try {
      const response = await ingestApiClient.get<Project>(
        ingestApiUrl(`/projects/${projectIdPath}`),
        auth
      )
      return response.data
    } catch (err) {
      handleAxiosError(err, 'get')
    }
  },
  async create(payload: CreateProjectRequest): Promise<Project> {
    const auth = await requestAuth()
    try {
      const response = await ingestApiClient.post<Project>(
        ingestApiUrl('/projects'),
        payload,
        auth
      )
      return response.data
    } catch (err) {
      handleAxiosError(err, 'create')
    }
  },
  async update(
    projectId: string,
    payload: UpdateProjectRequest
  ): Promise<Project> {
    const projectIdPath = pathId(projectId)
    if (projectIdPath === undefined) return invalidPathId()
    const auth = await requestAuth()
    try {
      const response = await ingestApiClient.patch<Project>(
        ingestApiUrl(`/projects/${projectIdPath}`),
        payload,
        auth
      )
      return response.data
    } catch (err) {
      handleAxiosError(err, 'update')
    }
  },
  async listMembers(projectId: string): Promise<ListProjectMembersResponse> {
    const projectIdPath = pathId(projectId)
    if (projectIdPath === undefined) return invalidPathId()
    const auth = await requestAuth()
    try {
      const response = await ingestApiClient.get<ListProjectMembersResponse>(
        ingestApiUrl(`/projects/${projectIdPath}/members`),
        auth
      )
      return response.data
    } catch (err) {
      handleAxiosError(err, 'listMembers')
    }
  },
  async listMemberCandidates(
    projectId: string
  ): Promise<ListProjectMemberCandidatesResponse> {
    const projectIdPath = pathId(projectId)
    if (projectIdPath === undefined) return invalidPathId()
    const auth = await requestAuth()
    try {
      const response =
        await ingestApiClient.get<ListProjectMemberCandidatesResponse>(
          ingestApiUrl(`/projects/${projectIdPath}/member-candidates`),
          auth
        )
      return response.data
    } catch (err) {
      handleAxiosError(err, 'listMemberCandidates')
    }
  },
  async setMember(
    projectId: string,
    userId: UserId,
    payload: SetProjectMemberRequest
  ): Promise<ProjectMember> {
    const projectIdPath = pathId(projectId)
    if (projectIdPath === undefined) return invalidPathId()
    const userIdPath = pathId(userId)
    if (userIdPath === undefined) return invalidPathId()
    const auth = await requestAuth()
    try {
      const response = await ingestApiClient.put<ProjectMember>(
        ingestApiUrl(`/projects/${projectIdPath}/members/${userIdPath}`),
        payload,
        auth
      )
      return response.data
    } catch (err) {
      handleAxiosError(err, 'setMember')
    }
  },
  async removeMember(projectId: string, userId: UserId): Promise<void> {
    const projectIdPath = pathId(projectId)
    if (projectIdPath === undefined) return invalidPathId()
    const userIdPath = pathId(userId)
    if (userIdPath === undefined) return invalidPathId()
    const auth = await requestAuth()
    try {
      await ingestApiClient.delete(
        ingestApiUrl(`/projects/${projectIdPath}/members/${userIdPath}`),
        auth
      )
    } catch (err) {
      handleAxiosError(err, 'removeMember')
    }
  },
  async listAccessEvents(
    params: { project_id?: string; after?: string; limit?: number } = {}
  ): Promise<ListAccessEventsResponse> {
    const auth = await requestAuth()
    try {
      const response = await ingestApiClient.get<ListAccessEventsResponse>(
        ingestApiUrl('/workspace/access-events'),
        { ...auth, params }
      )
      return response.data
    } catch (err) {
      handleAxiosError(err, 'listAccessEvents')
    }
  },
  async grantWorkspaceAdmin(userId: UserId): Promise<Member> {
    const userIdPath = pathId(userId)
    if (userIdPath === undefined) return invalidPathId()
    const auth = await requestAuth()
    try {
      const response = await ingestApiClient.put<Member>(
        ingestApiUrl(`/workspace/members/${userIdPath}/admin`),
        null,
        auth
      )
      return response.data
    } catch (err) {
      handleAxiosError(err, 'grantWorkspaceAdmin')
    }
  },
  async revokeWorkspaceAdmin(userId: UserId): Promise<Member> {
    const userIdPath = pathId(userId)
    if (userIdPath === undefined) return invalidPathId()
    const auth = await requestAuth()
    try {
      const response = await ingestApiClient.delete<Member>(
        ingestApiUrl(`/workspace/members/${userIdPath}/admin`),
        auth
      )
      return response.data
    } catch (err) {
      handleAxiosError(err, 'revokeWorkspaceAdmin')
    }
  }
}
