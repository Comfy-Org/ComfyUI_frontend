import { expect, it } from 'vitest'

import { selectBanner } from './creditBanner'
import type { StarterCredit } from './useStarterCredit'

it.each([
  [199, true, true],
  [0.5, true, true],
  [200, false, false],
  [0, true, false],
  [undefined, true, false],
  [199, undefined, false],
] as const)(
  'reads the low flag for %s cents (%s)',
  (remaining_cents, low_credit, shown) => {
    const offer: StarterCredit = {
      workspace_id: 'w',
      offer_ref: 'offer',
      scope: 'dev_platform',
      state: 'active',
      low_credit,
      remaining_cents,
      expires_at: '2099-01-01T00:00:00Z',
    }
    const copy = { low: 'Low' }
    expect(selectBanner(offer, 'user', copy)?.message).toBe(
      shown ? 'low_banner' : undefined,
    )
    expect(selectBanner(offer, 'user', {})).toBeUndefined()
    expect(
      selectBanner(
        { ...offer, expires_at: '2001-01-01T00:00:00Z' },
        'user',
        copy,
      ),
    ).toBeUndefined()
  },
)
