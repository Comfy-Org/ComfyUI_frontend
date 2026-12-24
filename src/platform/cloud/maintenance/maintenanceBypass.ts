import { safeLocalStorage } from '@comfyorg/shared-frontend-utils/safeStorage'

const BYPASS_PARAM = 'maintenance'
const BYPASS_STORAGE_KEY = 'Comfy.Cloud.MaintenancePageSkipped'

const SKIP_LIFETIME_MS = 24 * 60 * 60 * 1000

/**
 * Whether this browser skips the maintenance page.
 * `?maintenance=skip` remembers the choice for a day and `?maintenance=show` forgets it.
 */
export function resolveMaintenanceBypass(
  search: string,
  now: number = Date.now(),
): boolean {
  const choice = new URLSearchParams(search).get(BYPASS_PARAM)
  if (choice === 'skip') {
    safeLocalStorage.setItem(BYPASS_STORAGE_KEY, String(now))
    return true
  }
  if (choice === 'show') {
    safeLocalStorage.removeItem(BYPASS_STORAGE_KEY)
    return false
  }
  const skippedAt = Number(safeLocalStorage.getItem(BYPASS_STORAGE_KEY))
  const age = now - skippedAt
  return age >= 0 && age < SKIP_LIFETIME_MS
}
