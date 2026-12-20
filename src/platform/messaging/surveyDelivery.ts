import type { WatchSource } from 'vue'

import type { MessageEnvelope } from './messageArbiter'
import {
  defaultPushedMessageDeps,
  gatePushedMessage,
} from './pushedMessageGate'
import type { PushedMessageDeps, PushedMessageGate } from './pushedMessageGate'

export function surveyMessageId(featureId: string): string {
  return `survey:${featureId}`
}

function surveyMessage(featureId: string): MessageEnvelope {
  return {
    id: surveyMessageId(featureId),
    version: 1,
    class: 'research',
    source: 'pushed',
    form: 'card',
    switchedOff: false,
    forUser: true,
    testerFeedback: true,
  }
}

export function gateSurveyDelivery(
  wanted: WatchSource<string | null>,
  deps: PushedMessageDeps,
): PushedMessageGate {
  return gatePushedMessage(
    wanted,
    { message: surveyMessage, budget: 'tester' },
    deps,
  )
}

export const defaultSurveyDeliveryDeps = defaultPushedMessageDeps
