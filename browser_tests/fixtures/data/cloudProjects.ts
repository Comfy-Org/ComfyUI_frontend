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
  can_publish: true,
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
  can_run_in_default_project: true,
  members_run_in_default_project: true,
  can_change_members_run_in_default_project: false,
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
  can_publish: false,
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

/** A named project the signed-in user can edit workflows in. */
export const EDITABLE_PROJECT: Project = {
  ...DEFAULT_PROJECT,
  id: 'proj-studio',
  name: 'Studio',
  is_default: false,
  can_publish: false,
}

export const PROJECTS_WITH_EDITABLE: ListProjectsResponse = {
  ...PROJECTS_AVAILABLE,
  projects: [DEFAULT_PROJECT, EDITABLE_PROJECT],
  projects_in_use: true,
  quota: { active: 2, max_active: 25, can_create: true },
}

export const EDITABLE_PROJECT_WORKFLOW = {
  id: 'wf-studio-1',
  name: 'studio-campaign',
  latest_version: 2,
  project_id: EDITABLE_PROJECT.id,
  created_at: '2026-01-01T00:00:00Z',
  created_by: 'u-alice',
  delete_restorable: true,
  updated_at: '2026-01-02T00:00:00Z',
} satisfies WorkflowResponse

export const EDITABLE_PROJECT_WORKFLOW_NOTE = 'Saved note'

export const EDITABLE_PROJECT_WORKFLOW_CONTENT: WorkflowVersionContentResponse =
  {
    id: 'ver-2',
    version: 2,
    created_at: '2026-01-02T00:00:00Z',
    created_by: 'u-alice',
    workflow_json: {
      id: '33333333-3333-4333-8333-333333333333',
      revision: 0,
      last_node_id: 1,
      last_link_id: 0,
      nodes: [
        {
          id: 1,
          type: 'Note',
          pos: [300, 250],
          size: [320, 160],
          flags: {},
          order: 0,
          mode: 0,
          inputs: [],
          outputs: [],
          properties: {},
          widgets_values: [EDITABLE_PROJECT_WORKFLOW_NOTE],
        },
      ],
      links: [],
      groups: [],
      config: {},
      extra: {},
      version: 0.4,
    },
  }

export const WORKFLOW_VERSION_CONFLICT: ErrorResponse = {
  code: 'WORKFLOW_VERSION_CONFLICT',
  message: 'version conflict',
}
