import { mergeTests } from '@playwright/test'
import type { Page } from '@playwright/test'

import type {
  JobDetail,
  RawJobListItem
} from '@comfyorg/api-client/jobs/jobTypes'
import { accessibilityFixture } from '@e2e/fixtures/accessibilityFixture'
import { assetsStartupFixture } from '@e2e/fixtures/assetsStartupFixture'
import {
  comfyExpect as expect,
  comfyPageFixture
} from '@e2e/fixtures/ComfyPage'
import {
  createRouteMockJob,
  JobsRouteMocker,
  routeMockJobTimestamp
} from '@e2e/fixtures/jobsRouteFixture'
import { mockViewFiles } from '@e2e/fixtures/utils/viewFileMocks'

const test = mergeTests(
  comfyPageFixture,
  assetsStartupFixture,
  accessibilityFixture
)

const singleOutputJob = createRouteMockJob({
  id: 'single-output',
  create_time: routeMockJobTimestamp - 1_000,
  execution_start_time: routeMockJobTimestamp - 1_000,
  execution_end_time: routeMockJobTimestamp,
  preview_output: {
    filename: 'single-output.png',
    subfolder: '',
    type: 'output',
    nodeId: '1',
    mediaType: 'images'
  }
})

const groupedJob = createRouteMockJob({
  id: 'grouped-output',
  create_time: routeMockJobTimestamp - 2_000,
  execution_start_time: routeMockJobTimestamp - 2_000,
  execution_end_time: routeMockJobTimestamp,
  preview_output: {
    filename: 'grouped-output-a.png',
    subfolder: '',
    type: 'output',
    nodeId: '2',
    mediaType: 'images'
  },
  outputs_count: 2
})

const groupedJobDetail: JobDetail = {
  ...groupedJob,
  outputs: {
    '2': {
      images: ['grouped-output-a.png', 'grouped-output-b.png'].map(
        (filename) => ({ filename, subfolder: '', type: 'output' })
      )
    }
  }
}

const viewFiles = {
  'single-output.png': {},
  'grouped-output-a.png': {},
  'grouped-output-b.png': {}
}

async function mockAssetRoutes(page: Page, history: RawJobListItem[]) {
  const jobsRoutes = new JobsRouteMocker(page)
  await jobsRoutes.mockJobsQueue([])
  await jobsRoutes.mockJobsHistory(history)
  await jobsRoutes.mockJobDetail(groupedJob.id, groupedJobDetail)
  await page.route('**/internal/files/input**', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: [] })
      : route.fallback()
  )
  await mockViewFiles(page, viewFiles)
}

test.describe('Assets sidebar accessibility', { tag: '@a11y' }, () => {
  test.describe('with generated outputs', () => {
    test.use({
      assetMocks: {
        setup: (_, page) => mockAssetRoutes(page, [singleOutputJob, groupedJob])
      }
    })

    test('loaded tab', async ({ comfyPage, accessibility }) => {
      const tab = comfyPage.menu.assetsTab
      await tab.open()

      await tab.generatedTab.focus()
      await comfyPage.page.keyboard.press('ArrowRight')
      await expect(tab.importedTab).toBeFocused()
      await tab.generatedTab.click()
      await expect(tab.getAssetCardByName('single-output')).toBeVisible()

      await accessibility.expectOnlyKnownViolations({
        'color-contrast': 1,
        'meta-viewport': 1,
        tabindex: 1
      })
    })

    test('expanded output group', async ({ comfyPage, accessibility }) => {
      const tab = comfyPage.menu.assetsTab
      await tab.open()
      await tab
        .getAssetCardByName('grouped-output-a')
        .getByRole('button', { name: 'See more outputs' })
        .click()
      await expect(tab.backToAssetsButton).toBeVisible()
      await expect(tab.getAssetCardByName('grouped-output-b')).toBeVisible()

      await accessibility.expectOnlyKnownViolations({
        'color-contrast': 1,
        'meta-viewport': 1,
        tabindex: 1
      })
    })

    test('delete confirmation', async ({ comfyPage, accessibility }) => {
      const tab = comfyPage.menu.assetsTab
      await tab.open()
      await tab.getAssetCardByName('single-output').click({ button: 'right' })
      await tab.contextMenuItem('Delete').click()
      await expect(comfyPage.confirmDialog.root).toBeVisible()

      await accessibility.expectOnlyKnownViolations({
        'color-contrast': 1,
        'meta-viewport': 1
      })
    })
  })

  test.describe('without outputs', () => {
    test.use({
      assetMocks: { setup: (_, page) => mockAssetRoutes(page, []) }
    })

    test('empty state', async ({ comfyPage, accessibility }) => {
      const tab = comfyPage.menu.assetsTab
      await tab.open({ waitForAssets: false })
      await expect(
        tab.emptyStateTitle('No generated files found')
      ).toBeVisible()

      await accessibility.expectOnlyKnownViolations({
        'color-contrast': 1,
        'meta-viewport': 1,
        tabindex: 1
      })
    })
  })
})
