import { describe, expect, it } from 'vitest'

import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'

import { transientReadReporting } from './transientReadReporting'

describe('transientReadReporting', () => {
  it.for([
    {
      name: 'a dropped request',
      error: new WorkspaceApiError('Failed to fetch'),
    },
    {
      name: 'an SDK-rail REQUEST_FAILED with no response',
      error: new WorkspaceApiError(
        'REQUEST_FAILED',
        undefined,
        'REQUEST_FAILED',
      ),
    },
    {
      name: 'a bare timeout',
      error: new DOMException('signal timed out', 'TimeoutError'),
    },
    {
      name: 'a bare abort',
      error: new DOMException('The operation was aborted.', 'AbortError'),
    },
    {
      name: 'a lapsed session',
      error: new WorkspaceApiError('invalid session cookie', 401),
    },
  ])('keeps $name out of Sentry', ({ error }) => {
    expect(transientReadReporting(error)).toEqual({ sentryMode: 'never' })
  })

  it.for([
    {
      name: 'a gateway error',
      error: new WorkspaceApiError('REQUEST_FAILED', 502, 'REQUEST_FAILED'),
    },
    { name: 'a 403', error: new WorkspaceApiError('Forbidden', 403) },
    {
      name: 'a malformed response',
      error: new WorkspaceApiError(
        'MALFORMED_RESPONSE',
        undefined,
        'MALFORMED_RESPONSE',
      ),
    },
    {
      name: 'another DOMException',
      error: new DOMException('quota', 'QuotaExceededError'),
    },
    { name: 'a plain error', error: new Error('boom') },
  ])('leaves $name on the default reporting', ({ error }) => {
    expect(transientReadReporting(error)).toEqual({})
  })
})
