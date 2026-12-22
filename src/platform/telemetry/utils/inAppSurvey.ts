import type {
  InAppSurveyEvent,
  InAppSurveyStage,
  TelemetryEventName,
} from '@comfyorg/telemetry/types'
import { TelemetryEvents } from '@comfyorg/telemetry/types'

export const IN_APP_SURVEY_EVENTS: Record<
  InAppSurveyStage,
  TelemetryEventName
> = {
  shown: TelemetryEvents.IN_APP_SURVEY_SHOWN,
  sent: TelemetryEvents.IN_APP_SURVEY_SENT,
  dismissed: TelemetryEvents.IN_APP_SURVEY_DISMISSED,
}

/** PostHog API-survey properties: `$survey_id` plus one key per answer. */
export function inAppSurveyProperties({
  surveyId,
  responses = {},
  properties = {},
}: InAppSurveyEvent): Record<string, string> {
  const responseProperties = Object.fromEntries(
    Object.entries(responses).map(([questionId, answer]) => [
      `$survey_response_${questionId}`,
      answer,
    ]),
  )
  return { ...properties, ...responseProperties, $survey_id: surveyId }
}
