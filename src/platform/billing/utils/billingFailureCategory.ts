import type { BillingTelemetryFailure } from '@comfyorg/account-core/billing'

import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { AuthStoreError } from '@/platform/auth/stores/authStore'

export class BillingFailureError extends Error {
  constructor(
    message: string,
    public readonly failure: BillingTelemetryFailure,
  ) {
    super(message)
    this.name = 'BillingFailureError'
  }
}

export class PaymentPopupBlockedError extends BillingFailureError {
  constructor(message: string) {
    super(message, {
      failure_category: 'redirect',
      error_code: 'payment_popup_blocked',
    })
    this.name = 'PaymentPopupBlockedError'
  }
}

export function describeBillingFailure(err: unknown): BillingTelemetryFailure {
  return err instanceof BillingFailureError
    ? err.failure
    : { failure_category: categorizeBillingApiError(err) }
}

function categoryForReachedBackendOrNot(
  status: number | undefined,
): BillingTelemetryFailure['failure_category'] {
  return status === undefined ? 'network' : 'api_rejected'
}

function isFetchConnectivityTypeError(err: unknown): boolean {
  return (
    err instanceof TypeError && /fetch|network|load failed/i.test(err.message)
  )
}

export function categorizeBillingApiError(
  err: unknown,
): BillingTelemetryFailure['failure_category'] {
  if (err instanceof BillingFailureError) return err.failure.failure_category
  if (err instanceof WorkspaceApiError) {
    if (err.failureCategory) return err.failureCategory
    return categoryForReachedBackendOrNot(err.status)
  }
  if (err instanceof AuthStoreError) {
    return categoryForReachedBackendOrNot(err.status)
  }
  if (isFetchConnectivityTypeError(err)) return 'network'
  return 'unknown'
}
