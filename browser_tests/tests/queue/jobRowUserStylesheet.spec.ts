import {
  createRouteMockJob,
  jobsRouteFixture,
} from '@e2e/fixtures/jobsRouteFixture'
import { userStylesheetFixture } from '@e2e/fixtures/userStylesheetFixture'
import { expect, mergeTests } from '@playwright/test'

const test = mergeTests(userStylesheetFixture, jobsRouteFixture)

test.describe('Job rows styled from user.css', { tag: '@ui' }, () => {
  test.use({ initialSettings: { 'Comfy.Queue.QPOV2': false } })

  test('a user.css rule for failed jobs wins on failed rows and leaves other rows alone', async ({
    comfyPage,
    jobsRoutes,
    saveUserStylesheet,
  }) => {
    const { queuePanel } = comfyPage
    const userBackground = 'rgb(255, 0, 128)'
    const userTextColor = 'rgb(0, 64, 255)'

    await test.step('the user has one failed and one completed job', async () => {
      await jobsRoutes.mockJobsScenario({
        history: [
          createRouteMockJob({ id: 'job-failed', status: 'failed' }),
          createRouteMockJob({ id: 'job-completed', status: 'completed' }),
        ],
        queue: [],
      })
    })

    await test.step('the user saves a rule for failed job rows in user.css', async () => {
      await saveUserStylesheet(
        `[data-part='job-row'][data-state='failed'] { background-color: ${userBackground}; color: ${userTextColor}; }`,
      )
    })

    await test.step('the user opens the queue', async () => {
      await queuePanel.open()
    })

    const failedRow = queuePanel.jobRowSurface('job-failed')
    await expect(failedRow).toHaveCSS('background-color', userBackground)
    await expect(
      failedRow,
      'the user rule outranks the text color the app sets on every row',
    ).toHaveCSS('color', userTextColor)
    await expect(queuePanel.jobRowSurface('job-completed')).not.toHaveCSS(
      'background-color',
      userBackground,
    )
  })
})
