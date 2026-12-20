import type {
  CheckoutEndingAttribution,
  CheckoutEndingKind,
  CheckoutEntryFlow,
  CheckoutExit,
  CheckoutJourneyPhase,
  CheckoutJourneyPhaseEvent,
  PreviewSubscribeResult,
  SubscriptionPreview,
} from '@comfyorg/account-core/billing'

import type { CheckoutPageEvent } from '@/checkout/checkoutPage'
import type { PaymentRail, PromoResult } from '@/checkout/checkoutJourney'
import {
  entryFlowOf,
  entrySourceOf,
  methodSelectedPhase,
  previewFailureOfPageEvent,
  previewFailureOfResult,
  previewReadyPhase,
  promoResultOfQuote,
  promoSettlementOf,
} from '@/checkout/checkoutJourney'
import type { PromoEntry } from '@/checkout/promoEntry'
import { useBillingEntry } from '@/entry/billingEntry'
import { billingWebTelemetry } from '@/telemetry/billingWebTelemetry'

export function useCheckoutJourney(uiMode: 'embedded' | 'full_page') {
  const { entry } = useBillingEntry()
  const arrival = entry.value
  const journeyId = arrival?.correlationId ?? crypto.randomUUID()
  const enteredAt = new Date().toISOString()
  let entryFlow: CheckoutEntryFlow = 'unknown'
  let lastPreviewRevision: string | undefined
  let presses = 0
  let linkingPress: number | undefined
  let billingOpId: string | undefined
  let lastPhase:
    | Exclude<CheckoutJourneyPhase, 'abandoned' | 'ended'>
    | undefined
  let lastEnding: CheckoutEndingKind | undefined
  let left = false
  let promoAutoApplying = false

  function track(phase: CheckoutJourneyPhaseEvent) {
    if (phase.phase !== 'abandoned' && phase.phase !== 'ended')
      lastPhase = phase.phase
    billingWebTelemetry.trackCheckoutJourneyEvent({
      checkout_journey_id: journeyId,
      checkout_entered_at: enteredAt,
      assignment_status: 'unavailable',
      ui_mode: uiMode,
      entry_flow: entryFlow,
      entry_source: entrySourceOf(arrival?.source),
      ...(billingOpId !== undefined && { billing_op_id: billingOpId }),
      ...phase,
    })
  }

  function enter() {
    track({
      phase: 'entered',
      ...(arrival?.source !== undefined && {
        payment_intent_source: arrival.source,
      }),
    })
  }

  function previewReady(quoted: SubscriptionPreview) {
    entryFlow = entryFlowOf(quoted)
    const phase = previewReadyPhase(quoted)
    if (
      phase.preview_revision !== undefined &&
      phase.preview_revision === lastPreviewRevision
    )
      return
    lastPreviewRevision = phase.preview_revision
    track(phase)
  }

  function submitted(): number {
    const press = ++presses
    linkingPress = press
    billingOpId = undefined
    track({ phase: 'submitted' })
    return press
  }

  function submitSettled(press: number) {
    if (linkingPress === press) linkingPress = undefined
  }

  function operationIssued(operationId: string) {
    if (linkingPress === undefined) return
    linkingPress = undefined
    billingOpId = operationId
    track({ phase: 'operation_linked', billing_op_id: operationId })
  }

  function methodSelected(rail: PaymentRail, methodType: string | undefined) {
    track(methodSelectedPhase(rail, methodType))
  }

  function promoSettled(result: PromoResult, code: string) {
    track({
      phase: 'promo',
      result,
      prefilled: code.toLowerCase() === arrival?.promotionCode?.toLowerCase(),
      ...(uiMode === 'full_page' && { auto_applied: promoAutoApplying }),
    })
    promoAutoApplying = false
  }

  function markPromoAutoApply(on: boolean) {
    promoAutoApplying = on
  }

  function promoEntryChanged(before: PromoEntry, after: PromoEntry) {
    const settled = promoSettlementOf(before, after)
    if (settled) promoSettled(settled.result, settled.code)
  }

  function promoQuoted(result: PreviewSubscribeResult, code: string) {
    const settled = promoResultOfQuote(result)
    if (settled) promoSettled(settled, code)
  }

  function quoted(result: PreviewSubscribeResult) {
    if (result.status === 'ok' && result.value.allowed) {
      previewReady(result.value)
      return
    }
    const failed = previewFailureOfResult(result)
    if (failed) track(failed)
  }

  function observe(
    event: CheckoutPageEvent,
    shown: SubscriptionPreview | undefined,
  ) {
    if (event.type === 'quoted' && shown) return previewReady(shown)
    if (event.type === 'consentMissing')
      return track({ phase: 'pay_blocked', reason: 'reactivation_unconfirmed' })
    const failed = previewFailureOfPageEvent(event)
    if (failed) track(failed)
  }

  function ended(
    kind: CheckoutEndingKind,
    attribution: CheckoutEndingAttribution | undefined,
  ) {
    if (kind === lastEnding) return
    lastEnding = kind
    track({
      phase: 'ended',
      ending_kind: kind,
      ...(attribution !== undefined && { attribution }),
    })
  }

  function resumed() {
    lastEnding = undefined
  }

  function abandoned(exit: CheckoutExit) {
    if (left || lastEnding !== undefined || lastPhase === undefined) return
    left = true
    track({ phase: 'abandoned', last_phase: lastPhase, exit })
  }

  return {
    enter,
    track,
    ended,
    resumed,
    abandoned,
    submitted,
    submitSettled,
    operationIssued,
    methodSelected,
    promoEntryChanged,
    markPromoAutoApply,
    promoQuoted,
    quoted,
    observe,
  }
}
