import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import type { Asset, ListAssetsResponse } from '@comfyorg/ingest-types'
import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'

const JOB_UUIDS: Record<string, string> = {
  'job-001': '00000000-0000-4000-a000-000000000001',
  'job-002': '00000000-0000-4000-a000-000000000002',
  'job-003': '00000000-0000-4000-a000-000000000003',
}

interface JobSpec {
  id: string
  filename: string
  createTime: number
  durationSec: number
}

const JOBS_WITH_MISALIGNED_SORT_AXES: JobSpec[] = [
  { id: 'job-001', filename: 'apple.png', createTime: 1000, durationSec: 5 },
  { id: 'job-002', filename: 'Zebra.png', createTime: 2000, durationSec: 10 },
  { id: 'job-003', filename: 'Banana.png', createTime: 3000, durationSec: 3 },
]

const REPRESENTATIVE_CREATED_AFTER_EXTRA_MS = 1

const CLOUD_ASSETS: Asset[] = JOBS_WITH_MISALIGNED_SORT_AXES.flatMap((spec) => {
  const jobId = JOB_UUIDS[spec.id]
  return [
    {
      id: `${spec.id}-asset-1`,
      name: `${spec.id}_extra.png`,
      job_id: jobId,
      mime_type: 'image/png',
      tags: ['output'],
      can_modify: true,
      preview_url: `/api/view?filename=${spec.id}_extra.png&type=output`,
      created_at: new Date(spec.createTime).toISOString(),
      updated_at: new Date(spec.createTime).toISOString(),
      user_metadata: { executionTimeInSeconds: spec.durationSec },
    },
    {
      id: `${spec.id}-asset-0`,
      name: spec.filename,
      job_id: jobId,
      mime_type: 'image/png',
      tags: ['output'],
      can_modify: true,
      preview_url: `/api/view?filename=${spec.filename}&type=output`,
      created_at: new Date(
        spec.createTime + REPRESENTATIVE_CREATED_AFTER_EXTRA_MS,
      ).toISOString(),
      updated_at: new Date(
        spec.createTime + REPRESENTATIVE_CREATED_AFTER_EXTRA_MS,
      ).toISOString(),
      user_metadata: { executionTimeInSeconds: spec.durationSec },
    },
  ]
})

const CARD_BASENAME_BY_JOB_ID: Record<string, string> = {
  'job-001': 'apple',
  'job-002': 'Zebra',
  'job-003': 'Banana',
}

async function expectAssetOrder(items: Locator, jobIds: string[]) {
  for (const [index, jobId] of jobIds.entries()) {
    await expect(items.nth(index)).toContainText(CARD_BASENAME_BY_JOB_ID[jobId])
  }
}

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
      await page.route(pattern, (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(makeAssetsResponse(CLOUD_ASSETS)),
        }),
      )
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

test.describe('Assets sidebar - sort options', { tag: '@cloud' }, () => {
  test('Settings menu exposes all six sort options in cloud mode', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()
    await tab.waitForAssets(JOBS_WITH_MISALIGNED_SORT_AXES.length)

    await tab.openSettingsMenu()

    await expect(tab.sortNewestFirst).toBeVisible()
    await expect(tab.sortOldestFirst).toBeVisible()
    await expect(tab.sortAToZ).toBeVisible()
    await expect(tab.sortZToA).toBeVisible()
    await expect(tab.sortLongestFirst).toBeVisible()
    await expect(tab.sortFastestFirst).toBeVisible()
  })

  test('Default order is newest first (descending create_time)', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()
    await tab.waitForAssets(JOBS_WITH_MISALIGNED_SORT_AXES.length)

    await expect(tab.assetCards.nth(0)).toContainText(
      CARD_BASENAME_BY_JOB_ID['job-003'],
    )
    await expect(tab.assetCards.nth(1)).toContainText(
      CARD_BASENAME_BY_JOB_ID['job-002'],
    )
    await expect(tab.assetCards.nth(2)).toContainText(
      CARD_BASENAME_BY_JOB_ID['job-001'],
    )
  })

  test('"Oldest first" reverses the order', async ({ comfyPage }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()
    await tab.waitForAssets(JOBS_WITH_MISALIGNED_SORT_AXES.length)

    await tab.openSettingsMenu()
    await tab.sortOldestFirst.click()

    await expect(tab.assetCards.nth(0)).toContainText(
      CARD_BASENAME_BY_JOB_ID['job-001'],
    )
    await expect(tab.assetCards.nth(1)).toContainText(
      CARD_BASENAME_BY_JOB_ID['job-002'],
    )
    await expect(tab.assetCards.nth(2)).toContainText(
      CARD_BASENAME_BY_JOB_ID['job-003'],
    )
  })

  test('Name sorting orders output stacks in both grid and list views', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()
    await tab.waitForAssets(JOBS_WITH_MISALIGNED_SORT_AXES.length)
    await expect(
      comfyPage.page.getByRole('button', { name: 'See more outputs' }),
    ).toHaveCount(JOBS_WITH_MISALIGNED_SORT_AXES.length)

    await tab.openSettingsMenu()
    await tab.sortAToZ.click()
    await expectAssetOrder(tab.assetCards, ['job-001', 'job-003', 'job-002'])

    await tab.listViewOption.click()
    await expect(tab.listViewItems).toHaveCount(
      JOBS_WITH_MISALIGNED_SORT_AXES.length,
    )
    await expectAssetOrder(tab.listViewItems, ['job-001', 'job-003', 'job-002'])

    await tab.sortZToA.click()
    await expectAssetOrder(tab.listViewItems, ['job-002', 'job-003', 'job-001'])

    await tab.gridLargeOption.click()
    await expectAssetOrder(tab.assetCards, ['job-002', 'job-003', 'job-001'])
  })

  test('"Longest first" puts the slowest job at the top', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()
    await tab.waitForAssets(JOBS_WITH_MISALIGNED_SORT_AXES.length)

    await tab.openSettingsMenu()
    await tab.sortLongestFirst.click()

    await expect(tab.assetCards.nth(0)).toContainText(
      CARD_BASENAME_BY_JOB_ID['job-002'],
    )
    await expect(tab.assetCards.nth(1)).toContainText(
      CARD_BASENAME_BY_JOB_ID['job-001'],
    )
    await expect(tab.assetCards.nth(2)).toContainText(
      CARD_BASENAME_BY_JOB_ID['job-003'],
    )
  })

  test('"Fastest first" puts the quickest job at the top', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()
    await tab.waitForAssets(JOBS_WITH_MISALIGNED_SORT_AXES.length)

    await tab.openSettingsMenu()
    await tab.sortFastestFirst.click()

    await expect(tab.assetCards.nth(0)).toContainText(
      CARD_BASENAME_BY_JOB_ID['job-003'],
    )
    await expect(tab.assetCards.nth(1)).toContainText(
      CARD_BASENAME_BY_JOB_ID['job-001'],
    )
    await expect(tab.assetCards.nth(2)).toContainText(
      CARD_BASENAME_BY_JOB_ID['job-002'],
    )
  })

  test('Sort persists when the search input is edited', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()
    await tab.waitForAssets(JOBS_WITH_MISALIGNED_SORT_AXES.length)

    await tab.openSettingsMenu()
    await tab.sortOldestFirst.click()

    await tab.searchInput.fill('png')
    await tab.searchInput.fill('')

    await expect(tab.assetCards.nth(0)).toContainText(
      CARD_BASENAME_BY_JOB_ID['job-001'],
    )
    await expect(tab.assetCards.nth(2)).toContainText(
      CARD_BASENAME_BY_JOB_ID['job-003'],
    )
  })
})
