import {
  expectHistoryOnlyAssets,
  test,
} from '@e2e/fixtures/assetsFlagIsolationFixture'
import { FeatureFlagHelper } from '@e2e/fixtures/helpers/FeatureFlagHelper'

test.describe('Assets sidebar flag-off isolation', { tag: '@oss' }, () => {
  test.beforeEach(async ({ page }) => {
    await new FeatureFlagHelper(page).seedServerFlags({ assets: false })
  })

  test('uses history without requesting the Asset API', async ({
    assetListRequests,
    comfyPage,
  }) => {
    await expectHistoryOnlyAssets(comfyPage, assetListRequests)
  })
})

test.describe(
  'Assets sidebar flag-off isolation on Cloud',
  { tag: '@cloud' },
  () => {
    test.beforeEach(async ({ page }) => {
      await new FeatureFlagHelper(page).mergeServerFeatures({ assets: false })
    })

    test('falls back to history without Asset API controls', async ({
      assetListRequests,
      comfyPage,
    }) => {
      await expectHistoryOnlyAssets(comfyPage, assetListRequests)
    })
  },
)
