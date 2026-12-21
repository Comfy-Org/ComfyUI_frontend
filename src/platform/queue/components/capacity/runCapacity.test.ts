import { describe, expect, it } from 'vitest'

import type { CapacityOffer, RunCapacity } from './runCapacity'
import {
  capacityNoteKind,
  isUpgradeableWait,
  meterSegments,
  runButtonHint,
  runsStartedByUpgrade,
} from './runCapacity'

const toPro: CapacityOffer = { kind: 'upgrade', planName: 'Pro', limit: 5 }

function capacity(overrides: Partial<RunCapacity> = {}): RunCapacity {
  return {
    limit: 3,
    running: 3,
    waiting: 2,
    scope: 'plan',
    offer: toPro,
    ...overrides,
  }
}

describe('runsStartedByUpgrade', () => {
  it.for([
    { waiting: 2, offerLimit: 5, expected: 2 },
    { waiting: 4, offerLimit: 5, expected: 2 },
    { waiting: 0, offerLimit: 5, expected: 0 },
    { waiting: 3, offerLimit: 3, expected: 0 },
  ])(
    'starts $expected of $waiting waiting runs when the plan allows $offerLimit',
    ({ waiting, offerLimit, expected }) => {
      const offer: CapacityOffer = {
        kind: 'upgrade',
        planName: 'Pro',
        limit: offerLimit,
      }
      expect(runsStartedByUpgrade(capacity({ waiting, offer }))).toBe(expected)
    },
  )

  it('starts nothing when runs already fill the offered slots', () => {
    expect(runsStartedByUpgrade(capacity({ running: 5, waiting: 2 }))).toBe(0)
  })

  it('starts nothing when the offer is not an upgrade', () => {
    expect(
      runsStartedByUpgrade(capacity({ offer: { kind: 'contactSales' } })),
    ).toBe(0)
  })
})

describe('capacityNoteKind', () => {
  it.for([
    { name: 'room to spare', input: { running: 2 }, expected: null },
    {
      name: 'full with nothing waiting',
      input: { waiting: 0 },
      expected: null,
    },
    { name: 'full with runs waiting', input: {}, expected: 'upgrade' },
    {
      name: 'a member of a full workspace',
      input: { scope: 'workspace', offer: { kind: 'askOwner' } },
      expected: 'askOwner',
    },
    {
      name: 'an owner at the top plan',
      input: { scope: 'workspace', offer: { kind: 'contactSales' } },
      expected: 'contactSales',
    },
    { name: 'no offer', input: { offer: { kind: 'none' } }, expected: null },
    {
      name: 'a partner node limit, whatever the offer',
      input: { scope: 'partner', offer: { kind: 'none' } },
      expected: 'partnerInfo',
    },
    {
      name: 'an upgrade that starts nothing new',
      input: { offer: { kind: 'upgrade', planName: 'Pro', limit: 3 } },
      expected: null,
    },
  ] satisfies {
    name: string
    input: Partial<RunCapacity>
    expected: ReturnType<typeof capacityNoteKind>
  }[])('shows $expected for $name', ({ input, expected }) => {
    expect(capacityNoteKind(capacity(input))).toBe(expected)
  })
})

describe('runButtonHint', () => {
  it.for([
    { running: 0, expected: 'none' },
    { running: 2, expected: 'addsRun' },
    { running: 3, expected: 'willWait' },
  ])('is $expected with $running of 3 running', ({ running, expected }) => {
    expect(runButtonHint(capacity({ running }))).toBe(expected)
  })
})

describe('meterSegments', () => {
  it('fills one segment per running job', () => {
    expect(meterSegments(capacity({ running: 2 }))).toEqual([true, true, false])
  })

  it('caps filled segments at the limit', () => {
    expect(meterSegments(capacity({ running: 7 }))).toEqual([true, true, true])
  })

  it('draws a single bar past ten slots', () => {
    expect(meterSegments(capacity({ limit: 25, running: 12 }))).toEqual([])
  })
})

describe('isUpgradeableWait', () => {
  it.for([
    { reason: 'plan', expected: true },
    { reason: 'workspace', expected: true },
    { reason: 'partner', expected: false },
    { reason: 'provider', expected: false },
    { reason: 'machine', expected: false },
  ] as const)('is $expected for a $reason wait', ({ reason, expected }) => {
    expect(isUpgradeableWait(reason)).toBe(expected)
  })
})
