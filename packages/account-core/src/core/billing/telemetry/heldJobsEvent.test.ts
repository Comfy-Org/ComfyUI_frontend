import { describe, expect, it } from 'vitest'

import type { BillingTelemetryEvent } from './billingTelemetryEvent'
import { getBillingTelemetryEventName } from './billingTelemetryEvent'
import { BILLING_TELEMETRY_EVENTS } from './eventNames'
import { getCloudAppBillingTelemetryEventPayload } from './payload'

describe('the held jobs events', () => {
  it.for<[string, BillingTelemetryEvent]>([
    [
      'billing.held_jobs.viewed',
      {
        operation: 'held_jobs',
        stage: 'viewed',
        outcome: 'pending',
        reason: 'budget_cap',
        job_count: 3,
      },
    ],
    [
      'billing.held_jobs.dismissed',
      {
        operation: 'held_jobs',
        stage: 'dismissed',
        outcome: 'pending',
        job_count: 3,
      },
    ],
    [
      'billing.held_jobs.tab_opened',
      { operation: 'held_jobs', stage: 'tab_opened', outcome: 'pending' },
    ],
    [
      'billing.held_jobs.resumed',
      {
        operation: 'held_jobs',
        stage: 'resumed',
        outcome: 'success',
        source: 'selected',
        resumed_count: 2,
        not_resumed_count: 1,
      },
    ],
    [
      'billing.held_jobs.cancelled',
      {
        operation: 'held_jobs',
        stage: 'cancelled',
        outcome: 'success',
        source: 'menu',
        job_count: 1,
      },
    ],
  ])('names %s and reports every field it carries', ([name, event]) => {
    expect(getBillingTelemetryEventName(event)).toBe(name)
    expect(Object.values(BILLING_TELEMETRY_EVENTS)).toContain(name)
    expect(getCloudAppBillingTelemetryEventPayload(event)).toStrictEqual({
      ...event,
      billing_surface: 'cloud_app',
    })
  })
})
