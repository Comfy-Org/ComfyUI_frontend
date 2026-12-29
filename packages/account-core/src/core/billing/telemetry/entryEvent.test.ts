import { describe, expect, it } from 'vitest'

import { getBillingTelemetryEventName } from './billingTelemetryEvent'
import type { BillingTelemetryEvent } from './billingTelemetryEvent'
import { getCloudAppBillingTelemetryEventPayload } from './payload'

describe('the entry events', () => {
  it.for<{
    name: string
    event: BillingTelemetryEvent
    eventName: string
    payload: Record<string, unknown>
  }>([
    {
      name: 'a paywall impression with its source and plan',
      event: {
        operation: 'entry',
        stage: 'paywall_shown',
        outcome: 'pending',
        payment_intent_source: 'out_of_credits',
        current_tier: 'pro',
      },
      eventName: 'billing.entry.paywall_shown',
      payload: {
        operation: 'entry',
        stage: 'paywall_shown',
        outcome: 'pending',
        payment_intent_source: 'out_of_credits',
        current_tier: 'pro',
        billing_surface: 'cloud_app',
      },
    },
    {
      name: 'a paywall impression that names neither',
      event: { operation: 'entry', stage: 'paywall_shown', outcome: 'pending' },
      eventName: 'billing.entry.paywall_shown',
      payload: {
        operation: 'entry',
        stage: 'paywall_shown',
        outcome: 'pending',
        billing_surface: 'cloud_app',
      },
    },
    {
      name: 'an add-credits click with its source',
      event: {
        operation: 'entry',
        stage: 'add_credits_clicked',
        outcome: 'pending',
        payment_intent_source: 'deep_link',
      },
      eventName: 'billing.entry.add_credits_clicked',
      payload: {
        operation: 'entry',
        stage: 'add_credits_clicked',
        outcome: 'pending',
        payment_intent_source: 'deep_link',
        billing_surface: 'cloud_app',
      },
    },
    {
      name: 'a refused pricing deep link with its reason and phase',
      event: {
        operation: 'entry',
        stage: 'pricing_link_refused',
        outcome: 'pending',
        reason: 'pricing_surface_unavailable',
        phase: 'after_catalog_fetch',
      },
      eventName: 'billing.entry.pricing_link_refused',
      payload: {
        operation: 'entry',
        stage: 'pricing_link_refused',
        outcome: 'pending',
        reason: 'pricing_surface_unavailable',
        phase: 'after_catalog_fetch',
        billing_surface: 'cloud_app',
      },
    },
  ])('names and reports $name', ({ event, eventName, payload }) => {
    expect(getBillingTelemetryEventName(event)).toBe(eventName)
    expect(getCloudAppBillingTelemetryEventPayload(event)).toStrictEqual(
      payload,
    )
  })
})
