import axios from 'axios'

import type { AccountDeletionBlocker } from '@comfyorg/ingest-types'
import {
  zAccountDeletionBlockedError,
  zAccountDeletionEligibility
} from '@comfyorg/ingest-types/zod'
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

export type { AccountDeletionBlocker }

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

function withoutRequest(err: unknown, message: string): unknown {
  return axios.isAxiosError(err) ? new Error(message) : err
}

export async function readAccountDeletionEligibility(): Promise<EligibilityRead> {
  try {
    const response = await ingestApiClient.get<unknown>(
      ingestApiUrl('/user/deletion'),
      await requestAuth()
    )
    const facts = zAccountDeletionEligibility.safeParse(response.data)
    if (!facts.success) {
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
        facts.data.can_delete_account
      ),
      blockers: facts.data.blockers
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

/** Asks ingest to delete the signed-in account with a recent Firebase ID token. */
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
    // Ingest answers 401 when it rejects the Firebase ID token itself, which a
    // fresh sign-in replaces.
    if (code === RECENT_SIGN_IN_REQUIRED || err.response?.status === 401) {
      return { status: 'recent_sign_in_required' }
    }
    if (code === EMAIL_MISMATCH) return { status: 'email_mismatch' }
    const blocked = zAccountDeletionBlockedError.safeParse(data)
    if (blocked.success) {
      return { status: 'blocked', blockers: blocked.data.blockers }
    }
    reportError(new Error('Account deletion request failed'), {
      surface: 'auth',
      errorType: 'account_deletion_request_failed',
      // Not `code`: Sentry's default scrubber filters that key.
      context: { status: err.response?.status, reason: code }
    })
    return { status: 'failed', message }
  }
}
