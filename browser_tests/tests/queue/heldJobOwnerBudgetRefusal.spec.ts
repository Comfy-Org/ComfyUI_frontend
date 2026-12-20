import { expect, mergeTests } from '@playwright/test'
import type { BudgetHeldJobsResumeResult } from '@comfyorg/ingest-types'

import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import { FeatureFlagHelper } from '@e2e/fixtures/helpers/FeatureFlagHelper'
import {
  createRouteMockJob,
  jobsRouteFixture,
  routeMockJobTimestamp,
} from '@e2e/fixtures/jobsRouteFixture'
import { TestIds } from '@e2e/fixtures/selectors'

const HELD_JOB = createRouteMockJob({
  id: '7d3f4a52-0c1e-4b7a-9f61-2a8e5c9d0b14',
  status: 'held_budget',
  create_time: routeMockJobTimestamp,
  execution_start_time: null,
  execution_end_time: null,
  preview_output: null,
  outputs_count: 0,
  budget_hold: { can_resume: true, reason: 'workspace_budget_exhausted' },
})

const test = mergeTests(comfyPageFixture, jobsRouteFixture)

test.describe('Held job resume refused by a budget', { tag: '@ui' }, () => {
  test.use({
    initialSettings: {
      'Comfy.Minimap.Visible': false,
      'Comfy.Queue.QPOV2': false,
    },
    initialLocalStorage: {
      'Comfy.Queue.DismissedHeldJobIds': JSON.stringify([HELD_JOB.id]),
    },
  })

  test.beforeEach(async ({ page, jobsRoutes }) => {
    await new FeatureFlagHelper(page).mergeServerFeatures({
      workspace_budgets_hard_caps_enabled: true,
    })
    await jobsRoutes.mockJobsScenario({ history: [], queue: [] })
    await jobsRoutes.mockJobsList({
      statuses: ['held_budget'],
      jobs: [HELD_JOB],
    })
  })

  test('shows the Owner the budget amounts instead of the member line', async ({
    comfyPage,
  }) => {
    const { page } = comfyPage
    const refusedForOwner: BudgetHeldJobsResumeResult = {
      resumed: [],
      more_held: false,
      not_resumed: [
        {
          job_id: HELD_JOB.id,
          reason: 'budget_exceeded',
          denied_reason: 'workspace_cap_exceeded',
          budget: {
            scope_kind: 'workspace',
            spent_credits: 5000,
            limit_credits: 5000,
            resets_at: '2027-01-01T12:00:00Z',
          },
        },
      ],
    }
    await page.route('**/api/billing/budgets/held-jobs/resume', (route) =>
      route.fulfill({ json: refusedForOwner }),
    )

    await page.getByTestId(TestIds.queue.overlayToggle).click()
    const row = page.locator(`[data-job-id="${HELD_JOB.id}"]`)
    await row.hover()
    await row.getByRole('button', { name: 'Resume' }).click()

    const dialog = page.getByTestId('owner-budget-refusal-dialog')
    await expect(
      dialog.getByRole('heading', { name: 'This job is still on hold' }),
    ).toBeVisible()
    await expect(dialog).toContainText(
      'This workspace has used its budget: 5,000 of 5,000 credits this month.',
    )
    await expect(
      comfyPage.toast.withText('Jobs are still on hold'),
    ).toBeHidden()
  })
})
