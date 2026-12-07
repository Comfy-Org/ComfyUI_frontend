import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { webSessionRequests } from '@comfyorg/api-client/webSessionFetch'
import type { WebSessionRequests } from '@comfyorg/api-client/webSessionFetch'
import {
  requestAuth,
  setIngestApiAuth
} from '@/platform/remote/ingest/ingestApi'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'

vi.mock(import('@comfyorg/api-client/webSessionFetch'), () => ({
  webSessionRequests: vi.fn(() => undefined),
  webSessionSend: vi.fn(async () => vi.fn())
}))

setIngestApiAuth({
  getWorkspaceAuthHeader: async () => ({ Authorization: 'Bearer token' }),
  getFirebaseAuthHeader: async () => ({ Authorization: 'Bearer firebase' }),
  attachRetryInterceptor: () => {}
})

afterEach(() => {
  setSelectedProjectId(undefined)
})

describe('ingest requestAuth project header', () => {
  it('sends the selected project beside the workspace token', async () => {
    setSelectedProjectId('proj-studio')

    expect((await requestAuth()).headers).toEqual({
      Authorization: 'Bearer token',
      'X-Comfy-Project-ID': 'proj-studio'
    })
  })

  it('sends no project in the default project', async () => {
    expect((await requestAuth()).headers).toEqual({
      Authorization: 'Bearer token'
    })
  })

  it('sends the selected project on the web session', async () => {
    vi.mocked(webSessionRequests).mockReturnValueOnce(fromPartial({}))
    setSelectedProjectId('proj-studio')

    const auth = await requestAuth()

    expect(auth.headers).toEqual({ 'X-Comfy-Project-ID': 'proj-studio' })
    expect(auth).toHaveProperty('adapter')
  })

  it.for([
    { path: 'workspace token', session: undefined },
    { path: 'web session', session: fromPartial<WebSessionRequests>({}) }
  ])(
    'cancels on the $path when the project changed while it waited',
    async ({ session }) => {
      vi.mocked(webSessionRequests).mockReturnValueOnce(session)
      setSelectedProjectId('proj-studio')

      const auth = requestAuth()
      setSelectedProjectId(undefined)

      await expect(auth).rejects.toThrow(
        expect.objectContaining({ name: 'AbortError' })
      )
    }
  )
})
