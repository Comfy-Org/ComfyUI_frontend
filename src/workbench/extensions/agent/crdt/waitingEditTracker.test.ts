import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  WAITING_EDIT_THRESHOLD_MS,
  createWaitingEditTracker
} from './waitingEditTracker'

describe('createWaitingEditTracker', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('marks a workflow only after its edit stays unacknowledged past the threshold', () => {
    const tracker = createWaitingEditTracker()
    tracker.update(['wf-a'])
    vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS - 1)
    expect([...tracker.waiting.value]).toEqual([])
    vi.advanceTimersByTime(1)
    expect([...tracker.waiting.value]).toEqual(['wf-a'])
  })

  it('never marks an edit that settles before the threshold', () => {
    const tracker = createWaitingEditTracker()
    tracker.update(['wf-a'])
    vi.advanceTimersByTime(500)
    tracker.update([])
    vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS * 2)
    expect(tracker.waiting.value.size).toBe(0)
  })

  it('clears the mark once the held edits settle', () => {
    const tracker = createWaitingEditTracker()
    tracker.update(['wf-a', 'wf-b'])
    vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS)
    expect([...tracker.waiting.value]).toEqual(
      expect.arrayContaining(['wf-a', 'wf-b'])
    )
    expect(tracker.waiting.value.size).toBe(2)
    tracker.update(['wf-b'])
    expect([...tracker.waiting.value]).toEqual(['wf-b'])
  })

  it('keeps the first pending time while the workflow stays pending', () => {
    const tracker = createWaitingEditTracker()
    tracker.update(['wf-a'])
    vi.advanceTimersByTime(6_000)
    tracker.update(['wf-a', 'wf-b'])
    vi.advanceTimersByTime(4_000)
    expect([...tracker.waiting.value]).toEqual(['wf-a'])
    vi.advanceTimersByTime(6_000)
    expect([...tracker.waiting.value]).toEqual(
      expect.arrayContaining(['wf-a', 'wf-b'])
    )
    expect(tracker.waiting.value.size).toBe(2)
  })

  it('restarts the clock on each acknowledgement, so a quickly acked stream never shows waiting', () => {
    const tracker = createWaitingEditTracker()
    tracker.update(['wf-a'])
    for (let edit = 0; edit < 12; edit++) {
      vi.advanceTimersByTime(900)
      tracker.acknowledged('wf-a')
      tracker.update(['wf-a'])
    }
    expect(tracker.waiting.value.size).toBe(0)
  })

  it('clears an existing mark when the agent acknowledges a batch and the rest is fresh', () => {
    const tracker = createWaitingEditTracker()
    tracker.update(['wf-a'])
    vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS)
    expect([...tracker.waiting.value]).toEqual(['wf-a'])
    tracker.acknowledged('wf-a')
    expect(tracker.waiting.value.size).toBe(0)
    vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS)
    expect([...tracker.waiting.value]).toEqual(['wf-a'])
  })

  it('ignores an acknowledgement for a workflow with nothing pending', () => {
    const tracker = createWaitingEditTracker()
    tracker.acknowledged('wf-a')
    vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS)
    expect(tracker.waiting.value.size).toBe(0)
  })

  it('does not replace the set when membership is unchanged', () => {
    const tracker = createWaitingEditTracker()
    tracker.update(['wf-a'])
    vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS)
    const marked = tracker.waiting.value
    tracker.update(['wf-a'])
    expect(tracker.waiting.value).toBe(marked)
  })

  it('stops marking after destroy', () => {
    const tracker = createWaitingEditTracker()
    tracker.update(['wf-a'])
    tracker.destroy()
    vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS)
    tracker.update(['wf-b'])
    vi.advanceTimersByTime(WAITING_EDIT_THRESHOLD_MS)
    expect(tracker.waiting.value.size).toBe(0)
  })
})
