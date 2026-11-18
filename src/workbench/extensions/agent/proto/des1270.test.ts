import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  WORK_MS,
  ask,
  chatForNodes,
  chats,
  finish,
  forceFailed,
  forceWaiting,
  markSeen,
  openCardId,
  reply,
  resetChats
} from './des1270'

describe('DES-1270 fake canvas agent', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetChats()
  })

  it('works for 3 s, then finishes with an answer not seen yet', () => {
    const chat = ask(
      ['1', '2'],
      ['CLIP Text Encode', 'CLIP Text Encode'],
      'Why blurry?'
    )
    expect(chat.status).toBe('working')
    expect(chat.title).toBe('Blurry faces')

    vi.advanceTimersByTime(WORK_MS)

    expect(chats.value[0].status).toBe('done')
    expect(chats.value[0].messages.at(-1)?.role).toBe('assistant')
  })

  it('continues the chat for the same nodes instead of starting a new one', () => {
    ask(['1', '2'], ['A', 'B'], 'First')
    ask(['2', '1'], ['B', 'A'], 'Second')

    expect(chats.value).toHaveLength(1)
    expect(chatForNodes(['1', '2'])?.messages.map((m) => m.text)).toEqual([
      'First',
      'Second'
    ])
  })

  it('starts a separate chat for a different selection', () => {
    ask(['1'], ['A'], 'First')
    ask(['1', '2'], ['A', 'B'], 'Second')

    expect(chats.value).toHaveLength(2)
  })

  it('opening the card counts as seen, so green clears', () => {
    const { id } = ask(['1'], ['A'], 'Q')
    finish(id)
    expect(chats.value[0].status).toBe('done')

    markSeen(id)

    expect(chats.value[0].status).toBe('seen')
  })

  it('finishes as seen when its card is already open', () => {
    const { id } = ask(['1'], ['A'], 'Q')
    openCardId.value = id
    vi.advanceTimersByTime(WORK_MS)

    expect(chats.value[0].status).toBe('seen')
  })

  it('can be forced to wait for an answer or to fail', () => {
    const { id } = ask(['1'], ['A'], 'Q')
    forceWaiting(id)
    expect(chats.value[0].status).toBe('waiting')
    expect(chats.value[0].messages.at(-1)?.choices?.length).toBeGreaterThan(0)

    vi.advanceTimersByTime(WORK_MS)
    expect(chats.value[0].status).toBe('waiting')

    forceFailed(id)
    expect(chats.value[0].status).toBe('failed')
  })

  it('a reply sends the chat back to work', () => {
    const { id } = ask(['1'], ['A'], 'Q')
    forceWaiting(id)

    reply(id, 'Raise CFG to 7')

    expect(chats.value[0].status).toBe('working')
    expect(chats.value[0].messages.at(-1)).toEqual({
      role: 'user',
      text: 'Raise CFG to 7'
    })
  })
})
