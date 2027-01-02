import { describe, expect, it } from 'vitest'

import {
  WorkspaceApiError,
  accountDeletionRefusalMessage,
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

describe('accountDeletionRefusalMessage', () => {
  it('returns the server text for the deletion-pending 403', () => {
    expect(
      accountDeletionRefusalMessage(
        403,
        'Account has been scheduled for deletion',
      ),
    ).toBe('Account has been scheduled for deletion')
  })

  it.for([
    { status: 400, message: 'Account has been scheduled for deletion' },
    { status: 403, message: 'Forbidden' },
    { status: 403, message: undefined },
    { status: undefined, message: 'Account has been scheduled for deletion' },
  ])('returns nothing for $status $message', ({ status, message }) => {
    expect(accountDeletionRefusalMessage(status, message)).toBeUndefined()
  })
})
