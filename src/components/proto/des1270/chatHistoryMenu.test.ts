import { describe, expect, it } from 'vitest'

import type { HistoryMenuRow } from './chatHistoryMenu'
import { filterRows, historyRows, relativeTime } from './chatHistoryMenu'

const NOW = Date.UTC(2026, 10, 18, 12)
const rows: HistoryMenuRow[] = [
  {
    id: 'a',
    title: 'Blurry faces',
    updatedAt: NOW,
    subtitle: 'KSampler',
    status: 'waiting'
  },
  {
    id: 'b',
    title: 'What are these nodes',
    updatedAt: NOW - 1,
    subtitle: 'CLIP Text Encode (Prompt) +1'
  },
  { id: 'c', title: 'Portrait ideas', updatedAt: NOW - 2 }
]

describe('chat history menu', () => {
  it('filters by title', () => {
    expect(filterRows(rows, 'blurry').map((r) => r.id)).toEqual(['a'])
  })

  it('filters by node names, ignoring case', () => {
    expect(filterRows(rows, 'clip text').map((r) => r.id)).toEqual(['b'])
    expect(filterRows(rows, 'ksampler').map((r) => r.id)).toEqual(['a'])
  })

  it('shows every chat for an empty search, and none for no match', () => {
    expect(filterRows(rows, '  ')).toHaveLength(3)
    expect(filterRows(rows, 'vae')).toEqual([])
  })

  it('merges the history groups newest first with canvas chats’ node line and status', () => {
    const merged = historyRows(
      {
        current: [],
        today: [
          {
            id: 'old',
            title: 'Old',
            updatedAt: NOW - 50,
            titleSource: 'server'
          },
          {
            id: 'canvas',
            title: 'Blurry faces',
            updatedAt: NOW,
            titleSource: 'server'
          }
        ],
        yesterday: [],
        earlier: []
      },
      (id) =>
        id === 'canvas' ? { subtitle: 'KSampler', status: 'done' } : undefined
    )

    expect(merged).toEqual([
      {
        id: 'canvas',
        title: 'Blurry faces',
        updatedAt: NOW,
        subtitle: 'KSampler',
        status: 'done'
      },
      { id: 'old', title: 'Old', updatedAt: NOW - 50 }
    ])
  })

  it.for([
    { ago: 10_000, text: 'now' },
    { ago: 5 * 60_000, text: '5 minutes ago' },
    { ago: 4 * 24 * 3600_000, text: '4 days ago' },
    { ago: 8 * 24 * 3600_000, text: 'last week' }
  ])('says $text', ({ ago, text }) => {
    expect(relativeTime(NOW - ago, NOW, 'en')).toBe(text)
  })
})
