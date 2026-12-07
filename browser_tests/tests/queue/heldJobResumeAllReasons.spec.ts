import { expect, mergeTests } from '@playwright/test'
import type { BudgetHeldJobsResumeResult } from '@comfyorg/ingest-types'

import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import { FeatureFlagHelper } from '@e2e/fixtures/helpers/FeatureFlagHelper'
import {
  createRouteMockJob,
  jobsRouteFixture,
  routeMockJobTimestamp
} from '@e2e/fixtures/jobsRouteFixture'
import { TestIds } from '@e2e/fixtures/selectors'

function heldJob(id: string) {
  return createRouteMockJob({
    id,
    status: 'held_budget',
    create_time: routeMockJobTimestamp,
    execution_start_time: null,
    execution_end_time: null,
    preview_output: null,
    outputs_count: 0,
    budget_hold: { can_resume: true, reason: 'user_budget_exhausted' }
  })
}

const RESUMED_IDS = [
  '0b6c1e3a-4f2d-4c8e-9a71-5d2f8e6b3c01',
  '0b6c1e3a-4f2d-4c8e-9a71-5d2f8e6b3c02'
]
const NO_SLOT_IDS = [
  '0b6c1e3a-4f2d-4c8e-9a71-5d2f8e6b3c03',
  '0b6c1e3a-4f2d-4c8e-9a71-5d2f8e6b3c04',
  '0b6c1e3a-4f2d-4c8e-9a71-5d2f8e6b3c05'
]
const BUDGET_IDS = ['0b6c1e3a-4f2d-4c8e-9a71-5d2f8e6b3c06']

const PARTIAL_RESUME: BudgetHeldJobsResumeResult = {
  resumed: RESUMED_IDS,
  more_held: false,
  not_resumed: [
    ...NO_SLOT_IDS.map((job_id) => ({
      job_id,
      reason: 'no_free_slot' as const
    })),
    ...BUDGET_IDS.map((job_id) => ({
      job_id,
      reason: 'budget_exceeded' as const,
      denied_reason: 'user_cap_exceeded',
      budget: { scope_kind: 'user', resets_at: '2027-01-15T12:00:00Z' }
    }))
  ]
}

const test = mergeTests(comfyPageFixture, jobsRouteFixture)

test.describe(
  'Held jobs card after a partial Resume all',
  { tag: '@ui' },
  () => {
    test.use({
      timezoneId: 'UTC',
      initialSettings: {
        'Comfy.Minimap.Visible': false,
        'Comfy.Queue.QPOV2': false
      }
    })

    test.beforeEach(async ({ page, jobsRoutes }) => {
      await new FeatureFlagHelper(page).seedServerFlags({
        workspace_budgets_hard_caps_enabled: true
      })
      await jobsRoutes.mockJobsScenario({ history: [], queue: [] })
      await jobsRoutes.mockJobsList({
        statuses: ['held_budget'],
        jobs: [...RESUMED_IDS, ...NO_SLOT_IDS, ...BUDGET_IDS].map(heldJob)
      })
    })

    test('lists why the remaining jobs are still on hold', async ({
      comfyPage,
      jobsRoutes
    }) => {
      const { page } = comfyPage
      await page.route(
        '**/api/billing/budgets/held-jobs/resume',
        async (route) => {
          await jobsRoutes.mockJobsList({
            statuses: ['held_budget'],
            jobs: [...NO_SLOT_IDS, ...BUDGET_IDS].map(heldJob)
          })
          await route.fulfill({ json: PARTIAL_RESUME })
        }
      )

      await page.getByTestId(TestIds.queue.overlayToggle).click()
      const card = page.getByTestId('held-jobs-card')
      await card.getByRole('button', { name: 'Resume all' }).click()

      await expect(card).toContainText('2 jobs resumed. 4 are still on hold.')
      await expect(card).toContainText(
        "You've used your budget in this workspace for this month. You can run again on Jan 15, or contact a workspace owner to raise it."
      )
      await expect(card).toContainText(
        'Too many jobs are running at once. Resume again when a running job finishes.'
      )
    })
  }
)
