import { computed, shallowReadonly, shallowRef } from 'vue'

import type { PreviewSubscribeResult } from '@comfyorg/account-core/billing'

import type {
  PromoEntry,
  PromoEntryEvent,
  PromoPrefill,
} from '@/checkout/promoEntry'
import {
  hasUnappliedDraft,
  initialPromoEntry,
  promoRejectionOf,
  reducePromoEntry,
} from '@/checkout/promoEntry'
import type { PromoMemory, PromoRemoval } from '@/checkout/promoMemory'
import { codeToRemember } from '@/checkout/promoMemory'

interface CheckoutPromoOptions {
  readonly prefill: PromoPrefill | undefined
  readonly live: () => boolean
  readonly requote: (promotionCode?: string) => Promise<PreviewSubscribeResult>
  readonly memory: PromoMemory
  readonly removal?: PromoRemoval
}

export function useCheckoutPromo({
  prefill,
  live,
  requote,
  memory,
  removal,
}: CheckoutPromoOptions) {
  const entry = shallowRef<PromoEntry>(
    initialPromoEntry(
      prefill?.promotionCode !== undefined &&
        removal?.removed(prefill.promotionCode)
        ? undefined
        : prefill,
      memory.recall(),
    ),
  )

  function isCarriedCode(code: string): boolean {
    return (
      prefill?.promotionCode !== undefined &&
      code.toUpperCase() === prefill.promotionCode.trim().toUpperCase()
    )
  }

  function dispatch(event: PromoEntryEvent) {
    const kept = codeToRemember(entry.value)
    entry.value = reducePromoEntry(entry.value, event)
    const next = codeToRemember(entry.value)
    if (next !== kept) memory.keep(next)
  }

  function intend(event: PromoEntryEvent) {
    if (live()) dispatch(event)
  }

  async function apply() {
    const typed = entry.value
    if (!live() || (typed.kind !== 'editing' && typed.kind !== 'rejected'))
      return
    dispatch({ type: 'applyRequested' })
    const current = entry.value
    if (current.kind !== 'applying') return
    const result = await requote(current.draft)
    if (result.status === 'error') {
      dispatch({ type: 'applyRejected', reason: promoRejectionOf(result) })
      return
    }
    const code = result.value.promotion_code
    dispatch(
      code === undefined
        ? { type: 'applyRejected', reason: 'invalid' }
        : { type: 'applyAccepted', code },
    )
  }

  function holdsCarriedCode(): boolean {
    const current = entry.value
    return (
      current.kind === 'editing' &&
      prefill?.promotionCode !== undefined &&
      current.draft === prefill.promotionCode
    )
  }

  async function applyCarried(claim: () => boolean): Promise<boolean> {
    if (!holdsCarriedCode() || !live() || !claim()) return false
    await apply()
    return true
  }

  async function remove() {
    const current = entry.value
    if (!live() || current.kind !== 'applied') return
    dispatch({ type: 'removeRequested' })
    const result = await requote()
    dispatch({
      type: result.status === 'ok' ? 'removeSettled' : 'removeFailed',
    })
    if (result.status === 'ok' && isCarriedCode(current.code))
      removal?.remember(current.code)
  }

  return {
    entry: shallowReadonly(entry),
    busy: computed(
      () => entry.value.kind === 'applying' || entry.value.kind === 'removing',
    ),
    unapplied: computed(() => hasUnappliedDraft(entry.value)),
    appliedCode: computed(() =>
      entry.value.kind === 'applied' ? entry.value.code : undefined,
    ),
    open: () => intend({ type: 'opened' }),
    edit: (draft: string) => intend({ type: 'edited', draft }),
    dismiss: () => intend({ type: 'dismissed' }),
    apply,
    applyCarried,
    remove,
    expire: () => dispatch({ type: 'expired' }),
    withdraw: () => dispatch({ type: 'dismissed' }),
  }
}
