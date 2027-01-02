import type {
  Asset,
  JobAssetsResponse,
  ListAssetsResponse,
} from '@comfyorg/ingest-types'
import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import {
  generateOutputAssets,
  MULTI_OUTPUT_FIRST,
  MULTI_OUTPUT_JOB_ID,
  MULTI_OUTPUT_SECOND,
} from '@e2e/fixtures/data/assetFixtures'
import { expect } from '@playwright/test'

const splitJobFiles: Asset[] = [
  { ...MULTI_OUTPUT_SECOND, created_at: '2025-03-10T11:00:01Z' },
  { ...MULTI_OUTPUT_FIRST, created_at: '2025-03-10T11:00:00Z' },
]
const newestFirst = [...generateOutputAssets(60).reverse(), ...splitJobFiles]
const firstPageEnd = newestFirst.length - 1

for (const { distribution, tag } of [
  { distribution: 'local ComfyUI', tag: '@oss' },
  { distribution: 'Cloud', tag: '@cloud' },
]) {
  test.describe(
    `Assets sidebar - deleting a job split across pages on ${distribution}`,
    { tag },
    () => {
      const deletedIds: string[] = []

      test.beforeEach(async ({ page }) => {
        deletedIds.length = 0
        await page.route(/\/api\/assets(?:\?.*)?$/, (route) => {
          const { searchParams } = new URL(route.request().url())
          const isSecondPage = searchParams.has('after')
          const assets = isSecondPage
            ? newestFirst.slice(firstPageEnd)
            : newestFirst.slice(0, firstPageEnd)
          return route.fulfill({
            json: {
              assets: assets.filter(({ id }) => !deletedIds.includes(id)),
              total: newestFirst.length,
              has_more: !isSecondPage,
              next_cursor: isSecondPage ? undefined : 'second-page',
            } satisfies ListAssetsResponse,
          })
        })
        await page.route(/\/api\/assets\/[^/?]+$/, (route) => {
          if (route.request().method() !== 'DELETE') return route.fallback()
          deletedIds.push(route.request().url().split('/').at(-1)!)
          return route.fulfill({ status: 204 })
        })
        await page.route(
          new RegExp(`/api/jobs/${MULTI_OUTPUT_JOB_ID}/assets(\\?.*)?$`),
          (route) =>
            route.fulfill({
              json: {
                job_id: MULTI_OUTPUT_JOB_ID,
                assets: splitJobFiles.map(({ id, name, created_at }) => ({
                  id,
                  name,
                  created_at,
                })),
                pagination: {
                  offset: 0,
                  limit: 500,
                  total: splitJobFiles.length,
                  has_more: false,
                },
              } satisfies JobAssetsResponse,
            }),
        )
      })

      test('selecting everything and deleting removes every file of the last job', async ({
        comfyPage,
        page,
      }) => {
        await comfyPage.featureFlags.setServerFlagsPersistent({ assets: true })
        const tab = comfyPage.menu.assetsTab
        await tab.open()
        await tab.assetCards.first().hover()
        await page.keyboard.press('ControlOrMeta+a')

        await tab.deleteSelectedButton.click()

        const { root, delete: confirm } = comfyPage.confirmDialog
        await expect(root.getByText(MULTI_OUTPUT_SECOND.name)).toBeAttached()
        await expect(root.getByText(MULTI_OUTPUT_FIRST.name)).toBeAttached()

        await confirm.click()

        await expect(tab.assetCards).toHaveCount(0)
        expect(deletedIds).toEqual(
          expect.arrayContaining(splitJobFiles.map(({ id }) => id)),
        )
      })
    },
  )
}
