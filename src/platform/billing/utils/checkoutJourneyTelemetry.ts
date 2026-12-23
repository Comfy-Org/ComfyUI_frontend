import type {
  CheckoutExit,
  CheckoutJourneyPhase,
  CheckoutJourneyPhaseEvent,
} from '@comfyorg/account-core/billing'
import { useTelemetry } from '@comfyorg/telemetry'
import { useEventListener } from '@vueuse/core'
import { onScopeDispose } from 'vue'

import {
  getActiveCheckoutJourney,
  toCheckoutJourneyContext,
} from '@/platform/billing/utils/checkoutJourney'
import type { CheckoutJourneyRecord } from '@/platform/billing/utils/checkoutJourney'

type CloudCheckoutExit = Extract<CheckoutExit, 'dialog_close' | 'page_exit'>

let progress: {
  journeyId: string
  lastPhase: Exclude<CheckoutJourneyPhase, 'abandoned' | 'ended'>
  accounted: boolean
} | null = null

export function trackCheckoutJourneyPhase(
  record: CheckoutJourneyRecord,
  phase: CheckoutJourneyPhaseEvent,
): void {
  if (phase.phase !== 'abandoned' && phase.phase !== 'ended') {
    progress = {
      journeyId: record.journey_id,
      lastPhase: phase.phase,
      accounted: false,
    }
  }
  useTelemetry()?.trackCheckoutJourneyEvent({
    ...toCheckoutJourneyContext(record),
    ...phase,
  })
}

function unaccountedProgress(journey: CheckoutJourneyRecord) {
  return progress?.journeyId === journey.journey_id && !progress.accounted
    ? progress
    : null
}

export function handOffCheckoutJourney(): void {
  const journey = getActiveCheckoutJourney()
  const open = journey && unaccountedProgress(journey)
  if (open) open.accounted = true
}

export function reportCheckoutJourneyExit(exit: CloudCheckoutExit): void {
  const journey = getActiveCheckoutJourney()
  if (!journey || journey.billing_op_id !== undefined) return
  const open = unaccountedProgress(journey)
  if (!open) return
  open.accounted = true
  trackCheckoutJourneyPhase(journey, {
    phase: 'abandoned',
    last_phase: open.lastPhase,
    exit,
  })
}

export function useCheckoutJourneyExit(): void {
  useEventListener(window, 'pagehide', () =>
    reportCheckoutJourneyExit('page_exit'),
  )
  onScopeDispose(() => reportCheckoutJourneyExit('dialog_close'))
}
