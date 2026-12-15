import type {
  BillingCapabilitiesResponse,
  BillingStatusResponse,
  RenewalInvoice
} from '@comfyorg/ingest-types'

import type { WorkspaceWithRole } from '@/platform/workspace/api/workspaceApi'

import { createWorkspaceBillingCapabilities } from '@e2e/fixtures/data/billingCapabilities'
import { createPlan } from '@e2e/fixtures/data/billingPlans'
import { TEAM_BILLING_STATUS } from '@e2e/fixtures/data/cloudWorkspace'

export const PAYMENT_PORTAL_URL = 'https://billing.example/portal/e2e_recovery'

const HOSTED_INVOICE_URL = 'https://invoice.example/i/e2e_renewal'

export const RENEWAL_INVOICE: RenewalInvoice = {
  amount_due: 66_500,
  currency: 'usd',
  hosted_invoice_url: HOSTED_INVOICE_URL
}

export const RENEWAL_INVOICE_AMOUNT = '$665.00'

export const STANDARD_YEARLY_PLAN = createPlan({
  slug: 'standard-yearly',
  tier: 'STANDARD',
  duration: 'ANNUAL',
  priceCents: 16_000,
  monthlyCredits: 4_200
})

const PERSONAL_PRO_BILLING_STATUS: BillingStatusResponse = {
  ...TEAM_BILLING_STATUS,
  plan_slug: 'pro-monthly',
  max_seats: 1,
  occupied_seats: 1
}

export function recoveredBillingStatus(
  ws: WorkspaceWithRole
): BillingStatusResponse {
  return ws.type === 'team' ? TEAM_BILLING_STATUS : PERSONAL_PRO_BILLING_STATUS
}

export function pausedBillingStatus(
  ws: WorkspaceWithRole,
  renewalInvoice: RenewalInvoice | null
): BillingStatusResponse {
  return {
    ...recoveredBillingStatus(ws),
    billing_status: 'paused',
    has_funds: false,
    ...(renewalInvoice && { renewal_invoice: renewalInvoice })
  }
}

/** What the server resolves for `ws` while its subscription is paused for a failed renewal. */
export function pausedBillingCapabilities(
  ws: WorkspaceWithRole
): BillingCapabilitiesResponse {
  const isOwner = ws.role === 'owner'
  return {
    ...createWorkspaceBillingCapabilities(ws, {
      can_manage_billing: isOwner,
      can_run_workflows: false
    }),
    billing_notice_audience: ws.type === 'team' ? 'team' : 'personal',
    payment_recovery_available: isOwner,
    denied_reasons: { can_run_workflows: 'payment_past_due' }
  }
}

export function recoveredBillingCapabilities(
  ws: WorkspaceWithRole
): BillingCapabilitiesResponse {
  return {
    ...createWorkspaceBillingCapabilities(ws, {
      can_manage_billing: ws.role === 'owner',
      can_run_workflows: true
    }),
    billing_notice_audience: ws.type === 'team' ? 'team' : 'personal'
  }
}
