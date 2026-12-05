import type { SessionErrorCode } from '#/core/sessionContracts'

export type WebSessionMode = 'session-client' | 'web-session'

export type WebSessionBillingEvent = {
  operation: 'web_session'
  outcome: 'pending'
} & (
  | {
      stage: 'signin_required'
      reason: 'no_session' | 'refused'
    }
  | {
      stage: 'established'
      origin: 'restored' | 'interactive'
      mode: WebSessionMode
    }
  | { stage: 'failed'; error_code: SessionErrorCode }
)
