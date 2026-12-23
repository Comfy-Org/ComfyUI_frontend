import { beforeEach, describe, expect, it, vi } from 'vitest'

const getSurveyConfig = vi.hoisted(() =>
  vi.fn<
    (featureId: string) => { enabled?: boolean; expiresAt?: string } | undefined
  >(),
)

vi.mock<unknown>(import('./surveyRegistry'), () => ({
  getSurveyConfig,
}))

describe('useSurveyFeatureTracking', () => {
  beforeEach(() => {
    vi.resetModules()
  })

  it('tracks usage when config is enabled', async () => {
    getSurveyConfig.mockReturnValue({ enabled: true })

    const { useSurveyFeatureTracking } =
      await import('./useSurveyFeatureTracking')
    const { trackFeatureUsed, useCount } =
      useSurveyFeatureTracking('test-feature')

    expect(useCount.value).toBe(0)

    trackFeatureUsed()

    expect(useCount.value).toBe(1)
  })

  it('does not track when config is disabled', async () => {
    getSurveyConfig.mockReturnValue({ enabled: false })

    const { useSurveyFeatureTracking } =
      await import('./useSurveyFeatureTracking')
    const { trackFeatureUsed, useCount } =
      useSurveyFeatureTracking('disabled-feature')

    trackFeatureUsed()

    expect(useCount.value).toBe(0)
  })

  it('does not track when the survey has expired', async () => {
    getSurveyConfig.mockReturnValue({ expiresAt: '2000-01-01T00:00:00Z' })

    const { useSurveyFeatureTracking } =
      await import('./useSurveyFeatureTracking')
    const { trackFeatureUsed, useCount } =
      useSurveyFeatureTracking('expired-feature')

    trackFeatureUsed()

    expect(useCount.value).toBe(0)
  })

  it('stops tracking once the survey expires after setup', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2027-01-01T00:00:00Z'))
      getSurveyConfig.mockReturnValue({ expiresAt: '2027-01-02T00:00:00Z' })

      const { useSurveyFeatureTracking } =
        await import('./useSurveyFeatureTracking')
      const { trackFeatureUsed, useCount } = useSurveyFeatureTracking(
        'expires-later-feature',
      )

      trackFeatureUsed()
      expect(useCount.value).toBe(1)

      vi.setSystemTime(new Date('2027-01-03T00:00:00Z'))
      trackFeatureUsed()

      expect(useCount.value).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('tracks usage when config exists without enabled field', async () => {
    getSurveyConfig.mockReturnValue({})

    const { useSurveyFeatureTracking } =
      await import('./useSurveyFeatureTracking')
    const { trackFeatureUsed, useCount } = useSurveyFeatureTracking(
      'implicit-enabled-feature',
    )

    trackFeatureUsed()

    expect(useCount.value).toBe(1)
  })

  it('does not track when config does not exist', async () => {
    getSurveyConfig.mockReturnValue(undefined)

    const { useSurveyFeatureTracking } =
      await import('./useSurveyFeatureTracking')
    const { trackFeatureUsed, useCount } = useSurveyFeatureTracking(
      'nonexistent-feature',
    )

    trackFeatureUsed()

    expect(useCount.value).toBe(0)
  })
})
