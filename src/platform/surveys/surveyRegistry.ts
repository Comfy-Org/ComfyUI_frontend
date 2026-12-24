import { isSurveyActive } from './surveyActivity'
import type { FeatureSurveyConfig } from './useSurveyEligibility'

/**
 * Registry of all feature surveys.
 * Add new surveys here when targeting specific features for feedback.
 * Set `expiresAt` so a survey turns itself off once its feedback window ends.
 */
export const FEATURE_SURVEYS: Record<string, FeatureSurveyConfig> = {
  'node-search': {
    featureId: 'node-search',
    typeformId: 'goZLqjKL',
    triggerThreshold: 3,
    delayMs: 5000,
    enabled: false,
  },
  'queue-progress-overlay': {
    featureId: 'queue-progress-overlay',
    typeformId: 'HZ5saxry',
    triggerThreshold: 16,
    delayMs: 5000,
  },
  'error-panel': {
    featureId: 'error-panel',
    typeformId: 'iFp4p4mV',
    triggerThreshold: 3,
    presentation: 'inline-cta',
  },
  'example-workflows': {
    featureId: 'example-workflows',
    typeformId: 'OnKJQYLE',
    triggerThreshold: 3,
    delayMs: 5000,
  },
}

export function getSurveyConfig(
  featureId: string,
): FeatureSurveyConfig | undefined {
  return FEATURE_SURVEYS[featureId]
}

export function getEnabledSurveys(): FeatureSurveyConfig[] {
  return Object.values(FEATURE_SURVEYS).filter((config) =>
    isSurveyActive(config),
  )
}

/**
 * Surveys that should auto-popup via the global controller.
 * Inline-CTA surveys are excluded because their feature-site renders them.
 */
export function getFloatingSurveys(): FeatureSurveyConfig[] {
  return getEnabledSurveys().filter(
    (config) => (config.presentation ?? 'floating') === 'floating',
  )
}
