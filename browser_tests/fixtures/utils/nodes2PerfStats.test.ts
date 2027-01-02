import {
  gestureFrameStats,
  keyLatencyPercentile,
  typingWithinRatio,
} from '@e2e/fixtures/utils/nodes2PerfStats'
import { describe, expect, it } from 'vitest'

describe('keyLatencyPercentile', () => {
  it('reads the slow keys when more than a tenth of them were reported', () => {
    expect(keyLatencyPercentile(Array(14).fill(120), 30, 90)).toBe(120)
  })

  it('reads the timing floor when too few keys were slow to be reported', () => {
    expect(keyLatencyPercentile([120, 40], 30, 90)).toBe(16)
  })
})

describe('typingWithinRatio', () => {
  it.for([
    [24, 32, true],
    [16, 24, true],
    [40, 48, true],
    [24, 40, false],
    [32, 80, false],
    [80, 96, true],
  ] as const)(
    'judges classic %i ms against Nodes 2.0 %i ms as within 1.2x: %s',
    ([classic, nodes2, within]) => {
      expect(typingWithinRatio(classic, nodes2, 1.2)).toBe(within)
    },
  )
})

describe('gesture frame evidence', () => {
  it('accepts fast measured frames without filtering diagnostic costs', () => {
    const stats = gestureFrameStats({
      steps: 1,
      frames: [1],
      intervals: [16.67],
    })

    expect(stats.mainThreadP95).toBe(1)
    expect(stats.p95).toBe(16.67)
  })

  it.for([
    { frames: [], intervals: [16] },
    { frames: [1], intervals: [] },
  ])('rejects missing evidence: %o', (sample) => {
    expect(() => gestureFrameStats({ steps: 1, ...sample })).toThrow(
      'the gesture produced no measurable frames',
    )
  })

  it.for([33.04, 40, 58])(
    'preserves the measured duration %s ms for threshold comparisons',
    (duration) => {
      const stats = gestureFrameStats({
        steps: 1,
        frames: [3],
        intervals: [duration],
      })

      expect(stats.p95).toBe(duration)
      expect(stats.max).toBe(duration)
    },
  )
})
