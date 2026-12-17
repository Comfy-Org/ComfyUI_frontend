import type { ListAssetsResponse } from '@comfyorg/ingest-types'

import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import { generateOutputAssets } from '@e2e/fixtures/data/assetFixtures'

const PAGE_SIZE = 8

const PAGED_ASSETS_NEWEST_FIRST = generateOutputAssets(400).reverse()

export const NEWEST_PAGED_ASSET_ID = PAGED_ASSETS_NEWEST_FIRST[0].id
export const OLDEST_PAGED_ASSET_ID = PAGED_ASSETS_NEWEST_FIRST.at(-1)!.id

/** Position of an asset in the source list, by the id its card carries. */
export function pagedAssetPosition(id: string) {
  const position = PAGED_ASSETS_NEWEST_FIRST.findIndex(
    (asset) => asset.id === id
  )
  if (position === -1) throw new Error(`Rendered unknown asset id: ${id}`)
  return position
}

/** Names and dates of the source list rise together, so one order serves both. */
function sortedFor(url: URL) {
  return url.searchParams.get('order') === 'asc'
    ? PAGED_ASSETS_NEWEST_FIRST.toReversed()
    : PAGED_ASSETS_NEWEST_FIRST
}

function pageFor(url: URL): { response: ListAssetsResponse; start: number } {
  const assets = sortedFor(url)
  const after = url.searchParams.get('after')
  const start = after
    ? assets.findIndex((asset) => asset.id === after) + 1
    : Number(url.searchParams.get('offset') ?? '0')
  const end = start + PAGE_SIZE
  const page = assets.slice(start, end)
  const hasMore = end < assets.length

  return {
    start,
    response: {
      assets: page,
      total: assets.length,
      has_more: hasMore,
      next_cursor: hasMore ? page.at(-1)?.id : undefined
    }
  }
}

function isGeneratedGridQuery(url: URL) {
  const tags = url.searchParams.get('tags_any')?.split(',') ?? []
  return tags.includes('output') && !tags.includes('input')
}

export interface PagedAssets {
  /** Largest start offset the Generated grid has requested, or -1. */
  furthestServed(): number
  /** Assets remain beyond the furthest page served. */
  canPageFurther(): boolean
  /** Resolves once the Generated grid is served the page starting at `start`. */
  nextPageAt(start: number): Promise<void>
}

export const pagedAssetsFixture = comfyPageFixture.extend<{
  pagedAssets: PagedAssets
  stubInputFiles: void
}>({
  pagedAssets: [
    async ({ page }, use) => {
      const starts: number[] = []
      const pattern = /\/api\/assets(?:\?.*)?$/

      await page.route(pattern, (route) => {
        const url = new URL(route.request().url())
        const { response, start } = pageFor(url)
        if (isGeneratedGridQuery(url)) starts.push(start)
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(response)
        })
      })

      const furthestServed = () => Math.max(-1, ...starts)

      await use({
        furthestServed,
        canPageFurther: () =>
          furthestServed() + PAGE_SIZE < PAGED_ASSETS_NEWEST_FIRST.length,
        nextPageAt: async (start) => {
          const response = await page.waitForResponse((candidate) => {
            const url = new URL(candidate.url())
            return (
              pattern.test(url.href) &&
              isGeneratedGridQuery(url) &&
              pageFor(url).start === start
            )
          })
          await response.finished()
        }
      })

      await page.unroute(pattern)
    },
    { auto: true }
  ],
  stubInputFiles: [
    async ({ page }, use) => {
      const pattern = /\/internal\/files\/input(?:\?.*)?$/
      await page.route(pattern, (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([])
        })
      )
      await use()
      await page.unroute(pattern)
    },
    { auto: true }
  ]
})
