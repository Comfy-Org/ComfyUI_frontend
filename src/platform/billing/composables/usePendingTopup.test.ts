import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AuditLog } from '@/platform/billing/api/customerEventsService'

import { usePendingTopup } from './usePendingTopup'

const STORAGE_KEY = 'pending_topup_timestamp'

function creditAddedEvent(atMs: number): AuditLog {
  return {
    event_type: 'credit_added',
    createdAt: new Date(atMs).toISOString(),
  }
}

describe('usePendingTopup', () => {
  beforeEach(() => {
    localStorage.clear()
  })
  afterEach(() => {
    localStorage.clear()
  })

  it('startPendingTopup writes the marker; pendingTopupNeedsRefresh reflects it', () => {
    const { startPendingTopup, pendingTopupNeedsRefresh } = usePendingTopup()
    expect(pendingTopupNeedsRefresh()).toBe(false)
    startPendingTopup()
    expect(localStorage.getItem(STORAGE_KEY)).not.toBeNull()
    expect(pendingTopupNeedsRefresh()).toBe(true)
  })

  it('pendingTopupNeedsRefresh is false and clears an expired marker', () => {
    const { pendingTopupNeedsRefresh } = usePendingTopup()
    localStorage.setItem(
      STORAGE_KEY,
      String(Date.now() - (24 * 60 * 60 * 1000 + 1000)),
    )
    expect(pendingTopupNeedsRefresh()).toBe(false)
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
  })

  it('pendingTopupNeedsRefresh clears an unparseable marker', () => {
    const { pendingTopupNeedsRefresh } = usePendingTopup()
    localStorage.setItem(STORAGE_KEY, 'not-a-number')
    expect(pendingTopupNeedsRefresh()).toBe(false)
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
  })

  it('pendingTopupNeedsRefresh clears an empty marker', () => {
    const { pendingTopupNeedsRefresh } = usePendingTopup()
    localStorage.setItem(STORAGE_KEY, '')
    expect(pendingTopupNeedsRefresh()).toBe(false)
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
  })

  describe('consumeCompletedTopup', () => {
    it('finds nothing when no marker is set', () => {
      const { consumeCompletedTopup } = usePendingTopup()
      expect(consumeCompletedTopup([creditAddedEvent(Date.now())])).toBeNull()
    })

    it('finds nothing when there are no events', () => {
      const { startPendingTopup, consumeCompletedTopup } = usePendingTopup()
      startPendingTopup()
      expect(consumeCompletedTopup([])).toBeNull()
      expect(consumeCompletedTopup(null)).toBeNull()
    })

    it('returns the tracked start and clears the marker when a credit_added event lands after tracking', () => {
      const startedAtMs = Date.now() - 30_000
      localStorage.setItem(STORAGE_KEY, String(startedAtMs))
      const { consumeCompletedTopup } = usePendingTopup()
      expect(
        consumeCompletedTopup([creditAddedEvent(Date.now() + 1000)]),
      ).toEqual({ startedAtMs })
      expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
    })

    it('treats a topup_completed event like credit_added', () => {
      const startedAtMs = Date.now() - 30_000
      localStorage.setItem(STORAGE_KEY, String(startedAtMs))
      const { consumeCompletedTopup } = usePendingTopup()
      expect(
        consumeCompletedTopup([
          {
            event_type: 'topup_completed',
            createdAt: new Date(Date.now() + 1000).toISOString(),
          },
        ]),
      ).toEqual({ startedAtMs })
      expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
    })

    it('returns no completion while the marker cannot be removed, so one top-up is reported once', () => {
      const startedAtMs = Date.now() - 30_000
      localStorage.setItem(STORAGE_KEY, String(startedAtMs))
      const { consumeCompletedTopup } = usePendingTopup()
      vi.spyOn(localStorage, 'removeItem').mockImplementation(() => {
        throw new DOMException('blocked', 'SecurityError')
      })
      const events = [creditAddedEvent(Date.now() + 1000)]

      expect(consumeCompletedTopup(events)).toBeNull()
      expect(consumeCompletedTopup(events)).toBeNull()
      expect(localStorage.getItem(STORAGE_KEY)).toBe(String(startedAtMs))
    })

    it('ignores credit events that predate tracking', () => {
      const { startPendingTopup, consumeCompletedTopup } = usePendingTopup()
      startPendingTopup()
      expect(
        consumeCompletedTopup([creditAddedEvent(Date.now() - 60_000)]),
      ).toBeNull()
      expect(localStorage.getItem(STORAGE_KEY)).not.toBeNull()
    })
  })

  it('clearPendingTopup removes the marker', () => {
    const { startPendingTopup, clearPendingTopup, pendingTopupNeedsRefresh } =
      usePendingTopup()
    startPendingTopup()
    clearPendingTopup()
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
    expect(pendingTopupNeedsRefresh()).toBe(false)
  })
})
