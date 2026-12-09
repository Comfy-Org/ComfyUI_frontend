import { expect } from '@playwright/test'

import type { Asset, ListAssetsResponse } from '@comfyorg/ingest-types'
import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import { collectConsoleErrors } from '@e2e/fixtures/utils/consoleErrorCollector'
import { transparentPng } from '@e2e/fixtures/utils/viewFileMocks'

declare global {
  interface Window {
    threeDDragSources: string[]
  }
}

const PREVIEW_ID = '54e35f35-63ae-4983-b43e-defe504869c1'
const THREE_D_ASSET: Asset = {
  id: '3d-asset-001',
  name: 'output_3d-001.glb',
  mime_type: 'model/gltf-binary',
  tags: ['output'],
  created_at: '2026-09-19T00:00:00Z',
  updated_at: '2026-09-19T00:00:00Z'
}
const THREE_D_CARD_NAME = 'output_3d-001'

function makeAssetsResponse(assets: Asset[]): ListAssetsResponse {
  return { assets, total: assets.length, has_more: false }
}

const test = comfyPageFixture.extend<{
  stubCloudAssets: void
  stubInputFiles: void
}>({
  stubCloudAssets: [
    async ({ page }, use) => {
      const pattern = /\/api\/assets(?:\?.*)?$/
      await page.route(pattern, (route) => {
        const url = new URL(route.request().url())
        if (url.searchParams.get('after')) {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(makeAssetsResponse([]))
          })
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            makeAssetsResponse([
              url.searchParams.has('name_contains')
                ? {
                    ...THREE_D_ASSET,
                    preview_id: PREVIEW_ID,
                    preview_url: `/api/assets/${THREE_D_ASSET.id}/preview`
                  }
                : THREE_D_ASSET
            ])
          )
        })
      })
      await page.route(`**/api/assets/${THREE_D_ASSET.id}/preview`, (route) =>
        route.fulfill({ body: transparentPng, contentType: 'image/png' })
      )
      await use()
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

test.describe('3D asset card drag', { tag: '@cloud' }, () => {
  test('dragging a discovered 3D thumbnail starts the card drag without errors', async ({
    comfyPage
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()
    await tab.waitForAssets(1)

    const card = tab.getAssetCardByName(THREE_D_CARD_NAME)
    const thumbnail = card.getByTestId('media-3d-thumbnail')
    await expect(thumbnail).toBeVisible()
    await expect
      .poll(() =>
        thumbnail.evaluate((image: HTMLImageElement) => image.naturalWidth)
      )
      .toBeGreaterThan(0)
    await thumbnail.evaluate((image) => {
      window.threeDDragSources = []
      document.addEventListener(
        'dragstart',
        (event) => {
          window.threeDDragSources.push(
            event.target === image ? 'thumbnail' : 'card'
          )
        },
        { once: true }
      )
    })
    const box = await thumbnail.boundingBox()
    if (!box) throw new Error('3D asset thumbnail has no layout box')

    using consoleErrors = collectConsoleErrors(comfyPage.page)

    await comfyPage.page.mouse.move(
      box.x + box.width / 2,
      box.y + box.height / 2
    )
    await comfyPage.page.mouse.down()
    await comfyPage.page.mouse.move(box.x + box.width + 40, box.y + 40, {
      steps: 10
    })
    await comfyPage.page.mouse.up()
    await comfyPage.nextFrame()

    expect(
      await comfyPage.page.evaluate(() => window.threeDDragSources)
    ).toEqual(['card'])
    const notSupportedErrors = consoleErrors.errors.filter((error) =>
      error.includes('NotSupportedError')
    )
    expect(notSupportedErrors).toEqual([])
  })
})
