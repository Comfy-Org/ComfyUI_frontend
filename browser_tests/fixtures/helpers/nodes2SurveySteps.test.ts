import { describe, expect, it, vi } from 'vitest'

import { probeEachTarget, timed } from '@e2e/fixtures/helpers/nodes2SurveySteps'
import type {
  ElapsedMs,
  ProbeTarget
} from '@e2e/reporters/nodes2Acceptance/layout'

function elapsed(): ElapsedMs {
  return { create: 0, settle: 0, measure: 0, probes: 0 }
}

function clockTicking(byMs: number) {
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => (now += byMs))
}

describe('timed', () => {
  it('adds the time of a phase that returns', async () => {
    clockTicking(5)
    const elapsedMs = elapsed()

    await expect(timed(elapsedMs, 'measure', async () => 'done')).resolves.toBe(
      'done'
    )

    expect(elapsedMs).toEqual({ ...elapsed(), measure: 5 })
  })

  it('adds the time of a phase that throws, and rethrows', async () => {
    clockTicking(7)
    const elapsedMs = elapsed()

    await expect(
      timed(elapsedMs, 'create', async () => {
        throw new Error('placement failed')
      })
    ).rejects.toThrow('placement failed')

    expect(elapsedMs).toEqual({ ...elapsed(), create: 7 })
  })
})

describe('probeEachTarget', () => {
  const targets: ProbeTarget[] = [
    { target: 'first', x: 0.5, y: 0.5 },
    { target: 'second', x: 0.2, y: 0.2 }
  ]

  it('keeps a failed probe as unavailable and records its error before later page errors', async () => {
    const errors: string[] = []

    const probes = await probeEachTarget(targets, errors, async (target) => {
      if (target.target === 'first') throw new Error('first probe crashed')
      errors.push('page error during the second probe')
      return { ...target, changed: ['widget value'], popup: false, pixels: 9 }
    })

    expect(errors).toEqual([
      'Error: first probe crashed',
      'page error during the second probe'
    ])
    expect(probes).toEqual([
      {
        ...targets[0],
        changed: [],
        popup: false,
        pixels: 0,
        unavailable: 'Error: first probe crashed'
      },
      { ...targets[1], changed: ['widget value'], popup: false, pixels: 9 }
    ])
  })
})
