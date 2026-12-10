import { describe, expect, it } from 'vitest'

import type { OfferEvent, OfferState } from './compatibilityOfferState'
import { nextOfferState } from './compatibilityOfferState'

const visible: OfferEvent = { type: 'warningsShown', silent: false }
const silent: OfferEvent = { type: 'warningsShown', silent: true }
const offered: OfferEvent = { type: 'loadSettled', offered: true }
const notOffered: OfferEvent = { type: 'loadSettled', offered: false }
const revealed: OfferEvent = { type: 'revealed' }
const declined: OfferEvent = { type: 'declined' }

const table: [OfferState, OfferEvent, OfferState][] = [
  ['unseen', visible, 'awaitingLoad'],
  ['unseen', silent, 'settled'],
  ['unseen', offered, 'unseen'],
  ['unseen', notOffered, 'unseen'],
  ['unseen', revealed, 'unseen'],
  ['unseen', declined, 'declined'],

  ['awaitingLoad', visible, 'awaitingLoad'],
  ['awaitingLoad', silent, 'awaitingLoad'],
  ['awaitingLoad', offered, 'revealOwed'],
  ['awaitingLoad', notOffered, 'settled'],
  ['awaitingLoad', revealed, 'awaitingLoad'],
  ['awaitingLoad', declined, 'declined'],

  ['revealOwed', visible, 'revealOwed'],
  ['revealOwed', silent, 'revealOwed'],
  ['revealOwed', offered, 'revealOwed'],
  ['revealOwed', notOffered, 'revealOwed'],
  ['revealOwed', revealed, 'settled'],
  ['revealOwed', declined, 'declined'],

  ['settled', visible, 'settled'],
  ['settled', silent, 'settled'],
  ['settled', offered, 'settled'],
  ['settled', notOffered, 'settled'],
  ['settled', revealed, 'settled'],
  ['settled', declined, 'declined'],

  ['declined', visible, 'declined'],
  ['declined', silent, 'declined'],
  ['declined', offered, 'declined'],
  ['declined', notOffered, 'declined'],
  ['declined', revealed, 'declined'],
  ['declined', declined, 'declined']
]

describe('nextOfferState', () => {
  it.for(table)('%s + %o -> %s', ([state, event, next]) => {
    expect(nextOfferState(state, event)).toBe(next)
  })
})
