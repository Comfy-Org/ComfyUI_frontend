import type { BillingIntent } from '@comfyorg/billing-contract'
import { useTelemetry } from '@comfyorg/telemetry'
import type { PaymentIntentSource } from '@comfyorg/telemetry/types'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { refreshBillingAccount } from '@/platform/billing/billingAccountRefresh'
import { readCheckoutOperation } from '@/platform/billing/billingRefresh'
import { reserveBillingTab } from '@/platform/billing/billingTab'
import { hostedBillingRoute } from '@/platform/billing/hostedBillingRoutes'
import { registerRefreshOnReturn } from '@/platform/billing/refreshOnReturn'
import { createJourneyId } from '@/platform/billing/utils/checkoutJourney'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'

export interface OpenHostedBillingTabOptions {
  readonly plan?: string
  readonly teamCreditStopId?: string
  readonly source?: PaymentIntentSource
  readonly journeyId?: string
}

let stopReturnRefresh: (() => void) | null = null
let stopOperationWatch: (() => void) | null = null

export function disarmHostedBillingReturnRefresh(): void {
  stopReturnRefresh?.()
  stopReturnRefresh = null
  stopOperationWatch?.()
  stopOperationWatch = null
}

const OPERATION_INTENTS: ReadonlySet<BillingIntent> = new Set([
  'checkout',
  'subscription',
])
const OPERATION_POLL_MS = 4_000
const OPERATION_WATCH_MS = 15 * 60_000

function watchForHostedOperation(
  readOperation: () => Promise<boolean>,
  workspaceId: string | undefined,
) {
  const workspaceStore = useWorkspaceIdentity()
  const startedAt = Date.now()
  let reading = false
  const timer = setInterval(() => {
    if (
      Date.now() - startedAt >= OPERATION_WATCH_MS ||
      (workspaceStore.activeWorkspaceId ?? undefined) !== workspaceId
    ) {
      clearInterval(timer)
      return
    }
    if (reading) return
    reading = true
    void readOperation()
      .then((found) => {
        if (found) clearInterval(timer)
      })
      .catch(() => undefined)
      .finally(() => {
        reading = false
      })
  }, OPERATION_POLL_MS)
  return () => clearInterval(timer)
}

function armReturnRefresh(
  intent: BillingIntent,
  workspaceId: string | undefined,
): void {
  disarmHostedBillingReturnRefresh()
  stopReturnRefresh = registerRefreshOnReturn(refreshBillingAccount)
  if (OPERATION_INTENTS.has(intent)) {
    stopOperationWatch = watchForHostedOperation(
      readCheckoutOperation,
      workspaceId,
    )
  }
}

export type HostedBillingTabOutcome = 'opened' | 'unavailable' | 'blocked'

export function openHostedBillingTabOutcome(
  intent: BillingIntent,
  options: OpenHostedBillingTabOptions = {},
): HostedBillingTabOutcome {
  const { flags } = useFeatureFlags()
  const workspaceId = useWorkspaceIdentity().activeWorkspaceId ?? undefined
  const correlationId = options.journeyId ?? createJourneyId()
  const route = hostedBillingRoute(flags.hostedBillingDestination, intent, {
    plan: options.plan,
    teamCreditStopId: options.teamCreditStopId,
    workspaceId,
    correlationId,
    source: options.source,
  })
  if (route.kind !== 'billing_web') return 'unavailable'
  const tab = reserveBillingTab()
  tab?.navigate(route.url.href)
  const result = tab ? 'opened' : 'blocked'
  useTelemetry()?.trackBillingEvent({
    operation: 'web_handoff',
    stage: 'opened',
    outcome: 'pending',
    intent,
    result,
    payment_intent_source: options.source,
    correlation_id: correlationId,
  })
  if (result === 'opened') armReturnRefresh(intent, workspaceId)
  return result
}

export function openHostedBillingTab(
  intent: BillingIntent,
  options: OpenHostedBillingTabOptions = {},
): boolean {
  return openHostedBillingTabOutcome(intent, options) === 'opened'
}
