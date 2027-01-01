import type { Asset, ListAssetsResponse } from '@comfyorg/ingest-types'
import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import { generateOutputAssets } from '@e2e/fixtures/data/assetFixtures'

export const PAGED_ASSETS_PAGE_SIZE = 8

const PAGED_ASSETS_NEWEST_FIRST = generateOutputAssets(400)
  .map((asset, index) =>
    index === 0
      ? {
          ...asset,
          name: asset.name.replace('.png', '.mp4'),
          mime_type: 'video/mp4',
        }
      : asset,
  )
  .reverse()

export const NEWEST_PAGED_ASSET_ID = PAGED_ASSETS_NEWEST_FIRST[0].id
export const OLDEST_PAGED_ASSET_ID = PAGED_ASSETS_NEWEST_FIRST.at(-1)!.id
export const OLDEST_PAGED_ASSET_NAME = PAGED_ASSETS_NEWEST_FIRST.at(-1)!.name
export const ADDED_PAGED_ASSET_ID = 'gen-output-added'

/** Position of an asset in the source list, by the id its card carries. */
export function pagedAssetPosition(id: string) {
  const position = PAGED_ASSETS_NEWEST_FIRST.findIndex(
    (asset) => asset.id === id,
  )
  if (position === -1) throw new Error(`Rendered unknown asset id: ${id}`)
  return position
}

function listedFor(url: URL, newestFirst: Asset[]) {
  const search = url.searchParams.get('name_contains')?.toLowerCase() ?? ''
  const mediaTypes =
    url.searchParams.get('media_type')?.split(',').filter(Boolean) ?? []
  const createdAfter = Date.parse(url.searchParams.get('created_after') ?? '')
  const matching = newestFirst.filter(
    ({ name, mime_type, created_at }) =>
      name.toLowerCase().includes(search) &&
      (!mediaTypes.length ||
        mediaTypes.some((kind) => mime_type?.startsWith(`${kind}/`))) &&
      (Number.isNaN(createdAfter) || Date.parse(created_at) >= createdAfter),
  )
  const descending =
    url.searchParams.get('sort') === 'name'
      ? matching.toSorted((a, b) => (a.name < b.name ? 1 : -1))
      : matching
  return url.searchParams.get('order') === 'asc'
    ? descending.toReversed()
    : descending
}

function pageFor(
  url: URL,
  served: Asset[],
): { response: ListAssetsResponse; start: number } {
  const after = url.searchParams.get('after')
  const start = after
    ? served.findIndex((asset) => asset.id === after) + 1
    : Number(url.searchParams.get('offset') ?? '0')
  const end = start + PAGED_ASSETS_PAGE_SIZE
  const page = served.slice(start, end)
  const hasMore = end < served.length

  return {
    start,
    response: {
      assets: page,
      total: served.length,
      has_more: hasMore,
      next_cursor: hasMore ? page.at(-1)?.id : undefined,
    },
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
  /**
   * Makes the server list one more asset, newer than all the others. Its name
   * sorts just below the previously newest asset's.
   */
  addNewest(): void
}

export const pagedAssetsFixture = comfyPageFixture.extend<{
  pagedAssets: PagedAssets
  stubInputFiles: void
}>({
  pagedAssets: [
    async ({ page }, use) => {
      const starts: number[] = []
      const served = [...PAGED_ASSETS_NEWEST_FIRST]
      const pattern = /\/api\/assets(?:\?.*)?$/

      await page.route(pattern, (route) => {
        const url = new URL(route.request().url())
        const { response, start } = pageFor(url, listedFor(url, served))
        if (isGeneratedGridQuery(url)) starts.push(start)
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(response),
        })
      })

      const furthestServed = () => Math.max(-1, ...starts)

      await use({
        furthestServed,
        canPageFurther: () =>
          furthestServed() + PAGED_ASSETS_PAGE_SIZE <
          PAGED_ASSETS_NEWEST_FIRST.length,
        addNewest: () => {
          served.unshift({
            ...served[0],
            id: ADDED_PAGED_ASSET_ID,
            name: served[1].name.replace('_.png', '_added.png'),
          })
        },
      })

      await page.unroute(pattern)
    },
    { auto: true },
  ],
  stubInputFiles: [
    async ({ page }, use) => {
      const pattern = /\/internal\/files\/input(?:\?.*)?$/
      await page.route(pattern, (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([]),
        }),
      )
      await use()
      await page.unroute(pattern)
    },
    { auto: true },
  ],
})
