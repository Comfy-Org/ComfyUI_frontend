import { safeLocalStorage } from '@comfyorg/shared-frontend-utils/safeStorage'

import { resolveOverrideWithRequirements } from '@/utils/featureFlagOverrideRequirements'

const FF_PREFIX = 'ff:'

/**
 * Gets a dev-time feature flag override from localStorage.
 * Stripped from production builds via import.meta.env.DEV tree-shaking.
 *
 * Returns undefined (not null) as the "no override" sentinel because
 * null is a valid JSON value — JSON.parse('null') returns null.
 * Using undefined avoids ambiguity between "no override set" and
 * "override explicitly set to null".
 *
 * Usage in browser console:
 *   localStorage.setItem('ff:example_enabled', 'true')
 *   localStorage.removeItem('ff:example_enabled')
 */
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
