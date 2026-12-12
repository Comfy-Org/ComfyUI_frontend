// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from 'vitest'

import {
  buildSnapshotHtml,
  captureOptions,
  isSharedGraph,
  markOverlays,
  pinViewportUnits,
  removalCommand,
  removeSnapshots,
  shadowCss,
  SHOT_STYLE,
  stripActiveContent,
  uploadSnapshots
} from './capture-share-snapshot'
import type { BucketAccess } from './capture-share-snapshot'

type CapturedDocument = Parameters<typeof buildSnapshotHtml>[0]

function captured(overrides: Partial<CapturedDocument> = {}): CapturedDocument {
  return {
    html: '<main>graph</main>',
    css: '',
    documentCss: '',
    htmlClass: 'dark-theme',
    htmlStyle: '',
    bodyClass: 'antialiased',
    bodyStyle: '',
    view: { offset: [10, 20], scale: 0.55 },
    viewport: [1600, 900],
    background: '#222',
    shots: [],
    ...overrides
  }
}

describe('shadowCss', () => {
  it.for([
    { css: ':root{--bg:#000}', want: ':host{--bg:#000}' },
    { css: 'html{color:red}', want: '.snap-html{color:red}' },
    {
      css: 'html.dark-theme body{margin:0}',
      want: '.snap-html.dark-theme .snap-body{margin:0}'
    },
    { css: 'body>div{color:red}', want: '.snap-body>div{color:red}' },
    { css: '.html-view{color:red}', want: '.html-view{color:red}' },
    { css: '.tbody{color:red}', want: '.tbody{color:red}' }
  ])('rewrites $css for the shadow root', ({ css, want }) => {
    expect(shadowCss(css)).toBe(want)
  })
})

describe('buildSnapshotHtml', () => {
  it('records the view, window size and canvas color the page loader reads', () => {
    const html = buildSnapshotHtml(captured())

    expect(html).toContain(
      'data-share-snapshot="{&quot;view&quot;:{&quot;offset&quot;:[10,20],&quot;scale&quot;:0.55},&quot;viewport&quot;:[1600,900],&quot;background&quot;:&quot;#222&quot;}"'
    )
    expect(html).toContain('<div class="snap-html dark-theme"')
    expect(html).toContain(
      '<div class="snap-body antialiased" style=""><main>graph</main></div></div>'
    )
  })

  it('keeps the page text from closing its style tags or attributes', () => {
    const html = buildSnapshotHtml(
      captured({
        css: '.a::after{content:"</style><script>"}',
        documentCss: '@font-face{src:url("</style>")}',
        htmlStyle: 'font-family:"Inter"'
      })
    )

    expect(html.match(/<\/style>/g)).toHaveLength(2)
    expect(html).toContain('<\\/style><script>')
    expect(html).toContain('style="font-family:&quot;Inter&quot;"')
  })

  it('sizes the copy for the window it was saved in, wherever it is shown', () => {
    const html = buildSnapshotHtml(
      captured({
        css: '.h-screen{height:100vh}',
        bodyStyle: 'min-height:100dvh',
        html: '<div style="width: 95vw">dialog</div>'
      })
    )

    expect(html).toContain('.h-screen{height:900px}')
    expect(html).toContain('style="min-height:900px"')
    expect(html).toContain('<div style="width: 1520px">dialog</div>')
  })
})

describe('pinViewportUnits', () => {
  it.for([
    { css: 'height:100vh', want: 'height:844px' },
    { css: 'width: 95vw', want: 'width: 370.5px' },
    {
      css: 'max-height:calc(100dvh - 3rem)',
      want: 'max-height:calc(844px - 3rem)'
    },
    { css: 'top:-50svh', want: 'top:-422px' },
    { css: 'width:min(30vw,10vmax)', want: 'width:min(117px,84.4px)' },
    { css: 'font-size:2vmin', want: 'font-size:7.8px' },
    {
      css: '.max-h-\\[60vh\\]{color:red}',
      want: '.max-h-\\[60vh\\]{color:red}'
    },
    {
      css: '.h-\\[calc\\(100dvh\\)\\]{color:red}',
      want: '.h-\\[calc\\(100dvh\\)\\]{color:red}'
    },
    {
      css: 'background:url(data:image/png;base64,AA,7vh)',
      want: 'background:url(data:image/png;base64,AA,7vh)'
    },
    { css: 'width:100px', want: 'width:100px' }
  ])('pins $css to the saved window', ({ css, want }) => {
    expect(pinViewportUnits(css, [390, 844])).toBe(want)
  })
})

describe('markOverlays', () => {
  it('hides what is fixed over the page from the pictures taken of it', () => {
    document.body.innerHTML = [
      '<div id="node"><video id="video" data-share-snapshot-shot-source="0"></video></div>',
      '<div id="banner" style="position:fixed;bottom:96px">',
      '<button>Sign in to run</button></div>',
      '<div id="header" style="position:sticky;top:0">Run</div>',
      '<div id="dialog" style="position:fixed;inset:0">',
      '<img id="dialog-picture" data-share-snapshot-shot-source="1"></div>',
      '<img id="pinned-picture" style="position:fixed;top:0" data-share-snapshot-shot-source="2">'
    ].join('')
    const style = document.createElement('style')
    style.textContent = SHOT_STYLE
    document.head.append(style)
    onTestFinished(() => {
      style.remove()
      document.body.innerHTML = ''
    })

    markOverlays(document)

    const visibility = (id: string) => {
      const element = document.getElementById(id)
      if (!element) throw new Error(`no #${id}`)
      return getComputedStyle(element).visibility
    }
    expect(visibility('banner')).toBe('hidden')
    expect(visibility('header')).toBe('hidden')
    expect(visibility('video')).not.toBe('hidden')
    expect(visibility('node')).not.toBe('hidden')
    expect(visibility('dialog')).not.toBe('hidden')
    expect(visibility('dialog-picture')).not.toBe('hidden')
    expect(visibility('pinned-picture')).not.toBe('hidden')
  })
})

describe('removalCommand', () => {
  function refusalOf(argv: string[]): string {
    const stderr = vi
      .spyOn(process.stderr, 'write')
      .mockImplementation(() => true)
    vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw new Error(`exit ${code}`)
    })
    expect(() => removalCommand(argv)).toThrow('exit 2')
    return String(stderr.mock.calls[0]?.[0])
  }

  it('reads the share and the bucket to delete from', () => {
    expect(
      removalCommand([
        '--share',
        'abcdef123456',
        '--remove',
        'gs://example-bucket'
      ])
    ).toEqual({ shareId: 'abcdef123456', bucket: 'gs://example-bucket' })
  })

  it('leaves a capture run alone', () => {
    expect(
      removalCommand([
        '--share',
        'abcdef123456',
        '--base-url',
        'https://cloud.example.com',
        '--out',
        'out'
      ])
    ).toBeUndefined()
  })

  it('refuses a share id that could reach another folder', () => {
    expect(
      refusalOf(['--share', '../abcdef', '--remove', 'gs://example-bucket'])
    ).toContain('--share must be a share id')
  })

  it.for(['--upload', '--base-url', '--out', '--profile'])(
    'refuses to delete anything when %s asks for a capture too',
    (flag) => {
      expect(
        refusalOf([
          '--share',
          'abcdef123456',
          '--remove',
          'gs://example-bucket',
          flag,
          flag === '--base-url' ? 'https://cloud.example.com' : 'x'
        ])
      ).toContain(`--remove cannot be used with ${flag}`)
    }
  )

  it('refuses a bucket that is not a gs:// bucket', () => {
    expect(
      refusalOf(['--share', 'abcdef123456', '--remove', 'example-bucket/x'])
    ).toContain('--remove must be a bucket')
  })
})

describe('isSharedGraph', () => {
  const shared = {
    share_id: 'abcdef123456',
    workflow_json: {
      nodes: [
        { id: 3, type: 'KSampler' },
        { id: 9, type: 'SaveImage' }
      ]
    }
  }

  const loaded = (nodes: unknown, graphLoaded = true) => ({
    graphLoaded,
    nodes
  })

  it("accepts the share's own graph, in any order", () => {
    expect(
      isSharedGraph(
        shared,
        loaded([
          { id: 9, type: 'SaveImage' },
          { id: 3, type: 'KSampler' }
        ])
      )
    ).toBe(true)
  })

  it('refuses the default graph a failed share read leaves on the page', () => {
    expect(
      isSharedGraph(
        shared,
        loaded([
          { id: 3, type: 'KSampler' },
          { id: 4, type: 'CheckpointLoaderSimple' },
          { id: 9, type: 'SaveImage' }
        ])
      )
    ).toBe(false)
  })

  it('refuses a graph whose node ids match but whose nodes differ', () => {
    expect(
      isSharedGraph(
        shared,
        loaded([
          { id: 3, type: 'KSampler' },
          { id: 9, type: 'PreviewImage' }
        ])
      )
    ).toBe(false)
  })

  it("refuses the default graph left by a failed workflow read even when it has the share's node ids and types", () => {
    expect(
      isSharedGraph(
        shared,
        loaded(
          [
            { id: 3, type: 'KSampler' },
            { id: 9, type: 'SaveImage' }
          ],
          false
        )
      )
    ).toBe(false)
  })

  it.for([
    { case: 'no share read', read: undefined },
    { case: 'a share read with no workflow', read: { share_id: 'x' } },
    { case: 'a share with no nodes', read: { workflow_json: { nodes: [] } } }
  ])('refuses $case', ({ read }) => {
    expect(isSharedGraph(read, loaded([]))).toBe(false)
  })
})

describe('captureOptions', () => {
  const capture = [
    '--share',
    'abcdef123456',
    '--base-url',
    'http://127.0.0.1:5173',
    '--out',
    'out'
  ]

  function refusalOf(argv: string[]): string {
    const stderr = vi
      .spyOn(process.stderr, 'write')
      .mockImplementation(() => true)
    vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw new Error(`exit ${code}`)
    })
    expect(() => captureOptions(argv)).toThrow('exit 2')
    return String(stderr.mock.calls[0]?.[0])
  }

  it('takes a local http address and leaves the profile out when none is given', () => {
    expect(captureOptions(capture)).toMatchObject({
      shareId: 'abcdef123456',
      baseUrl: new URL('http://127.0.0.1:5173'),
      profile: undefined
    })
  })

  it('refuses an address the app cannot be served from', () => {
    expect(
      refusalOf([
        '--share',
        'abcdef123456',
        '--base-url',
        'file:///tmp/preview.html',
        '--out',
        'out'
      ])
    ).toContain('--base-url must be an http or https URL')
  })

  it('refuses an empty profile instead of starting without it', () => {
    expect(refusalOf([...capture, '--profile='])).toContain(
      '--profile must be a folder'
    )
  })
})

describe('the bucket', () => {
  function recordedAccess(status = 200) {
    const calls: { url: string; init: RequestInit | undefined }[] = []
    const access: BucketAccess = {
      token: () => Promise.resolve('token'),
      fetch: (input, init) => {
        calls.push({ url: String(input), init })
        return Promise.resolve(new Response(null, { status }))
      }
    }
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    return { access, calls }
  }

  it('is only written to when the copies are uploaded', async () => {
    const { access, calls } = recordedAccess()

    await uploadSnapshots(
      'gs://example-bucket',
      'abcdef123456',
      [
        { variant: 'desktop', html: '<div>desktop</div>' },
        { variant: 'phone', html: '<div>phone</div>' }
      ],
      access
    )

    expect(
      calls.map(({ url, init }) => [init?.method, url, init?.body])
    ).toEqual([
      [
        'POST',
        'https://storage.googleapis.com/upload/storage/v1/b/example-bucket/o?uploadType=media&name=snapshots%2Fabcdef123456%2Fdesktop.html',
        '<div>desktop</div>'
      ],
      [
        'POST',
        'https://storage.googleapis.com/upload/storage/v1/b/example-bucket/o?uploadType=media&name=snapshots%2Fabcdef123456%2Fphone.html',
        '<div>phone</div>'
      ]
    ])
    expect(calls[0].init?.headers).toMatchObject({
      'Content-Type': 'text/html; charset=utf-8',
      Authorization: 'Bearer token'
    })
  })

  it('only gets delete calls when the copies are removed', async () => {
    const { access, calls } = recordedAccess(204)

    await removeSnapshots(
      { shareId: 'abcdef123456', bucket: 'gs://example-bucket' },
      access
    )

    expect(calls.map(({ url, init }) => [init?.method, url])).toEqual([
      [
        'DELETE',
        'https://storage.googleapis.com/storage/v1/b/example-bucket/o/snapshots%2Fabcdef123456%2Fdesktop.html'
      ],
      [
        'DELETE',
        'https://storage.googleapis.com/storage/v1/b/example-bucket/o/snapshots%2Fabcdef123456%2Fphone.html'
      ]
    ])
  })

  it('treats a copy that is already gone as removed', async () => {
    const { access } = recordedAccess(404)

    await expect(
      removeSnapshots(
        { shareId: 'abcdef123456', bucket: 'gs://example-bucket' },
        access
      )
    ).resolves.toBeUndefined()
  })

  it('stops when an upload is refused', async () => {
    const { access, calls } = recordedAccess(403)

    await expect(
      uploadSnapshots(
        'gs://example-bucket',
        'abcdef123456',
        [
          { variant: 'desktop', html: 'a' },
          { variant: 'phone', html: 'b' }
        ],
        access
      )
    ).rejects.toThrow('uploading desktop.html failed: HTTP 403')
    expect(calls).toHaveLength(1)
  })
})

describe('stripActiveContent', () => {
  it('drops event handler attributes and javascript: links from the copy', () => {
    const root = document.createElement('div')
    root.innerHTML = [
      '<img src="data:image/png;base64,AA" onerror="alert(1)" alt="cover">',
      '<a href=" java\tscript:alert(1)">bad</a>',
      '<a href="https://www.comfy.org/">good</a>',
      '<button onclick="alert(1)" ONMOUSEOVER="alert(2)">Run</button>',
      '<svg><a href="JavaScript:alert(1)"><text>x</text></a></svg>'
    ].join('')

    stripActiveContent(root)

    const image = root.querySelector('img')
    expect(image?.hasAttribute('onerror')).toBe(false)
    expect(image?.getAttribute('alt')).toBe('cover')
    const links = root.querySelectorAll('a')
    expect(links[0].hasAttribute('href')).toBe(false)
    expect(links[1].getAttribute('href')).toBe('https://www.comfy.org/')
    expect(links[2].hasAttribute('href')).toBe(false)
    const button = root.querySelector('button')
    expect(button?.getAttributeNames()).toEqual([])
  })
})
