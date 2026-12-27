import { zTaxExemption } from '@comfyorg/ingest-types/zod'
import { reportError } from '@comfyorg/telemetry/reportError'
import type { TaxExemptionUploadFailure } from '@comfyorg/telemetry/types'
import { describe, expect, it, vi } from 'vitest'

import {
  FIXTURE_WORKSPACE_ID,
  taxExemptionBodies,
} from '@/platform/billing/taxExemption/__fixtures__/taxExemptionFixtures'
import {
  httpTaxExemptionPort,
  parseTaxExemption,
  TAX_EXEMPTION_READ_DEADLINE_MS,
  parseTaxExemptionUpload,
} from '@/platform/billing/taxExemption/taxExemptionPort'
import { api } from '@/scripts/api'
import { uploadTimeoutMs } from '@/utils/uploadTimeout'

vi.mock(import('@/scripts/api'))
vi.mock(import('@comfyorg/telemetry/reportError'))

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status })
}

const PDF = new File(['%PDF-1.7'], 'certificate.pdf', {
  type: 'application/pdf',
})

describe('parseTaxExemption', () => {
  it.for(Object.values(taxExemptionBodies))(
    'keeps the $status fixture valid under the generated contract',
    (body) => {
      expect(zTaxExemption.safeParse(body).success).toBe(true)
    },
  )

  it.for(Object.values(taxExemptionBodies))(
    'reads the $status body as served',
    (body) => {
      expect(parseTaxExemption(body, FIXTURE_WORKSPACE_ID)).toEqual(body)
    },
  )

  it.for<{ name: string; body: unknown }>([
    {
      name: 'an approval without effective dates',
      body: { ...taxExemptionBodies.approved, effective_to: undefined },
    },
    {
      name: 'needs changes without a reason',
      body: { ...taxExemptionBodies.needs_changes, reason: '' },
    },
    {
      name: 'a body without can_upload',
      body: { ...taxExemptionBodies.none, can_upload: undefined },
    },
    {
      name: 'a certificate without a file name',
      body: { ...taxExemptionBodies.declined, file_name: undefined },
    },
    {
      name: 'a status the contract does not define',
      body: { ...taxExemptionBodies.none, status: 'pending' },
    },
    {
      name: 'a submission time with a UTC offset instead of Z',
      body: {
        ...taxExemptionBodies.under_review,
        submitted_at: '2027-01-05T09:00:00-08:00',
      },
    },
    {
      name: 'a null legal name',
      body: { ...taxExemptionBodies.none, legal_name: null },
    },
    {
      name: 'an answer about another workspace',
      body: { ...taxExemptionBodies.approved, workspace_id: 'ws-other' },
    },
    { name: 'no body', body: null },
  ])('reads $name as unavailable', ({ body }) => {
    expect(parseTaxExemption(body, FIXTURE_WORKSPACE_ID)).toBeNull()
  })
})

it('reads an optional legal name when the billing profile has one', () => {
  expect(
    parseTaxExemption(
      { ...taxExemptionBodies.none, legal_name: 'Comfy Studios, Inc.' },
      FIXTURE_WORKSPACE_ID,
    ),
  ).toEqual({ ...taxExemptionBodies.none, legal_name: 'Comfy Studios, Inc.' })
})

describe('parseTaxExemptionUpload', () => {
  it('submits on a 200 with the new review state', () => {
    expect(
      parseTaxExemptionUpload(
        200,
        taxExemptionBodies.under_review,
        FIXTURE_WORKSPACE_ID,
      ),
    ).toEqual({ kind: 'submitted', exemption: taxExemptionBodies.under_review })
  })

  it.for<[number, unknown, TaxExemptionUploadFailure]>([
    [400, null, 'malformed_request'],
    [403, null, 'forbidden'],
    [409, null, 'already_under_review'],
    [413, null, 'too_large'],
    [415, null, 'wrong_type'],
    [422, null, 'invalid_pdf'],
    [502, null, 'server_error'],
    [401, null, 'unexpected_response'],
    [200, { status: 'under_review' }, 'unexpected_response'],
  ])('reads HTTP %i as %s', ([status, body, reason]) => {
    expect(parseTaxExemptionUpload(status, body, FIXTURE_WORKSPACE_ID)).toEqual(
      { kind: 'failed', reason },
    )
  })
})

describe('httpTaxExemptionPort', () => {
  it('reads the asked workspace without the cache', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(
      jsonResponse(taxExemptionBodies.approved),
    )

    await expect(
      httpTaxExemptionPort.read(FIXTURE_WORKSPACE_ID),
    ).resolves.toEqual(taxExemptionBodies.approved)
    expect(api.fetchApi).toHaveBeenCalledWith(
      `/billing/tax-exemption?workspace_id=${FIXTURE_WORKSPACE_ID}`,
      { cache: 'no-store', signal: expect.any(AbortSignal) },
    )
    expect(reportError).not.toHaveBeenCalled()
  })

  it.for<{
    name: string
    respond: () => Promise<Response>
    sentryMode?: 'never'
  }>([
    { name: 'a 404', respond: async () => jsonResponse({}, 404) },
    {
      name: 'a body the contract does not allow',
      respond: async () => jsonResponse({ status: 'approved' }),
    },
    {
      name: 'a network failure',
      respond: () => Promise.reject(new TypeError('offline')),
      sentryMode: 'never',
    },
  ])('reads $name as unavailable and reports it', async (scenario) => {
    vi.mocked(api.fetchApi).mockImplementation(scenario.respond)

    await expect(
      httpTaxExemptionPort.read(FIXTURE_WORKSPACE_ID),
    ).resolves.toBeNull()
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        errorType: 'tax_exemption_read_failure',
        ...(scenario.sentryMode && { sentryMode: scenario.sentryMode }),
      }),
    )
  })

  it('gives up on a status read whose body never finishes', async () => {
    vi.useFakeTimers()
    vi.mocked(api.fetchApi).mockResolvedValue(
      new Response(new ReadableStream({ start() {} }), { status: 200 }),
    )

    const read = httpTaxExemptionPort.read(FIXTURE_WORKSPACE_ID)
    await vi.advanceTimersByTimeAsync(TAX_EXEMPTION_READ_DEADLINE_MS)

    await expect(read).resolves.toBeNull()
    expect(vi.mocked(api.fetchApi).mock.calls[0][1]?.signal?.aborted).toBe(true)
    vi.useRealTimers()
  })

  it('posts the PDF and workspace as multipart form data', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(
      jsonResponse(taxExemptionBodies.under_review),
    )

    await expect(
      httpTaxExemptionPort.upload(FIXTURE_WORKSPACE_ID, PDF),
    ).resolves.toEqual({
      kind: 'submitted',
      exemption: taxExemptionBodies.under_review,
    })
    const [route, init] = vi.mocked(api.fetchApi).mock.calls[0]
    expect(route).toBe('/billing/tax-exemption')
    expect(init?.method).toBe('POST')
    expect(init?.timeoutMs).toBe(uploadTimeoutMs([PDF]))
    const body = init?.body
    expect(body).toBeInstanceOf(FormData)
    if (!(body instanceof FormData)) return
    expect(body.get('workspace_id')).toBe(FIXTURE_WORKSPACE_ID)
    expect(body.get('file')).toBeInstanceOf(File)
  })

  it('reports a server failure without the file name', async () => {
    vi.mocked(api.fetchApi).mockResolvedValue(jsonResponse({}, 503))

    await expect(
      httpTaxExemptionPort.upload(FIXTURE_WORKSPACE_ID, PDF),
    ).resolves.toEqual({ kind: 'failed', reason: 'server_error' })
    const [error] = vi.mocked(reportError).mock.calls[0]
    expect(String(error)).not.toContain(PDF.name)
  })

  it('reads a network failure as a server error', async () => {
    vi.mocked(api.fetchApi).mockRejectedValue(new TypeError('offline'))

    await expect(
      httpTaxExemptionPort.upload(FIXTURE_WORKSPACE_ID, PDF),
    ).resolves.toEqual({ kind: 'failed', reason: 'server_error' })
  })
})
