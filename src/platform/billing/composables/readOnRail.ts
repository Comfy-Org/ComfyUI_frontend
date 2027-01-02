import type { BillingResult } from '@comfyorg/account-core/billing'
import type { BillingApiOperation } from '@comfyorg/billing-core'

import {
  accountDeletionRefusalMessage,
  WorkspaceApiError,
} from '@/platform/remote/ingest/ingestApiError'

/**
 * A read on the SDK rail, in the shape the legacy path throws in: the HTTP
 * status rides along when the failure came from a response, so a caller that
 * treats a 401 or 403 as a denial reads it the same on either rail.
 * `operation` names the legacy method the read replaces, so both rails share
 * one Sentry group per endpoint.
 * `SUPERSEDED` is not a failure: the scope moved on under the read, so there
 * is nothing to publish and nothing to report, the same outcome as a stale
 * legacy read.
 * A deletion-pending 403 keeps the server's text, as the legacy client does,
 * so callers read it as an ending session rather than a failure.
 */
export async function readOnRail<T>(
  read: () => Promise<BillingResult<T>>,
  operation: BillingApiOperation,
): Promise<T | undefined> {
  const result = await read()
  if (result.status === 'ok') return result.value
  if (result.code === 'SUPERSEDED') return undefined
  throw new WorkspaceApiError(
    accountDeletionRefusalMessage(result.httpStatus, result.serverMessage) ??
      result.code,
    result.httpStatus,
    result.code,
    undefined,
    operation,
  )
}
