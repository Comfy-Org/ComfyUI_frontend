import { describe, expect, it } from 'vitest'

import {
  restoreMissingSlots,
  revertEntriesMetadata,
  createEmptyIndex,
  getEntryByPath,
  getMostRecentKey,
  moveEntry,
  selectRedundantDrafts,
  removeEntry,
  removeKeys,
  removeOrphanedEntries,
  touchOrder,
  upsertEntry,
} from './draftCacheV2'
import { hashPath } from './hashUtil'

describe('draftCacheV2', () => {
  describe('createEmptyIndex', () => {
    it('creates index with version 2', () => {
      const index = createEmptyIndex()
      expect(index.v).toBe(2)
      expect(index.order).toEqual([])
      expect(index.entries).toEqual({})
    })
  })

  describe('touchOrder', () => {
    it('moves existing key to end', () => {
      expect(touchOrder(['a', 'b', 'c'], 'a')).toEqual(['b', 'c', 'a'])
    })

    it('adds new key to end', () => {
      expect(touchOrder(['a', 'b'], 'c')).toEqual(['a', 'b', 'c'])
    })

    it('handles empty order', () => {
      expect(touchOrder([], 'a')).toEqual(['a'])
    })
  })

  describe('upsertEntry', () => {
    it('adds new entry to empty index', () => {
      const index = createEmptyIndex()
      const { index: updated, evicted } = upsertEntry(
        index,
        'workflows/a.json',
        {
          name: 'a',
          isTemporary: true,
          updatedAt: Date.now(),
        },
      )

      expect(updated.order).toHaveLength(1)
      expect(Object.keys(updated.entries)).toHaveLength(1)
      expect(evicted).toEqual([])
    })

    it('updates existing entry and moves to end of order', () => {
      let index = createEmptyIndex()
      index = upsertEntry(index, 'workflows/a.json', {
        name: 'a',
        isTemporary: true,
        updatedAt: 1000,
      }).index
      index = upsertEntry(index, 'workflows/b.json', {
        name: 'b',
        isTemporary: true,
        updatedAt: 2000,
      }).index

      const keyA = hashPath('workflows/a.json')
      const keyB = hashPath('workflows/b.json')
      expect(index.order).toEqual([keyA, keyB])

      const { index: updated } = upsertEntry(index, 'workflows/a.json', {
        name: 'a-updated',
        isTemporary: false,
        updatedAt: 3000,
      })

      expect(updated.order).toEqual([keyB, keyA])
      expect(updated.entries[keyA].name).toBe('a-updated')
      expect(updated.entries[keyA].isTemporary).toBe(false)
    })

    it('evicts oldest entries when over limit', () => {
      let index = createEmptyIndex()
      const limit = 3

      for (let i = 0; i < limit; i++) {
        index = upsertEntry(
          index,
          `workflows/draft${i}.json`,
          { name: `draft${i}`, isTemporary: true, updatedAt: i },
          limit,
        ).index
      }

      expect(index.order).toHaveLength(3)

      const { index: updated, evicted } = upsertEntry(
        index,
        'workflows/new.json',
        { name: 'new', isTemporary: true, updatedAt: 100 },
        limit,
      )

      expect(updated.order).toHaveLength(3)
      expect(evicted).toHaveLength(1)
      expect(evicted[0]).toBe(hashPath('workflows/draft0.json'))
    })

    it('does not evict the entry being upserted', () => {
      let index = createEmptyIndex()

      index = upsertEntry(
        index,
        'workflows/only.json',
        { name: 'only', isTemporary: true, updatedAt: 1000 },
        1,
      ).index

      const { index: updated, evicted } = upsertEntry(
        index,
        'workflows/only.json',
        { name: 'only-updated', isTemporary: true, updatedAt: 2000 },
        1,
      )

      expect(updated.order).toHaveLength(1)
      expect(evicted).toHaveLength(0)
    })
  })

  describe('removeEntry', () => {
    it('removes existing entry', () => {
      let index = createEmptyIndex()
      index = upsertEntry(index, 'workflows/test.json', {
        name: 'test',
        isTemporary: true,
        updatedAt: Date.now(),
      }).index

      const { index: updated, removedKey } = removeEntry(
        index,
        'workflows/test.json',
      )

      expect(updated.order).toHaveLength(0)
      expect(Object.keys(updated.entries)).toHaveLength(0)
      expect(removedKey).toBe(hashPath('workflows/test.json'))
    })

    it('returns null for non-existent path', () => {
      const index = createEmptyIndex()
      const { index: updated, removedKey } = removeEntry(
        index,
        'workflows/missing.json',
      )

      expect(updated).toBe(index)
      expect(removedKey).toBeNull()
    })
  })

  describe('moveEntry', () => {
    it('moves entry to new path with new name', () => {
      let index = createEmptyIndex()
      index = upsertEntry(index, 'workflows/old.json', {
        name: 'old',
        isTemporary: true,
        updatedAt: 1000,
      }).index

      const result = moveEntry(
        index,
        'workflows/old.json',
        'workflows/new.json',
        'new',
      )

      expect(result).not.toBeNull()
      expect(result!.index.entries[result!.newKey].name).toBe('new')
      expect(result!.index.entries[result!.newKey].path).toBe(
        'workflows/new.json',
      )
      expect(getEntryByPath(result!.index, 'workflows/new.json')).toMatchObject(
        {
          name: 'new',
          path: 'workflows/new.json',
        },
      )
      expect(getEntryByPath(result!.index, 'workflows/old.json')).toBeNull()
    })

    it('keeps the entry in the slot it was written to', () => {
      let index = createEmptyIndex()
      index = upsertEntry(index, 'workflows/old.json', {
        name: 'old',
        isTemporary: true,
        updatedAt: 1000,
      }).index

      const result = moveEntry(
        index,
        'workflows/old.json',
        'workflows/new.json',
        'new',
      )

      expect(result!.oldKey).toBe(result!.newKey)
      expect(result!.newKey).toBe(hashPath('workflows/old.json'))
      expect(Object.keys(result!.index.entries)).toEqual([result!.newKey])
    })

    it('keeps the slot when the destination shares the source hash', () => {
      let index = createEmptyIndex()
      index = upsertEntry(index, 'workflows/ewip.json', {
        name: 'a',
        isTemporary: true,
        updatedAt: 1000,
      }).index

      const result = moveEntry(
        index,
        'workflows/ewip.json',
        'workflows/4hbab.json',
        'renamed',
      )

      expect(result!.oldKey).toBe(result!.newKey)
      expect(
        getEntryByPath(result!.index, 'workflows/4hbab.json'),
      ).toMatchObject({ name: 'renamed', path: 'workflows/4hbab.json' })
      expect(getEntryByPath(result!.index, 'workflows/ewip.json')).toBeNull()
    })

    it('returns null for non-existent source', () => {
      const index = createEmptyIndex()
      const result = moveEntry(
        index,
        'workflows/missing.json',
        'workflows/new.json',
        'new',
      )
      expect(result).toBeNull()
    })

    it('returns null when destination path already exists', () => {
      let index = createEmptyIndex()
      index = upsertEntry(index, 'workflows/a.json', {
        name: 'a',
        isTemporary: true,
        updatedAt: 1000,
      }).index
      index = upsertEntry(index, 'workflows/b.json', {
        name: 'b',
        isTemporary: true,
        updatedAt: 2000,
      }).index

      const result = moveEntry(
        index,
        'workflows/a.json',
        'workflows/b.json',
        'b-renamed',
      )
      expect(result).toBeNull()
    })

    it('moves entry to end of order', () => {
      let index = createEmptyIndex()
      index = upsertEntry(index, 'workflows/a.json', {
        name: 'a',
        isTemporary: true,
        updatedAt: 1000,
      }).index
      index = upsertEntry(index, 'workflows/b.json', {
        name: 'b',
        isTemporary: true,
        updatedAt: 2000,
      }).index

      const result = moveEntry(
        index,
        'workflows/a.json',
        'workflows/c.json',
        'c',
      )

      const keyB = hashPath('workflows/b.json')
      expect(result!.index.order).toEqual([keyB, result!.newKey])
    })
  })

  describe('restoreMissingSlots', () => {
    const path = 'workflows/a.json'
    const entry = { path, name: 'a', isTemporary: true, updatedAt: 10 }
    const batch = new Map([['slot', entry]])
    const read = () => ({ data: '{}', updatedAt: 10 })

    it('recovers a simultaneous insert without replacing the winning writer', () => {
      const current = upsertEntry(
        createEmptyIndex(),
        'workflows/b.json',
        entry,
        10,
        'other',
      ).index
      const restored = restoreMissingSlots(current, batch, read)
      expect(restored.order).toEqual(['other', 'slot'])
      expect(getEntryByPath(restored, path)).toEqual(entry)
    })

    it('does not reassign a renamed slot or a path moved to a different slot', () => {
      const moved = upsertEntry(
        createEmptyIndex(),
        'workflows/b.json',
        entry,
        10,
        'slot',
      ).index
      const reused = upsertEntry(
        createEmptyIndex(),
        path,
        entry,
        10,
        'other',
      ).index
      expect(restoreMissingSlots(moved, batch, read)).toBe(moved)
      expect(restoreMissingSlots(reused, batch, read)).toBe(reused)
    })

    it('ignores deleted and superseded payloads', () => {
      const current = createEmptyIndex()
      expect(restoreMissingSlots(current, batch, () => null)).toBe(current)
      expect(
        restoreMissingSlots(current, batch, () => ({
          ...read(),
          updatedAt: 11,
        })),
      ).toBe(current)
    })
  })

  describe('getMostRecentKey', () => {
    it('returns last key in order', () => {
      let index = createEmptyIndex()
      index = upsertEntry(index, 'workflows/a.json', {
        name: 'a',
        isTemporary: true,
        updatedAt: 1000,
      }).index
      index = upsertEntry(index, 'workflows/b.json', {
        name: 'b',
        isTemporary: true,
        updatedAt: 2000,
      }).index

      expect(getMostRecentKey(index)).toBe(hashPath('workflows/b.json'))
    })

    it('returns null for empty index', () => {
      expect(getMostRecentKey(createEmptyIndex())).toBeNull()
    })
  })

  describe('getEntryByPath', () => {
    it('returns entry for existing path', () => {
      let index = createEmptyIndex()
      index = upsertEntry(index, 'workflows/test.json', {
        name: 'test',
        isTemporary: true,
        updatedAt: 1000,
      }).index

      const entry = getEntryByPath(index, 'workflows/test.json')
      expect(entry).not.toBeNull()
      expect(entry!.name).toBe('test')
    })

    it('returns null for missing path', () => {
      const index = createEmptyIndex()
      expect(getEntryByPath(index, 'workflows/missing.json')).toBeNull()
    })
  })

  describe('removeOrphanedEntries', () => {
    it('removes entries without payloads', () => {
      let index = createEmptyIndex()
      index = upsertEntry(index, 'workflows/a.json', {
        name: 'a',
        isTemporary: true,
        updatedAt: 1000,
      }).index
      index = upsertEntry(index, 'workflows/b.json', {
        name: 'b',
        isTemporary: true,
        updatedAt: 2000,
      }).index

      const existingKeys = new Set([hashPath('workflows/a.json')])
      const cleaned = removeOrphanedEntries(index, existingKeys)

      expect(cleaned.order).toHaveLength(1)
      expect(Object.keys(cleaned.entries)).toHaveLength(1)
      expect(cleaned.entries[hashPath('workflows/a.json')]).toBeDefined()
    })

    it('preserves order of remaining entries', () => {
      let index = createEmptyIndex()
      index = upsertEntry(index, 'workflows/a.json', {
        name: 'a',
        isTemporary: true,
        updatedAt: 1000,
      }).index
      index = upsertEntry(index, 'workflows/b.json', {
        name: 'b',
        isTemporary: true,
        updatedAt: 2000,
      }).index
      index = upsertEntry(index, 'workflows/c.json', {
        name: 'c',
        isTemporary: true,
        updatedAt: 3000,
      }).index

      const keyA = hashPath('workflows/a.json')
      const keyC = hashPath('workflows/c.json')
      const existingKeys = new Set([keyA, keyC])
      const cleaned = removeOrphanedEntries(index, existingKeys)

      expect(cleaned.order).toEqual([keyA, keyC])
    })
  })

  it('selects only saved-identical drafts that are closed', () => {
    const drafts = [
      { key: 'unsaved', path: 'unsaved.json', data: '{}' },
      { key: 'closed', path: 'closed.json', data: '{"saved":true}' },
      { key: 'open', path: 'open.json', data: '{"saved":true}' },
    ]

    expect(
      selectRedundantDrafts(drafts, {
        matchesSaved: (_path, data) => data === '{"saved":true}',
        isOpen: (path) => path === 'open.json',
      }),
    ).toEqual([drafts[1]])
  })

  describe('removeKeys', () => {
    it('drops the named keys from order and entries', () => {
      const { index } = upsertEntry(createEmptyIndex(), 'a.json', {
        name: 'a',
        isTemporary: true,
        updatedAt: 1,
      })

      const result = removeKeys(index, [hashPath('a.json')])

      expect(result.order).toEqual([])
      expect(result.entries).toEqual({})
    })
  })

  describe('revertEntriesMetadata', () => {
    const indexAt = (revision: number) =>
      upsertEntry(
        createEmptyIndex(),
        'workflows/a.json',
        { name: 'stale', isTemporary: false, updatedAt: revision },
        Number.POSITIVE_INFINITY,
        'slot',
      ).index

    it('restores an entry a concurrent document rewound to an older revision', () => {
      const current = indexAt(100)
      const observed = new Map([
        [
          'slot',
          {
            path: 'workflows/a.json',
            name: 'newer',
            isTemporary: false,
            updatedAt: 300,
          },
        ],
      ])

      const repaired = revertEntriesMetadata(current, observed)

      expect(repaired).not.toBe(current)
      expect(repaired.entries.slot).toMatchObject({
        name: 'newer',
        updatedAt: 300,
      })
      expect(repaired.order).toEqual(current.order)
    })

    it('keeps stored metadata that is at least as new as the observation', () => {
      const current = indexAt(300)
      const older = new Map([
        [
          'slot',
          {
            path: 'workflows/a.json',
            name: 'older',
            isTemporary: false,
            updatedAt: 100,
          },
        ],
      ])
      const equal = new Map([
        [
          'slot',
          {
            path: 'workflows/a.json',
            name: 'tied',
            isTemporary: false,
            updatedAt: 300,
          },
        ],
      ])

      expect(revertEntriesMetadata(current, older)).toBe(current)
      expect(revertEntriesMetadata(current, equal)).toBe(current)
    })

    it('checks destinations against earlier changes in the same pass', () => {
      const initial = indexAt(100)
      const second = upsertEntry(
        initial,
        'workflows/b.json',
        { name: 'b', isTemporary: true, updatedAt: 90 },
        10,
        'second',
      ).index
      const target = {
        name: 'destination',
        isTemporary: true,
        path: 'workflows/c.json',
        updatedAt: 200,
      }
      const next = revertEntriesMetadata(
        second,
        new Map([
          ['slot', target],
          ['second', target],
        ]),
      )
      expect(next.entries.slot.path).toBe(target.path)
      expect(next.entries.second.path).toBe('workflows/b.json')
    })

    it('resolves a chain even when the occupied destination moves last', () => {
      const initial = indexAt(100)
      const second = upsertEntry(
        initial,
        'workflows/b.json',
        { name: 'b', isTemporary: true, updatedAt: 90 },
        10,
        'second',
      ).index
      const moved = {
        name: 'destination',
        isTemporary: true,
        path: 'workflows/c.json',
        updatedAt: 200,
      }
      const next = revertEntriesMetadata(
        second,
        new Map([
          ['slot', { ...moved, path: 'workflows/b.json' }],
          ['second', moved],
        ]),
      )
      expect(next.entries.slot.path).toBe('workflows/b.json')
      expect(next.entries.second.path).toBe('workflows/c.json')
    })

    it('never invents entries for keys the document dropped', () => {
      const base = indexAt(100)
      const repaired = revertEntriesMetadata(
        base,
        new Map([
          [
            'gone',
            {
              path: 'workflows/b.json',
              name: 'b',
              isTemporary: false,
              updatedAt: 300,
            },
          ],
        ]),
      )

      expect(repaired).toBe(base)
      expect(Object.keys(repaired.entries)).toEqual(['slot'])
    })
  })

  it('keeps move revisions strictly after the entry revision it replaces', () => {
    const future = Date.now() + 10_000
    const index = upsertEntry(
      createEmptyIndex(),
      'workflows/old.json',
      { name: 'old', isTemporary: false, updatedAt: future },
      Number.POSITIVE_INFINITY,
      'slot',
    ).index

    const moved = moveEntry(
      index,
      'workflows/old.json',
      'workflows/new.json',
      'new',
    )!

    // Concurrent-snapshot ordering relies on strict revision growth even when
    // the wall clock has not advanced between the two writes.
    expect(moved.index.entries.slot.updatedAt).toBe(future + 1)
  })
})
