import { describe, expect, it } from 'vitest'

import type { TranscriptMessage } from './chatTranscript'
import {
  assistantPreview,
  messageParts,
  restoreMessages,
  upsertMessage,
} from './chatTranscript'

function message(text: string): TranscriptMessage {
  return { message_id: 'reply', kind: 'assistant', text, replacements: [] }
}

describe('chat transcript', () => {
  it('hides reasoning while streaming and uses a final reply to replace its preview', () => {
    expect(assistantPreview('private reasoning', { thinking: true })).toBe('')
    expect(assistantPreview('<think>private', { thinking: false })).toBe('')
    expect(assistantPreview('private</think>\nhello', { thinking: true })).toBe(
      'hello',
    )
    const messages = upsertMessage([message('hel')], message('hello'))
    expect(messages).toEqual([message('hello')])
  })

  it('uses Python code-point offsets for inline media after an emoji', () => {
    const value = message('Look 😀 <image>cat</image> done')
    value.replacements = [
      {
        start: 7,
        end: 25,
        items: [
          { kind: 'image', filename: 'cat.png', subfolder: '', type: 'temp' },
        ],
      },
    ]
    expect(messageParts(value)).toEqual([
      { key: 'text:0', text: 'Look 😀 ' },
      { key: 'media:7:25', items: value.replacements[0].items },
      { key: 'text:25', text: ' done' },
    ])
  })

  it.for([
    { start: 1, end: 2 },
    { start: 3, end: 5 },
    { start: 5, end: 4 },
    { start: 4, end: 4 },
    { start: 5, end: 10 },
  ])('skips invalid media range $start–$end and keeps later media', (range) => {
    const items = [
      { kind: 'image', filename: 'cat.png', subfolder: '', type: 'temp' },
    ] as const
    const media = [...items]
    expect(
      messageParts({
        ...message('abcdefghi'),
        replacements: [
          { start: 2, end: 4, items: media },
          { ...range, items: media },
          { start: 6, end: 8, items: media },
        ],
      }),
    ).toEqual([
      { key: 'text:0', text: 'ab' },
      { key: 'media:2:4', items: media },
      { key: 'text:4', text: 'ef' },
      { key: 'media:6:8', items: media },
      { key: 'text:8', text: 'i' },
    ])
  })

  it('restores saved text, drops unsaved entries and preserves available live media', () => {
    const current = message('<image>cat</image>')
    current.replacements = [
      {
        start: 0,
        end: 18,
        items: [
          { kind: 'image', filename: 'cat.png', subfolder: '', type: 'temp' },
        ],
      },
    ]
    const question = {
      message_id: 'question',
      kind: 'user' as const,
      text: 'Show me a cat',
    }
    const history = [
      question,
      { message_id: 'reply', kind: 'assistant' as const, text: current.text },
    ]
    const unsaved = { ...message('unsaved'), message_id: 'unsaved' }
    expect(restoreMessages(history, [current, unsaved])).toEqual([
      { ...question, historical: true, replacements: [] },
      { ...current, historical: true },
    ])
    const [, restoredReply] = restoreMessages(history, [unsaved])
    expect(messageParts(restoredReply)).toEqual([
      { key: 'text:0', text: '[Image]' },
    ])
  })

  it('shows a placeholder for unfinished assistant media without changing user text', () => {
    expect(messageParts(message('before <image>unfinished'))).toEqual([
      { key: 'text:0', text: 'before ⏳ Rendering image…' },
    ])
    expect(
      messageParts({ ...message('<image>literal'), kind: 'user' }),
    ).toEqual([{ key: 'text:0', text: '<image>literal' }])
  })
})
