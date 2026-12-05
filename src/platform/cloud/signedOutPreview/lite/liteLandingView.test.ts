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
const COVER = 'https://comfy-hub-assets.comfy.org/uploads/cover.png'
const RESIZED_COVER =
  'https://comfy-hub-assets.comfy.org/cdn-cgi/image/width=640,format=auto,quality=82/uploads/cover.png'
const COVER_VIDEO = 'https://comfy-hub-assets.comfy.org/uploads/cover.mp4'

const SHARE = {
  share_id: 'share1',
  name: 'Mouse to video',
  thumbnail_type: 'image',
  thumbnail_url: COVER,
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

function server({
  share = 200,
  session = 401,
  body = SHARE
}: { share?: number; session?: number; body?: unknown } = {}) {
  return vi.fn<typeof fetch>(async (input) => {
    if (String(input) === '/api/auth/session')
      return new Response('{}', { status: session })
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

function exampleBox() {
  return document.querySelector<HTMLElement>('[data-testid="lite-example"]')!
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

  it('draws the title, the example, the picture and the prompt', async () => {
    await openLite(document, '?share=share1', server())

    expect(replace).not.toHaveBeenCalled()
    expect(litePage().hidden).toBe(false)
    expect(document.querySelector('h1')?.textContent).toBe('Mouse to video')
    expect(document.title).toBe('Mouse to video')
    expect(exampleBox().querySelector('img')?.getAttribute('src')).toBe(
      RESIZED_COVER
    )
    expect(exampleBox().dataset.shape).toBe('square')
    expect(litePage().textContent).not.toContain('Made with')
    expect(document.querySelector('.lite-media')?.getAttribute('src')).toBe(
      'https://storage.example/b/7a83.png'
    )
    expect(document.querySelector('textarea')?.value).toBe('a mouse')
  })

  it('draws no example for a share with no Hub cover', async () => {
    const body = {
      ...SHARE,
      thumbnail_type: undefined,
      thumbnail_url: undefined
    }

    await openLite(document, '?share=share1', server({ body }))

    expect(litePage().hidden).toBe(false)
    expect(exampleBox().children).toHaveLength(0)
    expect(exampleBox().dataset.shape).toBeUndefined()
  })

  it('plays a video Hub cover muted, looping and inline', async () => {
    const body = {
      ...SHARE,
      thumbnail_type: 'video',
      thumbnail_url: COVER_VIDEO
    }

    await openLite(document, '?share=share1', server({ body }))

    const video = exampleBox().querySelector('video')
    expect(video?.getAttribute('src')).toBe(COVER_VIDEO)
    expect(video?.muted).toBe(true)
    expect(
      ['muted', 'autoplay', 'loop', 'playsinline'].filter(
        (flag) => !video?.hasAttribute(flag)
      )
    ).toEqual([])
    expect(exampleBox().querySelector('img')).toBeNull()
  })

  it.for([
    { kind: 'image', url: COVER, tag: 'img' },
    { kind: 'video', url: COVER_VIDEO, tag: 'video' }
  ])(
    'hides a $kind cover that fails to load and draws the page without it',
    async ({ kind, url, tag }) => {
      const body = { ...SHARE, thumbnail_type: kind, thumbnail_url: url }
      await openLite(document, '?share=share1', server({ body }))

      exampleBox().querySelector(tag)?.dispatchEvent(new Event('error'))

      expect(exampleBox().children).toHaveLength(0)
      expect(exampleBox().dataset.shape).toBeUndefined()
      expect(litePage().hidden).toBe(false)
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

    expect(litePage().hidden).toBe(false)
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

    expect(litePage().hidden).toBe(false)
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
