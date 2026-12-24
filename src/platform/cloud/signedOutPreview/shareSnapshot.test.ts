import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import type { DetachedWindowAPI } from 'happy-dom'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'

import type { LGraph, LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import type { GraphView } from '@/platform/cloud/signedOutPreview/sharedGraphView'
import { sharedGraphView } from '@/platform/cloud/signedOutPreview/sharedGraphView'
import {
  markSharedGraphLoaded,
  removeShareSnapshot,
  showSharedGraph,
} from '@/platform/cloud/signedOutPreview/shareSnapshot'
import { useApp } from '@/scripts/appInstance'

vi.mock(import('@/scripts/appInstance'), () => ({ useApp: vi.fn() }))

vi.mock(import('@/platform/cloud/signedOutPreview/sharedGraphView'), () => ({
  sharedGraphView: vi.fn(),
}))

const SHARE_ID = '702e6da4bccf'

function savedCopy(): HTMLElement {
  const host = document.createElement('div')
  host.id = 'share-snapshot'
  document.body.append(host)
  return host
}

function fakeApp(hasPendingCamera: () => boolean = () => false) {
  const canvasElement = document.createElement('canvas')
  const graph = fromPartial<LGraph>({ nodes: [] })
  const canvas = fromPartial<LGraphCanvas>({
    canvas: canvasElement,
    ds: { scale: 1, offset: [0, 0] },
    setDirty: vi.fn(),
  })
  vi.mocked(useApp).mockReturnValue(
    fromPartial({ rootGraph: graph, canvas, hasPendingCamera }),
  )
  return { canvas, canvasElement, graph }
}

beforeEach(() => {
  delete window.__SHARE_SNAPSHOT__
})

describe('markSharedGraphLoaded', () => {
  it("records that the share's own graph loaded", () => {
    window.__SHARE_SNAPSHOT__ = { status: 'shown' }

    markSharedGraphLoaded()

    expect(window.__SHARE_SNAPSHOT__.graphLoaded).toBe(true)
  })

  it('leaves a page that never asked for a copy alone', () => {
    markSharedGraphLoaded()

    expect(window.__SHARE_SNAPSHOT__).toBeUndefined()
  })
})

describe('removeShareSnapshot', () => {
  it('removes the saved copy at once and stops a late one from showing', () => {
    window.__SHARE_SNAPSHOT__ = { status: 'loading' }
    const host = savedCopy()

    removeShareSnapshot()

    expect(host.isConnected).toBe(false)
    expect(window.__SHARE_SNAPSHOT__.status).toBe('done')
  })

  it("lets go of the loader's window listeners", () => {
    const release = vi.fn()
    window.__SHARE_SNAPSHOT__ = { status: 'shown', release }
    savedCopy()

    removeShareSnapshot()

    expect(release).toHaveBeenCalledOnce()
  })

  it('fades the copy out and lets clicks through while it fades', async () => {
    window.__SHARE_SNAPSHOT__ = { status: 'shown' }
    const host = savedCopy()

    removeShareSnapshot(150)

    expect(document.getElementById('share-snapshot')).toBeNull()
    expect(host.style.pointerEvents).toBe('none')
    expect(host.style.opacity).toBe('0')
    await vi.advanceTimersByTimeAsync(150)
    expect(host.isConnected).toBe(false)
  })

  it('leaves a page that never asked for a copy alone', () => {
    removeShareSnapshot()

    expect(window.__SHARE_SNAPSHOT__).toBeUndefined()
  })
})

describe('showSharedGraph', () => {
  it("opens the graph at the copy's view when the window is the same size", async () => {
    const { canvas } = fakeApp()
    window.__SHARE_SNAPSHOT__ = {
      status: 'shown',
      view: { scale: 0.7, offset: [10, 20] },
      viewport: [window.innerWidth, window.innerHeight],
    }

    await showSharedGraph(undefined)

    expect(canvas.ds.scale).toBe(0.7)
    expect(canvas.ds.offset).toEqual([10, 20])
    expect(sharedGraphView).not.toHaveBeenCalled()
  })

  it('frames the graph itself when the copy was made for another window size', async () => {
    const { canvas, canvasElement, graph } = fakeApp()
    const saved: GraphView = { scale: 1, offset: [0, 0] }
    window.__SHARE_SNAPSHOT__ = {
      status: 'shown',
      view: { scale: 0.7, offset: [10, 20] },
      viewport: [390, 844],
    }
    vi.mocked(sharedGraphView).mockReturnValue({ scale: 0.9, offset: [5, 6] })

    await showSharedGraph(saved)

    expect(sharedGraphView).toHaveBeenCalledWith(graph, canvasElement, saved)
    expect(canvas.ds.scale).toBe(0.9)
    expect(canvas.ds.offset).toEqual([5, 6])
    expect(canvas.setDirty).toHaveBeenCalledWith(true, true)
  })

  it('keeps the camera when there is nothing to frame', async () => {
    const { canvas } = fakeApp()
    vi.mocked(sharedGraphView).mockReturnValue(undefined)

    await showSharedGraph(undefined)

    expect(canvas.ds.scale).toBe(1)
    expect(canvas.setDirty).not.toHaveBeenCalled()
  })

  it('keeps the copy up until the pictures on the page have loaded', async () => {
    fakeApp()
    window.__SHARE_SNAPSHOT__ = { status: 'shown' }
    const host = savedCopy()
    const busy = document.createElement('div')
    busy.setAttribute('aria-busy', 'true')
    document.body.append(busy)

    const shown = showSharedGraph(undefined)
    await vi.advanceTimersByTimeAsync(2000)
    expect(document.getElementById('share-snapshot')).toBe(host)

    busy.remove()
    await shown
    await vi.advanceTimersByTimeAsync(150)
    expect(host.isConnected).toBe(false)
    expect(window.__SHARE_SNAPSHOT__.status).toBe('done')
  })

  it('removes the copy even when the graph cannot be framed', async () => {
    fakeApp(() => {
      throw new Error('camera failed')
    })
    window.__SHARE_SNAPSHOT__ = { status: 'shown' }
    const host = savedCopy()

    await expect(showSharedGraph(undefined)).rejects.toThrow('camera failed')
    await vi.advanceTimersByTimeAsync(150)

    expect(host.isConnected).toBe(false)
    expect(window.__SHARE_SNAPSHOT__.status).toBe('done')
  })
})

describe('the saved copy loader in index.html', () => {
  const loaderSource = Array.from(
    new DOMParser()
      .parseFromString(
        readFileSync(join(process.cwd(), 'index.html'), 'utf8'),
        'text/html',
      )
      .querySelectorAll('script:not([src])'),
    (script) => script.textContent,
  ).find((text) => text.includes('__SHARE_SNAPSHOT__'))

  function runLoader(search: string, path = '/') {
    if (!loaderSource) throw new Error('index.html has no saved copy loader')
    window.history.replaceState({}, '', `${path}${search}`)
    onTestFinished(() =>
      document.head
        .querySelectorAll('style[data-share-snapshot-document]')
        .forEach((style) => style.remove()),
    )
    new Function(loaderSource)()
  }

  function copyOf(info: object) {
    const meta = JSON.stringify(info).replaceAll('"', '&quot;')
    return [
      '<style data-share-snapshot-document>@property --tw-x{syntax:"*";inherits:false}</style>',
      `<div class="snap-html" data-share-snapshot="${meta}">`,
      '<div class="snap-body"><div data-share-snapshot-scroll="0,40" style="overflow:auto;height:10px"><div style="height:100px"></div></div></div>',
      '</div>',
    ].join('')
  }

  const copyHtml = copyOf({
    view: { scale: 0.55, offset: [1, 2] },
    viewport: [1024, 768],
  })

  function windowOf(width: number, height: number) {
    const happyDOM = fromAny<{ happyDOM: DetachedWindowAPI }, unknown>(
      window,
    ).happyDOM
    const before = { width: window.innerWidth, height: window.innerHeight }
    happyDOM.setViewport({ width, height })
    onTestFinished(() => happyDOM.setViewport(before))
  }

  function shownCopy() {
    const host = document.getElementById('share-snapshot')
    const page = host?.shadowRoot?.querySelector<HTMLElement>(
      '[data-share-snapshot]',
    )
    return { host, page }
  }

  function reply(status: number, body: string): Response {
    return new Response(body, { status })
  }

  function serve(
    admission: () => Promise<Response>,
    copy: () => Promise<Response>,
  ) {
    vi.mocked(fetch).mockImplementation((input) =>
      String(input).includes('/snapshot/') ? copy() : admission(),
    )
  }

  const listed = () => Promise.resolve(reply(200, '{}'))

  async function settled() {
    for (let step = 0; step < 10; step++) await Promise.resolve()
  }

  it('shows the saved copy over the loading app once the server lists the share', async () => {
    serve(listed, () => Promise.resolve(reply(200, copyHtml)))

    runLoader(`?share=${SHARE_ID}&preview=1`)
    await settled()

    expect(fetch).toHaveBeenCalledWith(`/api/signed_out/shares/${SHARE_ID}`, {
      credentials: 'omit',
      priority: 'high',
      signal: expect.any(AbortSignal),
    })
    expect(fetch).toHaveBeenCalledWith(
      `/api/signed_out/shares/${SHARE_ID}/snapshot/desktop`,
      { credentials: 'omit', priority: 'high' },
    )
    expect(window.__SHARE_SNAPSHOT__).toMatchObject({
      status: 'shown',
      shareId: SHARE_ID,
      view: { scale: 0.55, offset: [1, 2] },
      viewport: [1024, 768],
    })
    expect(
      document.head.querySelector('style[data-share-snapshot-document]'),
    ).not.toBeNull()
    const root = document.getElementById('share-snapshot')?.shadowRoot
    expect(root?.querySelector('.snap-body')).not.toBeNull()
    expect(
      root?.querySelector('[data-share-snapshot]')?.hasAttribute('inert'),
    ).toBe(true)
  })

  it.for([
    { case: 'a portrait window', width: 390, height: 844, size: 'phone' },
    { case: 'a tall desktop window', width: 900, height: 1200, size: 'phone' },
    { case: 'a landscape window', width: 1920, height: 1080, size: 'desktop' },
    { case: 'a landscape phone', width: 844, height: 390, size: 'desktop' },
    { case: 'a square window', width: 800, height: 800, size: 'desktop' },
  ])('asks for the $size copy in $case', async ({ width, height, size }) => {
    windowOf(width, height)
    serve(listed, () => Promise.resolve(reply(404, '')))

    runLoader(`?share=${SHARE_ID}&preview=1`)
    await settled()

    expect(fetch).toHaveBeenCalledWith(
      `/api/signed_out/shares/${SHARE_ID}/snapshot/${size}`,
      { credentials: 'omit', priority: 'high' },
    )
  })

  it.for([
    {
      case: 'grows a copy to the width of a window with the same shape',
      window: [1920, 1080],
      saved: [1600, 900],
      scale: 1.2,
    },
    {
      case: 'fits a copy to the width of a taller window',
      window: [1440, 900],
      saved: [1600, 900],
      scale: 0.9,
    },
    {
      case: 'fits a copy to the height of a wider window',
      window: [2000, 900],
      saved: [1600, 900],
      scale: 1,
    },
    {
      case: 'shrinks a phone copy for a smaller phone',
      window: [320, 568],
      saved: [390, 664],
      scale: 320 / 390,
    },
  ])(
    '$case, from the top left corner',
    async ({ window: shown, saved, scale }) => {
      windowOf(shown[0], shown[1])
      serve(listed, () =>
        Promise.resolve(
          reply(
            200,
            copyOf({ view: { scale: 1, offset: [0, 0] }, viewport: saved }),
          ),
        ),
      )

      runLoader(`?share=${SHARE_ID}&preview=1`)
      await settled()

      const { page } = shownCopy()
      expect(page?.style.width).toBe(`${saved[0]}px`)
      expect(page?.style.height).toBe(`${saved[1]}px`)
      expect(page?.style.transformOrigin).toBe('0 0')
      expect(page?.style.transform).toBe(`scale(${scale})`)
    },
  )

  it.for([
    { case: 'the app takes over', end: () => removeShareSnapshot() },
    {
      case: 'the copy times out',
      end: () => vi.advanceTimersByTimeAsync(15_000),
    },
  ])('stops listening for window size changes when $case', async ({ end }) => {
    const removed = vi.spyOn(window, 'removeEventListener')
    onTestFinished(() => removed.mockRestore())
    serve(listed, () => Promise.resolve(reply(200, copyHtml)))
    runLoader(`?share=${SHARE_ID}&preview=1`)
    await settled()
    expect(removed).not.toHaveBeenCalledWith('resize', expect.any(Function))

    await end()

    expect(removed).toHaveBeenCalledWith('resize', expect.any(Function))
    expect(window.__SHARE_SNAPSHOT__?.release).toBeUndefined()
  })

  it('times out cleanly after the app already took the copy down', async () => {
    serve(listed, () => Promise.resolve(reply(200, copyHtml)))
    runLoader(`?share=${SHARE_ID}&preview=1`)
    await settled()
    removeShareSnapshot()

    await vi.advanceTimersByTimeAsync(15_000)

    expect(window.__SHARE_SNAPSHOT__?.status).toBe('done')
    expect(document.getElementById('share-snapshot')).toBeNull()
  })

  it('refits the copy when the window changes size, until the copy is gone', async () => {
    windowOf(1920, 1080)
    serve(listed, () =>
      Promise.resolve(
        reply(
          200,
          copyOf({ view: { scale: 1, offset: [0, 0] }, viewport: [1600, 900] }),
        ),
      ),
    )
    runLoader(`?share=${SHARE_ID}&preview=1`)
    await settled()
    const { page } = shownCopy()
    expect(page?.style.transform).toBe('scale(1.2)')

    windowOf(960, 540)
    window.dispatchEvent(new Event('resize'))
    expect(page?.style.transform).toBe('scale(0.6)')

    removeShareSnapshot()
    windowOf(1600, 900)
    window.dispatchEvent(new Event('resize'))
    expect(page?.style.transform).toBe('scale(0.6)')
  })

  it.for([
    { case: 'a hex color', background: '#222', want: '#222' },
    {
      case: 'an rgb color',
      background: 'rgb(23, 23, 24)',
      want: 'rgb(23, 23, 24)',
    },
    {
      case: 'anything that is not a plain color',
      background: 'url(https://example.com/x.png)',
      want: '#171718',
    },
    { case: 'no color', background: undefined, want: '#171718' },
  ])(
    'fills the window around the copy with the canvas color for $case',
    async ({ background, want }) => {
      serve(listed, () =>
        Promise.resolve(
          reply(
            200,
            copyOf({
              view: { scale: 1, offset: [0, 0] },
              viewport: [1024, 768],
              background,
            }),
          ),
        ),
      )

      runLoader(`?share=${SHARE_ID}&preview=1`)
      await settled()

      const probe = document.createElement('div')
      probe.style.background = want
      expect(shownCopy().host?.style.background).toBe(probe.style.background)
    },
  )

  it('drops event handler attributes and javascript: links from the copy before showing it', async () => {
    const unsafe = copyHtml.replace(
      '<div class="snap-body">',
      '<div class="snap-body"><img src="data:image/png;base64,AA" onerror="alert(1)"><a href=" javascript:alert(1)" onclick="alert(2)">x</a><a href="https://www.comfy.org/">ok</a>',
    )
    serve(listed, () => Promise.resolve(reply(200, unsafe)))

    runLoader(`?share=${SHARE_ID}&preview=1`)
    await settled()

    const root = document.getElementById('share-snapshot')?.shadowRoot
    expect(root?.querySelector('img')?.hasAttribute('onerror')).toBe(false)
    const links = root?.querySelectorAll('a')
    expect(links?.[0].getAttributeNames()).toEqual([])
    expect(links?.[1].getAttribute('href')).toBe('https://www.comfy.org/')
  })

  it.for([
    { case: 'without the preview marker', search: `?share=${SHARE_ID}` },
    {
      case: 'for a share id the server never makes',
      search: '?share=../x&preview=1',
    },
    {
      case: 'for an upper-case share id',
      search: '?share=702E6DA4BCCF&preview=1',
    },
    { case: 'without a share', search: '?preview=1' },
    {
      case: 'on another page, such as sign-up',
      search: `?share=${SHARE_ID}&preview=1`,
      path: '/cloud/signup',
    },
  ])('asks for nothing $case', ({ search, path }) => {
    runLoader(search, path)

    expect(fetch).not.toHaveBeenCalled()
    expect(window.__SHARE_SNAPSHOT__).toBeUndefined()
  })

  it.for([
    { case: 'a missing copy', response: () => reply(404, '') },
    {
      case: 'the app page served in its place',
      response: () =>
        reply(
          200,
          '<!doctype html><html><body><div id="vue-app"></div></body></html>',
        ),
    },
    {
      case: 'a failed request',
      response: () => Promise.reject(new TypeError('offline')),
    },
  ])('shows nothing for $case', async ({ response }) => {
    serve(listed, () => Promise.resolve(response()))

    runLoader(`?share=${SHARE_ID}&preview=1`)
    await settled()

    expect(document.getElementById('share-snapshot')).toBeNull()
    expect(window.__SHARE_SNAPSHOT__?.status).toBe('loading')
  })

  it.for([
    { case: 'no longer lists', status: 404 },
    { case: 'cannot answer for', status: 503 },
  ])('shows nothing for a share the server $case', async ({ status }) => {
    serve(
      () => Promise.resolve(reply(status, '{}')),
      () => Promise.resolve(reply(200, copyHtml)),
    )

    runLoader(`?share=${SHARE_ID}&preview=1`)
    await settled()

    expect(document.getElementById('share-snapshot')).toBeNull()
    expect(window.__SHARE_SNAPSHOT__?.status).toBe('loading')
  })

  it('does not show a copy that arrives after the app took over', async () => {
    let answer: (response: Response) => void = () => {}
    serve(
      listed,
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve
        }),
    )

    runLoader(`?share=${SHARE_ID}&preview=1`)
    removeShareSnapshot()
    answer(reply(200, copyHtml))
    await settled()

    expect(document.getElementById('share-snapshot')).toBeNull()
  })

  it('keeps the copy until the mounted editor finishes a slow share load', async () => {
    serve(listed, () => Promise.resolve(reply(200, copyHtml)))
    runLoader(`?share=${SHARE_ID}&preview=1`)
    await settled()
    const served = window.__SHARE_SNAPSHOT__
    assert.exists(served)
    served.managed = true
    await vi.advanceTimersByTimeAsync(16_000)
    expect(shownCopy().host).not.toBeNull()
    removeShareSnapshot()
    expect(shownCopy().host).toBeNull()
  })

  it('takes the copy down after 15 seconds if the app never does', async () => {
    serve(listed, () => Promise.resolve(reply(200, copyHtml)))
    runLoader(`?share=${SHARE_ID}&preview=1`)
    await settled()
    expect(document.getElementById('share-snapshot')).not.toBeNull()

    await vi.advanceTimersByTimeAsync(14_999)
    expect(document.getElementById('share-snapshot')).not.toBeNull()
    await vi.advanceTimersByTimeAsync(1)

    expect(document.getElementById('share-snapshot')).toBeNull()
    expect(window.__SHARE_SNAPSHOT__?.status).toBe('done')
  })
})
