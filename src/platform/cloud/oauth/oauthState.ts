import type { LocationQuery } from 'vue-router'

import { safeSessionStorage } from '@/base/storage/safeStorage'

const OAUTH_REQUEST_ID_STORAGE_KEY = 'Comfy.OAuthRequestId'
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function readQueryString(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

export function isOAuthRequestId(value: string): boolean {
  return UUID_PATTERN.test(value)
}

export function captureOAuthRequestId(query: LocationQuery): string | null {
  const raw: unknown = query.oauth_request_id
  const value = readQueryString(raw)
  if (!value) {
    if (raw !== undefined) {
      safeSessionStorage.removeItem(OAUTH_REQUEST_ID_STORAGE_KEY)
    }
    return null
  }
  if (!isOAuthRequestId(value)) {
    safeSessionStorage.removeItem(OAUTH_REQUEST_ID_STORAGE_KEY)
    return null
  }

  safeSessionStorage.setItem(OAUTH_REQUEST_ID_STORAGE_KEY, value)
  return value
}

export function getOAuthRequestId(): string | null {
  const value = safeSessionStorage.getItem(OAUTH_REQUEST_ID_STORAGE_KEY)
  return value && isOAuthRequestId(value) ? value : null
}

export function clearOAuthRequestId(): void {
  safeSessionStorage.removeItem(OAUTH_REQUEST_ID_STORAGE_KEY)
}
