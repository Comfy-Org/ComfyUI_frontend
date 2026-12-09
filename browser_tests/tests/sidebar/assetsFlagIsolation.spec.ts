import {
  expectHistoryOnlyAssets,
  test
} from '@e2e/fixtures/assetsFlagIsolationFixture'

test.describe('Assets sidebar flag-off isolation', { tag: '@oss' }, () => {
  test.use({ initialFeatureFlags: { assets: false } })

  test('uses history without requesting the Asset API', async ({
    assetListRequests,
    comfyPage
  }) => {
    await expectHistoryOnlyAssets(comfyPage, assetListRequests)
  })
})

test.describe(
  'Assets sidebar flag-off isolation on Cloud',
  { tag: '@cloud' },
  () => {
    test.use({ initialFeatureFlags: { assets: false } })

    test('falls back to history without Asset API controls', async ({
      assetListRequests,
      comfyPage
    }) => {
      test.fail(
        true,
        'Cloud enables Assets unconditionally instead of honoring the off flag: https://github.com/Comfy-Org/ComfyUI_frontend/issues/16380'
      )

      await expectHistoryOnlyAssets(comfyPage, assetListRequests)
    })
  }
)
