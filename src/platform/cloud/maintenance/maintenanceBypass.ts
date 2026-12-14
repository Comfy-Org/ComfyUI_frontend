import { safeLocalStorage } from '@/base/storage/safeStorage'

const BYPASS_PARAM = 'maintenance'
const BYPASS_STORAGE_KEY = 'Comfy.Cloud.MaintenancePageSkipped'

/**
 * Whether this browser skips the maintenance page.
 * `?maintenance=skip` remembers the choice and `?maintenance=show` forgets it.
 */
export function resolveMaintenanceBypass(search: string): boolean {
  const choice = new URLSearchParams(search).get(BYPASS_PARAM)
  if (choice === 'skip') safeLocalStorage.setItem(BYPASS_STORAGE_KEY, '1')
  if (choice === 'show') safeLocalStorage.removeItem(BYPASS_STORAGE_KEY)
  return safeLocalStorage.getItem(BYPASS_STORAGE_KEY) === '1'
}
