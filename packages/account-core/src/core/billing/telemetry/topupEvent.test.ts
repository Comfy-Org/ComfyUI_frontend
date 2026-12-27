import { describe, expect, it } from 'vitest'

import type { BillingTelemetryEvent } from './billingTelemetryEvent'
import { getCloudAppBillingTelemetryEventPayload } from './payload'
import { getTopupAmountPreset } from './topupEvent'
import type { TopupAmountPreset } from './topupEvent'

describe('the top-up amount preset', () => {
  it.for<{ picked: number | null; reported: TopupAmountPreset }>([
    { picked: 10, reported: '10' },
    { picked: 25, reported: '25' },
    { picked: 50, reported: '50' },
    { picked: 100, reported: '100' },
    { picked: null, reported: 'custom' },
    { picked: 75, reported: 'custom' },
  ])('reports $picked as $reported', ({ picked, reported }) => {
    expect(getTopupAmountPreset(picked)).toBe(reported)
  })
})

describe('the top-up started event', () => {
  it('reports the amount and the preset', () => {
    const event: BillingTelemetryEvent = {
      operation: 'topup',
      stage: 'started',
      outcome: 'pending',
      payment_intent_source: 'deep_link',
      amount_cents: 2500,
      amount_preset: '25',
    }

    expect(getCloudAppBillingTelemetryEventPayload(event)).toStrictEqual({
      operation: 'topup',
      stage: 'started',
      outcome: 'pending',
      payment_intent_source: 'deep_link',
      amount_cents: 2500,
      amount_preset: '25',
      billing_surface: 'cloud_app',
    })
  })

  it.for([true, false])(
    'reports the served hosted checkout fact %s as a bool',
    (served) => {
      const event: BillingTelemetryEvent = {
        operation: 'topup',
        stage: 'started',
        outcome: 'pending',
        hosted_checkout_required: served,
      }

      expect(getCloudAppBillingTelemetryEventPayload(event)).toMatchObject({
        hosted_checkout_required: served,
      })
    },
  )

  it('omits the hosted checkout fact when no quote was read', () => {
    const event: BillingTelemetryEvent = {
      operation: 'topup',
      stage: 'started',
      outcome: 'pending',
    }

    expect(getCloudAppBillingTelemetryEventPayload(event)).not.toHaveProperty(
      'hosted_checkout_required',
    )
  })

  it('reports the plan line the customer saw before paying', () => {
    const event: BillingTelemetryEvent = {
      operation: 'topup',
      stage: 'started',
      outcome: 'pending',
      amount_cents: 2500,
      plan_line: 'no_plan',
    }

    expect(getCloudAppBillingTelemetryEventPayload(event)).toMatchObject({
      plan_line: 'no_plan',
    })
  })
})
