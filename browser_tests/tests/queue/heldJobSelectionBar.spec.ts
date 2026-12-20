import { expect, mergeTests } from '@playwright/test'

import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import { FeatureFlagHelper } from '@e2e/fixtures/helpers/FeatureFlagHelper'
import {
  createRouteMockJob,
  jobsRouteFixture,
  routeMockJobTimestamp,
} from '@e2e/fixtures/jobsRouteFixture'
import { TestIds } from '@e2e/fixtures/selectors'

const HELD_JOBS = Array.from({ length: 30 }, (_, index) =>
  createRouteMockJob({
    id: `held-${index + 1}`,
    status: 'held_budget',
    create_time: routeMockJobTimestamp - index * 60_000,
    execution_start_time: null,
    execution_end_time: null,
    preview_output: null,
    outputs_count: 0,
    budget_hold: { can_resume: true, reason: 'workspace_budget_exhausted' },
  }),
)
const LAST_HELD_JOB_ID = HELD_JOBS.at(-1)!.id

const test = mergeTests(comfyPageFixture, jobsRouteFixture).extend<{
  mockHeldJobs: void
}>({
  mockHeldJobs: [
    async ({ page, jobsRoutes }, use) => {
      await new FeatureFlagHelper(page).mergeServerFeatures({
        workspace_budgets_hard_caps_enabled: true,
      })
      await jobsRoutes.mockJobsScenario({ history: [], queue: [] })
      await jobsRoutes.mockJobsList({
        statuses: ['held_budget'],
        jobs: HELD_JOBS,
      })
      await use()
    },
    { auto: true },
  ],
})

test.describe('Held job selection bar', { tag: '@ui' }, () => {
  test.use({
    initialSettings: {
      'Comfy.Minimap.Visible': false,
      'Comfy.Queue.QPOV2': false,
    },
    initialLocalStorage: {
      'Comfy.Queue.DismissedHeldJobIds': JSON.stringify(
        HELD_JOBS.map((job) => job.id),
      ),
    },
  })

  test('keeps the last held job selectable above the bar', async ({
    comfyPage,
  }) => {
    const { page } = comfyPage
    await page.getByTestId(TestIds.queue.overlayToggle).click()

    await page
      .locator('[data-job-id="held-1"]')
      .getByRole('checkbox', { name: 'Select job' })
      .click()
    const bar = page.getByTestId('held-job-selection-bar')
    await expect(bar).toContainText('1 selected')

    const list = page.getByTestId(TestIds.queue.jobAssetsList)
    const lastCheckbox = page
      .locator(`[data-job-id="${LAST_HELD_JOB_ID}"]`)
      .getByRole('checkbox', { name: 'Select job' })
    await expect
      .poll(async () => {
        await list.evaluate((element) => {
          element.scrollTop = element.scrollHeight
        })
        const checkboxBox = await lastCheckbox.boundingBox()
        const barBox = await bar.boundingBox()
        return (
          checkboxBox !== null &&
          barBox !== null &&
          checkboxBox.y + checkboxBox.height <= barBox.y
        )
      })
      .toBe(true)

    await lastCheckbox.click()
    await expect(bar).toContainText('2 selected')
  })
})
