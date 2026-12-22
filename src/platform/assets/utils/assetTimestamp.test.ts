import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { parseAssetTimestamp } from './assetTimestamp'

describe(parseAssetTimestamp, () => {
  const originalTimeZone = process.env.TZ

  beforeAll(() => {
    process.env.TZ = 'America/New_York'
  })

  afterAll(() => {
    process.env.TZ = originalTimeZone
  })

  it.for([
    ['2026-03-01T12:30:00', '2026-03-01T12:30:00Z'],
    ['2026-03-01T12:30:00.123456', '2026-03-01T12:30:00.123Z'],
    ['2026-03-01T12:30:00Z', '2026-03-01T12:30:00Z'],
    ['2026-03-01T12:30:00+02:00', '2026-03-01T10:30:00Z'],
    ['2026-03-01T12:30:00-0500', '2026-03-01T17:30:00Z'],
    ['2026-03-01', '2026-03-01T00:00:00Z'],
  ])('reads %s as %s', ([value, expected]) => {
    expect(parseAssetTimestamp(value)).toBe(Date.parse(expected))
  })

  it('returns NaN for a value that is not a date', () => {
    expect(parseAssetTimestamp('not a date')).toBeNaN()
  })
})
