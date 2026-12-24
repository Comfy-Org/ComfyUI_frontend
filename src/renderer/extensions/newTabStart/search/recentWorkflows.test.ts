import { describe, expect, it } from 'vitest'

import {
  formatEditedAgo,
  matchRecentWorkflows,
  workflowFolder,
} from './recentWorkflows'

const NOW = Date.UTC(2026, 11, 1, 12, 0, 0)
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

describe('matchRecentWorkflows', () => {
  const rows = [
    { path: 'workflows/krea-street.json', editedAt: 3 },
    { path: 'workflows/portraits/hero-shot.json', editedAt: 9 },
    { path: 'workflows/tree-house.json', editedAt: 1 },
    { path: 'workflows/oak-tree.json', editedAt: 5 },
  ]
  const paths = (query: string, limit = 5) =>
    matchRecentWorkflows(rows, query, limit).map((row) => row.path)

  it('matches anywhere in the path, like the Workflows sidebar', () => {
    expect(paths('krea')).toEqual(['workflows/krea-street.json'])
    expect(paths('tree')).toContain('workflows/krea-street.json')
  })

  it('matches the folder too', () => {
    expect(paths('portraits')).toEqual(['workflows/portraits/hero-shot.json'])
  })

  it('needs every word of the query', () => {
    expect(paths('oak tree')).toEqual(['workflows/oak-tree.json'])
    expect(paths('oak house')).toEqual([])
  })

  it('lists the newest edit first and stops at the limit', () => {
    expect(paths('tree', 2)).toEqual([
      'workflows/oak-tree.json',
      'workflows/krea-street.json',
    ])
  })

  it('matches nothing for an empty query', () => {
    expect(paths('  ')).toEqual([])
  })
})

describe('formatEditedAgo', () => {
  const justNow = 'just now'
  const at = (ago: number) => formatEditedAgo(NOW - ago, { now: NOW, justNow })

  it('says just now inside the first minute', () => {
    expect(at(20_000)).toBe(justNow)
  })

  it('uses minutes, hours and days for the last week', () => {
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
        timeZone: 'UTC',
      }),
    ).toBe('Nov 20')
  })
})

describe('workflowFolder', () => {
  it.for([
    { path: 'workflows/client/acme/hero.json', folder: 'client/acme' },
    { path: 'workflows/hero.json', folder: undefined },
  ])('reads $folder from $path', ({ path, folder }) => {
    expect(workflowFolder(path)).toBe(folder)
  })
})
