import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Mock } from 'vitest'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  LANDING_DRAFT_KEY,
  SIGNED_IN_RETURN_KEY
} from '@/platform/cloud/signedOutPreview/guestHandoff'
import { openLite } from '@/platform/cloud/signedOutPreview/lite/liteLandingView'

const GRAPH_ID = '33333333-3333-4333-8333-333333333333'
const PROMPT_ID = `${GRAPH_ID}:105:prompt`
const LOOKUP_URL = '/api/v1/catalog/legacy/hub/share1'
const ITEMS_URL =
  '/api/v1/catalog/items?type=workflow&slug=mouse-to-video-share1'
const EXAMPLE = '/api/v1/catalog/media/aa11/bb22'
const EXAMPLE_STILL = '/api/v1/catalog/media/cc33/dd44'
const RECORD_STILL = '/api/v1/catalog/media/ee55/ff66'

const SHARE = {
  share_id: 'share1',
  name: 'Mouse to video',
  assets: [
    { name: 'mouse.png', preview_url: 'https://storage.example/b/7a83.png' }
  ],
  workflow_json: {
    id: GRAPH_ID,
    nodes: [
      {
        id: 114,
        type: 'LoadImage',
        inputs: [{ name: 'image', type: 'COMBO', widget: { name: 'image' } }],
        widgets_values: ['7a83.png']
      },
      {
        id: 105,
        type: 'MiniMaxH3',
        inputs: [
          { name: 'prompt', type: 'STRING', widget: { name: 'prompt' } }
        ],
        widgets_values: ['a mouse']
      }
    ],
    extra: {
      linearData: {
        inputs: [
          [114, 'image'],
          [105, 'prompt']
        ]
      }
    }
  }
}

type Catalog = (url: string) => Promise<Response>

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status })
}

function catalogRecord({
  exampleType = 'video/mp4',
  stills = ['$.examples[0].static_thumb'],
  sizes = {}
}: {
  exampleType?: string
  stills?: string[]
  sizes?: Record<string, number[]>
} = {}) {
  const stillPaths: Record<string, string> = {
    '$.examples[0].static_thumb': '/catalog-media/cc33/dd44',
    '$.static_thumb': '/catalog-media/ee55/ff66'
  }
  return {
    title: 'MiniMax H3: Image to Video',
    description: 'Turn one picture into a six second video.',
    website_media: {
      '$.examples[0].media': '/catalog-media/aa11/bb22',
      ...Object.fromEntries(stills.map((key) => [key, stillPaths[key]]))
    },
    website_media_types: {
      '$.examples[0].media': exampleType,
      ...Object.fromEntries(stills.map((key) => [key, 'image/webp']))
    },
    website_media_sizes: sizes
  }
}

function media(src: string): HTMLImageElement | HTMLVideoElement | null {
  return exampleBox().querySelector<HTMLImageElement | HTMLVideoElement>(
    `[src="${src}"]`
  )
}

async function openWithCatalog(record: unknown) {
  await openLite(
    document,
    '?share=share1',
    server({ catalog: catalogWith(record) })
  )
  await vi.waitFor(() => expect(media(EXAMPLE)).not.toBeNull())
}

function catalogWith(record: unknown): Catalog {
  return async (url) => {
    if (url === LOOKUP_URL)
      return json({
        slug: 'mouse-to-video-share1',
        type: 'workflow',
        path: '/hub/workflows/mouse-to-video-share1/'
      })
    if (url === ITEMS_URL) return json({ items: [{ data: record }] })
    return json({}, 404)
  }
}

function server({
  share = 200,
  session = 401,
  body = SHARE,
  catalog = async () => json({}, 404)
}: {
  share?: number
  session?: number
  body?: unknown
  catalog?: Catalog
} = {}) {
  return vi.fn<typeof fetch>(async (input) => {
    const url = String(input)
    if (url === '/api/auth/session')
      return new Response('{}', { status: session })
    if (url.startsWith('/api/v1/catalog/')) return catalog(url)
    return new Response(share === 200 ? JSON.stringify(body) : '{}', {
      status: share
    })
  })
}

const LITE_HTML = readFileSync(join(process.cwd(), 'lite.html'), 'utf8')

function loadLitePage() {
  const page = new DOMParser().parseFromString(LITE_HTML, 'text/html')
  document.body.replaceChildren(
    ...[...page.body.children]
      .filter((node) => node.tagName !== 'SCRIPT')
      .map((node) => document.importNode(node, true))
  )
}

function litePage() {
  return document.querySelector<HTMLElement>('.lite-page')!
}

function splash() {
  return document.getElementById('splash-loader')
}

function deferred<T>() {
  let settle: (value: T) => void = () => {}
  const promise = new Promise<T>((resolve) => {
    settle = resolve
  })
  return { promise, settle }
}

function exampleBox() {
  return document.querySelector<HTMLElement>('[data-testid="lite-example"]')!
}

function exampleAspect() {
  return exampleBox().style.getPropertyValue('--lite-example-aspect')
}

function description() {
  return document.querySelector<HTMLElement>(
    '[data-testid="lite-description"]'
  )!
}

function catalogCalls(fetchImpl: Mock<typeof fetch>) {
  return fetchImpl.mock.calls
    .map(([input]) => String(input))
    .filter((url) => url.startsWith('/api/v1/catalog/'))
}

let replace: Mock<(url: string) => void>
let assign: Mock<(url: string) => void>

beforeEach(() => {
  sessionStorage.clear()
  document.title = ''
  loadLitePage()
  replace = vi.fn<(url: string) => void>()
  assign = vi.fn<(url: string) => void>()
  vi.stubGlobal('location', { replace, assign })
  vi.spyOn(performance, 'now').mockReturnValue(0)
})

describe('openLite', () => {
  it('sends a link without a share to the app with its campaign', async () => {
    const fetchImpl = server()

    await openLite(document, '?utm_source=tiktok', fetchImpl)

    expect(replace).toHaveBeenCalledWith('/?utm_source=tiktok')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it.for([404, 403, 500])(
    "sends the visitor to the app's share link when the share read answers %i",
    async (status) => {
      await openLite(
        document,
        '?share=share1&utm_source=tiktok',
        server({ share: status })
      )

      expect(replace).toHaveBeenCalledWith('/?share=share1&utm_source=tiktok')
      expect(litePage().hidden).toBe(true)
      expect(splash()).not.toBeNull()
    }
  )

  it('sends a signed-in visitor to the app with the share', async () => {
    await openLite(
      document,
      '?share=share1&utm_campaign=h3',
      server({ session: 200 })
    )

    expect(replace).toHaveBeenCalledWith('/?share=share1&utm_campaign=h3')
    expect(litePage().hidden).toBe(true)
  })

  it('fills in the title, the picture and the prompt behind the loading logo while the catalog has not answered', async () => {
    const fetchImpl = server({ catalog: () => new Promise(() => {}) })

    await openLite(document, '?share=share1', fetchImpl)

    expect(replace).not.toHaveBeenCalled()
    expect(litePage().hidden).toBe(true)
    expect(splash()).not.toBeNull()
    expect(document.querySelector('h1')?.textContent).toBe('Mouse to video')
    expect(document.title).toBe('Mouse to video')
    expect(description().hidden).toBe(true)
    expect(exampleBox().children).toHaveLength(0)
    expect(exampleBox().dataset.shape).toBeUndefined()
    expect(litePage().textContent).not.toContain('Made with')
    expect(document.querySelector('.lite-media')?.getAttribute('src')).toBe(
      'https://storage.example/b/7a83.png'
    )
    expect(document.querySelector('textarea')?.value).toBe('a mouse')
    expect(catalogCalls(fetchImpl)).toEqual([LOOKUP_URL])
  })

  it('puts the title, description, inputs and Run in one panel beside the example box', async () => {
    await openWithCatalog(catalogRecord())

    const panel = document.querySelector('[data-testid="lite-panel"]')!
    expect(
      [
        document.querySelector('h1'),
        description(),
        document.querySelector('textarea'),
        document.querySelector('[data-testid="lite-run"]')
      ].filter((part) => !part || !panel.contains(part))
    ).toEqual([])
    expect(panel.contains(exampleBox())).toBe(false)
    expect(exampleBox().contains(media(EXAMPLE))).toBe(true)
    expect(litePage().contains(panel)).toBe(true)
  })

  it('fills in the catalog title, description and video example with its still as the poster', async () => {
    const fetchImpl = server({ catalog: catalogWith(catalogRecord()) })

    await openLite(document, '?share=share1', fetchImpl)

    await vi.waitFor(() =>
      expect(exampleBox().querySelector('video')).not.toBeNull()
    )
    const video = exampleBox().querySelector('video')
    expect(video?.getAttribute('src')).toBe(EXAMPLE)
    expect(video?.getAttribute('poster')).toBe(EXAMPLE_STILL)
    expect(video?.muted).toBe(true)
    expect(
      ['muted', 'autoplay', 'loop', 'playsinline'].filter(
        (flag) => !video?.hasAttribute(flag)
      )
    ).toEqual([])
    expect(exampleBox().dataset.shape).toBe('example')
    expect(media(EXAMPLE_STILL)?.tagName).toBe('IMG')
    expect(document.querySelector('h1')?.textContent).toBe(
      'MiniMax H3: Image to Video'
    )
    expect(document.title).toBe('MiniMax H3: Image to Video')
    expect(description().hidden).toBe(false)
    expect(description().textContent).toBe(
      'Turn one picture into a six second video.'
    )
    expect(catalogCalls(fetchImpl)).toEqual([LOOKUP_URL, ITEMS_URL])
  })

  it('shows an image example with no still at once', async () => {
    await openWithCatalog(
      catalogRecord({ exampleType: 'image/png', stills: [] })
    )

    expect(media(EXAMPLE)?.tagName).toBe('IMG')
    expect(media(EXAMPLE)?.classList.contains('lite-loading')).toBe(false)
    expect(exampleBox().children).toHaveLength(1)
  })

  it.for([
    { kind: 'image/png', loaded: 'load' },
    { kind: 'video/mp4', loaded: 'loadeddata' }
  ])(
    'shows the record still at once for a $kind example with no still of its own, then swaps in the example on $loaded',
    async ({ kind, loaded }) => {
      await openWithCatalog(
        catalogRecord({ exampleType: kind, stills: ['$.static_thumb'] })
      )

      expect(media(RECORD_STILL)?.tagName).toBe('IMG')
      expect(media(EXAMPLE)?.classList.contains('lite-loading')).toBe(true)

      media(EXAMPLE)?.dispatchEvent(new Event(loaded))

      expect(media(RECORD_STILL)).toBeNull()
      expect(media(EXAMPLE)?.classList.contains('lite-loading')).toBe(false)
    }
  )

  it.for([{ kind: 'image/png' }, { kind: 'video/mp4' }])(
    'keeps the still and the box size when the full $kind example fails',
    async ({ kind }) => {
      await openWithCatalog(
        catalogRecord({
          exampleType: kind,
          sizes: { '$.examples[0].media': [1280, 720] }
        })
      )

      media(EXAMPLE)?.dispatchEvent(new Event('error'))

      expect(media(EXAMPLE)).toBeNull()
      expect(media(EXAMPLE_STILL)?.tagName).toBe('IMG')
      expect(exampleBox().dataset.shape).toBe('example')
      expect(exampleAspect()).toBe('1280 / 720')
    }
  )

  it('sizes the box from the catalog size when the catalog answers and keeps it through the swap', async () => {
    await openWithCatalog(
      catalogRecord({ sizes: { '$.examples[0].media': [720, 1280] } })
    )

    expect(exampleAspect()).toBe('720 / 1280')

    media(EXAMPLE)?.dispatchEvent(new Event('loadeddata'))

    expect(media(EXAMPLE_STILL)).toBeNull()
    expect(exampleAspect()).toBe('720 / 1280')
  })

  it("sizes the box from the still's own size when the catalog has none and keeps it through the swap", async () => {
    await openWithCatalog(catalogRecord({ exampleType: 'image/png' }))
    expect(exampleAspect()).toBe('')

    const still = media(EXAMPLE_STILL)!
    Object.defineProperty(still, 'naturalWidth', { value: 960 })
    Object.defineProperty(still, 'naturalHeight', { value: 540 })
    still.dispatchEvent(new Event('load'))

    expect(exampleAspect()).toBe('960 / 540')

    media(EXAMPLE)?.dispatchEvent(new Event('load'))

    expect(media(EXAMPLE_STILL)).toBeNull()
    expect(exampleAspect()).toBe('960 / 540')
  })

  it.for([
    { name: 'the share is not in the catalog', status: 404 },
    { name: 'the catalog is off', status: 503 }
  ])('leaves the page as drawn when $name', async ({ status }) => {
    const fetchImpl = server({ catalog: async () => json({}, status) })

    await openLite(document, '?share=share1', fetchImpl)
    await vi.waitFor(() => expect(catalogCalls(fetchImpl)).toHaveLength(1))
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(document.querySelector('h1')?.textContent).toBe('Mouse to video')
    expect(description().hidden).toBe(true)
    expect(exampleBox().children).toHaveLength(0)
    expect(document.querySelector('textarea')?.value).toBe('a mouse')
  })

  it('asks the catalog nothing when the page leaves', async () => {
    const fetchImpl = server({ share: 404 })

    await openLite(document, '?share=share1', fetchImpl)

    expect(catalogCalls(fetchImpl)).toEqual([])
  })

  it.for([
    { kind: 'image/png', tag: 'img' },
    { kind: 'video/mp4', tag: 'video' }
  ])(
    'hides a $kind example with no still that fails to load and keeps the page',
    async ({ kind, tag }) => {
      await openWithCatalog(
        catalogRecord({
          exampleType: kind,
          stills: [],
          sizes: { '$.examples[0].media': [1280, 720] }
        })
      )
      expect(exampleBox().querySelector(tag)).not.toBeNull()

      exampleBox().querySelector(tag)?.dispatchEvent(new Event('error'))

      expect(exampleBox().children).toHaveLength(0)
      expect(exampleBox().dataset.shape).toBeUndefined()
      expect(exampleAspect()).toBe('')
      expect(document.querySelector('textarea')?.value).toBe('a mouse')
    }
  )

  it('keeps the edit and goes to sign-up on Run', async () => {
    await openLite(document, '?share=share1&utm_source=tiktok', server())
    const prompt = document.querySelector('textarea')!
    prompt.value = 'a glowing mouse'
    prompt.dispatchEvent(new Event('input'))

    document
      .querySelector<HTMLButtonElement>('[data-testid="lite-run"]')!
      .click()

    expect(JSON.parse(sessionStorage.getItem(LANDING_DRAFT_KEY)!)).toEqual({
      shareId: 'share1',
      values: { [PROMPT_ID]: 'a glowing mouse' }
    })
    expect(sessionStorage.getItem(SIGNED_IN_RETURN_KEY)).toBe('share1')
    expect(assign).toHaveBeenCalledOnce()
    const url = new URL(
      assign.mock.lastCall?.[0] ?? '',
      'https://cloud.example'
    )
    expect(url.pathname).toBe('/cloud/signup')
    expect(url.searchParams.get('share')).toBe('share1')
    expect(url.searchParams.get('utm_source')).toBe('tiktok')
  })

  it('turns Run back on when Back brings the page from the back/forward cache', async () => {
    await openLite(document, '?share=share1', server())
    const run = document.querySelector<HTMLButtonElement>(
      '[data-testid="lite-run"]'
    )!
    run.click()
    expect(run.disabled).toBe(true)

    window.dispatchEvent(
      Object.assign(new Event('pageshow'), { persisted: true })
    )

    expect(run.disabled).toBe(false)
  })
})

describe('openLite showing the page in one step', () => {
  function shown() {
    return !litePage().hidden
  }

  function holdPictures() {
    const pictures = deferred<undefined>()
    vi.spyOn(HTMLImageElement.prototype, 'decode').mockReturnValue(
      pictures.promise
    )
    return pictures
  }

  it('shows the catalog title, description and example together once the catalog answers', async () => {
    const answer = deferred<Response>()
    const record = catalogRecord()
    await openLite(
      document,
      '?share=share1',
      server({
        catalog: (url) =>
          url === LOOKUP_URL ? answer.promise : catalogWith(record)(url)
      })
    )
    await vi.advanceTimersByTimeAsync(100)
    expect(shown()).toBe(false)

    answer.settle(
      json({
        slug: 'mouse-to-video-share1',
        type: 'workflow',
        path: '/hub/workflows/mouse-to-video-share1/'
      })
    )

    await vi.waitFor(() => expect(shown()).toBe(true))
    expect(document.querySelector('h1')?.textContent).toBe(
      'MiniMax H3: Image to Video'
    )
    expect(description().hidden).toBe(false)
    expect(media(EXAMPLE_STILL)?.tagName).toBe('IMG')
  })

  it('waits for the pictures to be ready to draw before it shows the page', async () => {
    const pictures = holdPictures()
    await openLite(document, '?share=share1', server())
    await vi.advanceTimersByTimeAsync(100)
    expect(shown()).toBe(false)

    pictures.settle(undefined)

    await vi.waitFor(() => expect(shown()).toBe(true))
  })

  it('shows the page when a picture fails to load', async () => {
    vi.spyOn(HTMLImageElement.prototype, 'decode').mockRejectedValue(
      new DOMException('broken picture', 'EncodingError')
    )

    await openLite(document, '?share=share1', server())

    await vi.waitFor(() => expect(shown()).toBe(true))
  })

  it('waits for the first frame of a video example with no still', async () => {
    await openLite(
      document,
      '?share=share1',
      server({
        catalog: catalogWith(
          catalogRecord({ exampleType: 'video/mp4', stills: [] })
        )
      })
    )
    await vi.waitFor(() => expect(media(EXAMPLE)).not.toBeNull())
    await vi.advanceTimersByTimeAsync(100)
    expect(shown()).toBe(false)

    media(EXAMPLE)?.dispatchEvent(new Event('loadeddata'))

    await vi.waitFor(() => expect(shown()).toBe(true))
  })

  it('shows whatever is drawn 2.5 s after navigation when the page has not settled', async () => {
    holdPictures()
    await openLite(
      document,
      '?share=share1',
      server({ catalog: () => new Promise(() => {}) })
    )

    await vi.advanceTimersByTimeAsync(2_400)
    expect(shown()).toBe(false)

    await vi.advanceTimersByTimeAsync(100)
    expect(shown()).toBe(true)
    expect(document.querySelector('h1')?.textContent).toBe('Mouse to video')
  })

  it('counts the 2.5 s from navigation, not from when the page code ran', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(2_000)
    holdPictures()
    await openLite(document, '?share=share1', server())

    await vi.advanceTimersByTimeAsync(400)
    expect(shown()).toBe(false)

    await vi.advanceTimersByTimeAsync(100)
    expect(shown()).toBe(true)
  })
})

describe('openLite fading from the loading logo to the page', () => {
  it('fades the logo out while the whole page fades in, then removes the logo', async () => {
    await openLite(document, '?share=share1', server())

    await vi.waitFor(() => expect(litePage().hidden).toBe(false))
    expect(litePage().classList.contains('lite-reveal')).toBe(true)
    expect(splash()?.classList.contains('splash-leaving')).toBe(true)
    expect(document.querySelectorAll('.lite-reveal')).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(200)

    expect(splash()).toBeNull()
  })

  it('removes the logo at once with no fade when the visitor asks for less motion', async () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: true
    } as MediaQueryList)

    await openLite(document, '?share=share1', server())

    await vi.waitFor(() => expect(litePage().hidden).toBe(false))
    expect(splash()).toBeNull()
    expect(litePage().classList.contains('lite-reveal')).toBe(false)
  })
})

describe('openLite background download of the app', () => {
  let idle: Mock<typeof requestIdleCallback>

  beforeEach(() => {
    document.head.replaceChildren()
    const list = document.createElement('script')
    list.type = 'application/json'
    list.id = 'lite-app-files'
    list.textContent = JSON.stringify([
      '/assets/index-a1.js',
      '/assets/GraphView-d4.js'
    ])
    document.head.append(list)
    idle = vi.fn<typeof requestIdleCallback>(() => 1)
    vi.stubGlobal('requestIdleCallback', idle)
  })

  function appLinks() {
    return [...document.head.querySelectorAll('link[href]')].map((link) =>
      link.getAttribute('href')
    )
  }

  it('adds the app files once the page is drawn and the browser is idle', async () => {
    await openLite(document, '?share=share1', server())

    expect(idle).toHaveBeenCalledOnce()
    expect(appLinks()).toEqual([])

    idle.mock.lastCall?.[0]({ didTimeout: false, timeRemaining: () => 50 })

    expect(appLinks()).toEqual([
      '/assets/index-a1.js',
      '/assets/GraphView-d4.js'
    ])
  })

  it('adds nothing when the visitor asks to save data', async () => {
    vi.stubGlobal('navigator', { connection: { saveData: true } })

    await openLite(document, '?share=share1', server())
    vi.runAllTimers()

    expect(idle).not.toHaveBeenCalled()
    expect(appLinks()).toEqual([])
  })

  it.for([
    { name: 'the link has no share', search: '?utm_source=tiktok', reply: {} },
    {
      name: 'the visitor is signed in',
      search: '?share=share1',
      reply: { session: 200 }
    },
    {
      name: 'the share is missing',
      search: '?share=share1',
      reply: { share: 404 }
    }
  ])(
    'adds nothing when the page leaves because $name',
    async ({ search, reply }) => {
      await openLite(document, search, server(reply))
      vi.runAllTimers()

      expect(replace).toHaveBeenCalledOnce()
      expect(idle).not.toHaveBeenCalled()
      expect(appLinks()).toEqual([])
    }
  )
})
