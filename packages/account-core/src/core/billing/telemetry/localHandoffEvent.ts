import type { PlatformHandoffDestination } from './platformHandoffEvent'

export type LocalHandoffSurface = 'local_web' | 'desktop'

export type LocalHandoffLaunchResult =
  | 'opened'
  | 'superseded'
  | 'sign_in_again'
  | 'refused'

/** What the clicked button opens: a billing-web flow, or a Platform page. */
export type LocalHandoffDestination =
  | { receiver: 'billing_web'; target: 'top-up' | 'subscription' }
  | { receiver: 'platform'; target: PlatformHandoffDestination['target'] }

/** One handoff attempt; `correlation_id` is the one the opened link carries. */
export type LocalHandoffBillingEvent = {
  operation: 'local_handoff'
  stage: 'launched'
  outcome: 'pending' | 'failed'
  surface: LocalHandoffSurface
  result: LocalHandoffLaunchResult
  correlation_id: string
  error_code?: string
} & LocalHandoffDestination
