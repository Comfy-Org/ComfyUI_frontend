import { expect, mergeTests } from '@playwright/test'

import type { AssetSeedCompletedWsMessage } from '@comfyorg/api-client/executionTypes'

import {
  NEWEST_PAGED_ASSET_ID,
  pagedAssetsFixture
} from '@e2e/fixtures/pagedAssetsFixture'
import { webSocketFixture } from '@e2e/fixtures/ws'

const test = mergeTests(pagedAssetsFixture, webSocketFixture)

const SCAN_AFTER_JOB = {
  phase: 'full',
  created: 0,
  enriched: 0,
  skipped: 400,
  total: 400,
  elapsed: 0.01
} satisfies AssetSeedCompletedWsMessage

test.describe('Assets sidebar - refresh after a scan', { tag: '@oss' }, () => {
  test('Keeps the scroll position and the loaded pages', async ({
    comfyPage,
    getWebSocket,
    pagedAssets
  }) => {
    await comfyPage.featureFlags.setServerFlagsPersistent({ assets: true })
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    const firstRenderedId = async () => (await tab.renderedAssetIds()).at(0)

    await test.step('Scroll until the top of the list is no longer rendered', async () => {
      await expect.poll(firstRenderedId).toBe(NEWEST_PAGED_ASSET_ID)
      await expect
        .poll(
          async () => {
            await tab.scrollAssetGridDown()
            return firstRenderedId()
          },
          { timeout: 20_000 }
        )
        .not.toBe(NEWEST_PAGED_ASSET_ID)
    })

    const scrollTop = await tab.assetGridScrollTop()
    expect(scrollTop).toBeGreaterThan(0)

    await test.step('The scan that follows a job completes', async () => {
      const listedAgain = pagedAssets.nextPageAt(pagedAssets.furthestServed())
      const socket = await getWebSocket()
      socket.send(
        JSON.stringify({ type: 'assets.seed.completed', data: SCAN_AFTER_JOB })
      )
      await listedAgain
    })

    await comfyPage.nextFrame()
    expect(await tab.assetGridScrollTop()).toBe(scrollTop)
    expect(await firstRenderedId()).not.toBe(NEWEST_PAGED_ASSET_ID)
  })
})
