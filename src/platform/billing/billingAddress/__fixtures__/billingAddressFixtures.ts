import type { BillingAddressPort } from '@/platform/billing/billingAddress/billingAddressPort'
import {
  parseBillingAddressStatus,
  parseBillingProfileSession
} from '@/platform/billing/billingAddress/billingAddressPort'

export const FIXTURE_WORKSPACE_ID = 'ws-studio'

export const FIXTURE_PROFILE_SESSION_URL =
  'https://billing.stripe.com/p/session/test_fixture'

/** Proposed `GET /billing/address-status` bodies, one per FRONT-5322 fixture case; `null` is a failed read. */
export const billingAddressStatusFixtures = {
  ownerInvalid: {
    workspace_id: FIXTURE_WORKSPACE_ID,
    status: 'correction_required'
  },
  member: { workspace_id: FIXTURE_WORKSPACE_ID, status: 'not_required' },
  valid: { workspace_id: FIXTURE_WORKSPACE_ID, status: 'not_required' },
  verifiedAfterEdit: { workspace_id: FIXTURE_WORKSPACE_ID, status: 'verified' },
  unconfirmed: { workspace_id: FIXTURE_WORKSPACE_ID, status: 'unconfirmed' },
  unavailable: null,
  wrongWorkspace: { workspace_id: 'ws-other', status: 'correction_required' }
} as const

export type BillingAddressStatusFixture =
  keyof typeof billingAddressStatusFixtures

/** A port that serves the named fixture bodies in order, repeating the last, through the contract parsers. */
export function fixtureBillingAddressPort(
  statuses: readonly BillingAddressStatusFixture[],
  sessionBody: unknown = { url: FIXTURE_PROFILE_SESSION_URL }
): BillingAddressPort {
  const queue = [...statuses]
  return {
    async readStatus(workspaceId) {
      const next = queue.length > 1 ? queue.shift() : queue[0]
      const body = next ? billingAddressStatusFixtures[next] : null
      return parseBillingAddressStatus(body, workspaceId)
    },
    async createProfileSession() {
      return parseBillingProfileSession(sessionBody)
    }
  }
}
