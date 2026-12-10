export type OfferState =
  | 'unseen'
  | 'awaitingLoad'
  | 'revealOwed'
  | 'settled'
  | 'declined'

export type OfferEvent =
  | { type: 'warningsShown'; silent: boolean }
  | { type: 'loadSettled'; offered: boolean }
  | { type: 'revealed' }
  | { type: 'declined' }

/**
 * A workflow's offer: its first warnings pass decides whether its load owes
 * the Issues reveal. A silent pass settles it; a visible one waits until the
 * replacements are loaded and no node types may still arrive.
 */
export function nextOfferState(
  state: OfferState,
  event: OfferEvent
): OfferState {
  switch (event.type) {
    case 'warningsShown':
      if (state !== 'unseen') return state
      return event.silent ? 'settled' : 'awaitingLoad'
    case 'loadSettled':
      if (state !== 'awaitingLoad') return state
      return event.offered ? 'revealOwed' : 'settled'
    case 'revealed':
      return state === 'revealOwed' ? 'settled' : state
    case 'declined':
      return 'declined'
  }
}
