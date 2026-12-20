import { useTelemetry } from '@comfyorg/telemetry'
import { effectScope } from 'vue'

import { refreshBilling } from '@/platform/billing/billingRefresh'
import { openBillingUrl } from '@/platform/billing/billingTab'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { registerRefreshOnReturn } from '@/platform/billing/refreshOnReturn'
import { createJourneyId } from '@/platform/billing/utils/checkoutJourney'
import { platformLink } from '@/platform/workspace/utils/platformLink'

let stopReturnRefresh: (() => void) | null = null

async function refreshAfterPlans(): Promise<void> {
  const scope = effectScope(true)
  const capabilities = scope.run(useBillingCapabilities)
  await Promise.allSettled([refreshBilling('account'), capabilities?.refresh()])
  scope.stop()
}

function trackHandoff(correlationId: string): void {
  useTelemetry()?.trackBillingEvent({
    operation: 'platform_handoff',
    stage: 'opened',
    outcome: 'pending',
    correlation_id: correlationId,
    target: 'plans',
  })
}

function refreshOnReturn(): void {
  stopReturnRefresh?.()
  stopReturnRefresh = registerRefreshOnReturn(refreshAfterPlans)
}

export function platformPlansLink(): { href: string; onFollow: () => void } {
  const correlationId = createJourneyId()
  return {
    href: platformLink('/profile/billing/plans', correlationId),
    onFollow: () => {
      trackHandoff(correlationId)
      refreshOnReturn()
    },
  }
}

export function openPlatformPlans(): boolean {
  const { href, onFollow } = platformPlansLink()
  if (!openBillingUrl(href)) return false
  onFollow()
  return true
}

export function navigateToPlatformPlans(): void {
  const correlationId = createJourneyId()
  trackHandoff(correlationId)
  refreshOnReturn()
  window.location.assign(platformLink('/profile/billing/plans', correlationId))
}
