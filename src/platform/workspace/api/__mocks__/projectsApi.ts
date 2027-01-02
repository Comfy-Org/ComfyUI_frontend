import { cloneDeep } from 'es-toolkit'
import { vi } from 'vitest'

import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import {
  listProjectsAtLimit,
  listProjectsByRole,
  projectMemberCandidates,
  projectAsOwner,
  projectMembers,
  workspaceAdminMember,
  workspaceMember,
} from '@/platform/workspace/api/__fixtures__/projects'
import type { projectsApi as realProjectsApi } from '@/platform/workspace/api/projectsApi'

function projectNotFound() {
  return new WorkspaceApiError('Not Found', 404, 'not_found', undefined, 'get')
}

export const projectsApi = vi.mockObject<typeof realProjectsApi>(
  {
    list: async () => cloneDeep(listProjectsByRole.owner),
    get: (id) => {
      const found = listProjectsAtLimit.projects.find(
        (project) => project.id === id,
      )
      if (!found) return Promise.reject(projectNotFound())
      return Promise.resolve(cloneDeep(found))
    },
    create: async ({ name }) =>
      cloneDeep({ ...projectAsOwner, id: 'proj-created', name }),
    update: async (id, payload) =>
      cloneDeep({ ...projectAsOwner, id, ...payload }),
    listMembers: async () => cloneDeep(projectMembers),
    listMemberCandidates: async () => cloneDeep(projectMemberCandidates),
    listAccessEvents: async () => ({
      events: [],
      pagination: { has_more: false },
    }),
    setMember: async (_projectId, userId, { role }) => ({
      user_id: userId,
      name: 'Member',
      email: 'member@example.com',
      role,
      create_time: '2026-01-01T00:00:00Z',
    }),
    removeMember: async () => {},
    grantWorkspaceAdmin: async () => cloneDeep(workspaceAdminMember),
    revokeWorkspaceAdmin: async () => cloneDeep(workspaceMember),
  },
  { spy: true },
)
