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
