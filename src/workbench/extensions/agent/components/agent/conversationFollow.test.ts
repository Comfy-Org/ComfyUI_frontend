import { describe, expect, it } from 'vitest'

import { INITIAL_FOLLOW_INTENT, nextFollowIntent } from './conversationFollow'
import type { FollowEvent, FollowIntent } from './conversationFollow'

const latest = INITIAL_FOLLOW_INTENT
const reading = nextFollowIntent(latest, { type: 'scrolled', atBottom: false })
const pausedA = nextFollowIntent(latest, {
  type: 'trace_toggled',
  traceId: 'a',
  open: true
})

describe('nextFollowIntent', () => {
  it.for<{
    name: string
    intent: FollowIntent
    event: FollowEvent
    expected: FollowIntent
  }>([
    {
      name: 'keeps latest identity when scrolled at bottom',
      intent: latest,
      event: { type: 'scrolled', atBottom: true },
      expected: latest
    },
    {
      name: 'keeps latest identity on reset_to_latest',
      intent: latest,
      event: { type: 'reset_to_latest' },
      expected: latest
    },
    {
      name: 'keeps latest identity on user_input away from bottom',
      intent: latest,
      event: { type: 'user_input', atBottom: false },
      expected: latest
    },
    {
      name: 'keeps latest identity on stray trace_settled',
      intent: latest,
      event: { type: 'trace_settled', traceId: 'a', atBottom: false },
      expected: latest
    },
    {
      name: 'keeps latest identity when a trace collapses while following',
      intent: latest,
      event: { type: 'trace_toggled', traceId: 'a', open: false },
      expected: latest
    },
    {
      name: 'moves latest to shared reading singleton when scrolled away',
      intent: latest,
      event: { type: 'scrolled', atBottom: false },
      expected: reading
    },
    {
      name: 'keeps reading identity when scrolled away repeatedly',
      intent: reading,
      event: { type: 'scrolled', atBottom: false },
      expected: reading
    },
    {
      name: 'keeps reading identity on user_input at bottom',
      intent: reading,
      event: { type: 'user_input', atBottom: true },
      expected: reading
    },
    {
      name: 'keeps reading identity on stray trace_settled',
      intent: reading,
      event: { type: 'trace_settled', traceId: 'a', atBottom: true },
      expected: reading
    },
    {
      name: 'returns shared latest singleton when scrolled back to bottom',
      intent: reading,
      event: { type: 'scrolled', atBottom: true },
      expected: latest
    },
    {
      name: 'returns shared latest singleton on reset_to_latest from reading',
      intent: reading,
      event: { type: 'reset_to_latest' },
      expected: latest
    },
    {
      name: 'keeps paused identity on scroll at bottom',
      intent: pausedA,
      event: { type: 'scrolled', atBottom: true },
      expected: pausedA
    },
    {
      name: 'keeps paused identity on scroll away from bottom',
      intent: pausedA,
      event: { type: 'scrolled', atBottom: false },
      expected: pausedA
    },
    {
      name: 'keeps paused identity when a different trace settles',
      intent: pausedA,
      event: { type: 'trace_settled', traceId: 'b', atBottom: true },
      expected: pausedA
    },
    {
      name: 'keeps paused identity when the same trace toggles again',
      intent: pausedA,
      event: { type: 'trace_toggled', traceId: 'a', open: false },
      expected: pausedA
    },
    {
      name: 'returns shared latest singleton when active trace settles at bottom',
      intent: pausedA,
      event: { type: 'trace_settled', traceId: 'a', atBottom: true },
      expected: latest
    },
    {
      name: 'returns shared reading singleton when active trace settles away from bottom',
      intent: pausedA,
      event: { type: 'trace_settled', traceId: 'a', atBottom: false },
      expected: reading
    },
    {
      name: 'returns shared latest singleton on user_input at bottom while paused',
      intent: pausedA,
      event: { type: 'user_input', atBottom: true },
      expected: latest
    },
    {
      name: 'returns shared reading singleton on user_input away from bottom while paused',
      intent: pausedA,
      event: { type: 'user_input', atBottom: false },
      expected: reading
    },
    {
      name: 'returns shared latest singleton on reset_to_latest while paused',
      intent: pausedA,
      event: { type: 'reset_to_latest' },
      expected: latest
    }
  ])('$name', ({ intent, event, expected }) => {
    expect(nextFollowIntent(intent, event)).toBe(expected)
  })

  it.for<{
    name: string
    intent: FollowIntent
    event: FollowEvent
    expected: FollowIntent
  }>([
    {
      name: 'pauses for an opening trace from latest',
      intent: latest,
      event: { type: 'trace_toggled', traceId: 'a', open: true },
      expected: { kind: 'paused', traceId: 'a' }
    },
    {
      name: 'pauses for an opening trace from reading',
      intent: reading,
      event: { type: 'trace_toggled', traceId: 'a', open: true },
      expected: { kind: 'paused', traceId: 'a' }
    },
    {
      name: 'pauses for a collapsing trace from reading',
      intent: reading,
      event: { type: 'trace_toggled', traceId: 'a', open: false },
      expected: { kind: 'paused', traceId: 'a' }
    },
    {
      name: 'replaces the paused trace when another trace toggles',
      intent: pausedA,
      event: { type: 'trace_toggled', traceId: 'b', open: false },
      expected: { kind: 'paused', traceId: 'b' }
    }
  ])('$name', ({ intent, event, expected }) => {
    expect(nextFollowIntent(intent, event)).toEqual(expected)
  })
})
