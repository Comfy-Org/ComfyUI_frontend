import { describe, expect, it } from 'vitest'

import { getErrorSeverityTone } from './errorSeverityTone'

describe('error severity visual tones', () => {
  it.for<{
    severity: Parameters<typeof getErrorSeverityTone>[0]
    tone: string | undefined
  }>([
    { severity: 'error', tone: 'destructive' },
    { severity: 'missing', tone: 'warning' },
    { severity: 'warning', tone: 'warning' },
    { severity: 'notice', tone: 'secondary' },
    { severity: 'none', tone: undefined },
  ])('renders $severity with the $tone tone', ({ severity, tone }) => {
    expect(getErrorSeverityTone(severity)).toBe(tone)
  })
})
