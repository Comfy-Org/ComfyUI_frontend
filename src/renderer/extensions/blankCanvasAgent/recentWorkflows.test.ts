import { describe, expect, it } from 'vitest'

import {
  formatEditedAgo,
  recentRowsThatFit,
  matchSavedWorkflows,
  pickRecentWorkflows,
  workflowFolder
} from './recentWorkflows'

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

describe('matchSavedWorkflows', () => {
  const rows = [
    { path: 'workflows/krea-street.json', name: 'krea-street', editedAt: 3 },
    {
      path: 'workflows/portraits/hero-shot.json',
      name: 'hero-shot',
      editedAt: 9
    },
    { path: 'workflows/tree-house.json', name: 'tree-house', editedAt: 1 },
    { path: 'workflows/street-tree.json', name: 'street-tree', editedAt: 2 },
    { path: 'workflows/oak-tree.json', name: 'oak-tree', editedAt: 5 }
  ]

  it('matches a word anywhere in the name, as Mar does ("tree" finds krea-street)', () => {
    expect(matchSavedWorkflows(rows, 'krea').map((row) => row.name)).toEqual([
      'krea-street'
    ])
    expect(
      matchSavedWorkflows(rows, 'tree', { limit: 5 }).map((row) => row.name)
    ).toContain('krea-street')
  })

  it('matches the folder path too', () => {
    expect(
      matchSavedWorkflows(rows, 'portraits').map((row) => row.name)
    ).toEqual(['hero-shot'])
  })

  it('needs every meaningful word, ignoring filler', () => {
    expect(
      matchSavedWorkflows(rows, 'make an oak tree').map((row) => row.name)
    ).toEqual(['oak-tree'])
    expect(matchSavedWorkflows(rows, 'make it for me')).toEqual([])
  })

  it('shows at most two, most recently edited first', () => {
    expect(matchSavedWorkflows(rows, 'tree').map((row) => row.name)).toEqual([
      'oak-tree',
      'krea-street'
    ])
  })
})

describe('recentRowsThatFit', () => {
  it.for([
    { case: 'plenty of room', available: 400, fits: 5 },
    { case: 'room for three rows', available: 150, fits: 3 },
    { case: 'not even one row', available: 40, fits: 0 },
    { case: 'no room at all', available: -20, fits: 0 }
  ])('shows $fits rows with $case', ({ available, fits }) => {
    expect(recentRowsThatFit({ available, rowHeight: 48, max: 5 })).toBe(fits)
  })
})

describe('workflowFolder', () => {
  it.for([
    { path: 'workflows/client/acme/hero.json', folder: 'client/acme' },
    { path: 'workflows/hero.json', folder: undefined },
    { path: undefined, folder: undefined }
  ])('reads $folder from $path', ({ path, folder }) => {
    expect(workflowFolder(path)).toBe(folder)
  })
})
