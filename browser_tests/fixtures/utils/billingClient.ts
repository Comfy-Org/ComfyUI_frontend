import type { Request } from '@playwright/test'

const AXIOS_DEFAULT_ACCEPT = 'application/json, text/plain, */*'

export function billingClient(request: Request): 'legacy' | 'sdk' {
  return request.headers()['accept'] === AXIOS_DEFAULT_ACCEPT ? 'legacy' : 'sdk'
}
