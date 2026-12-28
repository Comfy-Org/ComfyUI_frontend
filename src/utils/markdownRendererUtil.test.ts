import { describe, expect, it } from 'vitest'

import { renderMarkdownToHtml } from '@/utils/markdownRendererUtil'

describe('markdownRendererUtil', () => {
  describe('renderMarkdownToHtml', () => {
    it('resolves a relative link href against the base URL', () => {
      const html = renderMarkdownToHtml(
        '[result](view?filename=gen.png)',
        'http://host/api',
      )
      expect(html).toContain('href="http://host/api/view?filename=gen.png"')
    })

    it('leaves fragment and query hrefs alone', () => {
      const html = renderMarkdownToHtml('[jump](#section)', 'http://host/api')
      expect(html).toContain('href="#section"')
    })

    it('does not rebase a data-URI image', () => {
      const html = renderMarkdownToHtml(
        '![p](data:image/png;base64,AAAA)',
        'http://host/api',
      )
      expect(html).toContain('src="data:image/png;base64,AAAA"')
    })

    it('joins a slashless base onto raw media srcs with a separator', () => {
      const html = renderMarkdownToHtml(
        '<video src="view?filename=out.mp4"></video>',
        '/api',
      )
      expect(html).toContain('src="/api/view?filename=out.mp4"')
    })

    it('rebases an unquoted relative raw-media src', () => {
      const html = renderMarkdownToHtml('<video src=out.mp4></video>', '/api')
      expect(html).toContain('<video src="/api/out.mp4"></video>')
    })

    it('leaves a query-bearing unquoted raw-media src as escaped text', () => {
      const html = renderMarkdownToHtml(
        '<video src=view?filename=out.mp4></video>',
        '/api',
      )
      expect(html).not.toContain('<video')
      expect(html).toContain('&lt;video src=view?filename=out.mp4&gt;')
    })

    it('does not treat src text inside another attribute as a media source', () => {
      const html = renderMarkdownToHtml(
        '<video title="x src=foo y" src=/keep></video>',
        '/api',
      )

      expect(html).toContain('title="x src=foo y"')
      expect(html).toContain('src="/keep"')
    })

    it('does not rewrite a media tag written inside an attribute value', () => {
      const html = renderMarkdownToHtml(
        '<div>\n<img alt="x> <img src=a.png>" src=/keep>\n</div>',
        '/api',
      )

      expect(html).not.toContain('/api/a.png')
      expect(html).toContain('src="/keep"')
    })

    it('keeps an unquoted src whole when the base URL contains spaces', () => {
      const html = renderMarkdownToHtml(
        '<video src=out.mp4></video>',
        '/docs/Some Node/',
      )

      expect(html).toContain('<video src="/docs/Some Node/out.mp4"></video>')
    })

    it('drops edge whitespace but keeps inner spaces when rebasing', () => {
      const html = renderMarkdownToHtml(
        '<video src=" \tmy clip.mp4\n "></video>',
        '/api',
      )

      expect(html).toContain('src="/api/my clip.mp4"')
    })

    it('leaves absolute and rooted link hrefs alone', () => {
      const html = renderMarkdownToHtml(
        '[a](https://example.com/x) [b](/api/view?f=1)',
        'http://host/api',
      )
      expect(html).toContain('href="https://example.com/x"')
      expect(html).toContain('href="/api/view?f=1"')
    })

    it('routes first-party Comfy API URLs through the active API base', () => {
      const url =
        'https://cloud.comfy.org/api/view?filename=gen.png&type=output'
      const html = renderMarkdownToHtml(
        `[${url}](${url}) ![result](${url})`,
        'http://localhost:5228/api',
      )

      expect(html).toContain(
        'href="http://localhost:5228/api/view?filename=gen.png&amp;type=output"',
      )
      expect(html).toContain(
        '>http://localhost:5228/api/view?filename=gen.png&amp;type=output</a>',
      )
      expect(html).toContain(
        'src="http://localhost:5228/api/view?filename=gen.png&amp;type=output"',
      )
    })

    it('does not rebase API URLs on unrelated hosts', () => {
      const html = renderMarkdownToHtml(
        '[asset](https://example.com/api/view?filename=gen.png)',
        'http://localhost:5228/api',
      )

      expect(html).toContain(
        'href="https://example.com/api/view?filename=gen.png"',
      )
    })

    it('should render basic markdown to HTML', () => {
      const markdown = '# Hello\n\nThis is a test.'
      const html = renderMarkdownToHtml(markdown)

      expect(html).toContain('<h1')
      expect(html).toContain('Hello')
      expect(html).toContain('<p>')
      expect(html).toContain('This is a test.')
    })

    it('should render links with target="_blank" and rel="noopener noreferrer"', () => {
      const markdown = '[Click here](https://example.com)'
      const html = renderMarkdownToHtml(markdown)

      expect(html).toContain('target="_blank"')
      expect(html).toContain('rel="noopener noreferrer"')
      expect(html).toContain('href="https://example.com"')
      expect(html).toContain('Click here')
    })

    it('should render multiple links with target="_blank"', () => {
      const markdown =
        '[Link 1](https://example.com) and [Link 2](https://test.com)'
      const html = renderMarkdownToHtml(markdown)

      const targetBlankMatches = html.match(/target="_blank"/g)
      expect(targetBlankMatches).toHaveLength(2)

      const relMatches = html.match(/rel="noopener noreferrer"/g)
      expect(relMatches).toHaveLength(2)
    })

    it('should handle relative image paths with baseUrl', () => {
      const markdown = '![Alt text](image.png)'
      const baseUrl = 'https://cdn.example.com'
      const html = renderMarkdownToHtml(markdown, baseUrl)

      expect(html).toContain(`src="${baseUrl}/image.png"`)
      expect(html).toContain('alt="Alt text"')
    })

    it('should not modify absolute image URLs', () => {
      const markdown = '![Alt text](https://example.com/image.png)'
      const baseUrl = 'https://cdn.example.com'
      const html = renderMarkdownToHtml(markdown, baseUrl)

      expect(html).toContain('src="https://example.com/image.png"')
      expect(html).not.toContain(baseUrl)
    })

    it('should handle empty markdown', () => {
      const html = renderMarkdownToHtml('')

      expect(html).toBe('')
    })

    it('should sanitize potentially dangerous HTML', () => {
      const markdown = '<script>alert("xss")</script>'
      const html = renderMarkdownToHtml(markdown)

      expect(html).not.toContain('<script>')
      expect(html).not.toContain('alert')
    })

    it('should allow video tags with proper attributes', () => {
      const markdown =
        '<video src="video.mp4" controls autoplay loop muted></video>'
      const html = renderMarkdownToHtml(markdown)

      expect(html).toContain('<video')
      expect(html).toContain('src="video.mp4"')
      expect(html).toContain('controls')
    })

    it('should render links with title attribute', () => {
      const markdown = '[Link](https://example.com "This is a title")'
      const html = renderMarkdownToHtml(markdown)

      expect(html).toContain('title="This is a title"')
      expect(html).toContain('target="_blank"')
      expect(html).toContain('rel="noopener noreferrer"')
    })

    it('should handle bare URLs (autolinks)', () => {
      const markdown = 'Visit https://example.com for more info.'
      const html = renderMarkdownToHtml(markdown)

      expect(html).toContain('href="https://example.com"')
      expect(html).toContain('target="_blank"')
      expect(html).toContain('rel="noopener noreferrer"')
    })

    it('does not let an image href break out of the src attribute', () => {
      const markdown =
        '![x](<y" style="position:fixed;inset:0;z-index:99999;background:red">)'
      const html = renderMarkdownToHtml(markdown)

      expect(html).not.toContain('style="position:fixed')
      expect(html).toContain('<img')
    })

    it('does not let image alt text break out of the alt attribute', () => {
      const markdown = '![x" style="position:fixed"](safe.png)'
      const html = renderMarkdownToHtml(markdown)

      expect(html).not.toContain('style="position:fixed')
      expect(html).toContain('src="safe.png"')
    })

    it('does not let a link href break out of the href attribute', () => {
      const markdown =
        '[click](<y" style="position:fixed;inset:0;background:red">)'
      const html = renderMarkdownToHtml(markdown)

      expect(html).not.toContain('style="position:fixed')
      expect(html).toContain('<a')
    })

    it('still renders a benign image with alt and title correctly', () => {
      const markdown = '![A nice alt text](pic.png "A title")'
      const html = renderMarkdownToHtml(markdown)

      expect(html).toContain('src="pic.png"')
      expect(html).toContain('alt="A nice alt text"')
      expect(html).toContain('title="A title"')
    })

    it('should render complex markdown with links, images, and text', () => {
      const markdown = `
# Release Notes

Check out our [documentation](https://docs.example.com) for more info.

![Screenshot](screenshot.png)

Visit our [homepage](https://example.com) to learn more.
      `
      const baseUrl = 'https://cdn.example.com'
      const html = renderMarkdownToHtml(markdown, baseUrl)

      // Check links have target="_blank"
      const targetBlankMatches = html.match(/target="_blank"/g)
      expect(targetBlankMatches).toHaveLength(2)

      // Check image has baseUrl prepended
      expect(html).toContain(`${baseUrl}/screenshot.png`)

      // Check heading
      expect(html).toContain('Release Notes')
    })
  })
})
