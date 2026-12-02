import { afterEach, describe, expect, it, vi } from 'vitest'

import { resolveReleaseSheriff } from './datadog.ts'

const env = {
  DATADOG_API_KEY: 'test-api-key',
  DATADOG_APP_KEY: 'test-app-key',
  RELEASE_SHERIFF_DIRECTORY: JSON.stringify([
    { datadog_email: 'alex@example.test', github_login: 'Alex' },
    { datadog_email: 'sam@example.test', github_login: 'sam' }
  ])
}

function responders(position: 'current' | 'next', emails: string[]) {
  const shifts = emails.map((email, index) => {
    const id = `${position}-${index}`
    return {
      shift: {
        type: 'shifts',
        id,
        relationships: { user: { data: { type: 'users', id } } }
      },
      user: { type: 'users', id, attributes: { email } }
    }
  })
  return [
    {
      type: 'schedule_oncall_responder',
      attributes: { position },
      relationships: {
        shifts: {
          data: shifts.map(({ shift }) => ({ type: shift.type, id: shift.id }))
        }
      }
    },
    ...shifts.flatMap(({ shift, user }) => [shift, user])
  ]
}

afterEach(() => vi.unstubAllGlobals())

describe('resolveReleaseSheriff', () => {
  it('maps current and next responders from the Frontend Team On-Call schedule', async () => {
    const fetch = vi.fn().mockResolvedValue(
      Response.json({
        included: [
          ...responders('next', ['sam@example.test']),
          ...responders('current', ['Alex@Example.test'])
        ]
      })
    )
    vi.stubGlobal('fetch', fetch)

    await expect(resolveReleaseSheriff(env)).resolves.toEqual({
      sheriff: 'Alex',
      nextSheriff: 'sam'
    })
    expect(fetch).toHaveBeenCalledWith(
      new URL(
        'https://api.us5.datadoghq.com/api/v2/on-call/schedules/f3258942-c040-4c33-8228-63a03e9092d6/responders?include=responders.shifts.user&filter%5Bposition%5D=current%2Cnext'
      ),
      expect.objectContaining({
        headers: expect.objectContaining({
          'DD-API-KEY': env.DATADOG_API_KEY,
          'DD-APPLICATION-KEY': env.DATADOG_APP_KEY
        })
      })
    )
  })

  it.for([
    ['no responder', [], /one current responder/],
    [
      'overlapping responders',
      ['alex@example.test', 'sam@example.test'],
      /one current responder/
    ],
    ['an unmapped responder', ['unknown@example.test'], /no GitHub login/]
  ] as const)('fails with %s', async ([, emails, message]) => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ included: responders('current', [...emails]) })
        )
    )

    await expect(resolveReleaseSheriff(env)).rejects.toThrow(message)
  })

  it('reports a Datadog authorization failure without exposing the response body', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(new Response('internal details', { status: 403 }))
    )

    await expect(resolveReleaseSheriff(env)).rejects.toThrow(
      'Datadog Release Sheriff lookup returned HTTP 403.'
    )
  })

  it('fails before making a request when the directory is missing', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)

    await expect(
      resolveReleaseSheriff({ ...env, RELEASE_SHERIFF_DIRECTORY: '' })
    ).rejects.toThrow('RELEASE_SHERIFF_DIRECTORY is missing.')
    expect(fetch).not.toHaveBeenCalled()
  })
})
