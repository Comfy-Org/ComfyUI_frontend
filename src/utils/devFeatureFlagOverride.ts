import { safeLocalStorage } from '@/base/storage/safeStorage'

const FF_PREFIX = 'ff:'

export function getDevOverride<T>(
  flagKey: string & { readonly valueType?: T }
): T | undefined {
  if (!import.meta.env.DEV) return undefined
  const raw = safeLocalStorage.getItem(`${FF_PREFIX}${flagKey}`)
  if (raw === null) return undefined
  try {
    return JSON.parse(raw) as T
  } catch {
    console.warn(`[ff] Invalid JSON for override "${flagKey}":`, raw)
    return undefined
  }
}
