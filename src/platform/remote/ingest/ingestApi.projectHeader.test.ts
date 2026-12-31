import {
  webSessionRequests,
  webSessionSend,
} from '@comfyorg/api-client/webSessionFetch'
import type { WebSessionRequests } from '@comfyorg/api-client/webSessionFetch'
import { fromPartial } from '@total-typescript/shoehorn'
import axios from 'axios'
import type { AxiosAdapter } from 'axios'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  ingestApiClient,
  requestAuth,
  setIngestApiAuth,
} from '@/platform/remote/ingest/ingestApi'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'

vi.mock(import('@comfyorg/api-client/webSessionFetch'), () => ({
  webSessionRequests: vi.fn(() => undefined),
  webSessionSend: vi.fn(async () => vi.fn()),
}))

setIngestApiAuth({
  getWorkspaceAuthHeader: async () => ({ Authorization: 'Bearer token' }),
  getFirebaseAuthHeader: async () => ({ Authorization: 'Bearer firebase' }),
  attachRetryInterceptor: () => {},
})

afterEach(() => {
  setSelectedProjectId(undefined)
})

function pausedDispatch() {
  let resume = () => {}
  const paused = new Promise<void>((resolve) => (resume = resolve))
  const signals: AbortSignal[] = []
  const dispatch = async (signal: AbortSignal) => {
    signals.push(signal)
    await paused
    return signal.aborted
  }
  return { dispatch, resume, signals }
}

describe('ingest requestAuth project header', () => {
  it('sends the selected project beside the workspace token', async () => {
    setSelectedProjectId('proj-studio')

    expect((await requestAuth()).headers).toEqual({
      Authorization: 'Bearer token',
      'X-Comfy-Project-ID': 'proj-studio',
    })
  })

  it('sends no project and no cancel hook when told to ignore the selection', async () => {
    setSelectedProjectId('proj-studio')

    const auth = await requestAuth({ inSelectedProject: false })

    expect(auth.headers).toEqual({ Authorization: 'Bearer token' })
    expect(auth).not.toHaveProperty('adapter')
  })

  it('keeps a sent top-up observable but blocks another dispatch after cancellation', async () => {
    const scope = new AbortController()
    const adapter = vi.fn<AxiosAdapter>(async (config) => {
      scope.abort()
      return {
        data: 'accepted',
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      }
    })
    vi.spyOn(axios, 'getAdapter').mockReturnValueOnce(adapter)
    const auth = await requestAuth({ dispatchSignal: scope.signal })
    const client = axios.create({ adapter })
    const response = await client.post('/billing/topup', {}, auth)
    expect(response.data).toBe('accepted')
    await expect(client.request(response.config)).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(adapter).toHaveBeenCalledOnce()
  })

  it('sends no project in the default project', async () => {
    const auth = await requestAuth()

    expect(auth.headers).toEqual({ Authorization: 'Bearer token' })
    expect(auth).not.toHaveProperty('adapter')
  })

  it('sends the selected project on the web session', async () => {
    vi.mocked(webSessionRequests).mockReturnValueOnce(fromPartial({}))
    setSelectedProjectId('proj-studio')

    const auth = await requestAuth()

    expect(auth.headers).toEqual({ 'X-Comfy-Project-ID': 'proj-studio' })
    expect(auth).toHaveProperty('adapter')
  })

  it('cancels a web-session request whose project changes while it waits', async () => {
    const { dispatch, resume, signals } = pausedDispatch()
    vi.mocked(webSessionRequests).mockReturnValueOnce(
      fromPartial<WebSessionRequests>({}),
    )
    vi.mocked(webSessionSend).mockResolvedValueOnce(async (_url, init) => {
      const aborted = await dispatch(
        init.signal ?? new AbortController().signal,
      )
      return new Response(JSON.stringify({ aborted }))
    })
    setSelectedProjectId('proj-studio')

    const request = ingestApiClient.get('/jobs', await requestAuth())
    await vi.waitFor(() => expect(signals).toHaveLength(1))
    setSelectedProjectId(undefined)
    resume()

    expect((await request).data).toEqual({ aborted: true })
  })

  it('cancels a token request whose project changes while it waits', async () => {
    const { dispatch, resume, signals } = pausedDispatch()
    const adapter: AxiosAdapter = async (config) => ({
      data: {
        aborted: await dispatch(
          config.signal instanceof AbortSignal
            ? config.signal
            : new AbortController().signal,
        ),
      },
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    })
    vi.spyOn(axios, 'getAdapter').mockReturnValueOnce(adapter)
    setSelectedProjectId('proj-studio')

    const request = ingestApiClient.get('/jobs', await requestAuth())
    await vi.waitFor(() => expect(signals).toHaveLength(1))
    setSelectedProjectId(undefined)
    resume()

    expect((await request).data).toEqual({ aborted: true })
  })
})
