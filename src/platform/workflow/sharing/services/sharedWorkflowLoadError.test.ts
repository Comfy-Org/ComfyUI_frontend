import { reportError } from '@comfyorg/telemetry/reportError'
import { describe, expect, it, vi } from 'vitest'

import {
  SharedWorkflowLoadError,
  reportSharedWorkflowLoadFailure,
} from '@/platform/workflow/sharing/services/sharedWorkflowLoadError'

vi.mock(import('@comfyorg/telemetry/reportError'))

describe(reportSharedWorkflowLoadFailure, () => {
  it.for([
    {
      case: 'a request the browser never completed',
      error: new SharedWorkflowLoadError(
        null,
        'Failed to load shared workflow: network error',
      ),
    },
    {
      case: 'a share that no longer exists',
      error: new SharedWorkflowLoadError(404),
    },
  ])('keeps $case out of Sentry as a RUM warning', ({ error }) => {
    reportSharedWorkflowLoadFailure(
      error,
      'error_loading_shared_workflow',
      'abc123',
    )

    expect(reportError).toHaveBeenCalledExactlyOnceWith(error, {
      surface: 'platform',
      errorType: 'error_loading_shared_workflow',
      context: { shareId: 'abc123' },
      level: 'warning',
      sentryMode: 'never',
    })
  })

  it.for([
    { case: 'a server failure', error: new SharedWorkflowLoadError(500) },
    { case: 'a forbidden share', error: new SharedWorkflowLoadError(403) },
    {
      case: 'an invalid response',
      error: new Error('Failed to load shared workflow: invalid response'),
    },
  ])('reports $case as a Sentry error', ({ error }) => {
    reportSharedWorkflowLoadFailure(
      error,
      'error_loading_shared_workflow',
      'abc123',
    )

    expect(reportError).toHaveBeenCalledExactlyOnceWith(error, {
      surface: 'platform',
      errorType: 'error_loading_shared_workflow',
      context: { shareId: 'abc123' },
    })
  })
})
