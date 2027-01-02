import type {
  BillingClient,
  BillingPortalTarget,
  BillingTelemetryFailure,
} from '@comfyorg/account-core/billing'
import type { TelemetryDispatcher } from '@comfyorg/telemetry/types'

import { registerRefreshOnReturn } from '@/platform/billing/refreshOnReturn'
import { describeBillingFailure } from '@/platform/billing/utils/billingFailureCategory'

const PORTAL_TAB_BLOCKED: BillingTelemetryFailure = {
  failure_category: 'redirect',
  error_code: 'payment_popup_blocked',
}

let stopWatchingLatestPortalTripForReturn: (() => void) | undefined

export function createBillingPortalReporter(
  telemetry: TelemetryDispatcher | null,
  target: BillingPortalTarget,
) {
  const client = (billingClient?: BillingClient) =>
    billingClient ? { billing_client: billingClient } : {}

  function failed(
    failure: BillingTelemetryFailure,
    billingClient?: BillingClient,
  ) {
    telemetry?.trackBillingEvent({
      operation: 'portal',
      stage: 'failed',
      outcome: 'failure',
      target,
      ...client(billingClient),
      ...failure,
    })
  }

  return {
    opened(billingClient?: BillingClient) {
      telemetry?.trackBillingEvent({
        operation: 'portal',
        stage: 'opened',
        outcome: 'pending',
        target,
        ...client(billingClient),
      })
      stopWatchingLatestPortalTripForReturn?.()
      const stopWatching = registerRefreshOnReturn(async () => {
        stopWatching()
        telemetry?.trackBillingEvent({
          operation: 'portal',
          stage: 'returned',
          outcome: 'pending',
          target,
          ...client(billingClient),
        })
      })
      stopWatchingLatestPortalTripForReturn = stopWatching
    },
    blocked(billingClient?: BillingClient) {
      failed(PORTAL_TAB_BLOCKED, billingClient)
    },
    failed(error: unknown, billingClient?: BillingClient) {
      failed(describeBillingFailure(error), billingClient)
    },
  }
}
