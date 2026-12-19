import { reportError } from '@comfyorg/telemetry/reportError'
import type { TaxExemptionUploadFailure } from '@comfyorg/telemetry/types'
import { z } from 'zod'

import { receiveServerFact } from '@/platform/serverFacts/serverFact'
import { api } from '@/scripts/api'
import { uploadTimeoutMs } from '@/utils/uploadTimeout'

const zServed = {
  workspace_id: z.string().min(1),
  can_upload: z
    .boolean()
    .transform((value) => receiveServerFact('can_upload', value)),
  legal_name: z
    .string()
    .min(1)
    .nullish()
    .transform((name) => name ?? undefined)
}

const zCertificate = { ...zServed, file_name: z.string().min(1) }

const zTaxExemptionBody = z.discriminatedUnion('status', [
  z.object({ ...zServed, status: z.literal('not_eligible') }),
  z.object({ ...zServed, status: z.literal('none') }),
  z.object({
    ...zCertificate,
    status: z.literal('under_review'),
    submitted_at: z.iso.datetime({ offset: true })
  }),
  z.object({
    ...zCertificate,
    status: z.literal('needs_changes'),
    reason: z.string().min(1)
  }),
  z.object({ ...zCertificate, status: z.literal('declined') }),
  z.object({
    ...zCertificate,
    status: z.literal('approved'),
    effective_from: z.iso.date(),
    effective_to: z.iso.date()
  }),
  z.object({
    ...zCertificate,
    status: z.literal('expired'),
    effective_to: z.iso.date()
  })
])

/** The workspace's tax exemption certificate review state, as served. */
export type TaxExemption = z.infer<typeof zTaxExemptionBody>

export type TaxExemptionStatus = TaxExemption['status']

export type TaxExemptionUpload =
  | { kind: 'submitted'; exemption: TaxExemption }
  | { kind: 'failed'; reason: TaxExemptionUploadFailure }

/** How Billing settings reads the certificate review state and sends a certificate for review. */
export interface TaxExemptionPort {
  read(workspaceId: string): Promise<TaxExemption | null>
  upload(workspaceId: string, file: File): Promise<TaxExemptionUpload>
}

/** Reads a tax exemption body for `workspaceId`; anything malformed or about another workspace is `null`. */
export function parseTaxExemption(
  body: unknown,
  workspaceId: string
): TaxExemption | null {
  const parsed = zTaxExemptionBody.safeParse(body)
  return parsed.success && parsed.data.workspace_id === workspaceId
    ? parsed.data
    : null
}

function failed(reason: TaxExemptionUploadFailure): TaxExemptionUpload {
  return { kind: 'failed', reason }
}

const UPLOAD_FAILURES: Partial<Record<number, TaxExemptionUploadFailure>> = {
  400: 'malformed_request',
  403: 'forbidden',
  409: 'already_under_review',
  413: 'too_large',
  415: 'wrong_type',
  422: 'invalid_pdf'
}

/** Reads an upload response by its HTTP status and body. */
export function parseTaxExemptionUpload(
  status: number,
  body: unknown,
  workspaceId: string
): TaxExemptionUpload {
  const failure = UPLOAD_FAILURES[status]
  if (failure) return failed(failure)
  if (status >= 500) return failed('server_error')
  const exemption = status === 200 ? parseTaxExemption(body, workspaceId) : null
  return exemption
    ? { kind: 'submitted', exemption }
    : failed('unexpected_response')
}

const READ_FAILURE = 'tax_exemption_read_failure'
const UPLOAD_FAILURE = 'tax_exemption_upload_failure'

function reportRouteFailure(
  errorType: string,
  detail: string,
  sentryMode?: 'never'
) {
  reportError(new Error(`Tax exemption route failed: ${detail}`), {
    errorType,
    surface: 'billing',
    ...(sentryMode && { sentryMode })
  })
}

async function readJson(response: Response): Promise<unknown> {
  return response.json().catch(() => null)
}

function settleBy<T>(work: Promise<T>, deadline: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    if (deadline.aborted) return reject(deadline.reason)
    deadline.addEventListener('abort', () => reject(deadline.reason), {
      once: true
    })
    work.then(resolve, reject)
  })
}

const ROUTE = '/billing/tax-exemption'

/** How long a status read, including its body, may take before it counts as unavailable. */
export const TAX_EXEMPTION_READ_DEADLINE_MS = 15_000

/** The port backed by `GET` and `POST /api/billing/tax-exemption`. */
export const httpTaxExemptionPort: TaxExemptionPort = {
  async read(workspaceId) {
    const deadline = new AbortController()
    const timer = setTimeout(
      () => deadline.abort(),
      TAX_EXEMPTION_READ_DEADLINE_MS
    )
    try {
      const response = await api.fetchApi(
        `${ROUTE}?${new URLSearchParams({ workspace_id: workspaceId })}`,
        { cache: 'no-store', signal: deadline.signal }
      )
      if (response.status !== 200) {
        reportRouteFailure(READ_FAILURE, `HTTP ${response.status}`)
        return null
      }
      const exemption = parseTaxExemption(
        await settleBy(readJson(response), deadline.signal),
        workspaceId
      )
      if (!exemption) reportRouteFailure(READ_FAILURE, 'unexpected body')
      return exemption
    } catch {
      reportRouteFailure(READ_FAILURE, 'no response', 'never')
      return null
    } finally {
      clearTimeout(timer)
    }
  },
  async upload(workspaceId, file) {
    const body = new FormData()
    body.append('workspace_id', workspaceId)
    body.append('file', file)
    try {
      const response = await api.fetchApi(ROUTE, {
        method: 'POST',
        body,
        timeoutMs: uploadTimeoutMs([file])
      })
      const upload = parseTaxExemptionUpload(
        response.status,
        response.status === 200 ? await readJson(response) : null,
        workspaceId
      )
      if (
        upload.kind === 'failed' &&
        (upload.reason === 'server_error' ||
          upload.reason === 'unexpected_response')
      )
        reportRouteFailure(
          UPLOAD_FAILURE,
          `${upload.reason} (HTTP ${response.status})`
        )
      return upload
    } catch {
      reportRouteFailure(UPLOAD_FAILURE, 'no response', 'never')
      return failed('server_error')
    }
  }
}
