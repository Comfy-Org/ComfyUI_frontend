import type { BillingErrorCode, BillingHttpResponse } from './billingContracts'

export function codeForHttpStatus(
  response: Pick<
    BillingHttpResponse,
    'httpStatus' | 'authenticationRetrySkipped' | 'authenticationNotRenewable'
  >,
): BillingErrorCode {
  const status = response.httpStatus
  if (status === 401 && response.authenticationRetrySkipped) {
    return 'REQUEST_FAILED'
  }
  if (status === 401 && response.authenticationNotRenewable) {
    return 'NOT_AUTHENTICATED'
  }
  if (status === 401 || status === 403) return 'ACCESS_DENIED'
  if (status === 404) return 'NOT_FOUND'
  if (status === 409) return 'CONFLICT'
  return 'REQUEST_FAILED'
}
