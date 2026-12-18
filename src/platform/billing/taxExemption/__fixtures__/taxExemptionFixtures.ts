import type {
  TaxExemptionPort,
  TaxExemptionStatus
} from '@/platform/billing/taxExemption/taxExemptionPort'
import {
  parseTaxExemption,
  parseTaxExemptionUpload
} from '@/platform/billing/taxExemption/taxExemptionPort'

export const FIXTURE_WORKSPACE_ID = 'ws-studio'

export const FIXTURE_FILE_NAME = 'CA-exemption-certificate.pdf'

export const FIXTURE_NEEDS_CHANGES_REASON =
  'We need a signed copy of this certificate.'

/** One proposed response body per review state, for `FIXTURE_WORKSPACE_ID`. */
export const taxExemptionBodies = {
  none: { workspace_id: FIXTURE_WORKSPACE_ID, status: 'none' },
  under_review: {
    workspace_id: FIXTURE_WORKSPACE_ID,
    status: 'under_review',
    file_name: FIXTURE_FILE_NAME,
    submitted_at: '2027-01-05T17:00:00Z'
  },
  needs_changes: {
    workspace_id: FIXTURE_WORKSPACE_ID,
    status: 'needs_changes',
    file_name: FIXTURE_FILE_NAME,
    reason: FIXTURE_NEEDS_CHANGES_REASON
  },
  declined: {
    workspace_id: FIXTURE_WORKSPACE_ID,
    status: 'declined',
    file_name: FIXTURE_FILE_NAME
  },
  approved: {
    workspace_id: FIXTURE_WORKSPACE_ID,
    status: 'approved',
    file_name: FIXTURE_FILE_NAME,
    effective_from: '2027-01-12',
    effective_to: '2028-01-11'
  },
  expired: {
    workspace_id: FIXTURE_WORKSPACE_ID,
    status: 'expired',
    file_name: FIXTURE_FILE_NAME,
    effective_to: '2028-01-11'
  }
} as const satisfies Record<TaxExemptionStatus, object>

/** A port that serves the named state through the contract parsers, and one upload response. */
export function fixtureTaxExemptionPort(
  status: TaxExemptionStatus | 'unavailable',
  upload: { status: number; body?: unknown } = {
    status: 200,
    body: taxExemptionBodies.under_review
  }
): TaxExemptionPort {
  return {
    async read(workspaceId) {
      const body = status === 'unavailable' ? null : taxExemptionBodies[status]
      return parseTaxExemption(body, workspaceId)
    },
    async upload(workspaceId) {
      return parseTaxExemptionUpload(upload.status, upload.body, workspaceId)
    }
  }
}
