import type {
  ErrorResponse,
  ListProjectsResponse,
  Project,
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
