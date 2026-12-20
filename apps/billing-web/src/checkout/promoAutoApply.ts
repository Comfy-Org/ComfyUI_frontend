import type { ServedPromotion } from '@/config/checkoutUi'

const STORAGE_KEY = 'comfy.billing-web.checkout-promo-auto-applied.v1'

export function autoAppliesCode(
  promotion: ServedPromotion | null,
  code: string | undefined,
): boolean {
  return (
    promotion?.autoApply === true &&
    code?.trim().toUpperCase() === promotion.promotionCode.toUpperCase()
  )
}

export function createAutoApplyClaim(
  identity: () => string,
  storage: () => Storage = () => globalThis.sessionStorage,
): () => boolean {
  return () => {
    try {
      const store = storage()
      const checkout = identity()
      const claimed = claimedCheckouts(store.getItem(STORAGE_KEY))
      if (claimed.includes(checkout)) return false
      store.setItem(STORAGE_KEY, JSON.stringify([...claimed, checkout]))
      return true
    } catch {
      return false
    }
  }
}

function claimedCheckouts(raw: string | null): string[] {
  if (raw === null) return []
  const value: unknown = JSON.parse(raw)
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}
