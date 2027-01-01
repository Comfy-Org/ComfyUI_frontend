import { expect, it } from 'vitest'

import { dismissalKey } from './creditBanner'
import type { CreditMessage } from './useStarterCredit'

it('remembers each warning by user, workspace, grant and notice type', () => {
  const notice: CreditMessage = {
    userId: 'alice',
    message: 'low_banner',
    reason: 'low',
    offer: {
      workspace_id: 'one',
      offer_ref: 'grant',
      state: 'active',
      amount_cents: 1000,
      remaining_cents: 10,
      expires_at: '2099-01-01T00:00:00Z',
      scope: 'shared',
    },
  }
  const key = dismissalKey(notice)
  expect(dismissalKey({ ...notice })).toBe(key)
  expect(dismissalKey({ ...notice, userId: 'bob' })).not.toBe(key)
  expect(
    dismissalKey({ ...notice, message: 'ended_banner', reason: 'expired' }),
  ).not.toBe(key)
  expect(
    dismissalKey({
      ...notice,
      offer: { ...notice.offer, workspace_id: 'two' },
    }),
  ).not.toBe(key)
  expect(
    dismissalKey({ ...notice, offer: { ...notice.offer, offer_ref: 'other' } }),
  ).not.toBe(key)
})
