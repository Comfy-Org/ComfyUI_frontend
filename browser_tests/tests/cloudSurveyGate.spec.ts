import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import type { RemoteConfig } from '@/platform/remoteConfig/types'

import {
  cloudAppExpect,
  cloudAppFixture as test,
  waitForCloudApp,
} from '@e2e/fixtures/cloudAppFixture'
import { bootCloud, mockCloudBoot } from '@e2e/fixtures/utils/cloudBootMocks'

const APP_URL = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'

const BOOT_FEATURES = {
  onboarding_survey_enabled: true,
} satisfies RemoteConfig

async function mockSurveyNotCompleted(page: Page) {
  await page.route('**/api/settings/onboarding_survey', (r) =>
    r.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'NOT_FOUND', message: 'Setting not found' }),
    }),
  )
}

async function mockSurveyTransient401(page: Page) {
  await page.route('**/api/settings/onboarding_survey', (r) =>
    r.fulfill({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({
        code: 'UNAUTHORIZED',
        message: 'User authentication required',
      }),
    }),
  )
}

test.describe('Cloud onboarding survey gate', { tag: '@cloud' }, () => {
  test('a transient 401 on the survey check does not bounce a working user to the survey', async ({
    page,
  }) => {
    await mockCloudBoot(page, { features: BOOT_FEATURES })
    await mockSurveyTransient401(page)
    await bootCloud(page)

    await page.goto(APP_URL)

    await test.step('the full app boots, which the standalone survey view never does, so the 401 read as completed', async () => {
      await waitForCloudApp(page)
      await expect(page).not.toHaveURL(/\/cloud\/survey/)
    })
  })

  test('a not-completed (404) user landing on / is routed to the survey', async ({
    page,
  }) => {
    await mockCloudBoot(page, { features: BOOT_FEATURES })
    await mockSurveyNotCompleted(page)
    await bootCloud(page)

    await page.goto(APP_URL)

    await cloudAppExpect(page).toHaveURL(/\/cloud\/survey/)
  })
})
