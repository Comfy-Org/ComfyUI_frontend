import { describe, expect, it } from 'vitest'

import type { BillingTelemetryEvent } from './billingTelemetryEvent'
import { getBillingTelemetryEventName } from './billingTelemetryEvent'
import { BILLING_TELEMETRY_EVENTS } from './eventNames'
import { getCloudAppBillingTelemetryEventPayload } from './payload'

describe('the budget refusal events', () => {
  it.for<[string, BillingTelemetryEvent]>([
    [
      'billing.budget_refusal.viewed',
      {
        operation: 'budget_refusal',
        stage: 'viewed',
        outcome: 'pending',
        reason: 'workspace_cap_exceeded',
        view: 'owner',
        has_reset_date: true,
        can_set_budgets: false,
      },
    ],
    [
      'billing.budget_refusal.viewed',
      {
        operation: 'budget_refusal',
        stage: 'viewed',
        outcome: 'pending',
        reason: 'deployment_cap_exceeded',
        view: 'member',
        has_reset_date: false,
      },
    ],
    [
      'billing.budget_refusal.other_budgets_expanded',
      {
        operation: 'budget_refusal',
        stage: 'other_budgets_expanded',
        outcome: 'pending',
        reason: 'user_cap_exceeded',
      },
    ],
    [
      'billing.budget_check_unavailable.viewed',
      {
        operation: 'budget_check_unavailable',
        stage: 'viewed',
        outcome: 'pending',
      },
    ],
    [
      'billing.budget_check_unavailable.retried',
      {
        operation: 'budget_check_unavailable',
        stage: 'retried',
        outcome: 'pending',
        result: 'workflow_changed',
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
