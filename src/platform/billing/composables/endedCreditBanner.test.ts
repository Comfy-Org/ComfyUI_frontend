import { expect, it } from 'vitest'

import { selectBanner } from './creditBanner'
import type { StarterCredit } from './useStarterCredit'

it.each(['expired', 'exhausted'] as const)(
  'shows the %s notice independently',
  (state) => {
    const offer: StarterCredit = {
      workspace_id: 'w',
      offer_ref: 'offer',
      scope: 'shared',
      state,
      remaining_cents: 0,
    }
    expect(selectBanner(offer, 'user', { ended: 'Ended' })).toMatchObject({
      message: 'ended_banner',
      reason: state,
    })
    expect(selectBanner(offer, 'user', { low: 'Low' })).toBeUndefined()
    expect(
      selectBanner({ ...offer, state: 'active' }, 'user', { ended: 'Ended' }),
    ).toBeUndefined()
  },
)
