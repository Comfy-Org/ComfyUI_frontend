import { describe, expect, it } from 'vitest'

import { formatElapsed, formatRunningSubtitle } from './queueStatusFormat'

describe('formatElapsed', () => {
  it('formats minutes and padded seconds', () => {
    expect(formatElapsed(0)).toBe('0:00')
    expect(formatElapsed(84_000)).toBe('1:24')
    expect(formatElapsed(605_999)).toBe('10:05')
    expect(formatElapsed(3_700_000)).toBe('1:01:40')
  })

  it('never shows negative time', () => {
    expect(formatElapsed(-500)).toBe('0:00')
  })
})

describe('formatRunningSubtitle', () => {
  it('puts the percent before the elapsed time', () => {
    expect(formatRunningSubtitle(64, 84_000)).toBe('64% · 1:24')
  })

  it('shows only the percent before a start time is known', () => {
    expect(formatRunningSubtitle(64)).toBe('64%')
  })

  it('rounds the percent', () => {
    expect(formatRunningSubtitle(41.6, 0)).toBe('42% · 0:00')
  })
})
