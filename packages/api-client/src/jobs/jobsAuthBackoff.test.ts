import { describe, expect, it } from 'vitest'

import { createJobsAuthBackoff } from './jobsAuthBackoff'

describe('createJobsAuthBackoff', () => {
  it('does not skip while healthy', () => {
    const gate = createJobsAuthBackoff()
    expect(gate.shouldSkip()).toBe(false)
    expect(gate.shouldSkip()).toBe(false)
  })

  it('reports only the first failure of an episode', () => {
    const gate = createJobsAuthBackoff()
    expect(gate.recordAuthFailure()).toBe(true)
    expect(gate.recordAuthFailure()).toBe(false)
    expect(gate.recordAuthFailure()).toBe(false)
  })

  it('suppresses calls between probes and widens the window as failures persist', () => {
    const gate = createJobsAuthBackoff()

    gate.recordAuthFailure()
    expect(gate.shouldSkip()).toBe(true)
    expect(gate.shouldSkip()).toBe(true)
    expect(gate.shouldSkip()).toBe(false)

    gate.recordAuthFailure()
    expect([1, 2, 3, 4, 5].map(() => gate.shouldSkip())).toEqual([
      true,
      true,
      true,
      true,
      false,
    ])
  })

  it('caps the suppression window at 32 skips and does not widen further', () => {
    const gate = createJobsAuthBackoff()
    const skipsBeforeProbe = () => {
      let skips = 0
      while (gate.shouldSkip()) skips++
      return skips
    }

    for (let i = 0; i < 5; i++) gate.recordAuthFailure()
    expect(skipsBeforeProbe()).toBe(32)

    gate.recordAuthFailure()
    expect(skipsBeforeProbe()).toBe(32)
  })

  it('clears backoff immediately on reset', () => {
    const gate = createJobsAuthBackoff()
    gate.recordAuthFailure()
    expect(gate.shouldSkip()).toBe(true)

    gate.reset()

    expect(gate.shouldSkip()).toBe(false)
    expect(gate.recordAuthFailure()).toBe(true)
  })
})
