import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { isSurveyActive } from './surveyActivity'
import {
  FEATURE_SURVEYS,
  getEnabledSurveys,
  getFloatingSurveys,
  getSurveyConfig,
} from './surveyRegistry'
import type { FeatureSurveyConfig } from './useSurveyEligibility'

const TEST_FEATURE_ID = '__test-feature__'
const TEST_CONFIG: FeatureSurveyConfig = {
  featureId: TEST_FEATURE_ID,
  typeformId: 'test-form-123',
  triggerThreshold: 5,
  delayMs: 3000,
  enabled: true,
}

describe('surveyRegistry', () => {
  let originalEntries: Record<string, FeatureSurveyConfig>

  beforeEach(() => {
    originalEntries = { ...FEATURE_SURVEYS }
    FEATURE_SURVEYS[TEST_FEATURE_ID] = TEST_CONFIG
  })

  afterEach(() => {
    for (const key of Object.keys(FEATURE_SURVEYS)) {
      delete FEATURE_SURVEYS[key]
    }
    Object.assign(FEATURE_SURVEYS, originalEntries)
  })

  describe('shipped entries', () => {
    it('never enables a survey that has no Typeform ID', () => {
      // An enabled entry with a placeholder ID would open an empty Typeform
      // dialog for real users, so the placeholder must stay disabled until the
      // form is published.
      const enabledWithoutForm = Object.values(originalEntries)
        .filter((config) => config.enabled !== false)
        .filter((config) => !config.typeformId)
        .map((config) => config.featureId)

      expect(enabledWithoutForm).toEqual([])
    })

    it('keeps the node search survey disabled', () => {
      expect(originalEntries['node-search']?.enabled).toBe(false)
      expect(
        getFloatingSurveys().map((config) => config.featureId),
      ).not.toContain('node-search')
    })
  })

  describe('getSurveyConfig', () => {
    it('returns undefined for unknown feature', () => {
      expect(getSurveyConfig('nonexistent-feature')).toBeUndefined()
    })

    it('returns config for registered feature', () => {
      const config = getSurveyConfig(TEST_FEATURE_ID)
      expect(config).toEqual(TEST_CONFIG)
    })
  })

  describe('getEnabledSurveys', () => {
    it('includes surveys with enabled: true', () => {
      const enabled = getEnabledSurveys()
      expect(enabled).toContainEqual(TEST_CONFIG)
    })

    it('includes surveys where enabled is undefined', () => {
      const implicitlyEnabled: FeatureSurveyConfig = {
        featureId: '__implicit__',
        typeformId: 'form-456',
      }
      FEATURE_SURVEYS['__implicit__'] = implicitlyEnabled

      const enabled = getEnabledSurveys()
      expect(enabled).toContainEqual(implicitlyEnabled)
    })

    it('excludes surveys with enabled: false', () => {
      const disabledConfig: FeatureSurveyConfig = {
        featureId: '__disabled__',
        typeformId: 'form-789',
        enabled: false,
      }
      FEATURE_SURVEYS['__disabled__'] = disabledConfig

      const enabled = getEnabledSurveys()
      expect(enabled).not.toContainEqual(disabledConfig)
    })

    it('excludes surveys past their expiry', () => {
      const expiredConfig: FeatureSurveyConfig = {
        featureId: '__expired__',
        typeformId: 'form-790',
        expiresAt: '2000-01-01T00:00:00Z',
      }
      FEATURE_SURVEYS['__expired__'] = expiredConfig

      expect(getEnabledSurveys()).not.toContainEqual(expiredConfig)
      expect(getFloatingSurveys()).not.toContainEqual(expiredConfig)
    })

    it('includes surveys before their expiry', () => {
      const liveConfig: FeatureSurveyConfig = {
        featureId: '__not-expired__',
        typeformId: 'form-791',
        expiresAt: '2999-01-01T00:00:00Z',
      }
      FEATURE_SURVEYS['__not-expired__'] = liveConfig

      expect(getEnabledSurveys()).toContainEqual(liveConfig)
    })

    it('gives every shipped expiry a date that is still active at the epoch', () => {
      const unreadable = Object.values(originalEntries)
        .filter((config) => config.expiresAt !== undefined)
        .filter((config) => !isSurveyActive({ expiresAt: config.expiresAt }, 0))
        .map((config) => config.featureId)

      expect(unreadable).toEqual([])
    })
  })

  describe('getFloatingSurveys', () => {
    it('includes entries without a presentation field (defaults to floating)', () => {
      const floating = getFloatingSurveys()
      expect(floating).toContainEqual(TEST_CONFIG)
    })

    it('includes entries with presentation: "floating"', () => {
      const explicitFloating: FeatureSurveyConfig = {
        featureId: '__explicit-floating__',
        typeformId: 'form-1',
        presentation: 'floating',
      }
      FEATURE_SURVEYS['__explicit-floating__'] = explicitFloating

      expect(getFloatingSurveys()).toContainEqual(explicitFloating)
    })

    it('excludes entries with presentation: "inline-cta"', () => {
      const inlineCta: FeatureSurveyConfig = {
        featureId: '__inline__',
        typeformId: 'form-2',
        presentation: 'inline-cta',
      }
      FEATURE_SURVEYS['__inline__'] = inlineCta

      expect(getFloatingSurveys()).not.toContainEqual(inlineCta)
    })

    it('excludes entries with enabled: false even when presentation is floating', () => {
      const disabledFloating: FeatureSurveyConfig = {
        featureId: '__disabled-floating__',
        typeformId: 'form-3',
        presentation: 'floating',
        enabled: false,
      }
      FEATURE_SURVEYS['__disabled-floating__'] = disabledFloating

      expect(getFloatingSurveys()).not.toContainEqual(disabledFloating)
    })
  })
})
