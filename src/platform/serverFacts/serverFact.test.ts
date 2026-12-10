import { describe, expect, it } from 'vitest'

import { pendingServerFact } from './pendingServerFact'
import type { ServerFact } from './serverFact'
import { narrowServerFact, receiveServerFact } from './serverFact'

type InviteGate = ServerFact<'can_invite_members'>

function gateInputs(local: boolean, cloud: boolean) {
  return {
    invite: receiveServerFact('can_invite_members', true),
    manage: receiveServerFact('can_manage_members', false),
    local,
    cloud
  }
}

describe('ServerFact', () => {
  it('rejects a recombined fact at a gate typed as the fact', () => {
    const { invite, manage, local, cloud } = gateInputs(true, false)

    // @ts-expect-error
    const localFlagGrantsFact: InviteGate = invite || local
    // @ts-expect-error
    const otherFactDecidesToo: InviteGate = invite && manage
    // @ts-expect-error
    const buildPicksAnswer: InviteGate = cloud ? invite : local
    // @ts-expect-error
    const narrowedOutsideNarrowServerFact: InviteGate = invite && !local
    // @ts-expect-error
    const negationAsksAnotherQuestion: InviteGate = !invite
    // @ts-expect-error
    const plainBooleanIsNoFact: InviteGate = local
    // @ts-expect-error
    const otherFieldAnswers: InviteGate = manage

    expect([
      localFlagGrantsFact,
      otherFactDecidesToo,
      buildPicksAnswer,
      narrowedOutsideNarrowServerFact,
      negationAsksAnotherQuestion,
      plainBooleanIsNoFact
    ]).toEqual([true, false, true, false, false, true])
    expect(otherFieldAnswers).toBe(false)
  })

  it.for([
    { fact: true, localAllows: true, rendered: true },
    { fact: true, localAllows: false, rendered: false },
    { fact: false, localAllows: true, rendered: false },
    { fact: false, localAllows: false, rendered: false }
  ])(
    'lets local state withhold but never grant (fact $fact, local $localAllows)',
    ({ fact, localAllows, rendered }) => {
      const gate: InviteGate = narrowServerFact(
        receiveServerFact('can_invite_members', fact),
        localAllows
      )
      expect(gate).toBe(rendered)
    }
  )

  it('yields a fact from the pending bridge only for the gate it fills', () => {
    const { local, cloud } = gateInputs(true, true)
    const bridged: InviteGate = pendingServerFact('BE-123', local && cloud)
    const unplaced = pendingServerFact('BE-123', local)

    // @ts-expect-error
    const gateFilledAfterTheBridge: InviteGate = unplaced

    expect(bridged).toBe(true)
    expect(gateFilledAfterTheBridge).toBe(true)
  })

  it('reads as the value it carries', () => {
    const rendered: boolean = receiveServerFact('can_invite_members', false)
    expect(rendered).toBe(false)
  })
})
