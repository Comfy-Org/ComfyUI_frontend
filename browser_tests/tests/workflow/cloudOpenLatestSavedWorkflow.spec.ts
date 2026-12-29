import {
  cloudAppFixture as test,
  waitForCloudApp,
} from '@e2e/fixtures/cloudAppFixture'
import { bootCloud, mockCloudBoot } from '@e2e/fixtures/utils/cloudBootMocks'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import type { RemoteConfig } from '@/platform/remoteConfig/types'

/**
 * With `open_latest_saved_workflow_enabled` on, a returning cloud user with no
 * drafts boots into their most recently saved workflow instead of the default
 * graph. With the flag off, boot keeps the default graph. Drives a raw `page`
 * against fully mocked endpoints so the startup path is the only variable.
 */
const APP_URL = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'

const BLANK_WORKFLOW = {
  id: '00000000-0000-0000-0000-000000000001',
  revision: 0,
  last_node_id: 0,
  last_link_id: 0,
  nodes: [],
  links: [],
  groups: [],
  config: {},
  extra: {},
  version: 0.4,
}

// Returning user: settings exist and the tutorial is done, so the new-user
// onboarding path does not claim startup.
const RETURNING_USER_SETTINGS = { 'Comfy.TutorialCompleted': true }

const SAVED_FILES: Record<string, { modified: number }> = {
  'workflows/older-flow.json': { modified: 1_700_000_000 },
  'workflows/newest-flow.json': { modified: 1_700_000_500 },
}

async function mockSavedWorkflows(page: Page) {
  await page.route('**/api/userdata**', (route) => {
    const url = new URL(route.request().url())
    const encodedFile = url.pathname.split('/api/userdata/')[1]
    if (encodedFile) {
      const filePath = decodeURIComponent(encodedFile)
      if (!(filePath in SAVED_FILES))
        return route.fulfill({ status: 404, body: 'Not found' })
      return route.fulfill(jsonRoute(BLANK_WORKFLOW))
    }
    const dir = (url.searchParams.get('dir') ?? '').replace(/\/+$/, '')
    if (dir !== 'workflows') return route.fulfill(jsonRoute([]))
    return route.fulfill(
      jsonRoute(
        Object.entries(SAVED_FILES).map(([filePath, { modified }]) => ({
          path: filePath.slice('workflows/'.length),
          size: JSON.stringify(BLANK_WORKFLOW).length,
          modified,
        })),
      ),
    )
  })
}

async function bootWithFlag(page: Page, enabled: boolean) {
  const features = {
    open_latest_saved_workflow_enabled: enabled,
  } satisfies RemoteConfig
  await mockCloudBoot(page, { features, settings: RETURNING_USER_SETTINGS })
  await mockSavedWorkflows(page)
  await bootCloud(page)
  await page.goto(APP_URL)
  await waitForCloudApp(page)
}

test.describe('Cloud opens latest saved workflow', { tag: '@cloud' }, () => {
  test('flag on: a returning user without drafts boots into the newest saved workflow', async ({
    page,
  }) => {
    await bootWithFlag(page, true)

    await expect(
      page.getByRole('tab', { name: 'newest-flow' }),
    ).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('tab', { name: 'older-flow' })).toHaveCount(0)
  })

  test('flag off: boot keeps the default graph', async ({ page }) => {
    await bootWithFlag(page, false)

    await expect(page.getByRole('tab', { name: 'newest-flow' })).toHaveCount(0)
    await expect(page.getByRole('tab', { name: 'older-flow' })).toHaveCount(0)
  })
})
