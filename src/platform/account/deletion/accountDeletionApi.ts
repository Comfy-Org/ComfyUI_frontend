import axios from 'axios'

import { reportError } from '@comfyorg/telemetry/reportError'

import { errorResponseFromBody } from '@/platform/remote/comfyui/errors'
import {
  ingestApiClient,
  requestAuth,
  requireIngestApiAuth
} from '@/platform/remote/ingest/ingestApi'
import { ingestApiUrl } from '@/platform/remote/ingest/ingestApiUrl'
import { receiveServerFact } from '@/platform/serverFacts/serverFact'
import type { ServerFact } from '@/platform/serverFacts/serverFact'

/**
 * Wire shapes of ingest's /api/user/deletion (cloud services/ingest/openapi.yaml,
 * AccountDeletionEligibility and AccountDeletionBlockedError). Replace them with
 * the @comfyorg/ingest-types exports once the ingest-types sync carries them.
 */
interface AccountDeletionFactsBody {
  can_delete_account: boolean
  blockers: string[]
}

/** A blocker key from ingest; the dialog renders each one and never derives it. */
export type AccountDeletionBlocker = string

export type EligibilityRead =
  | {
      ok: true
      canDelete: ServerFact<'can_delete_account'>
      blockers: AccountDeletionBlocker[]
    }
  | { ok: false }

export type DeletionRequestOutcome =
  | { status: 'requested' }
  | { status: 'recent_sign_in_required' }
  | { status: 'email_mismatch' }
  | { status: 'blocked'; blockers: AccountDeletionBlocker[] }
  | { status: 'failed'; message: string }

const RECENT_SIGN_IN_REQUIRED = 'RECENT_SIGN_IN_REQUIRED'
const EMAIL_MISMATCH = 'EMAIL_MISMATCH'
const ACCOUNT_DELETION_BLOCKED = 'ACCOUNT_DELETION_BLOCKED'

function isFactsBody(data: unknown): data is AccountDeletionFactsBody {
  if (typeof data !== 'object' || data === null) return false
  const body = data as Record<string, unknown>
  if (typeof body.can_delete_account !== 'boolean') return false
  if (!Array.isArray(body.blockers)) return false
  return body.blockers.every((b) => typeof b === 'string')
}

/**
 * An AxiosError carries the request config, which holds the Authorization
 * header and the typed email, so telemetry gets a plain Error in its place.
 */
function withoutRequest(err: unknown, message: string): unknown {
  return axios.isAxiosError(err) ? new Error(message) : err
}

export async function readAccountDeletionEligibility(): Promise<EligibilityRead> {
  try {
    const response = await ingestApiClient.get<unknown>(
      ingestApiUrl('/user/deletion'),
      await requestAuth()
    )
    if (!isFactsBody(response.data)) {
      reportError(new Error('Malformed account deletion eligibility'), {
        surface: 'auth',
        errorType: 'account_deletion_eligibility_malformed'
      })
      return { ok: false }
    }
    return {
      ok: true,
      canDelete: receiveServerFact(
        'can_delete_account',
        response.data.can_delete_account
      ),
      blockers: response.data.blockers
    }
  } catch (err) {
    reportError(withoutRequest(err, 'Account deletion eligibility failed'), {
      surface: 'auth',
      errorType: 'account_deletion_eligibility_failed',
      context: axios.isAxiosError(err) ? { status: err.response?.status } : {}
    })
    return { ok: false }
  }
}

/**
 * Asks ingest to delete the signed-in account. Ingest accepts only a Firebase
 * ID token from a recent sign-in, so this sends that token, never the
 * workspace token.
 */
export async function requestAccountDeletion(
  confirmEmail: string
): Promise<DeletionRequestOutcome> {
  try {
    const headers = await requireIngestApiAuth().getFirebaseAuthHeader()
    await ingestApiClient.post(
      ingestApiUrl('/user/deletion'),
      { confirm_email: confirmEmail },
      { headers, __skipUnifiedRemint: true }
    )
    return { status: 'requested' }
  } catch (err) {
    if (!axios.isAxiosError(err)) {
      reportError(err, {
        surface: 'auth',
        errorType: 'account_deletion_request_failed'
      })
      return { status: 'failed', message: String(err) }
    }
    const data: unknown = err.response?.data
    const { code, message } = errorResponseFromBody(data, err.message)
    if (code === RECENT_SIGN_IN_REQUIRED) {
      return { status: 'recent_sign_in_required' }
    }
    if (code === EMAIL_MISMATCH) return { status: 'email_mismatch' }
    if (code === ACCOUNT_DELETION_BLOCKED && isFactsBody(data)) {
      return { status: 'blocked', blockers: data.blockers }
    }
    reportError(new Error('Account deletion request failed'), {
      surface: 'auth',
      errorType: 'account_deletion_request_failed',
      context: { status: err.response?.status, code }
    })
    return { status: 'failed', message }
  }
}
