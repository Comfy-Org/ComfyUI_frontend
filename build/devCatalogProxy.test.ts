import { fromPartial } from '@total-typescript/shoehorn'
import type { ClientRequest } from 'http'
import type { ProxyOptions } from 'vite'
import { describe, expect, it, vi } from 'vitest'

import {
  catalogShareIds,
  catalogShareRewrite,
  devCatalogProxy
} from './devCatalogProxy'

const PROD = 'https://cloud.comfy.org'

describe('catalogShareIds', () => {
  it('reads local=catalog pairs separated by commas', () => {
    expect(
      catalogShareIds(' f02db43e464f = 5fbe136ba6f9 ,6dcfcfe1a70c=a781503cf508')
    ).toEqual(
      new Map([
        ['f02db43e464f', '5fbe136ba6f9'],
        ['6dcfcfe1a70c', 'a781503cf508']
      ])
    )
  })

  it.for(['', 'abc', 'abc=', '=abc', 'a=b=c', ','])(
    'skips the malformed pair %j',
    (value) => {
      expect(catalogShareIds(value).size).toBe(0)
    }
  )

  it('is empty when the setting is missing', () => {
    expect(catalogShareIds(undefined).size).toBe(0)
  })
})

describe('catalogShareRewrite', () => {
  const rewrite = catalogShareRewrite(
    new Map([['f02db43e464f', '5fbe136ba6f9']])
  )

  it('swaps a mapped share id in the share lookup', () => {
    expect(rewrite('/api/v1/catalog/legacy/hub/f02db43e464f')).toBe(
      '/api/v1/catalog/legacy/hub/5fbe136ba6f9'
    )
  })

  it('keeps the query after the share id', () => {
    expect(rewrite('/api/v1/catalog/legacy/hub/f02db43e464f?x=1')).toBe(
      '/api/v1/catalog/legacy/hub/5fbe136ba6f9?x=1'
    )
  })

  it.for([
    '/api/v1/catalog/legacy/hub/0123456789ab',
    '/api/v1/catalog/items?type=workflow&slug=f02db43e464f',
    '/api/v1/catalog/media/f02db43e464f/abc'
  ])('leaves %s as it is', (path) => {
    expect(rewrite(path)).toBe(path)
  })
})

describe('devCatalogProxy', () => {
  function route(env: Record<string, string | undefined>): ProxyOptions {
    return devCatalogProxy(env)['/api/v1/catalog']
  }

  it('adds no route when no catalog server is set', () => {
    expect(devCatalogProxy({})).toEqual({})
    expect(devCatalogProxy({ DEV_SERVER_CATALOG_URL: '' })).toEqual({})
  })

  it('sends catalog reads to the catalog server with the share ids swapped', () => {
    const catalog = route({
      DEV_SERVER_CATALOG_URL: PROD,
      DEV_SERVER_CATALOG_SHARE_IDS: 'f02db43e464f=5fbe136ba6f9'
    })

    expect(catalog.target).toBe(PROD)
    expect(catalog.changeOrigin).toBe(true)
    expect(catalog.rewrite?.('/api/v1/catalog/legacy/hub/f02db43e464f')).toBe(
      '/api/v1/catalog/legacy/hub/5fbe136ba6f9'
    )
  })

  it('drops the cookie and the sign-in token before the read leaves for the catalog server', () => {
    const on = vi.fn()
    route({ DEV_SERVER_CATALOG_URL: PROD }).configure?.(
      fromPartial({ on }),
      fromPartial({})
    )
    const removeHeader = vi.fn()

    const [event, handler] = on.mock.calls[0]
    handler(fromPartial<ClientRequest>({ removeHeader }))

    expect(event).toBe('proxyReq')
    expect(removeHeader.mock.calls).toEqual([['cookie'], ['authorization']])
  })
})
