import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import type { components as ManagerComponents } from '@comfyorg/api-client/generatedManagerTypes'
import type { components as RegistryComponents } from '@comfyorg/registry-types'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { ManagerDialog } from '@e2e/fixtures/components/ManagerDialog'
import { Tooltip } from '@e2e/fixtures/components/Tooltip'
import {
  BANNED_PACK,
  BANNED_PACK_ID,
  FLAGGED_PACK,
  FLAGGED_PACK_ID,
  INSTALLED_VERSIONS,
  MOCK_ALGOLIA_RESPONSE,
  MOCK_INSTALLED_PACKS,
  VERIFIED_PACK,
  VERIFIED_PACK_ID,
  emptyComfyNodes,
  registryListResponse
} from '@e2e/fixtures/data/managerPackStatus'
import { mockSystemStats } from '@e2e/fixtures/data/systemStats'
import { FeatureFlagHelper } from '@e2e/fixtures/helpers/FeatureFlagHelper'
import { expectRegionScreenshot } from '@e2e/fixtures/utils/screenshotRegion'

test.describe('Manager pack status', { tag: '@ui' }, () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/system_stats**', (route) =>
      route.fulfill({
        json: {
          ...mockSystemStats,
          system: {
            ...mockSystemStats.system,
            argv: ['main.py', '--enable-manager']
          }
        }
      })
    )
    await page.route('**/v2/customnode/installed**', (route) =>
      route.fulfill({ json: MOCK_INSTALLED_PACKS })
    )
    await page.route('**/v2/manager/queue/status**', (route) =>
      route.fulfill({
        json: {
          total_count: 0,
          done_count: 0,
          in_progress_count: 0,
          pending_count: 0,
          is_processing: false
        } satisfies ManagerComponents['schemas']['QueueStatus']
      })
    )
    await page.route('**/v2/manager/queue/history**', (route) =>
      route.fulfill({ json: {} })
    )
    await page.route('**/v2/customnode/getmappings**', (route) =>
      route.fulfill({ json: {} })
    )
    await page.route('**/v2/customnode/import_fail_info**', (route) =>
      route.fulfill({ json: {} })
    )
    await page.route('**/*.algolia.net/**', (route) =>
      route.fulfill({ json: MOCK_ALGOLIA_RESPONSE })
    )
    await page.route('**/*.algolianet.com/**', (route) =>
      route.fulfill({ json: MOCK_ALGOLIA_RESPONSE })
    )

    await page.route('**/api.comfy.org/nodes/search**', (route) =>
      route.fulfill({ json: registryListResponse })
    )
    await page.route(
      (url) => url.hostname === 'api.comfy.org' && url.pathname === '/nodes',
      (route) => route.fulfill({ json: registryListResponse })
    )
    await page.route(`**/api.comfy.org/nodes/${FLAGGED_PACK_ID}`, (route) =>
      route.fulfill({ json: FLAGGED_PACK })
    )
    await page.route(`**/api.comfy.org/nodes/${BANNED_PACK_ID}`, (route) =>
      route.fulfill({ json: BANNED_PACK })
    )
    await page.route(`**/api.comfy.org/nodes/${VERIFIED_PACK_ID}`, (route) =>
      route.fulfill({ json: VERIFIED_PACK })
    )
    await page.route('**/api.comfy.org/nodes/*/versions/*', (route) => {
      const [, , nodeId, , version] = new URL(
        route.request().url()
      ).pathname.split('/')
      const nodeVersion = INSTALLED_VERSIONS.find(
        (candidate) =>
          candidate.node_id === nodeId && candidate.version === version
      )
      return nodeVersion
        ? route.fulfill({ json: nodeVersion })
        : route.fulfill({ status: 404, json: { message: 'Not found' } })
    })
    await page.route('**/bulk/nodes/versions**', (route) =>
      route.fulfill({
        json: {
          node_versions: INSTALLED_VERSIONS.map((nodeVersion) => ({
            status: 'success',
            identifier: {
              node_id: nodeVersion.node_id ?? '',
              version: nodeVersion.version ?? ''
            },
            node_version: nodeVersion
          }))
        } satisfies RegistryComponents['schemas']['BulkNodeVersionsResponse']
      })
    )
    await page.route(
      '**/api.comfy.org/nodes/*/versions/*/comfy-nodes**',
      (route) => route.fulfill({ json: emptyComfyNodes })
    )

    await new FeatureFlagHelper(page).seedServerFlags({
      extension: {
        manager: { supports_v4: true, supports_csrf_post: true }
      }
    })
  })

  test('an installed Flagged version reads Active and raises no conflict', async ({
    comfyPage
  }) => {
    const manager = new ManagerDialog(comfyPage)
    const conflictWarning =
      'This package may have compatibility issues with your current environment'
    await manager.open()

    await test.step('Check the Banned badge and warning', async () => {
      const bannedPanel = await manager.showPackInfo('Banned Pack')
      const badge = bannedPanel.getByRole('alert')
      await expect(badge).toHaveText(/Banned/)
      await expect(badge).not.toHaveText(/Conflicting/)
      await expect(
        bannedPanel.getByRole('button', { name: conflictWarning })
      ).toBeVisible()
    })

    const panel = await manager.showPackInfo('Flagged Pack')

    await expect(panel.getByRole('alert')).toHaveText('Active')
    await expect(
      panel.getByRole('button', { name: conflictWarning })
    ).toHaveCount(0)
    await expect(
      panel.getByRole('switch', { name: 'Enable or disable pack' })
    ).toBeEnabled()
    await expect(
      panel.getByRole('img', { name: enMessages.manager.status.verified })
    ).toHaveCount(0)
  })

  test(
    'marks the installed Active version verified while the latest is Flagged',
    { tag: '@screenshot' },
    async ({ comfyPage }) => {
      const manager = new ManagerDialog(comfyPage)

      await test.step('Inspect the installed Active release', async () => {
        await manager.open()
        await manager.showPackInfo('Verified Pack')
      })

      await test.step('Read why this release is Verified', async () => {
        const verified = manager.infoPanel.getByRole('img', {
          name: enMessages.manager.status.verified
        })
        await verified.hover()
        const tooltips = new Tooltip(comfyPage.page)
        const tooltip = tooltips.named(
          enMessages.manager.status.verifiedTooltip
        )
        await expect(tooltip).toBeVisible()
        await expectRegionScreenshot(
          comfyPage.page,
          [
            manager.infoPanel.getByRole('alert'),
            verified,
            tooltips.surface(tooltip)
          ],
          'manager-verified-status-tooltip.png',
          { padding: 0 }
        )
      })
    }
  )
})
