import { describe, expect, it } from 'vitest'

import {
  recommendedScore,
  searchRankBoost,
  templateFreshness,
} from './templateRanking'

describe('searchRankBoost', () => {
  it('treats unset, zero and non-numeric ranks as the same neutral baseline', () => {
    expect(searchRankBoost(undefined)).toBe(0)
    expect(
      searchRankBoost(0),
      'tooling writes an explicit 0 for uncurated templates, so 0 must not demote',
    ).toBe(0)
    expect(searchRankBoost(Number.NaN)).toBe(0)
  })

  it('promotes on positive and demotes on negative, symmetrically', () => {
    expect(searchRankBoost(8)).toBeGreaterThan(0)
    expect(searchRankBoost(-8)).toBeCloseTo(-searchRankBoost(8), 10)
  })

  it('stays neutral inside the dead zone and engages just outside it', () => {
    for (const insideDeadZone of [1, 2, 3, 4, 5, -1, -5]) {
      expect(
        searchRankBoost(insideDeadZone),
        `rank ${insideDeadZone} is a retired 1-10 rank like the starter templates' 3 and must stay inert`,
      ).toBe(0)
    }
    expect(searchRankBoost(6)).toBeGreaterThan(0)
    expect(searchRankBoost(-6)).toBeLessThan(0)
  })

  it('increases with rank but saturates so out-of-range values stay bounded', () => {
    expect(searchRankBoost(1000)).toBeGreaterThan(searchRankBoost(8))
    expect(searchRankBoost(1_000_000)).toBe(1)
    expect(searchRankBoost(Number.MAX_SAFE_INTEGER)).toBe(1)
    expect(searchRankBoost(-1_000_000)).toBe(-1)
  })
})

describe('templateFreshness', () => {
  const now = Date.parse('2026-01-01T00:00:00Z')
  it.for([
    { date: '2026-01-01', freshness: 1 },
    { date: '2025-10-03', freshness: 0.5 },
    { date: '2020-01-01', freshness: 0.1 },
    { date: undefined, freshness: 0.5 },
    { date: 'not-a-date', freshness: 0.5 },
  ])('$date gives $freshness', ({ date, freshness }) => {
    expect(templateFreshness(date, now)).toBeCloseTo(freshness, 2)
  })
})

describe('recommendedScore', () => {
  const now = Date.parse('2026-01-01T00:00:00Z')
  it('weights usage 0.5, curation 0.3 and freshness 0.2', () => {
    expect(
      recommendedScore({ date: '2020-01-01', usage: 50 }, 100, now),
    ).toBeCloseTo(0.5 * 0.5 + 0.5 * 0.3 + 0.1 * 0.2, 5)
  })

  it('ignores usage when no template has usage', () => {
    expect(recommendedScore({ usage: 50 }, 0, now)).toBeCloseTo(
      0.5 * 0.3 + 0.5 * 0.2,
      5,
    )
  })
})
