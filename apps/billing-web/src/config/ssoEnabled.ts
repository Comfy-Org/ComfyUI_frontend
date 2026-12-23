import { resolveSsoEnabled } from '@comfyorg/account-core/firebase'

import { CLOUD_BASE_URL } from '@/config/env'

const CONFIG_FETCH_TIMEOUT_MS = 4000

export function readBillingWebSsoEnabled(): Promise<boolean> {
  return resolveSsoEnabled({
    cloudBaseUrl: CLOUD_BASE_URL,
    timeoutMs: CONFIG_FETCH_TIMEOUT_MS,
  })
}
