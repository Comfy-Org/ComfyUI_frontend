import { fromPartial } from '@total-typescript/shoehorn'
import type { IncomingMessage } from 'http'
import type { ViteDevServer } from 'vite'
import { describe, expect, it, vi } from 'vitest'

import { liteDevRoute, litePageUrl } from './liteDevRoute'

describe('litePageUrl', () => {
  it.for([
    ['/lite', '/lite.html'],
    ['/lite?share=f02db43e464f', '/lite.html?share=f02db43e464f'],
    ['/lite#top', '/lite.html#top']
  ])('serves %s from %s', ([url, page]) => {
    expect(litePageUrl(url)).toBe(page)
  })

  it.for(['/', '/lite.html?share=a', '/lite/x', '/literal', '/?share=a'])(
    'leaves %s as it is',
    (url) => {
      expect(litePageUrl(url)).toBe(url)
    }
  )
})

describe('liteDevRoute', () => {
  it('runs on the dev server only, ahead of the page fallback that answers with index.html', () => {
    expect(liteDevRoute().apply).toBe('serve')
    expect(liteDevRoute().enforce).toBe('pre')
  })

  it('points a /lite request at lite.html before the dev server answers it', () => {
    const use = vi.fn()
    const plugin = liteDevRoute()
    const configureServer = plugin.configureServer as (
      server: ViteDevServer
    ) => void
    configureServer(fromPartial<ViteDevServer>({ middlewares: { use } }))
    const req = fromPartial<IncomingMessage>({ url: '/lite?share=share1' })
    const next = vi.fn()

    use.mock.calls[0][0](req, {}, next)

    expect(req.url).toBe('/lite.html?share=share1')
    expect(next).toHaveBeenCalledOnce()
  })
})
