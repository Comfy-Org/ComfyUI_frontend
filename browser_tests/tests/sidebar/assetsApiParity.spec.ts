import { expect } from '@playwright/test'

import {
  expectSharedQueryContract,
  test,
} from '@e2e/fixtures/assetsApiParityFixture'

test.describe('Assets sidebar Asset API contract', { tag: '@oss' }, () => {
  test('uses the shared query contract when enabled on OSS', async ({
    assetApiRequests,
    comfyPage,
  }) => {
    await comfyPage.featureFlags.setServerFlagsPersistent({ assets: true })
    const tab = comfyPage.menu.assetsTab
    await tab.open()
    await expect(tab.getAssetCardByName('enabled-output')).toBeVisible()
    await tab.switchToImported()
    await expect(tab.getAssetCardByName('enabled-input')).toBeVisible()

    expectSharedQueryContract(assetApiRequests)
  })
})

test.describe(
  'Assets sidebar Asset API contract on Cloud',
  { tag: '@cloud' },
  () => {
    test('uses the shared query contract', async ({
      assetApiRequests,
      comfyPage,
    }) => {
      const tab = comfyPage.menu.assetsTab
      await tab.open()
      await expect(tab.getAssetCardByName('enabled-output')).toBeVisible()
      await tab.switchToImported()
      await expect(tab.getAssetCardByName('enabled-input')).toBeVisible()

      expectSharedQueryContract(assetApiRequests)
    })
  },
)
