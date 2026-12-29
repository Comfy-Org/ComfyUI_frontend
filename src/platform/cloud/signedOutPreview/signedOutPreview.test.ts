import { FETCH_RESPONSE_HEADERS_TIMEOUT_MS } from '@comfyorg/api-client/apiTimeouts'
import { zJobsListResponse } from '@comfyorg/api-client/jobs/jobTypes'
import { assetResponseSchema } from '@comfyorg/assets-core/schema'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import type { AssetInfo } from '@comfyorg/ingest-types'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { LocationQuery } from 'vue-router'

const mockApi = vi.hoisted(() => ({
  apiURL: (route: string) => `/api${route}`,
  fetchApi: vi.fn(),
  init: vi.fn(),
}))

vi.mock(import('@/scripts/api'), () => ({
  api: mockApi as never,
}))

const fetchMock = vi.mocked(fetch)

async function load() {
  vi.resetModules()
  return await import('@/platform/cloud/signedOutPreview/signedOutPreview')
}

beforeEach(() => {
  sessionStorage.clear()
  mockApi.apiURL = (route: string) => `/api${route}`
  mockApi.fetchApi = vi.fn()
  mockApi.init = vi.fn()
  fetchMock.mockImplementation(async () => new Response('{}'))
})

describe('previewShareIdFromQuery', () => {
  const cases: { query: LocationQuery; want: string | null }[] = [
    { query: { share: 'abc', preview: '1' }, want: 'abc' },
    { query: { share: 'abc' }, want: null },
    { query: { share: 'abc', preview: '0' }, want: null },
    { query: { preview: '1' }, want: null },
    { query: { share: '', preview: '1' }, want: null },
  ]

  it.for(cases)('reads $query as $want', async ({ query, want }) => {
    const { previewShareIdFromQuery } = await load()
    expect(previewShareIdFromQuery(query)).toBe(want)
  })
})

describe('admitSignedOutPreview', () => {
  it('admits a listed share and installs the guest api', async () => {
    const preview = await load()
    const admitted = await preview.admitSignedOutPreview({
      share: 'abc',
      preview: '1',
    })

    expect(admitted).toBe(true)
    expect(preview.signedOutPreviewShareId()).toBe('abc')
    expect(fetchMock).toHaveBeenCalledWith('/api/signed_out/shares/abc', {
      credentials: 'omit',
      signal: expect.any(AbortSignal),
    })
    expect(mockApi.fetchApi).toBe(preview.guestFetchApi)
  })

  it('uses the answer the page loader already asked for', async () => {
    const served = {
      status: 'loading' as const,
      shareId: 'abc',
      admission: Promise.resolve(new Response('{}', { status: 200 })),
    }
    window.__SHARE_SNAPSHOT__ = served
    onTestFinished(() => {
      delete window.__SHARE_SNAPSHOT__
    })
    const preview = await load()

    expect(
      await preview.admitSignedOutPreview({ share: 'abc', preview: '1' }),
    ).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(served.admission).toBeUndefined()
  })

  it('hands the early response only to the first read of the admitted share', async () => {
    earlyAnswer(Promise.resolve(new Response('{"share_id":"abc"}')))
    const preview = await load()
    await preview.admitSignedOutPreview({ share: 'abc', preview: '1' })

    const other = await preview.guestFetchApi('/workflows/published/other')
    expect(await other.json()).toEqual({})
    const share = await preview.guestFetchApi('/workflows/published/abc')
    expect(await share.json()).toEqual({ share_id: 'abc' })
    expect(fetchMock).toHaveBeenCalledOnce()

    await preview.guestFetchApi('/workflows/published/abc')
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/signed_out/shares/abc',
      expect.anything(),
    )
  })

  it('retries when the early download was interrupted after the headers arrived', async () => {
    const response = new Response('{}')
    vi.spyOn(response, 'arrayBuffer').mockRejectedValue(
      new TypeError('interrupted'),
    )
    earlyAnswer(Promise.resolve(response))
    const preview = await load()
    expect(
      await preview.admitSignedOutPreview({ share: 'abc', preview: '1' }),
    ).toBe(true)
    const share = await preview.guestFetchApi('/workflows/published/abc')
    expect(await share.json()).toEqual({})
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  function earlyAnswer(admission: Promise<Response>) {
    window.__SHARE_SNAPSHOT__ = { status: 'loading', shareId: 'abc', admission }
    onTestFinished(() => {
      delete window.__SHARE_SNAPSHOT__
    })
  }

  it.for([
    {
      case: 'gave up',
      answer: () => {
        const failed = Promise.reject(new DOMException('', 'AbortError'))
        failed.catch(() => {})
        return failed
      },
    },
    {
      case: 'got a server error',
      answer: () => Promise.resolve(new Response('{}', { status: 503 })),
    },
  ])(
    "asks the server again when the page loader's early check $case",
    async ({ answer }) => {
      earlyAnswer(answer())
      const preview = await load()

      expect(
        await preview.admitSignedOutPreview({ share: 'abc', preview: '1' }),
      ).toBe(true)
      expect(fetchMock).toHaveBeenCalledOnce()
      expect(fetchMock).toHaveBeenCalledWith('/api/signed_out/shares/abc', {
        credentials: 'omit',
        signal: expect.any(AbortSignal),
      })
    },
  )

  it("takes the page loader's early answer that the share is not listed", async () => {
    earlyAnswer(Promise.resolve(new Response('{}', { status: 404 })))
    const preview = await load()

    expect(
      await preview.admitSignedOutPreview({ share: 'abc', preview: '1' }),
    ).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('asks the server itself when the page loader asked about another share', async () => {
    window.__SHARE_SNAPSHOT__ = {
      status: 'loading',
      shareId: 'other',
      admission: Promise.resolve(new Response('{}', { status: 200 })),
    }
    onTestFinished(() => {
      delete window.__SHARE_SNAPSHOT__
    })
    const preview = await load()

    await preview.admitSignedOutPreview({ share: 'abc', preview: '1' })

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/signed_out/shares/abc',
      expect.anything(),
    )
  })

  it('does not admit a share the server does not list', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 404 }))
    const preview = await load()

    expect(
      await preview.admitSignedOutPreview({ share: 'other', preview: '1' }),
    ).toBe(false)
    expect(preview.isSignedOutPreview()).toBe(false)
    expect(mockApi.fetchApi).not.toBe(preview.guestFetchApi)
  })

  it('does not admit a share link without the pilot marker', async () => {
    const preview = await load()

    expect(await preview.admitSignedOutPreview({ share: 'abc' })).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('asks the server once per share', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 404 }))
    const preview = await load()

    await preview.admitSignedOutPreview({ share: 'other', preview: '1' })
    await preview.admitSignedOutPreview({ share: 'other', preview: '1' })

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('sends the visitor to sign-in when the server never answers', async () => {
    const deadline = new AbortController()
    const timeout = vi
      .spyOn(AbortSignal, 'timeout')
      .mockReturnValue(deadline.signal)
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('timed out', 'TimeoutError')),
          )
        }),
    )
    const preview = await load()

    const admission = preview.admitSignedOutPreview({
      share: 'abc',
      preview: '1',
    })
    deadline.abort()

    expect(await admission).toBe(false)
    expect(timeout).toHaveBeenCalledWith(10_000)
    expect(preview.isSignedOutPreview()).toBe(false)
  })

  it('asks the server again after a probe that failed', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('network down'))
    const preview = await load()

    expect(
      await preview.admitSignedOutPreview({ share: 'abc', preview: '1' }),
    ).toBe(false)
    expect(
      await preview.admitSignedOutPreview({ share: 'abc', preview: '1' }),
    ).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('asks the server again after an answer that is neither listed nor unlisted', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 503 }))
    const preview = await load()

    expect(
      await preview.admitSignedOutPreview({ share: 'abc', preview: '1' }),
    ).toBe(false)
    expect(
      await preview.admitSignedOutPreview({ share: 'abc', preview: '1' }),
    ).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('keeps the share of the newest link when an older probe answers last', async () => {
    let answerFirst!: (response: Response) => void
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          answerFirst = resolve
        }),
    )
    const preview = await load()

    const first = preview.admitSignedOutPreview({ share: 'abc', preview: '1' })
    const second = preview.admitSignedOutPreview({
      share: 'other',
      preview: '1',
    })
    expect(await second).toBe(true)
    answerFirst(new Response('{}', { status: 200 }))

    expect(await first).toBe(false)
    expect(preview.signedOutPreviewShareId()).toBe('other')
  })
})

describe('guestRoute', () => {
  it.for([
    {
      route: '/object_info',
      want: '/signed_out/object_info?share_id=abc',
    },
    { route: '/workflows/published/abc', want: '/signed_out/shares/abc' },
    { route: '/system_stats', want: '/system_stats' },
  ])('maps $route', async ({ route, want }) => {
    const { guestRoute } = await load()
    expect(guestRoute(route, 'abc')).toBe(want)
  })
})

describe('guestFetchApi', () => {
  it('blocks every write and asks the visitor to sign up', async () => {
    const preview = await load()
    const blocked = vi.fn()
    preview.onSignedOutPreviewBlocked(blocked)

    const response = await preview.guestFetchApi('/upload/image', {
      method: 'POST',
    })

    expect(response.status).toBe(401)
    expect(blocked).toHaveBeenCalledOnce()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.for([
    { route: '/settings/Comfy.Minimap.Visible', method: 'POST' },
    { route: '/settings', method: 'POST' },
    { route: '/settings/Comfy.LinkRenderMode?x=1', method: 'PUT' },
  ])(
    'keeps a $method to $route on the page without asking the visitor to sign up',
    async ({ route, method }) => {
      const preview = await load()
      const blocked = vi.fn()
      preview.onSignedOutPreviewBlocked(blocked)

      const response = await preview.guestFetchApi(route, { method })

      expect(response.status).toBe(200)
      expect(blocked).not.toHaveBeenCalled()
      expect(fetchMock).not.toHaveBeenCalled()
    },
  )

  it('still asks the visitor to sign up for a write that only starts with settings', async () => {
    const preview = await load()
    const blocked = vi.fn()
    preview.onSignedOutPreviewBlocked(blocked)

    await preview.guestFetchApi('/settingsx', { method: 'POST' })

    expect(blocked).toHaveBeenCalledOnce()
  })

  it.for([
    '/users',
    '/settings',
    '/i18n',
    '/userdata?dir=workflows',
    '/jobs?status=in_progress,pending&limit=200&offset=0',
    '/assets?tags_any=input&limit=100',
  ])('answers %s locally', async (route) => {
    const preview = await load()

    const response = await preview.guestFetchApi(route)

    expect(response.status).toBe(200)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('answers the job list and the asset list as empty lists', async () => {
    const preview = await load()

    const jobs = await (
      await preview.guestFetchApi('/jobs?status=completed&limit=64&offset=0')
    ).json()
    const assets = await (
      await preview.guestFetchApi('/assets?tags_any=output&limit=100')
    ).json()

    expect(zJobsListResponse.parse(jobs).jobs).toEqual([])
    expect(assetResponseSchema.parse(assets).assets).toEqual([])
  })

  it('keeps drafts off for a guest', async () => {
    const preview = await load()

    const settings = await (await preview.guestFetchApi('/settings')).json()

    expect(settings['Comfy.Workflow.Persist']).toBe(false)
  })

  it('reads the node list through the signed-out route without credentials', async () => {
    const preview = await load()
    await preview.admitSignedOutPreview({ share: 'abc', preview: '1' })
    fetchMock.mockClear()

    await preview.guestFetchApi('/object_info')

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/signed_out/object_info?share_id=abc',
      { credentials: 'omit', signal: expect.any(AbortSignal) },
    )
  })

  it('gives up on a read whose response headers never arrive', async () => {
    vi.useFakeTimers()
    const preview = await load()
    await preview.admitSignedOutPreview({ share: 'abc', preview: '1' })
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(init.signal?.reason),
          )
        }),
    )

    const read = preview
      .guestFetchApi('/object_info')
      .catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(FETCH_RESPONSE_HEADERS_TIMEOUT_MS)

    expect(await read).toMatchObject({ name: 'TimeoutError' })
    vi.useRealTimers()
  })
})

describe('signUpPath', () => {
  it('returns to the same share after sign-up', async () => {
    const { signUpPath } = await load()
    const url = new URL(signUpPath('abc'), 'https://cloud.example')

    expect(url.pathname).toBe('/cloud/signup')
    expect(decodeURIComponent(url.searchParams.get('previousFullPath')!)).toBe(
      '/?share=abc',
    )
  })
})

describe('a reload in the same tab', () => {
  it('admits the same share again once the address has lost the link', async () => {
    await (await load()).admitSignedOutPreview({ share: 'abc', preview: '1' })

    const reloaded = await load()

    expect(await reloaded.admitSignedOutPreview({})).toBe(true)
    expect(reloaded.signedOutPreviewShareId()).toBe('abc')
  })

  it('does not stand in for another link opened in the same tab', async () => {
    await (await load()).admitSignedOutPreview({ share: 'abc', preview: '1' })

    const reloaded = await load()

    expect(await reloaded.admitSignedOutPreview({ workflowId: 'w1' })).toBe(
      false,
    )
  })

  it('does not stand in for a different share link', async () => {
    await (await load()).admitSignedOutPreview({ share: 'abc', preview: '1' })

    const reloaded = await load()

    expect(await reloaded.admitSignedOutPreview({ share: 'other' })).toBe(false)
  })

  it('forgets the share once the server stops listing it', async () => {
    await (await load()).admitSignedOutPreview({ share: 'abc', preview: '1' })
    fetchMock.mockResolvedValue(new Response('{}', { status: 404 }))

    const reloaded = await load()

    expect(await reloaded.admitSignedOutPreview({})).toBe(false)
    fetchMock.mockResolvedValue(new Response('{}', { status: 200 }))
    expect(await (await load()).admitSignedOutPreview({})).toBe(false)
  })

  it('keeps the share when the server cannot answer the reload', async () => {
    await (await load()).admitSignedOutPreview({ share: 'abc', preview: '1' })
    fetchMock.mockResolvedValue(new Response('{}', { status: 503 }))

    expect(await (await load()).admitSignedOutPreview({})).toBe(false)
    fetchMock.mockResolvedValue(new Response('{}', { status: 200 }))
    const recovered = await load()

    expect(await recovered.admitSignedOutPreview({})).toBe(true)
    expect(recovered.signedOutPreviewShareId()).toBe('abc')
  })

  it('forgets the share when the guest leaves for sign-up', async () => {
    vi.stubGlobal('location', { assign: vi.fn() })
    const preview = await load()
    await preview.admitSignedOutPreview({ share: 'abc', preview: '1' })

    preview.leaveForSignUp()

    expect(await (await load()).admitSignedOutPreview({})).toBe(false)
    vi.unstubAllGlobals()
  })
})

describe('leaveForSignUp', () => {
  it('keeps the original campaign after the guest URL is cleared and reloaded', async () => {
    const campaign = {
      utm_source: 'twitter',
      utm_medium: 'inhouse_social',
      utm_campaign: 'social_signup_test_blockout',
      utm_content: 'cloud_preview',
      utm_term: 'a+b & c',
      pilot_id: 'seedance',
      pilot_assignment_id: '9c40b0a2-4054-49e4-8cae-83015af32d12',
      pilot_arm: 'cloud',
      pilot_device: 'Mobile',
      pilot_qa: '1',
    }
    await (
      await load()
    ).admitSignedOutPreview({
      share: 'abc',
      preview: '1',
      hub_signup: '1',
      previousFullPath: '/unrelated',
      switchAccount: 'true',
      ...campaign,
    })
    const reloaded = await load()
    await reloaded.admitSignedOutPreview({})
    const assign = vi.fn<(url: string) => void>()
    vi.stubGlobal('location', { assign })

    expect(reloaded.leaveForSignUp()).toBe(true)

    const url = new URL(assign.mock.calls[0][0], 'https://cloud.example')
    expect(url.pathname).toBe('/cloud/signup')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      ...campaign,
      previousFullPath: encodeURIComponent('/?share=abc'),
    })
  })

  it('does not carry a campaign to another share opened in the tab', async () => {
    await (
      await load()
    ).admitSignedOutPreview({
      share: 'abc',
      preview: '1',
      utm_source: 'twitter',
    })
    const next = await load()
    await next.admitSignedOutPreview({ share: 'other', preview: '1' })

    const url = new URL(next.signUpPath('other'), 'https://cloud.example')
    expect(url.searchParams.has('utm_source')).toBe(false)
  })

  it('sends a guest to the full-page sign-up for the same share', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { assign })
    const preview = await load()
    await preview.admitSignedOutPreview({ share: 'abc', preview: '1' })

    expect(preview.leaveForSignUp()).toBe(true)
    expect(assign).toHaveBeenCalledWith(preview.signUpPath('abc'))
    vi.unstubAllGlobals()
  })

  it('does nothing for a visitor who is not a guest', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { assign })
    const preview = await load()

    expect(preview.leaveForSignUp()).toBe(false)
    expect(assign).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})

describe('leaveForSignedInShare', () => {
  it('reloads a guest into the signed-in share link', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { assign })
    const preview = await load()
    await preview.admitSignedOutPreview({ share: 'abc', preview: '1' })

    expect(preview.leaveForSignedInShare()).toBe(true)
    expect(assign).toHaveBeenCalledWith('/?share=abc')
  })

  it('does nothing for a visitor who is not a guest', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { assign })
    const preview = await load()

    expect(preview.leaveForSignedInShare()).toBe(false)
    expect(assign).not.toHaveBeenCalled()
  })
})

describe('opensAsAppForGuest', () => {
  const app = fromPartial<ComfyWorkflowJSON>({
    nodes: [],
    extra: { linearData: { inputs: [], outputs: [9] } },
  })
  const graphOnly = fromPartial<ComfyWorkflowJSON>({ nodes: [] })

  it.for([
    {
      case: 'a guest on a phone, app outputs',
      guest: true,
      narrow: true,
      workflow: app,
      want: true,
    },
    {
      case: 'a guest on a wide screen',
      guest: true,
      narrow: false,
      workflow: app,
      want: false,
    },
    {
      case: 'a guest on a phone, no app outputs',
      guest: true,
      narrow: true,
      workflow: graphOnly,
      want: false,
    },
    {
      case: 'a signed-in visitor on a phone',
      guest: false,
      narrow: true,
      workflow: app,
      want: false,
    },
    {
      case: 'a guest back signed in on a phone',
      guest: false,
      returning: true,
      narrow: true,
      workflow: app,
      want: true,
    },
    {
      case: 'a guest back signed in on a wide screen',
      guest: false,
      returning: true,
      narrow: false,
      workflow: app,
      want: false,
    },
  ])(
    'is $want for $case',
    async ({ guest, returning = false, narrow, workflow, want }) => {
      const preview = await load()
      if (guest)
        await preview.admitSignedOutPreview({ share: 'abc', preview: '1' })

      expect(
        preview.opensAsAppForGuest(workflow, {
          narrowScreen: narrow,
          returningGuest: returning,
        }),
      ).toBe(want)
    },
  )
})

describe('takeGuestReturn', () => {
  async function leaveGuestView(
    leave: 'leaveForSignUp' | 'leaveForSignedInShare',
  ) {
    vi.stubGlobal('location', { assign: vi.fn() })
    const guest = await load()
    await guest.admitSignedOutPreview({ share: 'abc', preview: '1' })
    guest[leave]()
    vi.unstubAllGlobals()
  }

  it.for(['leaveForSignUp', 'leaveForSignedInShare'] as const)(
    'knows the share once when the visitor comes back signed in after %s',
    async (leave) => {
      await leaveGuestView(leave)
      const signedIn = await load()

      expect(signedIn.takeGuestReturn('abc')).toBe(true)
      expect(signedIn.takeGuestReturn('abc')).toBe(false)
    },
  )

  it('does not stand in for a different share', async () => {
    await leaveGuestView('leaveForSignUp')
    const signedIn = await load()

    expect(signedIn.takeGuestReturn('other')).toBe(false)
    expect(signedIn.takeGuestReturn('abc')).toBe(true)
  })

  it('is false for a visitor who never was a guest', async () => {
    const preview = await load()

    expect(preview.takeGuestReturn('abc')).toBe(false)
  })
})

describe('guestShareFileUrl', () => {
  const signed =
    'https://storage.example.com/input/7a83ffab8.png?X-Goog-Signature=abc'
  const assets = [
    fromPartial<AssetInfo>({ name: 'mouse.png', preview_url: signed }),
    fromPartial<AssetInfo>({ name: 'clip.mp4', preview_url: '' }),
  ]

  it.for([
    { case: 'the display name', filename: 'mouse.png', want: signed },
    { case: 'the stored file name', filename: '7a83ffab8.png', want: signed },
    { case: 'a file with no preview', filename: 'clip.mp4', want: undefined },
    { case: 'a file the share lacks', filename: 'other.png', want: undefined },
  ])('gives a guest $case', async ({ filename, want }) => {
    const preview = await load()
    await preview.admitSignedOutPreview({ share: 'abc', preview: '1' })
    preview.rememberGuestShareFiles(assets)

    expect(preview.guestShareFileUrl(filename)).toBe(want)
  })

  it('gives a visitor who is not a guest nothing', async () => {
    const preview = await load()
    preview.rememberGuestShareFiles(assets)

    expect(preview.guestShareFileUrl('mouse.png')).toBeUndefined()
  })
})

describe('guest media links', () => {
  const signed =
    'https://storage.example.com/input/7a83ffab8.png?X-Goog-Signature=abc'
  const assets = [
    fromPartial<AssetInfo>({ name: 'mouse.png', preview_url: signed }),
  ]

  it.for([
    { route: '/view?filename=mouse.png&type=input&subfolder=', want: signed },
    { route: '/view?filename=7a83ffab8.png&type=input', want: signed },
    { route: '/viewvideo?filename=mouse.png', want: signed },
    {
      route: '/view?filename=other.png&type=input',
      want: '/api/view?filename=other.png&type=input',
    },
    { route: '/object_info', want: '/api/object_info' },
  ])('sends a guest $route to $want', async ({ route, want }) => {
    const preview = await load()
    await preview.admitSignedOutPreview({ share: 'abc', preview: '1' })
    preview.rememberGuestShareFiles(assets)

    expect(mockApi.apiURL(route)).toBe(want)
  })

  it('leaves the links of a visitor who is not a guest alone', async () => {
    const preview = await load()
    preview.rememberGuestShareFiles(assets)

    expect(mockApi.apiURL('/view?filename=mouse.png')).toBe(
      '/api/view?filename=mouse.png',
    )
  })
})
