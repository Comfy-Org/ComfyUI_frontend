import { expect, it } from 'vitest'

import { selectBanner } from './creditBanner'
import type { StarterCredit } from './useStarterCredit'

it.for([
  [199, true, 'low_banner'],
  [199, false, undefined],
  [0.5, true, 'low_banner'],
  [200, false, undefined],
  [0, true, undefined],
  [199, undefined, undefined],
] as const)(
  'reads the low flag for %s cents (%s)',
  ([remaining_cents, low_credit, expected]) => {
    const offer: StarterCredit = {
      workspace_id: 'w',
      offer_ref: 'offer',
      scope: 'dev_platform',
      state: 'active',
      amount_cents: 1000,
      low_credit,
      remaining_cents,
      expires_at: '2099-01-01T00:00:00Z',
    }
    const copy = { low: 'Low' }
    expect(selectBanner(offer, 'user', copy)?.message).toBe(expected)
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
