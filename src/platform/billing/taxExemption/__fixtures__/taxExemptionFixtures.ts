import type {
  TaxExemptionPort,
  TaxExemptionStatus,
} from '@/platform/billing/taxExemption/taxExemptionPort'
import {
  parseTaxExemption,
  parseTaxExemptionUpload,
} from '@/platform/billing/taxExemption/taxExemptionPort'

export const FIXTURE_WORKSPACE_ID = 'ws-studio'

export const FIXTURE_FILE_NAME = 'CA-exemption-certificate.pdf'

export const FIXTURE_LEGAL_NAME = 'Comfy Studios, Inc.'

export const FIXTURE_NEEDS_CHANGES_REASON =
  'We need a signed copy of this certificate.'

const served = { workspace_id: FIXTURE_WORKSPACE_ID, can_upload: true }
const certificate = { ...served, file_name: FIXTURE_FILE_NAME }

/** One agreed response body per review state, for `FIXTURE_WORKSPACE_ID`, as served to a user who may upload when the state allows it. */
export const taxExemptionBodies = {
  not_eligible: { ...served, can_upload: false, status: 'not_eligible' },
  none: { ...served, status: 'none' },
  under_review: {
    ...certificate,
    can_upload: false,
    status: 'under_review',
    submitted_at: '2027-01-05T17:00:00Z',
  },
  needs_changes: {
    ...certificate,
    status: 'needs_changes',
    reason: FIXTURE_NEEDS_CHANGES_REASON,
  },
  declined: { ...certificate, can_upload: false, status: 'declined' },
  approved: {
    ...certificate,
    can_upload: false,
    status: 'approved',
    effective_from: '2027-01-12',
    effective_to: '2028-01-11',
  },
  expired: { ...certificate, status: 'expired', effective_to: '2028-01-11' },
} as const satisfies Record<TaxExemptionStatus, object>

interface FixtureOptions {
  served?: Record<string, unknown>
  upload?: { status: number; body?: unknown }
}

/** A port that serves the named state, with `served` fields overriding the body, and one upload response, through the contract parsers. */
export function fixtureTaxExemptionPort(
  status: TaxExemptionStatus | 'unavailable',
  {
    served: overrides = {},
    upload = { status: 200, body: taxExemptionBodies.under_review },
  }: FixtureOptions = {},
): TaxExemptionPort {
  return {
    async read(workspaceId) {
      const body =
        status === 'unavailable'
          ? null
          : { ...taxExemptionBodies[status], ...overrides }
      return parseTaxExemption(body, workspaceId)
    },
    async upload(workspaceId) {
      return parseTaxExemptionUpload(upload.status, upload.body, workspaceId)
    },
  }
}
