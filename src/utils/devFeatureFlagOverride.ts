import { safeLocalStorage } from '@/base/storage/safeStorage'
import { resolveOverrideWithRequirements } from '@/utils/featureFlagOverrideRequirements'

const FF_PREFIX = 'ff:'

export function getDevOverride<T>(
  flagKey: string & { readonly valueType?: T },
): T | undefined {
  if (!import.meta.env.DEV) return undefined
  return resolveOverrideWithRequirements(flagKey, readStoredOverride) as
    | T
    | undefined
}

function readStoredOverride(flagKey: string): unknown {
  const raw = safeLocalStorage.getItem(`${FF_PREFIX}${flagKey}`)
  if (raw === null) return undefined
  try {
    return JSON.parse(raw)
  } catch {
    console.warn(`[ff] Invalid JSON for override "${flagKey}":`, raw)
    return undefined
  }
}
