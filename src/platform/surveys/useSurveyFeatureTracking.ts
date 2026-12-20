import { computed } from 'vue'

import { getSurveyConfig } from './surveyRegistry'
import { useFeatureUsageTracker } from './useFeatureUsageTracker'

export function useSurveyFeatureTracking(featureId: string) {
  const config = getSurveyConfig(featureId)

  if (config?.enabled === false || !config) {
    return {
      trackFeatureUsed: () => {},
      useCount: computed(() => 0),
    }
  }

  const { trackUsage, useCount } = useFeatureUsageTracker(featureId)

  return {
    trackFeatureUsed: trackUsage,
    useCount,
  }
}
