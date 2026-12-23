import { describe, expect, it } from 'vitest'

import { isSurveyActive } from './surveyActivity'

const NOW = Date.parse('2027-01-15T12:00:00Z')

describe('isSurveyActive', () => {
  it('is active when enabled is not set and there is no expiry', () => {
    expect(isSurveyActive({}, NOW)).toBe(true)
  })

  it('is inactive when enabled is false', () => {
    expect(isSurveyActive({ enabled: false }, NOW)).toBe(false)
  })

  it('is active before its expiry', () => {
    expect(isSurveyActive({ expiresAt: '2027-02-01T00:00:00Z' }, NOW)).toBe(
      true,
    )
  })

  it('is inactive from its expiry onward', () => {
    expect(isSurveyActive({ expiresAt: '2027-01-15T12:00:00Z' }, NOW)).toBe(
      false,
    )
    expect(isSurveyActive({ expiresAt: '2027-01-01T00:00:00Z' }, NOW)).toBe(
      false,
    )
  })

  it('treats an unreadable expiry as expired', () => {
    expect(isSurveyActive({ expiresAt: 'next spring' }, NOW)).toBe(false)
  })

  it('treats an impossible calendar date as expired', () => {
    expect(isSurveyActive({ expiresAt: '2027-02-30T00:00:00Z' }, NOW)).toBe(
      false,
    )
  })

  it('treats an expiry without a UTC Z suffix as expired', () => {
    expect(isSurveyActive({ expiresAt: '2027-02-01' }, NOW)).toBe(false)
    expect(isSurveyActive({ expiresAt: '2027-02-01T00:00:00' }, NOW)).toBe(
      false,
    )
  })

  it('accepts minute and millisecond precision', () => {
    expect(isSurveyActive({ expiresAt: '2027-02-01T00:00Z' }, NOW)).toBe(true)
    expect(isSurveyActive({ expiresAt: '2027-02-01T00:00:00.000Z' }, NOW)).toBe(
      true,
    )
  })

  it('stays inactive when disabled even before its expiry', () => {
    expect(
      isSurveyActive(
        { enabled: false, expiresAt: '2027-02-01T00:00:00Z' },
        NOW,
      ),
    ).toBe(false)
  })
})
