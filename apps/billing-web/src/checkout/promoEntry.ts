import type { PreviewSubscribeResult } from '@comfyorg/account-core/billing'
import { matchesServerCode } from '@comfyorg/account-core/billing'
import type { BillingEntry } from '@comfyorg/billing-contract'

import type { CheckoutPage } from '@/checkout/checkoutPage'
import { isLocked } from '@/checkout/checkoutPage'

export type PromoRejection = 'invalid' | 'unchecked'

export type PromoEntry =
  | { readonly kind: 'idle' }
  | { readonly kind: 'editing'; readonly draft: string }
  | { readonly kind: 'applying'; readonly draft: string }
  | {
      readonly kind: 'rejected'
      readonly draft: string
      readonly reason: PromoRejection
    }
  | { readonly kind: 'applied'; readonly code: string }
  | { readonly kind: 'removing'; readonly code: string }

export type PromoEntryEvent =
  | { readonly type: 'opened' }
  | { readonly type: 'edited'; readonly draft: string }
  | { readonly type: 'dismissed' }
  | { readonly type: 'applyRequested' }
  | { readonly type: 'applyAccepted'; readonly code: string }
  | { readonly type: 'applyRejected'; readonly reason: PromoRejection }
  | { readonly type: 'removeRequested' }
  | { readonly type: 'removeSettled' }
  | { readonly type: 'removeFailed' }
  | { readonly type: 'expired' }

const IDLE: PromoEntry = { kind: 'idle' }

export type PromoPrefill = Pick<
  BillingEntry,
  'promotionCode' | 'unreadablePromotionCode'
>

export function initialPromoEntry(
  prefill: PromoPrefill | undefined,
  restored?: string,
): PromoEntry {
  if (restored !== undefined) return { kind: 'applied', code: restored }
  if (prefill?.promotionCode !== undefined)
    return { kind: 'editing', draft: prefill.promotionCode }
  const unreadable = prefill?.unreadablePromotionCode
  return unreadable === undefined || unreadable.trim() === ''
    ? IDLE
    : { kind: 'rejected', draft: unreadable, reason: 'invalid' }
}

type Kind = PromoEntry['kind']
type EntryOf<K extends Kind> = Extract<PromoEntry, { kind: K }>

const TYPING = ['editing', 'rejected'] as const

function isIn<K extends Kind>(
  entry: PromoEntry,
  kinds: readonly K[],
): entry is EntryOf<K> {
  return kinds.some((kind) => kind === entry.kind)
}

function from<K extends Kind>(
  entry: PromoEntry,
  kinds: readonly K[],
  next: (current: EntryOf<K>) => PromoEntry | undefined,
): PromoEntry {
  return isIn(entry, kinds) ? (next(entry) ?? entry) : entry
}

export function reducePromoEntry(
  entry: PromoEntry,
  event: PromoEntryEvent,
): PromoEntry {
  switch (event.type) {
    case 'opened':
      return from(entry, ['idle'], () => ({ kind: 'editing', draft: '' }))
    case 'edited':
      return from(entry, TYPING, () => ({
        kind: 'editing',
        draft: event.draft,
      }))
    case 'dismissed':
      return from(entry, TYPING, () => IDLE)
    case 'applyRequested':
      return from(entry, TYPING, ({ draft }) =>
        draft.trim() === ''
          ? undefined
          : { kind: 'applying', draft: draft.trim() },
      )
    case 'applyAccepted':
      return from(entry, ['applying'], () => ({
        kind: 'applied',
        code: event.code,
      }))
    case 'applyRejected':
      return from(entry, ['applying'], ({ draft }) => ({
        kind: 'rejected',
        draft,
        reason: event.reason,
      }))
    case 'removeRequested':
      return from(entry, ['applied'], ({ code }) => ({
        kind: 'removing',
        code,
      }))
    case 'removeSettled':
      return from(entry, ['removing'], () => IDLE)
    case 'removeFailed':
      return from(entry, ['removing'], ({ code }) => ({
        kind: 'applied',
        code,
      }))
    case 'expired':
      return from(entry, ['applied'], () => IDLE)
  }
}

export function hasUnappliedDraft(entry: PromoEntry): boolean {
  if (entry.kind === 'rejected') return entry.reason === 'unchecked'
  return entry.kind === 'editing' && entry.draft.trim() !== ''
}

const REFUSED_CODE_SERVER_CODES = [
  'PROMOTION_CODE_INVALID',
  'PROMOTION_CODE_INAPPLICABLE',
] as const

export function promoRejectionOf(
  result: Extract<PreviewSubscribeResult, { status: 'error' }>,
): PromoRejection {
  return 'serverCode' in result &&
    REFUSED_CODE_SERVER_CODES.some((code) => matchesServerCode(result, code))
    ? 'invalid'
    : 'unchecked'
}

export function promoEntryLive(
  page: CheckoutPage,
  payInFlight: boolean,
): boolean {
  return (
    page.kind === 'capture' &&
    !isLocked(page) &&
    page.outcome?.kind !== 'reconciling' &&
    !payInFlight
  )
}
