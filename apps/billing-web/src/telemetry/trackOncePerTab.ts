import type { BillingTelemetryEvent } from '@comfyorg/account-core/billing'
import { getBillingTelemetryEventName } from '@comfyorg/account-core/billing'

import { billingWebTelemetry } from '@/telemetry/billingWebTelemetry'

const STORAGE_KEY = 'comfy.billing-web.reported-events.v1'

const reportedWithoutStorage = new Set<string>()

function claimReport(name: string): boolean {
  try {
    const reported = sessionStorage.getItem(STORAGE_KEY)?.split(',') ?? []
    if (reported.includes(name)) return false
    sessionStorage.setItem(STORAGE_KEY, [...reported, name].join(','))
    return true
  } catch {
    if (reportedWithoutStorage.has(name)) return false
    reportedWithoutStorage.add(name)
    return true
  }
}

export function trackOncePerTab(
  event: BillingTelemetryEvent,
  occurrence?: string,
): void {
  const name = getBillingTelemetryEventName(event)
  if (claimReport(occurrence === undefined ? name : `${name}:${occurrence}`)) {
    billingWebTelemetry.trackBillingEvent(event)
  }
}
