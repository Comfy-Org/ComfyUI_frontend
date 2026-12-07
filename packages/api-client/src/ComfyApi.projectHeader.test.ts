import { describe, expect, it, vi } from 'vitest'

import { ComfyApi } from './ComfyApi'

function createApi(isCloud: boolean, projectId: string | undefined) {
  const selection = new AbortController()
  const api = new ComfyApi({
    isCloud,
    featureFlagOverride: () => undefined,
    onFreeMemory: () => {},
    projectScope: () =>
      projectId ? { projectId, signal: selection.signal } : undefined
  })
  return { api, selection }
}

function sent(call = 0) {
  return vi.mocked(fetch).mock.calls[call][1]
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

    await createApi(isCloud, projectId).api.fetchApi('/jobs')

    expect(new Headers(sent()?.headers).get('X-Comfy-Project-ID')).toBe(
      expected
    )
  })

  it('keeps the project out of a reused options object', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response())
    const { api } = createApi(true, 'proj-studio')
    const options = { headers: {} }

    await api.fetchApi('/jobs', options)

    expect(options.headers).toEqual({})
  })

  it('cancels a request whose project changes before it is sent', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response())
    const { api, selection } = createApi(true, 'proj-studio')

    const request = api.fetchApi('/jobs')
    selection.abort(new DOMException('changed', 'AbortError'))
    await request

    expect(sent()?.signal?.aborted).toBe(true)
  })

  it('keeps the caller signal beside the project signal', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response())
    const caller = new AbortController()

    await createApi(true, 'proj-studio').api.fetchApi('/jobs', {
      signal: caller.signal
    })
    caller.abort()

    expect(sent()?.signal?.aborted).toBe(true)
  })
})
