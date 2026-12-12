import type { Page, Route } from '@playwright/test'
import { describe, expect, it, vi } from 'vitest'
import { fromPartial } from '@total-typescript/shoehorn'

import {
  drainPageFeatureMerges,
  FeatureFlagHelper
} from '@e2e/fixtures/helpers/FeatureFlagHelper'

async function startMerge() {
  const handlers: ((route: Route) => Promise<void>)[] = []
  const unroute = vi.fn()
  const page = fromPartial<Page>({
    route: vi.fn(async (_url, handler) => {
      handlers.push(handler as (route: Route) => Promise<void>)
    }),
    unroute
  })
  await new FeatureFlagHelper(page).mergeServerFeatures({ assets: false })

  let resolveUpstream!: (response: Awaited<ReturnType<Route['fetch']>>) => void
  const upstream = new Promise<Awaited<ReturnType<Route['fetch']>>>(
    (resolve) => (resolveUpstream = resolve)
  )
  const fulfill = vi.fn()
  const handled = handlers[0](
    fromPartial<Route>({ fetch: () => upstream, fulfill })
  )
  const respond = () =>
    resolveUpstream(fromPartial({ json: async () => ({ other: true }) }))
  return { page, handlers, unroute, fulfill, handled, respond }
}

function routedPage() {
  const handlers: ((route: Route) => Promise<void>)[] = []
  const unroute = vi.fn()
  const page = fromPartial<Page>({
    route: vi.fn(async (_url, handler) => {
      handlers.push(handler as (route: Route) => Promise<void>)
    }),
    unroute
  })
  return { page, handlers, unroute }
}

function failMerge(handler: (route: Route) => Promise<void>) {
  return expect(
    handler(
      fromPartial<Route>({ fetch: () => Promise.reject(new Error('down')) })
    )
  ).rejects.toThrow('down')
}

describe('drainPageFeatureMerges', () => {
  it('removes every route when an in-flight merge fails', async () => {
    const { page, handlers, unroute } = routedPage()
    const helper = new FeatureFlagHelper(page)
    await helper.mergeServerFeatures({ assets: false })
    await helper.mergeServerFeatures({ queue: false })
    const failed = failMerge(handlers[0])

    await expect(drainPageFeatureMerges(page)).rejects.toThrow('down')
    await failed
    expect(unroute).toHaveBeenCalledTimes(2)
  })

  it('waits for an in-flight merge before removing its route', async () => {
    const { page, unroute, fulfill, handled, respond } = await startMerge()
    const drained = vi.fn()
    const drain = drainPageFeatureMerges(page).then(drained)

    await new Promise((resolve) => setTimeout(resolve))
    expect(drained).not.toHaveBeenCalled()
    expect(unroute).not.toHaveBeenCalled()

    respond()
    await Promise.all([drain, handled])
    expect(fulfill).toHaveBeenCalledWith(
      expect.objectContaining({ json: { other: true, assets: false } })
    )
    expect(unroute).toHaveBeenCalledOnce()
  })

  it('starts no new upstream fetch once draining', async () => {
    const { page, handlers, handled, respond } = await startMerge()
    const drain = drainPageFeatureMerges(page)
    const fetch = vi.fn()
    const fallback = vi.fn()

    await handlers[0](fromPartial<Route>({ fetch, fallback }))
    respond()
    await Promise.all([drain, handled])

    expect(fallback).toHaveBeenCalledOnce()
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('FeatureFlagHelper.clearMocks', () => {
  it('removes every mock when an in-flight merge fails', async () => {
    const { page, handlers, unroute } = routedPage()
    const helper = new FeatureFlagHelper(page)
    await helper.mergeServerFeatures({ assets: false })
    await helper.mockServerFeatures({ queue: false })
    const failed = failMerge(handlers[0])

    await expect(helper.clearMocks()).rejects.toThrow('down')
    await failed
    expect(unroute).toHaveBeenCalledWith('**/api/features', handlers[1])
  })
})
