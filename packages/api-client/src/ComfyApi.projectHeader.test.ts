import { afterEach, describe, expect, it, vi } from 'vitest'

import { anonymousApiAuthProvider } from './apiAuthProvider'
import { ComfyApi } from './ComfyApi'

function createApi(
  isCloud: boolean,
  getProjectId: string | undefined | (() => string | undefined),
  onProjectNotFound?: (projectId: string) => void,
) {
  const selection = new AbortController()
  const readProjectId =
    typeof getProjectId === 'function' ? getProjectId : () => getProjectId
  const api = new ComfyApi({
    isCloud,
    featureFlagOverride: () => undefined,
    onFreeMemory: () => {},
    projectScope: () => {
      const projectId = readProjectId()
      return projectId ? { projectId, signal: selection.signal } : undefined
    },
    onProjectNotFound,
  })
  return { api, selection }
}

function sent(call = 0) {
  return vi.mocked(fetch).mock.calls[call][1]
}

class FakeWebSocket extends EventTarget {
  static readonly CLOSED = 3
  static created: FakeWebSocket[] = []
  readonly url: string
  binaryType = ''
  readyState = 1
  closed = false

  constructor(url: string) {
    super()
    this.url = url
    FakeWebSocket.created.push(this)
  }

  send() {}

  close() {
    this.closed = true
    this.readyState = FakeWebSocket.CLOSED
  }
}

describe('ComfyApi project header', () => {
  afterEach(() => {
    FakeWebSocket.created = []
  })

  it.for([
    {
      case: 'a selected project on cloud',
      isCloud: true,
      projectId: 'proj-studio',
      expected: 'proj-studio',
    },
    {
      case: 'no selected project on cloud',
      isCloud: true,
      projectId: undefined,
      expected: null,
    },
    {
      case: 'a selected project off cloud',
      isCloud: false,
      projectId: 'proj-studio',
      expected: null,
    },
  ])('sends $expected for $case', async ({ isCloud, projectId, expected }) => {
    vi.mocked(fetch).mockResolvedValue(new Response())

    await createApi(isCloud, projectId).api.fetchApi('/jobs')

    expect(new Headers(sent()?.headers).get('X-Comfy-Project-ID')).toBe(
      expected,
    )
  })

  it('sends X-Comfy-Project-ID on POST /inputs/upload-url when a project is selected', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response())

    await createApi(true, 'proj-studio').api.fetchApi('/inputs/upload-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'photo.png',
        content_type: 'image/png',
      }),
    })

    expect(new Headers(sent()?.headers).get('X-Comfy-Project-ID')).toBe(
      'proj-studio',
    )
  })

  it('sends no project header or scope when omitProject is set', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response())
    const { api, selection } = createApi(true, 'proj-studio')

    await api.fetchApi('/assets', { method: 'POST', omitProject: true })
    selection.abort()

    expect(new Headers(sent()?.headers).has('X-Comfy-Project-ID')).toBe(false)
    expect(sent()?.signal?.aborted).toBe(false)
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
      signal: caller.signal,
    })
    caller.abort()

    expect(sent()?.signal?.aborted).toBe(true)
  })

  it('reports 404 for a project-scoped request', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 404 }))
    const onProjectNotFound = vi.fn()

    await createApi(true, 'proj-studio', onProjectNotFound).api.fetchApi(
      '/jobs',
    )

    expect(onProjectNotFound).toHaveBeenCalledWith('proj-studio')
  })

  it('does not report 404 when no project is selected', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 404 }))
    const onProjectNotFound = vi.fn()

    await createApi(true, undefined, onProjectNotFound).api.fetchApi('/jobs')

    expect(onProjectNotFound).not.toHaveBeenCalled()
  })

  it('carries project_id on /ws and updates it on reconnectSocket', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket)
    let projectId: string | undefined = 'proj-studio'
    const { api } = createApi(true, () => projectId)
    api.setAuthProvider({
      ...anonymousApiAuthProvider,
      getAuthToken: async () => 'tok-1',
    })

    await api.init()
    expect(
      new URL(FakeWebSocket.created[0].url).searchParams.get('project_id'),
    ).toBe('proj-studio')

    projectId = 'proj-brand'
    await api.reconnectSocket()
    expect(FakeWebSocket.created[0].closed).toBe(true)
    expect(
      new URL(FakeWebSocket.created[1].url).searchParams.get('project_id'),
    ).toBe('proj-brand')

    projectId = undefined
    await api.reconnectSocket()
    expect(
      new URL(FakeWebSocket.created[2].url).searchParams.has('project_id'),
    ).toBe(false)
  })
})
