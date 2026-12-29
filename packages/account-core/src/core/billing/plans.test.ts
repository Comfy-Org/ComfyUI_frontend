/**
 * What only the plans read does. The scope fence, the shared request, and the
 * publish rules it inherits are proved once in `scopedReader.test.ts`.
 */
import { assert, describe, expect, it } from 'vitest'

import type { SessionSnapshot } from '#/core/session'

import {
  authenticated,
  credential,
  fakeTransport,
  httpOk,
} from './__fixtures__/billingTestFixtures'
import type { SessionFake } from './__fixtures__/billingTestFixtures'
import { sessionBillingScopeSource } from './billingScope'
import { createPlansReader } from './plans'

function fakeSession(snapshot: SessionSnapshot = authenticated(credential())) {
  const fake: SessionFake = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
  }
  return { scopeSource: sessionBillingScopeSource(fake) }
}

const PLAN = {
  action: 'subscribe',
  availability: { available: true },
  credits_cents: 2000,
  duration: 'MONTHLY',
  max_seats: 1,
  price_cents: 2000,
  seat_summary: {
    seat_count: 1,
    total_cost_cents: 2000,
    total_credits_cents: 2000,
  },
  slug: 'creator_monthly',
  tier: 'CREATOR',
}

const CATALOG = { current_plan_slug: 'free', plans: [PLAN] }

describe('createPlansReader', () => {
  it('reads the catalog from the billing plans route', async () => {
    const { scopeSource } = fakeSession()
    const { transport, calls } = fakeTransport([httpOk(CATALOG)])

    const result = await createPlansReader({
      transport,
      scopeSource,
      now: () => 1_700,
    }).read()

    expect(calls).toHaveLength(1)
    expect(calls[0].method).toBe('GET')
    expect(calls[0].route).toBe('/billing/plans')
    assert(result.status === 'ok')
    expect(result.value.data.current_plan_slug).toBe('free')
    expect(result.value.data.plans[0].slug).toBe('creator_monthly')
    expect(result.value.data.plans[0].price_cents).toBe(2000n)
    expect(result.value.readAt).toBe(1_700)
    expect(result.value.scope).toEqual({
      userId: 'uid-1',
      workspaceId: 'ws-1',
      role: 'owner',
    })
  })

  it('bounds the request with the caller timeout', async () => {
    const { scopeSource } = fakeSession()
    const { transport, calls } = fakeTransport([httpOk(CATALOG)])

    await createPlansReader({ transport, scopeSource }).read({
      timeoutMs: 5_000,
    })

    expect(calls[0].timeoutMs).toBe(5_000)
  })

  it('drops unknown display features without rejecting the catalog', async () => {
    const { scopeSource } = fakeSession()
    const { transport } = fakeTransport([
      httpOk({
        ...CATALOG,
        plans: [
          {
            ...PLAN,
            features: ['Fallback copy'],
            feature_items: [
              {
                key: 'shortRuntime',
                status: 'available',
                text: 'Short runtime',
              },
              {
                key: 'futureFeature',
                status: 'available',
                text: 'Future feature',
              },
            ],
          },
        ],
      }),
    ])

    const result = await createPlansReader({ transport, scopeSource }).read()

    assert(result.status === 'ok')
    expect(result.value.data.plans[0].features).toEqual(['Fallback copy'])
    expect(result.value.data.plans[0].feature_items).toEqual([
      {
        key: 'shortRuntime',
        status: 'available',
        text: 'Short runtime',
      },
    ])
  })

  it.for([
    {
      served: { billing_op_id: 'op-signup', reason: 'payment_required' },
      kept: { billing_op_id: 'op-signup', reason: 'payment_required' },
    },
    {
      served: { billing_op_id: 'op-signup', reason: 'future_reason' },
      kept: undefined,
    },
    { served: undefined, kept: undefined },
  ])(
    'keeps only a recognized signup payment recovery ($served.reason) without rejecting the catalog',
    async ({ served, kept }) => {
      const { scopeSource } = fakeSession()
      const { transport } = fakeTransport([
        httpOk({ ...CATALOG, subscription_payment_recovery: served }),
      ])

      const result = await createPlansReader({ transport, scopeSource }).read()

      assert(result.status === 'ok')
      expect(result.value.data.plans[0].slug).toBe('creator_monthly')
      expect(result.value.data.subscription_payment_recovery).toEqual(kept)
    },
  )
})
