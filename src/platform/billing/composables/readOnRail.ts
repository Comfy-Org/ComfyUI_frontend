import type { BillingResult } from '@comfyorg/account-core/billing'

import type { BillingApiOperation } from '@comfyorg/billing-core'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'

export async function readOnRail<T>(
  read: () => Promise<BillingResult<T>>,
  operation: BillingApiOperation,
): Promise<T | undefined> {
  const result = await read()
  if (result.status === 'ok') return result.value
  if (result.code === 'SUPERSEDED') return undefined
  throw new WorkspaceApiError(
    result.code,
    result.httpStatus,
    result.code,
    undefined,
    operation,
  )
}
