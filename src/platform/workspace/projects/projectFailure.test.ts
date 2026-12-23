import { describe, expect, it } from 'vitest'

import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'

import { projectFailureFrom } from './projectFailure'
import type { ProjectFailure } from './projectFailure'

function apiError(code: string | undefined, details?: Record<string, unknown>) {
  return new WorkspaceApiError(
    'refused',
    400,
    code,
    undefined,
    'create',
    undefined,
    details,
  )
}

describe('projectFailureFrom', () => {
  it.for<[string, ProjectFailure]>([
    ['projects_not_available', { kind: 'not_available' }],
    ['permission_denied', { kind: 'permission_denied' }],
    ['project_frozen', { kind: 'project_frozen' }],
    ['project_name_taken', { kind: 'name_taken' }],
    ['invalid_request', { kind: 'invalid_request' }],
    ['not_found', { kind: 'not_found' }],
  ])('maps $0 to its own state', ([code, expected]) => {
    expect(projectFailureFrom(apiError(code))).toEqual(expected)
  })

  it('carries the plan limit from a limit refusal', () => {
    expect(
      projectFailureFrom(apiError('project_limit_reached', { max_active: 3 })),
    ).toEqual({ kind: 'limit_reached', maxActive: 3 })
  })

  it.for([[undefined], [0], ['3']])(
    'leaves the limit out when the server sent %s',
    ([maxActive]) => {
      expect(
        projectFailureFrom(
          apiError('project_limit_reached', { max_active: maxActive }),
        ),
      ).toEqual({ kind: 'limit_reached', maxActive: undefined })
    },
  )

  it('names the people who are not in the workspace', () => {
    expect(
      projectFailureFrom(
        apiError('not_workspace_member', { user_ids: ['u1', 'u2', 7] }),
      ),
    ).toEqual({ kind: 'not_workspace_member', userIds: ['u1', 'u2'] })
  })

  it('tolerates a missing user id list', () => {
    expect(projectFailureFrom(apiError('not_workspace_member'))).toEqual({
      kind: 'not_workspace_member',
      userIds: [],
    })
  })

  it.for([
    ['an unlisted code', apiError('something_new')],
    ['no code', apiError(undefined)],
    ['a non-API error', new TypeError('offline')],
  ])('treats $0 as unknown and keeps the cause', ([, error]) => {
    expect(projectFailureFrom(error)).toEqual({
      kind: 'unknown',
      cause: error,
    })
  })
})
