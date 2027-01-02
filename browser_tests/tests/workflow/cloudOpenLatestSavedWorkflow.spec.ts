import missingNodes from '@e2e/assets/missing/missing_nodes.json' with { type: 'json' }
import {
  cloudAppFixture as test,
  waitForCloudApp,
} from '@e2e/fixtures/cloudAppFixture'
import { WorkflowsSidebarTab } from '@e2e/fixtures/components/SidebarTab'
import { deferred } from '@e2e/fixtures/utils/agentDeferred'
import { bootCloud, mockCloudBoot } from '@e2e/fixtures/utils/cloudBootMocks'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { expect } from '@playwright/test'
import type { Page, Request } from '@playwright/test'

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

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/25958#discussion_r5085101778
test(
  'a stalled restore releases the editor and cannot replace a later edit',
  { tag: '@cloud' },
  async ({ page }) => {
    const started = deferred<void>()
    const release = deferred<void>()
    await mockCloudBoot(page, {
      features: { open_latest_saved_workflow_enabled: true },
      settings: RETURNING_USER_SETTINGS,
    })
    await mockSavedWorkflows(page)
    await page.route('**/api/userdata/*newest-flow.json*', async (route) => {
      started.resolve()
      await release.promise
      await route.fulfill(jsonRoute(BLANK_WORKFLOW))
    })
    await bootCloud(page)
    await page.goto(APP_URL)
    try {
      await started.promise
      const overlay = page.getByTestId('app-loading-overlay')
      await expect(overlay).toBeVisible()
      await expect(overlay).toBeHidden({ timeout: 8000 })
      const prompt = page.locator('textarea:visible').first()
      await prompt.fill('keep this edit', { timeout: 5000 })
      const response = page.waitForResponse(
        '**/api/userdata/*newest-flow.json*',
      )
      release.resolve()
      await (await response).finished()
      await prompt.blur()
      await expect(prompt).toHaveValue('keep this edit')
      await expect(
        page.getByRole('tab', { name: /Unsaved Workflow/ }),
      ).toHaveAttribute('aria-selected', 'true')
    } finally {
      release.resolve()
    }
  },
)

const startupReads = [
  { timing: 'pending', beforeReopen: async () => {} },
  {
    timing: 'late',
    beforeReopen: async (release: () => void, request: Request) => {
      release()
      await (await request.response())?.finished()
    },
  },
]

for (const { timing, beforeReopen } of startupReads) {
  test(
    `manual reopen after a ${timing} startup read`,
    { tag: '@cloud' },
    async ({ page }) => {
      const release = deferred<void>()
      await mockCloudBoot(page, {
        features: { open_latest_saved_workflow_enabled: true },
        settings: RETURNING_USER_SETTINGS,
      })
      await mockSavedWorkflows(page)
      const url = '**/api/userdata/*newest-flow.json*'
      await page.route(url, (route) => route.fulfill(jsonRoute(missingNodes)))
      await page.route(
        url,
        async (route) => {
          await release.promise
          await route.fulfill(jsonRoute(missingNodes))
        },
        { times: 1 },
      )
      await bootCloud(page)
      const started = page.waitForRequest(url)
      await page.goto(APP_URL)
      try {
        const request = await started
        await expect(page.getByTestId('app-loading-overlay')).toBeHidden({
          timeout: 8000,
        })
        await beforeReopen(release.resolve, request)
        const sidebar = new WorkflowsSidebarTab(page)
        await sidebar.openSavedWorkflow('newest-flow')
        await expect(
          page.getByRole('tab', { name: 'newest-flow' }),
        ).toHaveAttribute('aria-selected', 'true')
        await expect(page.getByTestId('error-overlay')).toBeVisible()
        await page.keyboard.press('Escape')
        await sidebar.getPersistedItem('older-flow').click()
        await expect(
          page.getByRole('tab', { name: 'older-flow' }),
        ).toHaveAttribute('aria-selected', 'true')
        release.resolve()
        await (await request.response())?.finished()
        await expect(
          page.getByRole('tab', { name: 'older-flow' }),
        ).toHaveAttribute('aria-selected', 'true')
      } finally {
        release.resolve()
      }
    },
  )
}

for (const body of ['', '<html>Unavailable</html>', 'null']) {
  test(
    `retry opens a workflow after receiving ${body || 'an empty body'}`,
    { tag: '@cloud' },
    async ({ page, toast }) => {
      await bootWithFlag(page, false)
      await page.route(
        '**/api/userdata/*newest-flow.json*',
        (route) => route.fulfill({ status: 200, body }),
        { times: 1 },
      )
      const sidebar = new WorkflowsSidebarTab(page)
      await sidebar.openSavedWorkflow('newest-flow')
      await expect(toast.withText("Can't open this workflow")).toBeVisible()
      await sidebar.getPersistedItem('newest-flow').click()
      await expect(
        page.getByRole('tab', { name: 'newest-flow' }),
      ).toHaveAttribute('aria-selected', 'true')
    },
  )
}
