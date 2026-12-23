import { describe, expect, it, vi } from 'vitest'

import { resumeHeldJobs } from './resumeHeldJobs'

const JOB_A = '11111111-1111-4111-8111-111111111111'
const JOB_B = '22222222-2222-4222-8222-222222222222'
const JOB_C = '33333333-3333-4333-8333-333333333333'

function respondWith(...bodies: unknown[]) {
  const fetchApi =
    vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
  for (const body of bodies) {
    fetchApi.mockResolvedValueOnce(Response.json(body))
  }
  return fetchApi
}

function sentBodies(fetchApi: ReturnType<typeof respondWith>) {
  return fetchApi.mock.calls.map(([url, init]) => ({
    url,
    method: init?.method,
    body: JSON.parse(String(init?.body)),
  }))
}

describe('resumeHeldJobs', () => {
  it('sends the given job ids and returns what moved and what stayed', async () => {
    const stayed = {
      job_id: JOB_B,
      reason: 'budget_exceeded',
      denied_reason: 'workspace_cap_exceeded',
      budget: { scope_kind: 'workspace', resets_at: '2027-01-01T00:00:00Z' },
    }
    const fetchApi = respondWith({
      resumed: [JOB_A],
      not_resumed: [stayed],
      more_held: false,
    })

    const outcome = await resumeHeldJobs(fetchApi, [JOB_A, JOB_B])

    expect(sentBodies(fetchApi)).toEqual([
      {
        url: '/billing/budgets/held-jobs/resume',
        method: 'POST',
        body: { job_ids: [JOB_A, JOB_B] },
      },
    ])
    expect(outcome).toEqual({
      ok: true,
      resumed: [JOB_A],
      not_resumed: [stayed],
    })
  })

  it('follows next_cursor while more_held when called with no ids', async () => {
    const fetchApi = respondWith(
      { resumed: [JOB_A], not_resumed: [], more_held: true, next_cursor: 'c1' },
      { resumed: [JOB_B], not_resumed: [], more_held: true, next_cursor: 'c2' },
      {
        resumed: [],
        not_resumed: [{ job_id: JOB_C, reason: 'no_free_slot' }],
        more_held: false,
      },
    )

    const outcome = await resumeHeldJobs(fetchApi)

    expect(sentBodies(fetchApi).map(({ body }) => body)).toEqual([
      {},
      { cursor: 'c1' },
      { cursor: 'c2' },
    ])
    expect(outcome).toEqual({
      ok: true,
      resumed: [JOB_A, JOB_B],
      not_resumed: [{ job_id: JOB_C, reason: 'no_free_slot' }],
    })
  })

  it('splits more than 100 ids into calls of at most 100', async () => {
    const ids = Array.from(
      { length: 101 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    )
    const fetchApi = respondWith(
      { resumed: ids.slice(0, 100), not_resumed: [], more_held: false },
      { resumed: ids.slice(100), not_resumed: [], more_held: false },
    )

    const outcome = await resumeHeldJobs(fetchApi, ids)

    expect(sentBodies(fetchApi).map(({ body }) => body.job_ids.length)).toEqual(
      [100, 1],
    )
    expect(outcome).toMatchObject({ ok: true, resumed: ids })
  })

  it('keeps what earlier batches resumed when a later batch fails', async () => {
    const ids = Array.from(
      { length: 101 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    )
    const stayed = {
      job_id: ids[99],
      reason: 'budget_exceeded',
      denied_reason: 'workspace_cap_exceeded',
    }
    const fetchApi = respondWith({
      resumed: ids.slice(0, 99),
      not_resumed: [stayed],
      more_held: false,
    })
    fetchApi.mockResolvedValueOnce(new Response('', { status: 503 }))

    await expect(resumeHeldJobs(fetchApi, ids)).resolves.toEqual({
      ok: false,
      reason: 'rejected',
      status: 503,
      resumed: ids.slice(0, 99),
      not_resumed: [stayed],
    })
  })

  it('keeps what earlier batches resumed when a later request never answers', async () => {
    const ids = Array.from(
      { length: 101 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    )
    const fetchApi = respondWith({
      resumed: ids.slice(0, 100),
      not_resumed: [],
      more_held: false,
    })
    fetchApi.mockRejectedValueOnce(
      new DOMException('timed out', 'TimeoutError'),
    )

    await expect(resumeHeldJobs(fetchApi, ids)).resolves.toEqual({
      ok: false,
      reason: 'unreachable',
      status: 0,
      resumed: ids.slice(0, 100),
      not_resumed: [],
    })
  })

  it('returns the refusal when the server rejects the request', async () => {
    const fetchApi = vi
      .fn<(url: string, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(new Response('', { status: 403 }))

    await expect(resumeHeldJobs(fetchApi, [JOB_A])).resolves.toEqual({
      ok: false,
      reason: 'rejected',
      status: 403,
      resumed: [],
      not_resumed: [],
    })
  })

  it('reports a body that does not match the documented result', async () => {
    const fetchApi = respondWith({ resumed: 'nope' })

    await expect(resumeHeldJobs(fetchApi, [JOB_A])).resolves.toEqual({
      ok: false,
      reason: 'malformed',
      status: 200,
      resumed: [],
      not_resumed: [],
    })
  })
})
