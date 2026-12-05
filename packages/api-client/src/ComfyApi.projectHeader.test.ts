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
})
