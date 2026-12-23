import type { zExchangeTokenResponse } from '@comfyorg/ingest-types/zod'
import type { z } from 'zod'

export interface AccountUser {
  readonly uid: string
  getIdToken: () => Promise<string>
}

type ExchangeTokenResponse = z.infer<typeof zExchangeTokenResponse>

export interface AccountCredential {
  readonly token: string
  readonly expiresAt: number
  readonly uid: string
  readonly workspace: ExchangeTokenResponse['workspace']
  readonly role: ExchangeTokenResponse['role']
  readonly permissions: readonly string[]
}

export type SessionErrorCode =
  | 'NOT_AUTHENTICATED'
  | 'INVALID_FIREBASE_TOKEN'
  | 'ACCESS_DENIED'
  | 'WORKSPACE_NOT_FOUND'
  | 'TOKEN_EXCHANGE_FAILED'
  | 'SSO_REQUIRED'

const PERMANENT_ERROR_CODES: ReadonlySet<SessionErrorCode> = new Set([
  'ACCESS_DENIED',
  'SSO_REQUIRED',
  'WORKSPACE_NOT_FOUND',
  'INVALID_FIREBASE_TOKEN',
  'NOT_AUTHENTICATED',
])

export function isPermanentSessionError(code: SessionErrorCode): boolean {
  return PERMANENT_ERROR_CODES.has(code)
}

export type SessionResult =
  | { readonly status: 'ok'; readonly session: AccountCredential }
  | {
      readonly status: 'error'
      readonly code: SessionErrorCode
      readonly httpStatus?: number
      readonly organizationId?: string
      readonly reason?: ExchangeFailureReason
      readonly detail?: string
    }

export type ExchangeFailureReason =
  | 'body_aborted'
  | 'body_unreadable'
  | 'schema_mismatch'
  | 'invalid_expiry'
  | 'expired_on_arrival'
  | 'empty_token'

export type SessionFailure = Extract<SessionResult, { status: 'error' }>

export type ScheduledRefreshReport =
  | { readonly outcome: 'succeeded'; readonly failure?: never }
  | { readonly outcome: 'retry_scheduled'; readonly failure?: never }
  | { readonly outcome: 'retries_exhausted'; readonly failure?: never }
  | { readonly outcome: 'permanent_failure'; readonly failure: SessionFailure }
  | { readonly outcome: 'expired'; readonly failure: SessionFailure }

export type SessionRefreshOutcome = ScheduledRefreshReport['outcome']

export interface MintHandle {
  readonly mintId: number
  readonly response: Promise<SessionResult>
}

export interface CrossTabRefreshPort<Message = AccountCredential> {
  requestLeadership: (key: string, onAcquired: () => void) => () => void
  publishCredential: (key: string, credential: Message) => void
  onCredential: (
    key: string,
    callback: (message: unknown) => void,
  ) => () => void
}

export interface RefreshSchedulerOptions {
  readonly bufferMs?: number
  readonly retryBaseMs?: number
  readonly maxRetries?: number
  readonly crossTab?: {
    readonly port: CrossTabRefreshPort
    readonly followerJitterMs?: number
    readonly onCredentialAdopted?: (credential: AccountCredential) => void
  }
  readonly onScheduledOutcome?: (report: ScheduledRefreshReport) => void
}

export interface WebSessionUser {
  readonly id: string
  readonly email: string
  readonly name?: string
  readonly emailVerified: boolean
  readonly signInProvider?: string
  readonly hasPersonalWorkspace?: boolean
}

export interface WebSession {
  readonly user: WebSessionUser
  readonly csrfToken: string
  readonly expiresAt: number
  readonly absoluteExpiresAt: number
}

export type WebSessionErrorCode =
  | 'NO_SESSION'
  | 'SESSION_EXPIRED'
  | 'SESSION_REVOKED'
  | 'CSRF_STALE'
  | 'IDENTITY_CHANGED'
  | 'WORKSPACE_ACCESS_DENIED'
  | 'SESSION_REQUEST_REFUSED'
  | 'SSO_REQUIRED'
  | 'SESSION_UNAVAILABLE'

export interface WebSessionFailure {
  readonly status: 'error'
  readonly code: WebSessionErrorCode
  readonly retryable: boolean
  readonly httpStatus?: number
  readonly serverCode?: string
  readonly organizationId?: string
}

export type WebSessionResult =
  | { readonly status: 'ok'; readonly session: WebSession }
  | WebSessionFailure

export type WebSessionCommandResult =
  | { readonly status: 'ok' }
  | WebSessionFailure
