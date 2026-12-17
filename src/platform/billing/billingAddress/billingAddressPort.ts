import { z } from 'zod'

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

/** How the banner reaches the address status read and the Stripe Edit billing profile session. */
export interface BillingAddressPort {
  readStatus(workspaceId: string): Promise<BillingAddressStatus>
  createProfileSession(
    workspaceId: string,
    returnUrl: string
  ): Promise<string | null>
}

/** Reads a proposed address status body for `workspaceId`; anything malformed, unconfirmed or about another workspace is `unavailable`. */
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

/** Reads a proposed profile session body; `null` unless it carries a URL. */
export function parseBillingProfileSession(body: unknown): string | null {
  const parsed = zProfileSessionBody.safeParse(body)
  return parsed.success ? parsed.data.url : null
}

/** The port until the address routes are synced with the backend: no status is ever confirmed. */
export const unsyncedBillingAddressPort: BillingAddressPort = {
  readStatus: async () => 'unavailable',
  createProfileSession: async () => null
}
