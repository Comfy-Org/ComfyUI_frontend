import type { AutoTopUpCardAction } from '@comfyorg/account-core/billing'

export function platformAutoTopUpPath(action: AutoTopUpCardAction) {
  return action === 'turn_on'
    ? '/profile/billing?auto_top_up=setup'
    : '/profile/billing'
}
