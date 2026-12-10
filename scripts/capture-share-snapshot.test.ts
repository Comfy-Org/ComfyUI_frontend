import { describe, expect, it } from 'vitest'

import { buildSnapshotHtml, shadowCss } from './capture-share-snapshot'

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
