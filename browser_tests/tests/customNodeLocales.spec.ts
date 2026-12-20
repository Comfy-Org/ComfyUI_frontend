import type { GetI18nResponse } from '@comfyorg/ingest-types'
import type { Page } from '@playwright/test'

import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'

const NODE_TYPE = 'DevToolsNodeWithStringInput'
const LOCALIZED_ZH = '本地化字符串输入 (ZH)'
const LOCALIZED_ZH_TW = '本地化字串輸入 (ZH-TW)'
const LOCALIZED_EN = 'Localized String Input (EN)'

async function routeCustomNodesI18n(page: Page, body: GetI18nResponse) {
  await page.route('**/api/i18n', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    })
  })
}

test.describe(
  'Custom node locales loading',
  { tag: ['@ui', '@vue-nodes'] },
  () => {
    test.describe('shipped base tag', () => {
      test.use({ initialSettings: { 'Comfy.Locale': 'zh' } })

      test.beforeEach(async ({ page }) => {
        await routeCustomNodesI18n(page, {
          zh: { nodeDefs: { [NODE_TYPE]: { display_name: LOCALIZED_ZH } } },
        })
      })

      test('preserves custom-node /api/i18n translation through lazy locale load', async ({
        comfyPage,
      }) => {
        await comfyPage.nodeOps.addNode(NODE_TYPE)

        await expect(
          comfyPage.vueNodes.getNodeByTitle(LOCALIZED_ZH),
        ).toHaveCount(1)
      })
    })

    test.describe('unsupported tag clamps to en', () => {
      test.use({ initialSettings: { 'Comfy.Locale': 'de' } })

      test.beforeEach(async ({ page }) => {
        await routeCustomNodesI18n(page, {
          en: { nodeDefs: { [NODE_TYPE]: { display_name: LOCALIZED_EN } } },
        })
      })

      test('renders en custom-node translation when locale clamps to en', async ({
        comfyPage,
      }) => {
        await comfyPage.nodeOps.addNode(NODE_TYPE)

        await expect(
          comfyPage.vueNodes.getNodeByTitle(LOCALIZED_EN),
        ).toHaveCount(1)
      })
    })

    test.describe('regional tag preserved', () => {
      test.use({ initialSettings: { 'Comfy.Locale': 'zh-TW' } })

      test.beforeEach(async ({ page }) => {
        await routeCustomNodesI18n(page, {
          zh: { nodeDefs: { [NODE_TYPE]: { display_name: LOCALIZED_ZH } } },
          'zh-TW': {
            nodeDefs: { [NODE_TYPE]: { display_name: LOCALIZED_ZH_TW } },
          },
        })
      })

      test('uses zh-TW custom-node translation, not zh base-tag fallback', async ({
        comfyPage,
      }) => {
        await comfyPage.nodeOps.addNode(NODE_TYPE)

        await expect(
          comfyPage.vueNodes.getNodeByTitle(LOCALIZED_ZH_TW),
        ).toHaveCount(1)
      })
    })
  },
)
