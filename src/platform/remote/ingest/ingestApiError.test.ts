import { describe, expect, it } from 'vitest'

import {
  WorkspaceApiError,
  isAccountScheduledForDeletion,
} from '@/platform/remote/ingest/ingestApiError'

describe('isAccountScheduledForDeletion', () => {
  it('matches the 403 the server sends for an account pending deletion', () => {
    expect(
      isAccountScheduledForDeletion(
        new WorkspaceApiError(
          'Account has been scheduled for deletion',
          403,
          'FORBIDDEN',
        ),
      ),
    ).toBe(true)
  })

  it('matches the same refusal when it arrives without a status', () => {
    expect(
      isAccountScheduledForDeletion(
        new Error('Account has been scheduled for deletion'),
      ),
    ).toBe(true)
  })

  it('does not match the same text with another status', () => {
    expect(
      isAccountScheduledForDeletion(
        new WorkspaceApiError('Account has been scheduled for deletion', 500),
      ),
    ).toBe(false)
  })

  it('does not match other forbidden errors', () => {
    expect(
      isAccountScheduledForDeletion(
        new WorkspaceApiError('Forbidden', 403, 'FORBIDDEN'),
      ),
    ).toBe(false)
    expect(
      isAccountScheduledForDeletion('Account has been scheduled for deletion'),
    ).toBe(false)
  })
})
