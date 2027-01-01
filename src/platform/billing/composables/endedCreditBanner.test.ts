import { expect, it } from 'vitest'

import { selectBanner } from './creditBanner'
import type { StarterCredit } from './useStarterCredit'

it.for(['expired', 'exhausted'] as const)(
  'shows the %s notice independently',
  (state) => {
    const offer: StarterCredit = {
      workspace_id: 'w',
      offer_ref: 'offer',
      scope: 'shared',
      state,
      amount_cents: 1000,
      expires_at: '2099-01-01T00:00:00Z',
      remaining_cents: 0,
    }
    expect(selectBanner(offer, 'user', { ended: 'Ended' })).toMatchObject({
      message: 'ended_banner',
      reason: state,
    })
    expect(selectBanner(offer, 'user', { low: 'Low' })).toBeUndefined()
    expect(
      selectBanner({ ...offer, state: 'active', remaining_cents: 10 }, 'user', {
        ended: 'Ended',
      }),
    ).toBeUndefined()
  },
)
