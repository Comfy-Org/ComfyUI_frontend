import { describe, expect, it } from 'vitest'

import { reduceConversationFollow } from './conversationFollow'
import type {
  ConversationFollowEvent,
  ConversationFollowIntent
} from './conversationFollow'

type Transition = {
  name: string
  intent: ConversationFollowIntent
  event: ConversationFollowEvent
  expected: ConversationFollowIntent
}

const latest: ConversationFollowIntent = { kind: 'latest' }
const reading: ConversationFollowIntent = { kind: 'reading' }
const pausedA: ConversationFollowIntent = {
  kind: 'paused',
  traceIds: new Set(['a'])
}
const pausedAB: ConversationFollowIntent = {
  kind: 'paused',
  traceIds: new Set(['a', 'b'])
}

describe('reduceConversationFollow', () => {
  it.for<Transition>([
    {
      name: 'scrolled at bottom',
      intent: latest,
      event: { type: 'scrolled', atEnd: true },
      expected: latest
    },
    {
      name: 'reset_to_latest',
      intent: latest,
      event: { type: 'reset_to_latest' },
      expected: latest
    },
    {
      name: 'user_input away from bottom',
      intent: latest,
      event: { type: 'user_input', atBottom: false },
      expected: latest
    },
    {
      name: 'stray trace_settled',
      intent: latest,
      event: { type: 'trace_settled', traceId: 'a', atBottom: false },
      expected: latest
    },
    {
      name: 'trace collapse',
      intent: latest,
      event: { type: 'trace_toggled', traceId: 'a', open: false },
      expected: latest
    },
    {
      name: 'scrolled away',
      intent: latest,
      event: { type: 'scrolled', atEnd: false },
      expected: reading
    },
    {
      name: 'scrolled away repeatedly',
      intent: reading,
      event: { type: 'scrolled', atEnd: false },
      expected: reading
    },
    {
      name: 'user_input at bottom',
      intent: reading,
      event: { type: 'user_input', atBottom: true },
      expected: reading
    },
    {
      name: 'stray trace_settled',
      intent: reading,
      event: { type: 'trace_settled', traceId: 'a', atBottom: true },
      expected: reading
    },
    {
      name: 'scrolled back to bottom',
      intent: reading,
      event: { type: 'scrolled', atEnd: true },
      expected: latest
    },
    {
      name: 'reset_to_latest',
      intent: reading,
      event: { type: 'reset_to_latest' },
      expected: latest
    },
    {
      name: 'scrolled at bottom',
      intent: pausedA,
      event: { type: 'scrolled', atEnd: true },
      expected: pausedA
    },
    {
      name: 'scrolled away',
      intent: pausedA,
      event: { type: 'scrolled', atEnd: false },
      expected: pausedA
    },
    {
      name: 'different trace settled',
      intent: pausedA,
      event: { type: 'trace_settled', traceId: 'b', atBottom: true },
      expected: pausedA
    },
    {
      name: 'same trace collapsed',
      intent: pausedA,
      event: { type: 'trace_toggled', traceId: 'a', open: false },
      expected: pausedA
    },
    {
      name: 'active trace settled at bottom',
      intent: pausedA,
      event: { type: 'trace_settled', traceId: 'a', atBottom: true },
      expected: latest
    },
    {
      name: 'active trace settled away',
      intent: pausedA,
      event: { type: 'trace_settled', traceId: 'a', atBottom: false },
      expected: reading
    },
    {
      name: 'user_input at bottom',
      intent: pausedA,
      event: { type: 'user_input', atBottom: true },
      expected: latest
    },
    {
      name: 'user_input away from bottom',
      intent: pausedA,
      event: { type: 'user_input', atBottom: false },
      expected: reading
    },
    {
      name: 'reset_to_latest',
      intent: pausedA,
      event: { type: 'reset_to_latest' },
      expected: latest
    },
    {
      name: 'unrelated trace settled',
      intent: pausedAB,
      event: { type: 'trace_settled', traceId: 'c', atBottom: true },
      expected: pausedAB
    }
  ])(
    '$intent.kind -> same $expected.kind object: $name',
    ({ intent, event, expected }) => {
      const next = reduceConversationFollow(intent, event)
      expect(next).toEqual(expected)
      expect(reduceConversationFollow(intent, event)).toBe(next)
    }
  )

  it.for<Transition>([
    {
      name: 'opening trace',
      intent: latest,
      event: { type: 'trace_toggled', traceId: 'a', open: true },
      expected: { kind: 'paused', traceIds: new Set(['a']) }
    },
    {
      name: 'opening trace',
      intent: reading,
      event: { type: 'trace_toggled', traceId: 'a', open: true },
      expected: { kind: 'paused', traceIds: new Set(['a']) }
    },
    {
      name: 'collapsing trace',
      intent: reading,
      event: { type: 'trace_toggled', traceId: 'a', open: false },
      expected: { kind: 'paused', traceIds: new Set(['a']) }
    },
    {
      name: 'pause adds collapsing trace b',
      intent: pausedA,
      event: { type: 'trace_toggled', traceId: 'b', open: false },
      expected: { kind: 'paused', traceIds: new Set(['a', 'b']) }
    },
    {
      name: 'pause adds opening trace b',
      intent: pausedA,
      event: { type: 'trace_toggled', traceId: 'b', open: true },
      expected: { kind: 'paused', traceIds: new Set(['a', 'b']) }
    },
    {
      name: 'second trace settles first',
      intent: pausedAB,
      event: { type: 'trace_settled', traceId: 'b', atBottom: true },
      expected: { kind: 'paused', traceIds: new Set(['a']) }
    },
    {
      name: 'first trace settles first',
      intent: pausedAB,
      event: { type: 'trace_settled', traceId: 'a', atBottom: true },
      expected: { kind: 'paused', traceIds: new Set(['b']) }
    }
  ])('$intent.kind -> $expected.kind: $name', ({ intent, event, expected }) => {
    expect(reduceConversationFollow(intent, event)).toEqual(expected)
  })
})
