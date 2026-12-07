import { describe, expect, it, vi } from 'vitest'

import { ComfyApi } from './ComfyApi'

function createApi(isCloud: boolean, projectId: string | undefined) {
  return new ComfyApi({
    isCloud,
    featureFlagOverride: () => undefined,
    onFreeMemory: () => {},
    projectId: () => projectId
  })
}

function sentHeaders() {
  return new Headers(vi.mocked(fetch).mock.calls[0][1]?.headers)
}

describe('ComfyApi project header', () => {
  it.for([
    {
      case: 'a selected project on cloud',
      isCloud: true,
      projectId: 'proj-studio',
      expected: 'proj-studio'
    },
    {
      case: 'no selected project on cloud',
      isCloud: true,
      projectId: undefined,
      expected: null
    },
    {
      case: 'a selected project off cloud',
      isCloud: false,
      projectId: 'proj-studio',
      expected: null
    }
  ])('sends $expected for $case', async ({ isCloud, projectId, expected }) => {
    vi.mocked(fetch).mockResolvedValue(new Response())

    await createApi(isCloud, projectId).fetchApi('/jobs')

    expect(sentHeaders().get('X-Comfy-Project-ID')).toBe(expected)
  })

  it('keeps the project out of a reused options object', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response())
    let projectId: string | undefined = 'proj-studio'
    const api = new ComfyApi({
      isCloud: true,
      featureFlagOverride: () => undefined,
      onFreeMemory: () => {},
      projectId: () => projectId
    })
    const options = { headers: {} }

    await api.fetchApi('/jobs', options)
    projectId = undefined
    await api.fetchApi('/jobs', options)

    expect(options.headers).toEqual({})
    expect(
      new Headers(vi.mocked(fetch).mock.calls[1][1]?.headers).get(
        'X-Comfy-Project-ID'
      )
    ).toBeNull()
  })

  it('cancels a request whose project changed while it waited', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response())
    let projectId: string | undefined = 'proj-studio'
    const api = new ComfyApi({
      isCloud: true,
      featureFlagOverride: () => undefined,
      onFreeMemory: () => {},
      projectId: () => projectId
    })

    const request = api.fetchApi('/jobs')
    projectId = undefined

    await request

    expect(vi.mocked(fetch).mock.calls[0][1]?.signal?.reason).toMatchObject({
      name: 'AbortError'
    })
  })
})
