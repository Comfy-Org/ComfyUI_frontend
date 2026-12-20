import assert from 'node:assert/strict'
import { expect } from '@playwright/test'

import type { Asset, ListAssetsResponse } from '@comfyorg/ingest-types'
import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import { collectConsoleErrors } from '@e2e/fixtures/utils/consoleErrorCollector'
import { mockViewFiles } from '@e2e/fixtures/utils/viewFileMocks'

const PREVIEW_UUID_SO_MEDIA_3D_TOP_RENDERS_ITS_IMG =
  '54e35f35-63ae-4983-b43e-defe504869c1'
const PREVIEW_FILENAME = 'preview_3d-thumbnail.png'
const THREE_D_ASSET: Asset = {
  id: '3d-asset-001',
  name: 'output_3d-001.glb',
  tags: ['output'],
  can_modify: true,
  preview_id: PREVIEW_UUID_SO_MEDIA_3D_TOP_RENDERS_ITS_IMG,
  preview_url: `/api/view?filename=${PREVIEW_FILENAME}&type=output`,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
}
const THREE_D_CARD_BASENAME = 'output_3d-001'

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
            body: JSON.stringify(makeAssetsResponse([])),
          })
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(makeAssetsResponse([THREE_D_ASSET])),
        })
      })
      await mockViewFiles(page, { [PREVIEW_FILENAME]: {} })
      await use()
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

test.describe(
  '3D asset card drag (Sentry CLOUD-FRONTEND-STAGING-4J4)',
  { tag: '@cloud' },
  () => {
    test('dragging the 3D thumbnail image does not throw NotSupportedError', async ({
      comfyPage,
    }) => {
      const tab = comfyPage.menu.assetsTab
      await tab.open()
      await tab.waitForAssets(1)

      const card = tab.getAssetCardByName(THREE_D_CARD_BASENAME)
      const thumbnail = card.locator('img')
      await expect(thumbnail).toBeVisible()
      const box = await thumbnail.boundingBox()
      assert(box, '3D asset thumbnail has no layout box')

      using consoleErrors = collectConsoleErrors(comfyPage.page)

      await comfyPage.page.mouse.move(
        box.x + box.width / 2,
        box.y + box.height / 2,
      )
      await comfyPage.page.mouse.down()
      await comfyPage.page.mouse.move(box.x + box.width + 40, box.y + 40, {
        steps: 10,
      })
      await comfyPage.page.mouse.up()
      await comfyPage.nextFrame()

      const notSupportedErrors = consoleErrors.errors.filter((error) =>
        error.includes('NotSupportedError'),
      )
      expect(notSupportedErrors).toEqual([])
    })
  },
)
