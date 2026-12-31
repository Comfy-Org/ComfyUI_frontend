import { describe, expect, it, vi } from 'vitest'

import { resolveMaintenanceBypass } from './maintenanceBypass'

const STORAGE_KEY = 'Comfy.Cloud.MaintenancePageSkipped'
const HOUR_MS = 60 * 60 * 1000
const NOW = Date.UTC(2026, 0, 1)

function failStorageWrites(): void {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('Quota exceeded', 'QuotaExceededError')
  })
  vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
    throw new DOMException('Storage is unavailable', 'SecurityError')
  })
}

describe('maintenance page bypass', () => {
  it('does not skip in a browser that never asked to', () => {
    expect(resolveMaintenanceBypass('', NOW)).toBe(false)
  })

  it.for<[string, number, boolean]>([
    ['one minute', HOUR_MS / 60, true],
    ['just under a day', 24 * HOUR_MS - 1, true],
    ['a day', 24 * HOUR_MS, false],
    ['a week', 7 * 24 * HOUR_MS, false],
  ])('%s after ?maintenance=skip, skipping is %o', ([, elapsed, expected]) => {
    resolveMaintenanceBypass('?maintenance=skip', NOW)

    expect(resolveMaintenanceBypass('', NOW + elapsed)).toBe(expected)
  })

  it('starts the day again at each ?maintenance=skip', () => {
    resolveMaintenanceBypass('?maintenance=skip', NOW)
    resolveMaintenanceBypass('?maintenance=skip', NOW + 20 * HOUR_MS)

    expect(resolveMaintenanceBypass('', NOW + 30 * HOUR_MS)).toBe(true)
  })

  it('forgets the skip at ?maintenance=show', () => {
    resolveMaintenanceBypass('?maintenance=skip', NOW)

    expect(resolveMaintenanceBypass('?maintenance=show', NOW)).toBe(false)
    expect(resolveMaintenanceBypass('', NOW)).toBe(false)
  })

  it.for(['1', 'not-a-time', String(NOW + HOUR_MS)])(
    'treats the stored value %o, which is not a past skip time, as expired',
    (stored) => {
      localStorage.setItem(STORAGE_KEY, stored)

      expect(resolveMaintenanceBypass('', NOW)).toBe(false)
    },
  )

  it('follows the choice in the address when storage cannot be written', () => {
    localStorage.setItem(STORAGE_KEY, String(NOW))
    failStorageWrites()

    expect(resolveMaintenanceBypass('?maintenance=show', NOW)).toBe(false)

    localStorage.clear()
    expect(resolveMaintenanceBypass('?maintenance=skip', NOW)).toBe(true)
  })
})
