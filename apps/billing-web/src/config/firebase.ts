import type {
  CloudTelemetryConfig,
  FirebaseIdentity,
} from '@comfyorg/account-core/firebase'
import {
  resolveCloudTelemetryConfig,
  resolveFirebaseIdentity,
} from '@comfyorg/account-core/firebase'

import { CLOUD_BASE_URL } from '@/config/env'

const APP_NAME = 'billing-web'
const CONFIG_FETCH_TIMEOUT_MS = 4000

export function resolveBillingWebIdentity(): Promise<
  FirebaseIdentity | undefined
> {
  return resolveFirebaseIdentity({
    cloudBaseUrl: CLOUD_BASE_URL,
    appName: APP_NAME,
    timeoutMs: CONFIG_FETCH_TIMEOUT_MS,
  })
}

export function resolveBillingWebTelemetryConfig(): Promise<CloudTelemetryConfig> {
  return resolveCloudTelemetryConfig({
    cloudBaseUrl: CLOUD_BASE_URL,
    timeoutMs: CONFIG_FETCH_TIMEOUT_MS,
  })
}
