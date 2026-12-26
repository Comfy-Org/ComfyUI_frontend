import type { BillingAddressPort } from '@/platform/billing/billingAddress/billingAddressPort'
import {
  parseBillingAddressStatus,
  parseBillingProfileSession,
} from '@/platform/billing/billingAddress/billingAddressPort'

export const FIXTURE_WORKSPACE_ID = 'ws-studio'

export const FIXTURE_PROFILE_SESSION_URL =
  'https://billing.stripe.com/p/session/test_fixture'

const billingAddressStatusFixtures = {
  ownerInvalid: {
    workspace_id: FIXTURE_WORKSPACE_ID,
    status: 'correction_required',
  },
  ownerSkipOnly: {
    workspace_id: FIXTURE_WORKSPACE_ID,
    status: 'correction_required',
    skipped_reload_id: 'skip_fixture',
  },
  member: { workspace_id: FIXTURE_WORKSPACE_ID, status: 'not_required' },
  valid: { workspace_id: FIXTURE_WORKSPACE_ID, status: 'not_required' },
  verifiedAfterEdit: { workspace_id: FIXTURE_WORKSPACE_ID, status: 'verified' },
  unconfirmed: { workspace_id: FIXTURE_WORKSPACE_ID, status: 'unconfirmed' },
  unavailable: null,
  wrongWorkspace: { workspace_id: 'ws-other', status: 'correction_required' },
} as const

export const FIXTURE_SKIPPED_RELOAD_ID =
  billingAddressStatusFixtures.ownerSkipOnly.skipped_reload_id

export type BillingAddressStatusFixture =
  keyof typeof billingAddressStatusFixtures

/** A port that serves the named fixture bodies in order, repeating the last, and one session response, through the contract parsers. */
export function fixtureBillingAddressPort(
  statuses: readonly BillingAddressStatusFixture[],
  session: { status: number; body?: unknown } = {
    status: 200,
    body: { url: FIXTURE_PROFILE_SESSION_URL },
  },
): BillingAddressPort {
  const queue = [...statuses]
  return {
    async readStatus(workspaceId) {
      const next = queue.length > 1 ? queue.shift() : queue[0]
      const body = next ? billingAddressStatusFixtures[next] : null
      return parseBillingAddressStatus(body, workspaceId)
    },
    async createProfileSession() {
      return parseBillingProfileSession(session.status, session.body)
    },
  }
}
