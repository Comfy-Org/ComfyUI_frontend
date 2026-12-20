import { expect, mergeTests } from '@playwright/test'

import type { AssetSeedCompletedWsMessage } from '@comfyorg/api-client/executionTypes'

import {
  pagedAssetPosition,
  pagedAssetsFixture,
} from '@e2e/fixtures/pagedAssetsFixture'
import { webSocketFixture } from '@e2e/fixtures/ws'

const test = mergeTests(pagedAssetsFixture, webSocketFixture)

const SCAN_AFTER_JOB = {
  phase: 'full',
  created: 0,
  enriched: 0,
  skipped: 400,
  total: 400,
  elapsed: 0.01,
} satisfies AssetSeedCompletedWsMessage

test.describe('Assets sidebar - refresh after a scan', { tag: '@oss' }, () => {
  test('Keeps the scroll position and the loaded pages', async ({
    comfyPage,
    getWebSocket,
    pagedAssets,
  }) => {
    await comfyPage.featureFlags.setServerFlagsPersistent({ assets: true })
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    const firstRenderedPosition = async () =>
      pagedAssetPosition((await tab.renderedAssetIds())[0])

    await test.step('Scroll away from the top of the list', async () => {
      await expect(tab.assetCards.first()).toBeVisible()
      await expect
        .poll(async () => {
          await tab.scrollAssetGridDown()
          return firstRenderedPosition()
        })
        .toBeGreaterThan(5)
    })

    let position = -1
    await expect
      .poll(async () => {
        const previous = position
        position = await firstRenderedPosition()
        return position === previous
      })
      .toBe(true)
    const scrollTop = await tab.assetGridScrollTop()

    await test.step('A job adds an asset and its scan completes', async () => {
      pagedAssets.addNewest()
      const socket = await getWebSocket()
      socket.send(
        JSON.stringify({ type: 'assets.seed.completed', data: SCAN_AFTER_JOB }),
      )
    })

    await expect.poll(firstRenderedPosition).toBe(position - 1)
    await expect.poll(() => tab.assetGridScrollTop()).toBe(scrollTop)
  })
})
