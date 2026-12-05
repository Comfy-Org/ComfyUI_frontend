import type { TWidgetValue } from '@comfyorg/graph-model/widgets'

import { safeSessionStorage } from '@/base/storage/safeStorage'

export const LANDING_DRAFT_KEY = 'Comfy.SharedAppLanding.Draft'
export const SIGNED_IN_RETURN_KEY = 'Comfy.SignedOutPreview.ReturnShareId'

export interface LandingDraft {
  shareId: string
  values: Record<string, TWidgetValue>
}

export function sharePath(shareId: string): string {
  return `/?share=${encodeURIComponent(shareId)}`
}

export function signUpPath(shareId: string): string {
  return `/cloud/signup?previousFullPath=${encodeURIComponent(encodeURIComponent(sharePath(shareId)))}`
}

export function storeLandingDraft(draft: LandingDraft) {
  safeSessionStorage.setItem(LANDING_DRAFT_KEY, JSON.stringify(draft))
}

export function markGuestReturn(shareId: string) {
  safeSessionStorage.setItem(SIGNED_IN_RETURN_KEY, shareId)
}
