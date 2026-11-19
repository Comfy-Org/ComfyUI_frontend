import { describe, expect, it } from 'vitest'

import type { HistoryMenuRow } from './chatHistoryMenu'
import {
  canvasChatMeta,
  chatMatchesQuery,
  filterRows,
  historyRows,
  relativeTime
} from './chatHistoryMenu'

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
    subtitle: 'CLIP Text Encode (Prompt) +1',
    nodeTitles: ['CLIP Text Encode (Prompt)', 'Load VAE']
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

  it('finds a chat by a node the line folds into "+1"', () => {
    expect(filterRows(rows, 'vae').map((r) => r.id)).toEqual(['b'])
  })

  it('shows every chat for an empty search, and none for no match', () => {
    expect(filterRows(rows, '  ')).toHaveLength(3)
    expect(filterRows(rows, 'lora')).toEqual([])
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
        id === 'canvas'
          ? {
              subtitle: 'KSampler',
              status: 'done',
              onWorkflow: false,
              nodeList: '',
              nodeTitles: ['KSampler']
            }
          : undefined
    )

    expect(merged).toEqual([
      {
        id: 'canvas',
        title: 'Blurry faces',
        updatedAt: NOW,
        subtitle: 'KSampler',
        status: 'done',
        onWorkflow: false,
        nodeList: '',
        nodeTitles: ['KSampler']
      },
      { id: 'old', title: 'Old', updatedAt: NOW - 50 }
    ])
  })

  describe('canvas chat node line', () => {
    const labels = {
      workflow: 'Workflow',
      removed: (name: string) => `${name} (removed)`
    }

    it('names a single node, with the node icon', () => {
      expect(
        canvasChatMeta(
          { nodeIds: ['1'], nodeTitles: ['KSampler'], status: 'done' },
          labels
        )
      ).toEqual({
        subtitle: 'KSampler',
        status: 'done',
        onWorkflow: false,
        nodeList: '',
        nodeTitles: ['KSampler']
      })
    })

    it('folds extra nodes into "+N" and lists them all, marking removed ones', () => {
      const meta = canvasChatMeta(
        {
          nodeIds: ['1', '2', '3'],
          nodeTitles: ['KSampler', 'Load VAE', 'VAE Decode'],
          removedIds: ['2'],
          status: 'waiting'
        },
        labels
      )
      expect(meta.subtitle).toBe('KSampler +2')
      expect(meta.nodeList).toBe('KSampler, Load VAE (removed), VAE Decode')
    })

    it('marks a lone removed node on the line itself', () => {
      expect(
        canvasChatMeta(
          {
            nodeIds: ['1'],
            nodeTitles: ['KSampler'],
            removedIds: ['1'],
            status: 'done'
          },
          labels
        ).subtitle
      ).toBe('KSampler (removed)')
    })

    it('uses the workflow line and icon for a chat about the whole workflow', () => {
      expect(
        canvasChatMeta({ nodeIds: [], nodeTitles: [], status: 'done' }, labels)
      ).toMatchObject({ subtitle: 'Workflow', onWorkflow: true, nodeList: '' })
    })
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

describe('chatMatchesQuery', () => {
  it('matches every word across title, node names and preview', () => {
    const meta = { nodeTitles: ['KSampler'], preview: 'Raise CFG to 6' }
    expect(chatMatchesQuery('Blurry faces', meta, 'ksampler cfg')).toBe(true)
    expect(chatMatchesQuery('Blurry faces', meta, 'blurry upscale')).toBe(false)
    expect(chatMatchesQuery('Anything', undefined, '  ')).toBe(true)
  })
})
