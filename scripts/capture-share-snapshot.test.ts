import { describe, expect, it, vi } from 'vitest'

import {
  buildSnapshotHtml,
  captureOptions,
  isSharedGraph,
  removalCommand,
  shadowCss
} from './capture-share-snapshot'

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
    viewport: [1440, 900],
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
  it('records the view and window size the page loader reads', () => {
    const html = buildSnapshotHtml(captured())

    expect(html).toContain(
      'data-share-snapshot="{&quot;view&quot;:{&quot;offset&quot;:[10,20],&quot;scale&quot;:0.55},&quot;viewport&quot;:[1440,900]}"'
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

  it('deletes both saved copies of the share from the bucket', () => {
    expect(
      removalCommand([
        '--share',
        'abcdef123456',
        '--remove',
        'gs://example-bucket'
      ])
    ).toEqual([
      'storage',
      'rm',
      'gs://example-bucket/snapshots/abcdef123456/desktop.html',
      'gs://example-bucket/snapshots/abcdef123456/phone.html'
    ])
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

  it("accepts the share's own graph, in any order", () => {
    expect(
      isSharedGraph(shared, [
        { id: 9, type: 'SaveImage' },
        { id: 3, type: 'KSampler' }
      ])
    ).toBe(true)
  })

  it('refuses the default graph a failed share read leaves on the page', () => {
    expect(
      isSharedGraph(shared, [
        { id: 3, type: 'KSampler' },
        { id: 4, type: 'CheckpointLoaderSimple' },
        { id: 9, type: 'SaveImage' }
      ])
    ).toBe(false)
  })

  it('refuses a graph whose node ids match but whose nodes differ', () => {
    expect(
      isSharedGraph(shared, [
        { id: 3, type: 'KSampler' },
        { id: 9, type: 'PreviewImage' }
      ])
    ).toBe(false)
  })

  it.for([
    { case: 'no share read', read: undefined },
    { case: 'a share read with no workflow', read: { share_id: 'x' } },
    { case: 'a share with no nodes', read: { workflow_json: { nodes: [] } } }
  ])('refuses $case', ({ read }) => {
    expect(isSharedGraph(read, [])).toBe(false)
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
