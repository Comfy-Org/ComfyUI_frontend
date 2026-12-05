import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { AssistantMessage } from '@/workbench/extensions/agent/services/agent/agentMessageParts'

import { useAgentPromptQueueStore } from '@/workbench/extensions/agent/stores/agent/agentPromptQueueStore'

import { badgeShows, useCanvasSnippetStore } from './canvasSnippetStore'

const SAMPLER = [{ id: '3', title: 'KSampler' }]
const OUTPUT = [
  { id: '8', title: 'VAE Decode' },
  { id: '9', title: 'Save Image' }
]

function replyText(reply: AssistantMessage | undefined): string {
  return (reply?.parts ?? [])
    .flatMap((part) => (part.type === 'text' ? [part.text] : []))
    .join('')
}

describe('canvas snippets of the main chat', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    useCanvasSnippetStore().clear()
  })

  it('puts the question and a streaming reply into the main chat, then shows the result as unread', () => {
    const store = useCanvasSnippetStore()
    const snippet = store.ask('Make it sharper', SAMPLER)

    expect(store.entries.map((entry) => entry.role)).toEqual([
      'user',
      'assistant'
    ])
    expect(store.entries[0]).toMatchObject({
      text: 'Make it sharper',
      tags: ['KSampler']
    })
    expect(snippet.status).toBe('working')

    vi.advanceTimersByTime(1000)
    const { reply: partway } = store.exchangeOf(store.snippets[0])
    expect(partway?.streaming).toBe(true)
    expect(replyText(partway).length).toBeGreaterThan(0)

    vi.advanceTimersByTime(10_000)
    const [done] = store.snippets
    expect(done.status).toBe('done')
    expect(badgeShows(done)).toBe(true)
    expect(replyText(store.exchangeOf(done).reply)).toContain('KSampler')

    store.markRead(done.id)
    expect(badgeShows(store.snippets[0])).toBe(false)
  })

  it('keeps a needs-you badge until the question is answered, even when read', () => {
    const store = useCanvasSnippetStore()
    store.ask('Upscale this', OUTPUT)
    vi.advanceTimersByTime(10_000)
    const [asking] = store.snippets

    store.markRead(asking.id)
    expect(asking.status).toBe('needsYou')
    expect(badgeShows(store.snippets[0])).toBe(true)

    const askId = `ask-${asking.replyTurnId}`
    expect(store.ownsAsk(askId)).toBe(true)
    store.answer(askId, ['ultrasharp'])
    expect(store.snippets[0].status).toBe('working')

    vi.advanceTimersByTime(10_000)
    expect(store.snippets[0].status).toBe('done')
    expect(replyText(store.exchangeOf(store.snippets[0]).reply)).toContain(
      'Added 4x-UltraSharp after VAE Decode'
    )
  })

  it('fails with the error in the reply, and the badge stays until it is read', () => {
    const store = useCanvasSnippetStore()
    store.ask('Why is this failing?', SAMPLER)
    vi.advanceTimersByTime(10_000)

    const [failed] = store.snippets
    expect(failed.status).toBe('failed')
    expect(store.exchangeOf(failed).reply?.parts.at(-1)).toMatchObject({
      type: 'notice',
      level: 'error'
    })
    expect(badgeShows(failed)).toBe(true)
  })

  it('gives each node group its own snippet, and a follow-up keeps the same snippet in the same chat', () => {
    const store = useCanvasSnippetStore()
    store.ask('Make it sharper', SAMPLER)
    store.ask('What does this do?', OUTPUT)
    vi.advanceTimersByTime(10_000)
    const samplerSnippet = store.snippets.find((s) => s.nodeIds[0] === '3')!

    store.followUp(samplerSnippet.id, 'And faster?')

    expect(store.snippets).toHaveLength(2)
    expect(store.entries).toHaveLength(6)
    const again = store.snippets.find((s) => s.id === samplerSnippet.id)!
    expect(again.status).toBe('working')
    expect(store.exchangeOf(again).question).toBe('And faster?')
    expect(store.entries.at(-2)).toMatchObject({ tags: ['KSampler'] })
  })

  it.for(['working', 'done', 'needsYou', 'failed'] as const)(
    'seeds a %s snippet at once for review',
    (status) => {
      const store = useCanvasSnippetStore()
      store.seed('Make it sharper', SAMPLER, status)

      expect(store.snippets[0].status).toBe(status)
      expect(badgeShows(store.snippets[0])).toBe(true)
    }
  )

  it('queues a send while the chat is busy, in the panel queue, and starts it when the chat is free', () => {
    const store = useCanvasSnippetStore()
    const queue = useAgentPromptQueueStore()
    store.ask('Make it sharper', SAMPLER)
    const queued = store.ask('Tighten the output', OUTPUT)

    expect(queued.status).toBe('queued')
    expect(badgeShows(queued)).toBe(true)
    expect(queue.items.map((item) => item.text)).toEqual(['Tighten the output'])
    expect(queue.items[0].nodes.map((node) => node.title)).toEqual([
      'VAE Decode',
      'Save Image'
    ])
    expect(store.exchangeOf(queued).question).toBe('Tighten the output')
    expect(store.entries).toHaveLength(2)

    vi.advanceTimersByTime(2500)

    const started = store.snippets.find((s) => s.nodeIds[0] === '8')!
    expect(started.status).toBe('working')
    expect(queue.items).toHaveLength(0)
    expect(store.entries.at(-2)).toMatchObject({ text: 'Tighten the output' })
  })

  it('takes a queued message out of the queue and its badge off the canvas, from the card or the panel', () => {
    const store = useCanvasSnippetStore()
    const queue = useAgentPromptQueueStore()
    store.ask('Make it sharper', SAMPLER)
    const fromCard = store.ask('One', OUTPUT)
    const fromPanel = store.ask('Two', [{ id: '6', title: 'Prompt' }])

    store.removeQueued(fromCard.id)
    queue.deleteItem(queue.items[0].id)

    expect(queue.items).toHaveLength(0)
    expect(store.snippets.map((s) => s.id)).not.toContain(fromCard.id)
    expect(store.snippets.map((s) => s.id)).not.toContain(fromPanel.id)
  })

  it('counts a snippet read when its card opens, and when it finishes while open', () => {
    const store = useCanvasSnippetStore()
    const snippet = store.ask('Make it sharper', SAMPLER)
    store.open(snippet.id, null)
    vi.advanceTimersByTime(10_000)
    expect(badgeShows(store.snippets[0])).toBe(true)

    store.shut()
    store.open(snippet.id, null)

    expect(badgeShows(store.snippets[0])).toBe(false)
  })

  it('finds the active snippet for exactly these nodes, not a partial overlap or a read one', () => {
    const store = useCanvasSnippetStore()
    const snippet = store.ask('What does this do?', OUTPUT)

    expect(store.activeFor(['9', '8'])?.id).toBe(snippet.id)
    expect(store.activeFor(['8'])).toBeUndefined()
    expect(store.activeFor(['8', '9', '3'])).toBeUndefined()

    vi.advanceTimersByTime(10_000)
    store.open(snippet.id, null)
    store.shut()

    expect(store.activeFor(['8', '9'])).toBeUndefined()
  })
})
