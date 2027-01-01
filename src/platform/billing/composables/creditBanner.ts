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

export function selectBanner(
  offer: StarterCredit,
  userId: string,
  copy: BannerCopy,
): CreditBanner | undefined {
  if (offer.state !== 'active') {
    if (copy.ended)
      return {
        offer,
        userId,
        message: 'ended_banner',
        reason: offer.state,
        text: copy.ended,
      }
    return
  }
  if (copy.low && offer.low_credit === true)
    return {
      offer,
      userId,
      message: 'low_banner',
      reason: 'low',
      text: copy.low,
    }
}
