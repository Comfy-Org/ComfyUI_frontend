import { firebaseIdentity } from '@/platform/auth/firebaseIdentity'
import { webSessionUser } from '@/platform/auth/session/webSessionUser'
import { isCloud } from '@/platform/distribution/types'
import { safeSessionStorage } from '@/base/storage/safeStorage'
import { resolveOverrideWithRequirements } from '@/utils/featureFlagOverrideRequirements'

const STORAGE_KEY = 'Comfy.FeatureFlagOverride'
const QUERY_PARAM = 'ff'
const EMPLOYEE_EMAIL_DOMAIN = '@comfy.org'

type OverrideMap = Record<string, unknown>

function isComfyEmployee(): boolean {
  return [firebaseUser(), webSessionUser.value].some(
    (user) =>
      user?.emailVerified === true &&
      (user.email?.toLowerCase().endsWith(EMPLOYEE_EMAIL_DOMAIN) ?? false),
  )
}

function firebaseUser() {
  try {
    return firebaseIdentity.currentUser()
  } catch {
    return null
  }
}

function parseOverrideValue(rawValue: string | undefined): unknown {
  if (rawValue === undefined) return true

  try {
    return JSON.parse(rawValue)
  } catch {
    return rawValue
  }
}

type StoredState = { search: string; overrides: OverrideMap }

function emptyState(): StoredState {
  return { search: '', overrides: {} }
}

function coerceStoredOverrides(value: unknown): OverrideMap {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {}
  }
  return { ...value }
}

function readStoredState(): StoredState {
  const raw = safeSessionStorage.getItem(STORAGE_KEY)
  if (!raw) return emptyState()

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return emptyState()
  }
  if (typeof parsed !== 'object' || parsed === null) return emptyState()

  const search = 'search' in parsed ? parsed.search : undefined
  const overrides = 'overrides' in parsed ? parsed.overrides : undefined
  return {
    search: typeof search === 'string' ? search : '',
    overrides: coerceStoredOverrides(overrides),
  }
}

function writeStoredState(state: StoredState): void {
  if (safeSessionStorage.setItem(STORAGE_KEY, JSON.stringify(state)) !== 'ok') {
    console.warn('[ff] Failed to persist session feature flag overrides')
  }
}

function splitRequest(request: string): [name: string, value?: string] {
  const separator = request.indexOf(':')
  if (separator === -1) return [request]
  return [request.slice(0, separator), request.slice(separator + 1)]
}

function readOverrideRequests(search: string): string[] {
  return new URLSearchParams(search).getAll(QUERY_PARAM)
}

function captureRequests(
  requests: string[],
  stored: OverrideMap,
  search: string,
): OverrideMap {
  const clearsEveryOverride = requests.includes('')
  if (clearsEveryOverride) {
    writeStoredState({ search, overrides: {} })
    return {}
  }

  const overrides: OverrideMap = { ...stored }
  for (const request of requests) {
    const [name, rawValue] = splitRequest(request)
    overrides[name] = parseOverrideValue(rawValue)
  }

  writeStoredState({ search, overrides })
  return overrides
}

function loadSessionOverrides(): OverrideMap {
  const stored = readStoredState()
  const search = window.location.search
  if (search === stored.search) return stored.overrides

  const requests = readOverrideRequests(search)
  if (requests.length === 0) return stored.overrides

  return captureRequests(requests, stored.overrides, search)
}

export function getSessionOverride<T>(
  flagKey: string & { readonly valueType?: T },
): T | undefined {
  if (!isCloud) return undefined

  const overrides = loadSessionOverrides()
  const override = resolveOverrideWithRequirements(flagKey, (key) =>
    Object.hasOwn(overrides, key) ? overrides[key] : undefined,
  )
  if (override === undefined) return undefined
  if (!isComfyEmployee()) return undefined

  return override as T
}
