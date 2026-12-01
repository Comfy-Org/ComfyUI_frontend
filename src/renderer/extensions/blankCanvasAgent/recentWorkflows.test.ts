import { describe, expect, it } from 'vitest'

import { formatEditedAgo, pickRecentWorkflows } from './recentWorkflows'

const NOW = Date.UTC(2026, 11, 1, 12, 0, 0)
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

function saved(path: string, lastModified: number) {
  return { path, lastModified }
}

describe('pickRecentWorkflows', () => {
  it('lists the most recently edited workflows first', () => {
    const recents = pickRecentWorkflows(
      [
        saved('workflows/old.json', NOW - 3 * DAY),
        saved('workflows/new.json', NOW - MINUTE),
        saved('workflows/mid.json', NOW - HOUR)
      ],
      { limit: 5 }
    )

    expect(recents.map((w) => w.path)).toEqual([
      'workflows/new.json',
      'workflows/mid.json',
      'workflows/old.json'
    ])
  })

  it('leaves out the workflow open in this tab', () => {
    const recents = pickRecentWorkflows(
      [saved('workflows/a.json', NOW), saved('workflows/b.json', NOW - 1)],
      { limit: 5, excludePath: 'workflows/a.json' }
    )

    expect(recents.map((w) => w.path)).toEqual(['workflows/b.json'])
  })

  it('stops at the limit', () => {
    const many = Array.from({ length: 8 }, (_, i) =>
      saved(`workflows/${i}.json`, NOW - i)
    )

    expect(pickRecentWorkflows(many, { limit: 5 })).toHaveLength(5)
  })

  it('returns nothing for a user with no saved workflows', () => {
    expect(pickRecentWorkflows([], { limit: 5 })).toEqual([])
  })
})

describe('formatEditedAgo', () => {
  const justNow = 'just now'

  it('says just now inside the first minute', () => {
    expect(formatEditedAgo(NOW - 20_000, { now: NOW, justNow })).toBe(justNow)
  })

  it('uses minutes, hours and days for the last week', () => {
    const at = (ago: number) =>
      formatEditedAgo(NOW - ago, { now: NOW, justNow })

    expect(at(12 * MINUTE)).toBe('12m ago')
    expect(at(HOUR)).toBe('1h ago')
    expect(at(DAY)).toBe('yesterday')
    expect(at(3 * DAY)).toBe('3d ago')
  })

  it('falls back to the date after a week', () => {
    expect(
      formatEditedAgo(Date.UTC(2026, 10, 20, 12), {
        now: NOW,
        justNow,
        timeZone: 'UTC'
      })
    ).toBe('Nov 20')
  })
})
