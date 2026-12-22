import type {
  ErrorResponse,
  ListProjectsResponse,
  Project,
  WorkflowResponse,
  WorkflowVersionContentResponse,
} from '@comfyorg/ingest-types'
import { TEAM_WORKSPACE } from '@e2e/fixtures/data/cloudWorkspace'

const DEFAULT_PROJECT: Project = {
  id: 'project-default',
  workspace_id: TEAM_WORKSPACE.id,
  name: 'Default',
  is_default: true,
  writable: true,
  can_cancel_runs: true,
  shared_cloud_allowed: true,
  capabilities: { can_change_run_on: true, can_edit: true },
  permissions: {
    project: 'read',
    'project.assets': 'write_own',
    'project.deployments': 'write',
    'project.members': 'read',
    'project.queue': 'write_own',
    'project.usage': 'read_own',
    'project.workflow': 'write_own',
  },
  create_time: '2026-01-01T00:00:00Z',
  update_time: '2026-01-01T00:00:00Z',
}

export const PROJECTS_AVAILABLE: ListProjectsResponse = {
  projects: [DEFAULT_PROJECT],
  projects_in_use: false,
  quota: { active: 1, max_active: 5, can_create: true },
}

export const PROJECTS_NOT_AVAILABLE: ErrorResponse = {
  code: 'projects_not_available',
  message: 'Projects are not available for this workspace',
}

/** A named project the signed-in user can only view. */
export const VIEWER_PROJECT: Project = {
  id: 'proj-review',
  workspace_id: TEAM_WORKSPACE.id,
  name: 'Review',
  is_default: false,
  writable: false,
  can_cancel_runs: false,
  shared_cloud_allowed: true,
  capabilities: { can_change_run_on: false, can_edit: false },
  permissions: {
    project: 'read',
    'project.assets': 'read',
    'project.deployments': 'read',
    'project.members': 'read',
    'project.queue': 'read',
    'project.usage': 'read',
    'project.workflow': 'read',
  },
  create_time: '2026-01-01T00:00:00Z',
  update_time: '2026-01-01T00:00:00Z',
}

export const PROJECTS_WITH_VIEWER: ListProjectsResponse = {
  ...PROJECTS_AVAILABLE,
  projects: [DEFAULT_PROJECT, VIEWER_PROJECT],
  projects_in_use: true,
  quota: { active: 2, max_active: 25, can_create: true },
}

export const VIEWER_PROJECT_WORKFLOW_NAME = 'review-board'

export const VIEWER_PROJECT_WORKFLOW: WorkflowResponse = {
  id: 'wf-review-1',
  name: VIEWER_PROJECT_WORKFLOW_NAME,
  latest_version: 1,
  project_id: VIEWER_PROJECT.id,
  created_at: '2026-01-01T00:00:00Z',
  created_by: 'u-alice',
  delete_restorable: true,
  updated_at: '2026-01-02T00:00:00Z',
}

export const VIEWER_PROJECT_WORKFLOW_CONTENT: WorkflowVersionContentResponse = {
  id: 'ver-1',
  version: 1,
  created_at: '2026-01-02T00:00:00Z',
  created_by: 'u-alice',
  workflow_json: {
    id: '22222222-2222-4222-8222-222222222222',
    revision: 0,
    last_node_id: 0,
    last_link_id: 0,
    nodes: [],
    links: [],
    groups: [],
    config: {},
    extra: {},
    version: 0.4,
  },
}

export const VIEWER_WRITE_REFUSED: ErrorResponse = {
  code: 'permission_denied',
  message: 'Viewers cannot change workflows',
}
