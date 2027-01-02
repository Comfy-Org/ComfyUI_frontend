import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/scripts/api'

// Tests for api.cancelJob and api.cancelJobs; fetchApi is stubbed.
const okResponse = (body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status: 200,
  })
const errorResponse = (status: number, body = '') =>
  fromPartial<Response>({
    ok: false,
    status,
    text: () => Promise.resolve(body),
  })

describe('api jobs-namespace cancel', () => {
  let fetchApiSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    fetchApiSpy = vi.spyOn(api, 'fetchApi').mockResolvedValue(okResponse())
  })

  describe('cancelJob (single)', () => {
    it('POSTs to the single-job cancel endpoint', async () => {
      await api.cancelJob('abc-123')

      expect(fetchApiSpy).toHaveBeenCalledWith('/jobs/abc-123/cancel', {
        method: 'POST',
      })
    })

    it('encodes the job id in the path', async () => {
      await api.cancelJob('a/b c')

      expect(fetchApiSpy).toHaveBeenCalledWith('/jobs/a%2Fb%20c/cancel', {
        method: 'POST',
      })
    })

    it.for([
      ['a dispatched cancel', { cancelled: true }, { cancelled: true }],
      ['an idempotent no-op', { cancelled: false }, { cancelled: false }],
      ['a body that is not a cancel response', { ok: true }, undefined],
      ['an empty body', undefined, undefined],
    ] as const)(
      'returns the validated response for %s',
      async ([, body, expected]) => {
        fetchApiSpy.mockResolvedValueOnce(okResponse(body))

        await expect(api.cancelJob('abc-123')).resolves.toEqual(expected)
      },
    )

    it('throws when the request fails', async () => {
      fetchApiSpy.mockResolvedValueOnce(errorResponse(500))

      await expect(api.cancelJob('abc-123')).rejects.toThrow(
        'Failed to cancel job abc-123: 500',
      )
    })

    it('includes the response body in the error when present', async () => {
      fetchApiSpy.mockResolvedValueOnce(errorResponse(404, 'job not found'))

      await expect(api.cancelJob('abc-123')).rejects.toThrow(
        'Failed to cancel job abc-123: 404 — job not found',
      )
    })
  })

  describe('cancelJobs (batch)', () => {
    it('POSTs the job_ids array to the batch cancel endpoint', async () => {
      await api.cancelJobs(['id-1', 'id-2'])

      expect(fetchApiSpy).toHaveBeenCalledWith('/jobs/cancel', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ job_ids: ['id-1', 'id-2'] }),
      })
    })

    it('does not call the API for an empty list', async () => {
      await expect(api.cancelJobs([])).resolves.toEqual({ cancelled: [] })

      expect(fetchApiSpy).not.toHaveBeenCalled()
    })

    it.for([
      [
        'every requested job',
        ['id-1', 'id-2'],
        { cancelled: ['id-1', 'id-2'] },
      ],
      ['a subset of requested jobs', ['id-2'], { cancelled: ['id-2'] }],
      ['no jobs', [], { cancelled: [] }],
    ] as const)(
      'returns the validated response when the server cancelled %s',
      async ([, canceled, expected]) => {
        fetchApiSpy.mockResolvedValueOnce(okResponse({ cancelled: canceled }))

        await expect(api.cancelJobs(['id-1', 'id-2'])).resolves.toEqual(
          expected,
        )
      },
    )

    it.for([
      ['a body that is not a cancel response', { cancelled: false }],
      ['an empty body', undefined],
    ] as const)('returns undefined for %s', async ([, body]) => {
      fetchApiSpy.mockResolvedValueOnce(okResponse(body))

      await expect(api.cancelJobs(['id-1'])).resolves.toBeUndefined()
    })

    it('throws when the batch request fails', async () => {
      fetchApiSpy.mockResolvedValueOnce(errorResponse(500))

      await expect(api.cancelJobs(['id-1'])).rejects.toThrow(
        'Failed to cancel jobs: 500',
      )
    })

    it('includes the response body in the error when present', async () => {
      fetchApiSpy.mockResolvedValueOnce(errorResponse(422, 'invalid job ids'))

      await expect(api.cancelJobs(['id-1'])).rejects.toThrow(
        'Failed to cancel jobs: 422 — invalid job ids',
      )
    })
  })
})
