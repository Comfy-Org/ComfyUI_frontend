import type { CreditMessage, StarterCredit } from './useStarterCredit'

export type CreditBanner = CreditMessage & { text: string }

export function dismissalKey({ userId, offer, message }: CreditMessage) {
  return JSON.stringify([
    'starterCredit.dismissed',
    userId,
    offer.workspace_id,
    offer.offer_ref,
    message,
  ])
}

export interface BannerCopy {
  low?: string
  ended?: string
}

function isLow(offer: StarterCredit) {
  return (
    offer.state === 'active' &&
    offer.low_credit === true &&
    offer.remaining_cents !== undefined &&
    offer.remaining_cents > 0 &&
    offer.expires_at !== undefined &&
    Date.parse(offer.expires_at) > Date.now()
  )
}

export function selectBanner(
  offer: StarterCredit,
  userId: string,
  copy: BannerCopy,
): CreditBanner | undefined {
  if (offer.state === 'expired' || offer.state === 'exhausted') {
    if (copy.ended && offer.remaining_cents === 0)
      return {
        offer,
        userId,
        message: 'ended_banner',
        reason: offer.state,
        text: copy.ended,
      }
    return
  }
  if (copy.low && isLow(offer))
    return {
      offer,
      userId,
      message: 'low_banner',
      reason: 'low',
      text: copy.low,
    }
}
