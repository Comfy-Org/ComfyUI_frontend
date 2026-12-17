import { z } from 'zod'

import { api } from '@/scripts/api'

import type { BillingAddressStatus } from './billingAddressCorrection'

const zAddressStatusBody = z.object({
  workspace_id: z.string().min(1),
  status: z.enum([
    'correction_required',
    'verified',
    'not_required',
    'unconfirmed'
  ])
})

const zProfileSessionBody = z.object({ url: z.url() })

export type ProfileSessionRefusal =
  | 'forbidden'
  | 'conflict'
  | 'server_error'
  | 'unexpected_response'

export type ProfileSession =
  | { kind: 'opened'; url: string }
  | { kind: 'refused'; reason: ProfileSessionRefusal }

/** How the banner reaches the address status read and the Stripe Edit billing profile session. */
export interface BillingAddressPort {
  readStatus(workspaceId: string): Promise<BillingAddressStatus>
  createProfileSession(
    workspaceId: string,
    returnUrl: string
  ): Promise<ProfileSession>
}

/** Reads an address status body for `workspaceId`; anything malformed, unconfirmed or about another workspace is `unavailable`. */
export function parseBillingAddressStatus(
  body: unknown,
  workspaceId: string
): BillingAddressStatus {
  const parsed = zAddressStatusBody.safeParse(body)
  if (!parsed.success || parsed.data.workspace_id !== workspaceId)
    return 'unavailable'
  return parsed.data.status === 'unconfirmed'
    ? 'unavailable'
    : parsed.data.status
}

function refused(reason: ProfileSessionRefusal): ProfileSession {
  return { kind: 'refused', reason }
}

/** Reads a profile session response by its HTTP status and body. */
export function parseBillingProfileSession(
  status: number,
  body: unknown
): ProfileSession {
  if (status === 403) return refused('forbidden')
  if (status === 409) return refused('conflict')
  if (status >= 500) return refused('server_error')
  const parsed = zProfileSessionBody.safeParse(body)
  return status === 200 && parsed.success
    ? { kind: 'opened', url: parsed.data.url }
    : refused('unexpected_response')
}

async function readJson(response: Response): Promise<unknown> {
  return response.json().catch(() => null)
}

/** The port backed by `GET /api/billing/address-status` and `POST /api/billing/billing-profile-session`. */
export const httpBillingAddressPort: BillingAddressPort = {
  async readStatus(workspaceId) {
    try {
      const response = await api.fetchApi('/billing/address-status', {
        cache: 'no-store'
      })
      if (!response.ok) return 'unavailable'
      return parseBillingAddressStatus(await readJson(response), workspaceId)
    } catch {
      return 'unavailable'
    }
  },
  async createProfileSession(workspaceId, returnUrl) {
    try {
      const response = await api.fetchApi('/billing/billing-profile-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspace_id: workspaceId,
          return_url: returnUrl
        })
      })
      return parseBillingProfileSession(
        response.status,
        await readJson(response)
      )
    } catch {
      return refused('server_error')
    }
  }
}
