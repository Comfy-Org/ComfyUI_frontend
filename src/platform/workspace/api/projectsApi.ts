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

function pathId(id: string): string {
  if (id === '' || id === '.' || id === '..') {
    throw new WorkspaceApiError('Invalid id for a projects request path')
  }
  return encodeURIComponent(id)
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
    const auth = await requestAuth()
    try {
      const response = await ingestApiClient.get<Project>(
        ingestApiUrl(`/projects/${pathId(projectId)}`),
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
    const auth = await requestAuth()
    try {
      const response = await ingestApiClient.patch<Project>(
        ingestApiUrl(`/projects/${pathId(projectId)}`),
        payload,
        auth
      )
      return response.data
    } catch (err) {
      handleAxiosError(err, 'update')
    }
  },
  async listMembers(projectId: string): Promise<ListProjectMembersResponse> {
    const auth = await requestAuth()
    try {
      const response = await ingestApiClient.get<ListProjectMembersResponse>(
        ingestApiUrl(`/projects/${pathId(projectId)}/members`),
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
    const auth = await requestAuth()
    try {
      const response =
        await ingestApiClient.get<ListProjectMemberCandidatesResponse>(
          ingestApiUrl(`/projects/${pathId(projectId)}/member-candidates`),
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
    const auth = await requestAuth()
    try {
      const response = await ingestApiClient.put<ProjectMember>(
        ingestApiUrl(
          `/projects/${pathId(projectId)}/members/${pathId(userId)}`
        ),
        payload,
        auth
      )
      return response.data
    } catch (err) {
      handleAxiosError(err, 'setMember')
    }
  },
  async removeMember(projectId: string, userId: UserId): Promise<void> {
    const auth = await requestAuth()
    try {
      await ingestApiClient.delete(
        ingestApiUrl(
          `/projects/${pathId(projectId)}/members/${pathId(userId)}`
        ),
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
    const auth = await requestAuth()
    try {
      const response = await ingestApiClient.put<Member>(
        ingestApiUrl(`/workspace/members/${pathId(userId)}/admin`),
        null,
        auth
      )
      return response.data
    } catch (err) {
      handleAxiosError(err, 'grantWorkspaceAdmin')
    }
  },
  async revokeWorkspaceAdmin(userId: UserId): Promise<Member> {
    const auth = await requestAuth()
    try {
      const response = await ingestApiClient.delete<Member>(
        ingestApiUrl(`/workspace/members/${pathId(userId)}/admin`),
        auth
      )
      return response.data
    } catch (err) {
      handleAxiosError(err, 'revokeWorkspaceAdmin')
    }
  }
}
