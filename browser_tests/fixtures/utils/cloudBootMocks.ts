import type { Page } from '@playwright/test'

import type { RemoteConfig } from '@/platform/remoteConfig/types'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'

import { mockSystemStats } from '@e2e/fixtures/data/systemStats'
import { CloudAuthHelper } from '@e2e/fixtures/helpers/CloudAuthHelper'
import { FeatureFlagHelper } from '@e2e/fixtures/helpers/FeatureFlagHelper'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { mockWebSessionServer } from '@e2e/fixtures/utils/webSessionMocks'
import {
  mockDeploymentRolloutRefusal,
  mockWorkspace,
  workspace,
} from '@e2e/fixtures/utils/workspaceMocks'

interface CloudBootOptions {
  features: RemoteConfig
  settings?: unknown
  objectInfo?: 'server' | Record<string, ComfyNodeDef>
}

export async function mockCloudBootRoutes(
  page: Page,
  { features, settings = {}, objectInfo }: CloudBootOptions,
) {
  await mockDeploymentRolloutRefusal(page)
  await page.route('**/api/features', (r) => r.fulfill(jsonRoute(features)))
  if (features['agent-in-app-experience'] === true)
    await new FeatureFlagHelper(page).seedServerFlags({
      agent: { state: 'ready' },
    })
  await page.route('**/api/system_stats', (r) =>
    r.fulfill(jsonRoute(mockSystemStats)),
  )
  await page.route('**/api/users', (r) =>
    r.fulfill(
      jsonRoute({
        storage: 'server',
        migrated: true,
        users: { 'test-user-e2e': 'E2E Test User' },
      }),
    ),
  )
  await page.route('**/api/settings', (r) => r.fulfill(jsonRoute(settings)))
  await page.route('**/api/userdata**', (r) => r.fulfill(jsonRoute([])))
  await page.route('**/api/extensions', (r) => r.fulfill(jsonRoute([])))
  if (objectInfo && objectInfo !== 'server') {
    await page.route('**/api/object_info', (route) =>
      route.fulfill(jsonRoute(objectInfo)),
    )
  } else if (objectInfo !== 'server')
    await page.route('**/api/object_info', (r) => r.fulfill(jsonRoute({})))
  await page.route('**/api/global_subgraphs', (r) => r.fulfill(jsonRoute({})))
  await page.route('**/api/i18n', (r) => r.fulfill(jsonRoute({})))
  await mockWebSessionServer(page)
  await page.route('**/releases**', (r) => r.fulfill(jsonRoute([])))
}

export async function mockCloudBoot(page: Page, options: CloudBootOptions) {
  await mockCloudBootRoutes(page, options)
  await page.route('**/api/user', (r) =>
    r.fulfill(jsonRoute({ status: 'active' })),
  )
  await mockWorkspace(page, workspace('personal', 'owner'), [])
}

export async function preselectCloudUser(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('Comfy.userId', 'test-user-e2e')
  })
}

export async function bootCloud(page: Page) {
  const auth = new CloudAuthHelper(page)
  await auth.mockAuth()
  await preselectCloudUser(page)
}
