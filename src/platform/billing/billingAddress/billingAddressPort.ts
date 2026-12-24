import type { BillingProfileSessionRequest } from '@comfyorg/ingest-types'
import { zBillingAddressStatus } from '@comfyorg/ingest-types/zod'
import { reportError } from '@comfyorg/telemetry/reportError'
import type { BillingAddressSessionFailure } from '@comfyorg/telemetry/types'
import { z } from 'zod'

import { api } from '@/scripts/api'

import type { BillingAddressRead } from './billingAddressCorrection'

const zAddressStatusBody = zBillingAddressStatus.extend({
  workspace_id: z.string().min(1),
})

const zProfileSessionBody = z.object({ url: z.url() })

export type ProfileSession =
  | { kind: 'opened'; url: string }
  | { kind: 'refused'; reason: BillingAddressSessionFailure }

/** How the banner reaches the address status read and the Stripe Edit billing profile session. */
export interface BillingAddressPort {
  readStatus(workspaceId: string): Promise<BillingAddressRead>
  createProfileSession(
    workspaceId: string,
    returnUrl: string,
    skippedReloadId?: string,
  ): Promise<ProfileSession>
}

/** Reads an address status body for `workspaceId`; anything malformed, unconfirmed or about another workspace is `unavailable`. */
export function parseBillingAddressStatus(
  body: unknown,
  workspaceId: string,
): BillingAddressRead {
  const parsed = zAddressStatusBody.safeParse(body)
  if (!parsed.success || parsed.data.workspace_id !== workspaceId)
    return { status: 'unavailable' }
  const { status, skipped_reload_id: skippedReloadId } = parsed.data
  if (status === 'correction_required') return { status, skippedReloadId }
  return { status: status === 'unconfirmed' ? 'unavailable' : status }
}

function refused(reason: BillingAddressSessionFailure): ProfileSession {
  return { kind: 'refused', reason }
}

/** Reads a profile session response by its HTTP status and body. */
export function parseBillingProfileSession(
  status: number,
  body: unknown,
): ProfileSession {
  if (status === 403) return refused('forbidden')
  if (status === 409) return refused('conflict')
  if (status >= 500) return refused('server_error')
  const parsed = zProfileSessionBody.safeParse(body)
  return status === 200 && parsed.success
    ? { kind: 'opened', url: parsed.data.url }
    : refused('unexpected_response')
}

const STATUS_READ_FAILURE = 'billing_address_status_read_failure'
const SESSION_FAILURE = 'billing_address_session_failure'

function reportRouteFailure(
  errorType: string,
  detail: string,
  sentryMode?: 'never',
) {
  reportError(new Error(`Billing address route failed: ${detail}`), {
    errorType,
    surface: 'billing',
    ...(sentryMode && { sentryMode }),
  })
}

async function readJson(response: Response): Promise<unknown> {
  return response.json().catch(() => null)
}

/** The port backed by `GET /api/billing/address-status` and `POST /api/billing/billing-profile-session`. */
export const httpBillingAddressPort: BillingAddressPort = {
  async readStatus(workspaceId) {
    try {
      const response = await api.fetchApi('/billing/address-status', {
        cache: 'no-store',
      })
      if (!response.ok) {
        reportRouteFailure(STATUS_READ_FAILURE, `HTTP ${response.status}`)
        return { status: 'unavailable' }
      }
      const body = await readJson(response)
      if (!zAddressStatusBody.safeParse(body).success)
        reportRouteFailure(STATUS_READ_FAILURE, 'unexpected body')
      return parseBillingAddressStatus(body, workspaceId)
    } catch {
      reportRouteFailure(STATUS_READ_FAILURE, 'no response', 'never')
      return { status: 'unavailable' }
    }
  },
  async createProfileSession(workspaceId, returnUrl, skippedReloadId) {
    try {
      const response = await api.fetchApi('/billing/billing-profile-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspace_id: workspaceId,
          return_url: returnUrl,
          skipped_reload_id: skippedReloadId,
        } satisfies BillingProfileSessionRequest),
      })
      const session = parseBillingProfileSession(
        response.status,
        await readJson(response),
      )
      if (
        session.kind === 'refused' &&
        (session.reason === 'server_error' ||
          session.reason === 'unexpected_response')
      )
        reportRouteFailure(
          SESSION_FAILURE,
          `${session.reason} (HTTP ${response.status})`,
        )
      return session
    } catch {
      reportRouteFailure(SESSION_FAILURE, 'no response', 'never')
      return refused('server_error')
    }
  },
}
