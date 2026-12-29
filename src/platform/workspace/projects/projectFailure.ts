import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'

export type ProjectFailure =
  | { kind: 'limit_reached'; maxActive?: number }
  | { kind: 'not_available' }
  | { kind: 'permission_denied' }
  | { kind: 'project_frozen' }
  | { kind: 'name_taken' }
  | { kind: 'invalid_request' }
  | { kind: 'not_workspace_member'; userIds: string[] }
  | { kind: 'not_found' }
  | { kind: 'unknown'; cause: unknown }

function userIdsFrom(error: WorkspaceApiError): string[] {
  const userIds = error.details?.user_ids
  return Array.isArray(userIds)
    ? userIds.filter((id): id is string => typeof id === 'string')
    : []
}

function maxActiveFrom(error: WorkspaceApiError): number | undefined {
  const maxActive = error.details?.max_active
  return typeof maxActive === 'number' && maxActive > 0 ? maxActive : undefined
}

export function projectFailureFrom(error: unknown): ProjectFailure {
  if (!(error instanceof WorkspaceApiError)) {
    return { kind: 'unknown', cause: error }
  }
  switch (error.code) {
    case 'project_limit_reached':
      return { kind: 'limit_reached', maxActive: maxActiveFrom(error) }
    case 'projects_not_available':
      return { kind: 'not_available' }
    case 'permission_denied':
      return { kind: 'permission_denied' }
    case 'project_frozen':
      return { kind: 'project_frozen' }
    case 'project_name_taken':
      return { kind: 'name_taken' }
    case 'invalid_request':
      return { kind: 'invalid_request' }
    case 'not_workspace_member':
      return { kind: 'not_workspace_member', userIds: userIdsFrom(error) }
    case 'not_found':
      return { kind: 'not_found' }
    default:
      return { kind: 'unknown', cause: error }
  }
}
