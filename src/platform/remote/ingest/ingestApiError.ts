import type { BillingTelemetryFailure } from '@comfyorg/account-core/billing'
import type { ErrorResponse } from '@comfyorg/ingest-types'

export class WorkspaceApiError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly code?: string,
    public readonly failureCategory?: BillingTelemetryFailure['failure_category'],
    public readonly operation?: string,
    public readonly retryAfterSeconds?: number,
    public readonly details?: ErrorResponse['details'],
    public readonly response?: unknown,
  ) {
    super(message)
    this.name = 'WorkspaceApiError'
  }
}

export const NO_WORKSPACE_ACCESS = 'no_workspace_access'

export const MEMBERSHIP_MANAGED_BY_DIRECTORY = 'membership_managed_by_directory'

export class NoWorkspaceAccessError extends WorkspaceApiError {
  constructor(message: string, status?: number, operation?: string) {
    super(message, status, NO_WORKSPACE_ACCESS, undefined, operation)
    this.name = 'NoWorkspaceAccessError'
  }
}

const ACCOUNT_SCHEDULED_FOR_DELETION = 'Account has been scheduled for deletion'

/**
 * The server's deletion-pending refusal text, when `status` and `message` are
 * that 403. A transport that words its own error (a status line, a billing
 * code) keeps this text instead, so `isAccountScheduledForDeletion` still
 * recognizes the refusal and the caller keeps it out of Sentry.
 */
export function accountDeletionRefusalMessage(
  status: number | undefined,
  message: unknown,
): string | undefined {
  return status === 403 && message === ACCOUNT_SCHEDULED_FOR_DELETION
    ? ACCOUNT_SCHEDULED_FOR_DELETION
    : undefined
}

export function isAccountScheduledForDeletion(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  if (error.message !== ACCOUNT_SCHEDULED_FOR_DELETION) return false
  return !(error instanceof WorkspaceApiError) || error.status === 403
}
