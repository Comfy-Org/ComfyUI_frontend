import type { Locator } from '@playwright/test'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import type { AlgoliaNodePack } from '@/types/algoliaTypes'
import type { components as ManagerComponents } from '@comfyorg/api-client/generatedManagerTypes'
import type { components as RegistryComponents } from '@comfyorg/registry-types'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { Tooltip } from '@e2e/fixtures/components/Tooltip'
import { mockSystemStats } from '@e2e/fixtures/data/systemStats'
import { FeatureFlagHelper } from '@e2e/fixtures/helpers/FeatureFlagHelper'

type RegistryNodePack = RegistryComponents['schemas']['Node']
type RegistryNodeVersion = RegistryComponents['schemas']['NodeVersion']

const FLAGGED_PACK_ID = 'flagged-pack'
const BANNED_PACK_ID = 'banned-pack'
const VERIFIED_PACK_ID = 'verified-pack'
const VERIFIED = enMessages.manager.status.verified
const VERIFIED_TOOLTIP = enMessages.manager.status.verifiedTooltip
const CONFLICT_WARNING =
  'This package may have compatibility issues with your current environment'

const FLAGGED_PACK: RegistryNodePack = {
  id: FLAGGED_PACK_ID,
  name: 'Flagged Pack',
  description: 'A pack whose newest version tripped a scanner rule',
  downloads: 1200,
  status: 'NodeStatusActive',
  publisher: { id: 'flagged-publisher', name: 'Flagged Publisher' },
  latest_version: { version: '1.1.0', status: 'NodeVersionStatusFlagged' },
  repository: 'https://github.com/test/flagged-pack'
}

const BANNED_PACK: RegistryNodePack = {
  id: BANNED_PACK_ID,
  name: 'Banned Pack',
  description: 'A pack a reviewer rejected',
  downloads: 40,
  status: 'NodeStatusBanned',
  publisher: { id: 'banned-publisher', name: 'Banned Publisher' },
  latest_version: { version: '0.9.0', status: 'NodeVersionStatusBanned' },
  repository: 'https://github.com/test/banned-pack'
}

const VERIFIED_PACK: RegistryNodePack = {
  id: VERIFIED_PACK_ID,
  name: 'Verified Pack',
  description: 'A pack installed at a release that passed review',
  downloads: 300,
  status: 'NodeStatusActive',
  publisher: { id: 'verified-publisher', name: 'Verified Publisher' },
  latest_version: { version: '2.0.0', status: 'NodeVersionStatusFlagged' },
  repository: 'https://github.com/test/verified-pack'
}

const VERIFIED_PACK_INSTALLED_VERSION: RegistryNodeVersion = {
  node_id: VERIFIED_PACK_ID,
  version: '1.0.0',
  status: 'NodeVersionStatusActive'
}

const INSTALLED_VERSIONS: RegistryNodeVersion[] = [
  VERIFIED_PACK_INSTALLED_VERSION,
  {
    node_id: FLAGGED_PACK_ID,
    version: '1.1.0',
    status: 'NodeVersionStatusFlagged'
  },
  {
    node_id: BANNED_PACK_ID,
    version: '0.9.0',
    status: 'NodeVersionStatusBanned'
  }
]

const MOCK_INSTALLED_PACKS: ManagerComponents['schemas']['InstalledPacksResponse'] =
  {
    [FLAGGED_PACK_ID]: { ver: '1.1.0', cnr_id: FLAGGED_PACK_ID, enabled: true },
    [BANNED_PACK_ID]: { ver: '0.9.0', cnr_id: BANNED_PACK_ID, enabled: true },
    [VERIFIED_PACK_ID]: {
      ver: '1.0.0',
      cnr_id: VERIFIED_PACK_ID,
      enabled: true
    }
  }

function algoliaHit(pack: RegistryNodePack): Partial<AlgoliaNodePack> {
  return {
    objectID: pack.id,
    id: pack.id,
    name: pack.name,
    description: pack.description,
    publisher_id: pack.publisher?.id,
    total_install: pack.downloads,
    latest_version: pack.latest_version?.version,
    latest_version_status: pack.latest_version?.status,
    status: pack.status,
    comfy_nodes: []
  }
}

const MOCK_ALGOLIA_RESPONSE = {
  results: [
    {
      hits: [
        algoliaHit(FLAGGED_PACK),
        algoliaHit(BANNED_PACK),
        algoliaHit(VERIFIED_PACK)
      ],
      nbHits: 3,
      page: 0,
      nbPages: 1,
      hitsPerPage: 20
    }
  ]
}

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

    const registryListResponse = {
      total: 3,
      nodes: [FLAGGED_PACK, BANNED_PACK, VERIFIED_PACK],
      page: 1,
      limit: 64,
      totalPages: 1
    }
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
      (route) =>
        route.fulfill({ json: { comfy_nodes: [], totalNumberOfPages: 0 } })
    )

    await new FeatureFlagHelper(page).seedServerFlags({
      extension: {
        manager: { supports_v4: true, supports_csrf_post: true }
      }
    })
  })

  async function openManager(comfyPage: ComfyPage) {
    await comfyPage.command.executeCommand('Comfy.OpenManagerDialog')
    const dialog = comfyPage.page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    return dialog
  }

  async function showPackInfo(dialog: Locator, packName: string) {
    await dialog.getByText(packName, { exact: true }).first().click()
    const panel = dialog.getByRole('complementary')
    await expect(panel.getByText(packName, { exact: true })).toBeVisible()
    return panel
  }

  test('a banned pack says "Banned", not "Conflicting"', async ({
    comfyPage
  }) => {
    const dialog = await openManager(comfyPage)
    const panel = await showPackInfo(dialog, 'Banned Pack')

    const statusBadge = panel.getByRole('alert')
    await expect(statusBadge).toHaveText(/Banned/)
    await expect(statusBadge).not.toHaveText(/Conflicting/)
    await expect(statusBadge).toHaveClass(/bg-destructive\/10/)
  })

  test('an installed Flagged version reads Active and raises no conflict', async ({
    comfyPage
  }) => {
    const dialog = await openManager(comfyPage)
    const bannedPanel = await showPackInfo(dialog, 'Banned Pack')
    await expect(
      bannedPanel.getByRole('button', { name: CONFLICT_WARNING })
    ).toBeVisible()

    const panel = await showPackInfo(dialog, 'Flagged Pack')

    await expect(panel.getByRole('alert')).toHaveText('Active')
    await expect(
      panel.getByRole('button', { name: CONFLICT_WARNING })
    ).toHaveCount(0)
    await expect(
      panel.getByRole('switch', { name: 'Enable or disable pack' })
    ).toBeEnabled()
    await expect(panel.getByRole('img', { name: VERIFIED })).toHaveCount(0)
  })

  test('marks the installed Active version verified while the latest is Flagged', async ({
    comfyPage
  }) => {
    const dialog = await openManager(comfyPage)
    const panel = await showPackInfo(dialog, 'Verified Pack')

    await panel.getByRole('img', { name: VERIFIED }).hover()

    await expect(
      new Tooltip(comfyPage.page).named(VERIFIED_TOOLTIP)
    ).toBeVisible()
  })
})
