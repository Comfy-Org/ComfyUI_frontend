import type {
  ListProjectMemberCandidatesResponse,
  ListProjectMembersResponse,
  ListProjectsResponse,
  Member,
  Project,
  ProjectMember,
  ProjectPermissions,
  ProjectQuota,
  ProjectRole,
} from '@comfyorg/ingest-types'

import { projectRoles } from '@/platform/workspace/api/projectRoles'

const NOW = '2026-01-01T00:00:00Z'
const WORKSPACE_ID = 'workspace-1'

export { projectRoles }

const viewerPermissions = {
  project: 'read',
  'project.assets': 'read_own',
  'project.deployments': 'read',
  'project.members': 'read',
  'project.queue': 'read_own',
  'project.usage': 'read_own',
  'project.workflow': 'read',
} as const satisfies ProjectPermissions

const editorPermissions = {
  project: 'read',
  'project.assets': 'write_own',
  'project.deployments': 'write',
  'project.members': 'read',
  'project.queue': 'write_own',
  'project.usage': 'read_own',
  'project.workflow': 'write',
} as const satisfies ProjectPermissions

const runnerPermissions = {
  project: 'read',
  'project.assets': 'write_own',
  'project.members': 'read',
  'project.queue': 'write_own',
  'project.usage': 'read_own',
  'project.workflow': 'read',
} as const satisfies ProjectPermissions

const builderPermissions = {
  ...runnerPermissions,
  'project.workflow': 'write',
} as const satisfies ProjectPermissions

const adminPermissions = {
  project: 'write',
  'project.assets': 'write_all',
  'project.deployments': 'write',
  'project.members': 'write',
  'project.queue': 'write_all',
  'project.usage': 'read_all',
  'project.workflow': 'write',
} as const satisfies ProjectPermissions

function project(
  id: string,
  name: string,
  permissions: ProjectPermissions,
  extras: Partial<Project> = {},
): Project {
  const editable =
    extras.writable !== false &&
    !extras.is_default &&
    permissions.project === 'write'
  return {
    id,
    name,
    workspace_id: WORKSPACE_ID,
    is_default: false,
    shared_cloud_allowed: true,
    writable: true,
    can_publish: extras.is_default === true,
    can_cancel_runs: extras.my_role !== projectRoles.viewer,
    create_time: NOW,
    update_time: NOW,
    permissions,
    capabilities: {
      can_edit: editable,
      can_change_run_on:
        editable && permissions['project.deployments'] === 'write',
    },
    ...(extras.is_default ? {} : { member_count: 3 }),
    ...extras,
  }
}

function member(
  userId: string,
  name: string,
  role: ProjectRole,
): ProjectMember {
  return {
    user_id: userId,
    name,
    email: `${userId}@example.com`,
    role,
    create_time: NOW,
    capabilities: { can_change_role: true, can_remove: true },
  }
}

const quotaUnderLimit: ProjectQuota = {
  active: 1,
  max_active: 25,
  can_create: true,
}

const quotaAtLimit: ProjectQuota = {
  active: 25,
  max_active: 25,
  can_create: false,
  denied_reasons: { can_create: 'limit_reached' },
}

function defaultProject(extras: Partial<Project> = {}): Project {
  return project(
    'proj-default',
    'Default',
    {
      project: 'read',
      'project.assets': 'write_own',
      'project.deployments': 'write',
      'project.members': 'read',
      'project.queue': 'write_own',
      'project.usage': 'read_own',
      'project.workflow': 'write_own',
    },
    { is_default: true, ...extras },
  )
}

const projectAsViewer = project('proj-studio', 'Studio', viewerPermissions, {
  my_role: projectRoles.viewer,
})

const projectAsEditor = project('proj-studio', 'Studio', editorPermissions, {
  my_role: projectRoles.editor,
})

const projectAsRunner = project('proj-studio', 'Studio', runnerPermissions, {
  my_role: projectRoles.viewer,
  can_cancel_runs: false,
})

const projectAsBuilder = project('proj-studio', 'Studio', builderPermissions, {
  my_role: projectRoles.editor,
})

const projectAsProjectAdmin = project(
  'proj-studio',
  'Studio',
  adminPermissions,
  { my_role: projectRoles.admin },
)

const projectAsWorkspaceAdmin = project(
  'proj-studio',
  'Studio',
  adminPermissions,
)

export const projectAsOwner = project('proj-studio', 'Studio', adminPermissions)

const frozenAdminPermissions = {
  project: 'read',
  'project.assets': 'read_all',
  'project.deployments': 'read',
  'project.members': 'read',
  'project.queue': 'read_all',
  'project.usage': 'read_all',
  'project.workflow': 'read',
} as const satisfies ProjectPermissions

export const frozenProject = project(
  'proj-frozen',
  'Archived campaign',
  frozenAdminPermissions,
  { writable: false, my_role: projectRoles.admin },
)

export const projectMembers: ListProjectMembersResponse = {
  members: [
    member('user-runner', 'Rina Runner', projectRoles.viewer),
    member('user-builder', 'Bea Builder', projectRoles.editor),
    member('user-project-admin', 'Pat Admin', projectRoles.admin),
  ],
  workspace_access: [
    {
      user_id: 'user-owner',
      name: 'Olive Owner',
      email: 'user-owner@example.com',
      access: 'workspace_owner',
    },
    {
      user_id: 'user-workspace-admin',
      name: 'Wes Admin',
      email: 'user-workspace-admin@example.com',
      access: 'workspace_admin',
    },
  ],
}

export const projectMemberCandidates: ListProjectMemberCandidatesResponse = {
  candidates: [
    {
      user_id: 'user-member',
      name: 'Ada Member',
      email: 'ada@example.com',
      roles: [projectRoles.viewer, projectRoles.editor, projectRoles.admin],
    },
    {
      user_id: 'user-workspace-admin',
      name: 'Wes Admin',
      email: 'user-workspace-admin@example.com',
      roles: [projectRoles.viewer, projectRoles.editor, projectRoles.admin],
      workspace_access: 'workspace_admin',
    },
  ],
}

const quotaMemberCannotCreate: ProjectQuota = {
  ...quotaUnderLimit,
  can_create: false,
  denied_reasons: { can_create: 'permission_denied' },
}

function listFor(viewed: Project, quota: ProjectQuota): ListProjectsResponse {
  return {
    projects: [defaultProject(), viewed],
    projects_in_use: true,
    can_run_in_default_project: true,
    members_run_in_default_project: true,
    can_change_members_run_in_default_project: quota.can_create,
    quota,
  }
}

export const listProjectsByRole = {
  viewer: listFor(projectAsViewer, quotaMemberCannotCreate),
  editor: listFor(projectAsEditor, quotaMemberCannotCreate),
  runner: listFor(projectAsRunner, quotaMemberCannotCreate),
  builder: listFor(projectAsBuilder, quotaMemberCannotCreate),
  projectAdmin: listFor(projectAsProjectAdmin, quotaMemberCannotCreate),
  workspaceAdmin: listFor(projectAsWorkspaceAdmin, quotaUnderLimit),
  owner: listFor(projectAsOwner, quotaUnderLimit),
} as const

export const listProjectsAtLimit: ListProjectsResponse = {
  projects: [defaultProject(), projectAsOwner, frozenProject],
  projects_in_use: true,
  can_run_in_default_project: true,
  members_run_in_default_project: true,
  can_change_members_run_in_default_project: true,
  quota: quotaAtLimit,
}

export const workspaceMember: Member = {
  id: 'user-member',
  name: 'Ada Member',
  email: 'ada@example.com',
  role: 'member',
  is_original_owner: false,
  joined_at: NOW,
  workspace_admin: false,
}

export const workspaceAdminMember: Member = {
  ...workspaceMember,
  workspace_admin: true,
}
