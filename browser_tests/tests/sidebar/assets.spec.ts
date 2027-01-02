import assert from 'node:assert/strict'

import type {
  JobDetail,
  RawJobListItem,
} from '@comfyorg/api-client/jobs/jobTypes'
import type { Asset } from '@comfyorg/ingest-types'
import { assetApiFixture } from '@e2e/fixtures/assetApiFixture'
import { assetsStartupFixture } from '@e2e/fixtures/assetsStartupFixture'
import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import {
  withOutputAssets,
  withPagination,
} from '@e2e/fixtures/helpers/AssetHelper'
import {
  AssetsHelper,
  createMockJob,
  createMockJobs,
} from '@e2e/fixtures/helpers/AssetsHelper'
import { transparentPng } from '@e2e/fixtures/utils/viewFileMocks'
import { expect, mergeTests } from '@playwright/test'
import type { Page } from '@playwright/test'

const test = mergeTests(comfyPageFixture, assetApiFixture, assetsStartupFixture)

// Legacy coverage backed by AssetsHelper's shadow backend. New assets-sidebar
// browser coverage should use typed route mocks in assetsSidebarTab.spec.ts.

const JOB_IDS = {
  alpha: '00000000-0000-4000-a000-00000000000a',
  beta: '00000000-0000-4000-a000-00000000000b',
  gamma: '00000000-0000-4000-a000-00000000000c',
} as const

const SAMPLE_JOBS: RawJobListItem[] = [
  createMockJob({
    id: 'job-alpha',
    create_time: 1000,
    execution_start_time: 1000,
    execution_end_time: 1010,
    preview_output: {
      filename: 'landscape.png',
      subfolder: '',
      type: 'output',
      nodeId: '1',
      mediaType: 'images',
    },
    outputs_count: 1,
  }),
  createMockJob({
    id: 'job-beta',
    create_time: 2000,
    execution_start_time: 2000,
    execution_end_time: 2003,
    preview_output: {
      filename: 'portrait.png',
      subfolder: '',
      type: 'output',
      nodeId: '2',
      mediaType: 'images',
    },
    outputs_count: 1,
  }),
  createMockJob({
    id: 'job-gamma',
    create_time: 3000,
    execution_start_time: 3000,
    execution_end_time: 3020,
    preview_output: {
      filename: 'abstract_art.png',
      subfolder: '',
      type: 'output',
      nodeId: '3',
      mediaType: 'images',
    },
    outputs_count: 2,
  }),
]

const SAMPLE_IMPORTED_FILES = [
  'reference_photo.png',
  'background.jpg',
  'audio_clip.wav',
]

function makeCloudAsset(
  id: string,
  name: string,
  jobId: string,
  createTime: number,
): Asset {
  const createdAt = new Date(createTime).toISOString()
  return {
    id,
    name,
    job_id: jobId,
    mime_type: 'image/png',
    tags: ['output'],
    can_modify: true,
    preview_url: `/api/view?filename=${name}&type=output`,
    created_at: createdAt,
    updated_at: createdAt,
  }
}

// Cloud assets matching SAMPLE_JOBS. job-gamma has 2 outputs so
// unflattenOutputAssets gives it outputCount=2 and a "See more" button.
// The second asset per job has an earlier created_at so the primary
// filename is picked as the representative by findLast.
const CLOUD_ASSETS: Asset[] = [
  makeCloudAsset('asset-alpha', 'landscape.png', JOB_IDS.alpha, 1000),
  makeCloudAsset('asset-beta', 'portrait.png', JOB_IDS.beta, 2000),
  makeCloudAsset(
    'asset-gamma-extra',
    'abstract_art_alt.png',
    JOB_IDS.gamma,
    2999,
  ),
  makeCloudAsset('asset-gamma', 'abstract_art.png', JOB_IDS.gamma, 3000),
]

const JOB_GAMMA_DETAIL: JobDetail = {
  ...SAMPLE_JOBS[2],
  id: JOB_IDS.gamma,
  outputs: {
    '3': {
      images: [
        {
          filename: 'abstract_art.png',
          subfolder: '',
          type: 'output',
        },
        {
          filename: 'abstract_art_alt.png',
          subfolder: '',
          type: 'output',
        },
      ],
    },
  },
  workflow: {
    extra_data: {
      extra_pnginfo: {
        workflow: {
          version: 0.4,
          last_node_id: 0,
          last_link_id: 0,
          nodes: [],
          links: [],
        },
      },
    },
  },
}

// ==========================================================================
// 1. Empty states
// ==========================================================================

test.describe('Assets sidebar - empty states', () => {
  test.use({
    assetMocks: { setup: async (assets) => assets.mockEmptyState() },
  })

  test('Shows empty-state copy for generated tab', async ({ comfyPage }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open({ waitForAssets: false })

    await expect(tab.emptyStateTitle('No generated files found')).toBeVisible()
    await expect(tab.emptyStateMessage).toBeVisible()
  })

  test('Shows empty-state copy for imported tab', async ({ comfyPage }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open({ waitForAssets: false })
    await tab.switchToImported()

    await expect(tab.emptyStateTitle('No imported files found')).toBeVisible()
    await expect(tab.emptyStateMessage).toBeVisible()
  })

  test('No asset cards are rendered when empty', async ({ comfyPage }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open({ waitForAssets: false })

    await expect(tab.assetCards).toHaveCount(0)
  })
})

// ==========================================================================
// 2. Tab navigation
// ==========================================================================

test.describe('Assets sidebar - tab navigation', () => {
  test.use({
    assetMocks: {
      setup: async (assets) => {
        await assets.mockOutputHistory(SAMPLE_JOBS)
        await assets.mockInputFiles(SAMPLE_IMPORTED_FILES)
      },
    },
  })

  test('Generated tab is active by default', async ({ comfyPage }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await expect(tab.generatedTab).toHaveAttribute('aria-selected', 'true')
    await expect(tab.importedTab).toHaveAttribute('aria-selected', 'false')
  })

  test('Can switch between Generated and Imported tabs', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await tab.switchToImported()
    await expect(tab.importedTab).toHaveAttribute('aria-selected', 'true')
    await expect(tab.generatedTab).toHaveAttribute('aria-selected', 'false')

    await tab.switchToGenerated()
    await expect(tab.generatedTab).toHaveAttribute('aria-selected', 'true')
  })

  test('Search is cleared when switching tabs', async ({ comfyPage }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await tab.searchInput.fill('landscape')
    await expect(tab.searchInput).toHaveValue('landscape')

    await tab.switchToImported()
    await expect(tab.searchInput).toHaveValue('')
  })
})

// ==========================================================================
// 3. Asset display - grid view
// ==========================================================================

test.describe('Assets sidebar - grid view display', () => {
  test.use({
    assetMocks: {
      setup: async (assets) => {
        await assets.mockOutputHistory(SAMPLE_JOBS)
        await assets.mockInputFiles(SAMPLE_IMPORTED_FILES)
      },
    },
  })

  test('Displays generated assets as cards in grid view', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await expect.poll(() => tab.assetCards.count()).toBeGreaterThanOrEqual(1)
  })

  test('Displays imported files when switching to Imported tab', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()
    await tab.switchToImported()

    await expect(tab.assetCards.first()).toBeVisible()

    await expect.poll(() => tab.assetCards.count()).toBeGreaterThanOrEqual(1)
  })

  test('Displays svg outputs', async ({ comfyPage }) => {
    await comfyPage.assets.mockOutputHistory([
      createMockJob({
        id: 'job-alpha',
        create_time: 1000,
        execution_start_time: 1000,
        execution_end_time: 1010,
        preview_output: {
          filename: 'logo.svg',
          subfolder: '',
          type: 'output',
          nodeId: '1',
          mediaType: 'images',
        },
        outputs_count: 1,
      }),
    ])

    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await expect(
      tab.assetCards.getByRole('img', { name: 'Image failed to load' }),
    ).toBeVisible()
  })
})

// ==========================================================================
// 4. View mode
// ==========================================================================

test.describe('Assets sidebar - view mode', () => {
  test.use({
    assetMocks: {
      setup: async (assets) => {
        await assets.mockOutputHistory(SAMPLE_JOBS)
        await assets.mockInputFiles(SAMPLE_IMPORTED_FILES)
      },
    },
  })

  test.afterEach(async ({ comfyPage }) => {
    await comfyPage.assets.clearMocks()
  })

  test('Can switch to list view via settings menu', async ({ comfyPage }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await tab.openSettingsMenu()
    await tab.listViewOption.click()

    await expect(tab.listViewItems.first()).toBeVisible()
  })

  test('Can switch from list to large grid', async ({ comfyPage }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await tab.openSettingsMenu()
    await tab.listViewOption.click()
    await expect(tab.listViewItems.first()).toBeVisible()

    await tab.gridLargeOption.click()
    await tab.waitForAssets()

    await expect(tab.assetCards.first()).toBeVisible()
  })

  test('Small grid remains active across asset views', async ({
    comfyPage,
  }) => {
    await comfyPage.assets.mockJobDetail('job-gamma', JOB_GAMMA_DETAIL)

    const tab = comfyPage.menu.assetsTab
    await tab.open()

    const largeCardWidth = await tab.getFirstGridItemWidth()

    await tab.openSettingsMenu()
    await tab.gridSmallOption.click()

    await expect
      .poll(() => tab.getFirstGridItemWidth())
      .toBeLessThan(largeCardWidth)
    await expect
      .poll(() =>
        comfyPage.page.evaluate(() =>
          localStorage.getItem('Comfy.Assets.Sidebar.ViewMode'),
        ),
      )
      .toBe('grid-small')

    const generatedAssetIds = await tab.assetCards.evaluateAll((cards) =>
      cards.map((card) => card.getAttribute('data-asset-id')),
    )
    expect(
      generatedAssetIds.every(
        (id) => typeof id === 'string' && id.trim().length > 0,
      ),
    ).toBe(true)
    expect(new Set(generatedAssetIds).size).toBe(generatedAssetIds.length)

    await tab.close()
    await expect(tab.generatedTab).toBeHidden()
    await tab.open()

    await expect
      .poll(() => tab.getFirstGridItemWidth())
      .toBeLessThan(largeCardWidth)
    await expect
      .poll(() =>
        tab.assetCards.evaluateAll((cards) =>
          cards.map((card) => card.getAttribute('data-asset-id')),
        ),
      )
      .toEqual(generatedAssetIds)

    await tab.switchToImported()

    await expect(tab.assetCards.first()).toBeVisible()
    await expect
      .poll(() => tab.getFirstGridItemWidth())
      .toBeLessThan(largeCardWidth)

    await tab.switchToGenerated()
    await tab.assetCards
      .first()
      .getByRole('button', { name: 'See more outputs' })
      .click()

    await expect(tab.backToAssetsButton).toBeVisible()
    await expect.poll(() => tab.assetCards.count()).toBe(2)
    await expect
      .poll(() => tab.getFirstGridItemWidth())
      .toBeLessThan(largeCardWidth)
  })
})

// ==========================================================================
// 5. Search functionality
// ==========================================================================

test.describe('Assets sidebar - search', () => {
  test.use({
    assetMocks: {
      setup: async (assets) => {
        await assets.mockOutputHistory(SAMPLE_JOBS)
        await assets.mockInputFiles([])
      },
    },
  })

  test('Search input is visible', async ({ comfyPage }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await expect(tab.searchInput).toBeVisible()
  })

  test('Filtering assets by search query reduces displayed count', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    const initialCount = await tab.assetCards.count()

    await tab.searchInput.fill('landscape')

    await expect.poll(() => tab.assetCards.count()).toBeLessThan(initialCount)
  })

  test('Clearing search restores all assets', async ({ comfyPage }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    const initialCount = await tab.assetCards.count()

    await tab.searchInput.fill('landscape')
    await expect.poll(() => tab.assetCards.count()).toBeLessThan(initialCount)

    await tab.searchInput.fill('')
    await expect(tab.assetCards).toHaveCount(initialCount)
  })

  test('Search with no matches shows empty state', async ({ comfyPage }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await tab.searchInput.fill('nonexistent_file_xyz')
    await expect(tab.assetCards).toHaveCount(0)
  })
})

// ==========================================================================
// 6. Asset selection
// ==========================================================================

test.describe('Assets sidebar - selection', () => {
  test.use({
    assetMocks: {
      setup: async (assets) => {
        await assets.mockOutputHistory(SAMPLE_JOBS)
        await assets.mockInputFiles([])
      },
    },
  })

  test('Clicking an asset card selects it', async ({ comfyPage }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await tab.assetCards.first().click()

    await expect(tab.selectedCards).toHaveCount(1)
  })

  test('Ctrl+click adds to selection', async ({ comfyPage }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    const cards = tab.assetCards
    await expect.poll(() => cards.count()).toBeGreaterThanOrEqual(2)

    await cards.first().click()
    await expect(tab.selectedCards).toHaveCount(1)

    await cards.nth(1).click({ modifiers: ['ControlOrMeta'] })
    await expect(tab.selectedCards).toHaveCount(2)
  })

  test('Selection shows footer with count and actions', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await tab.assetCards.first().click()

    await expect(tab.selectionCountButton).toBeVisible()
  })

  test('Deselect all clears selection', async ({ comfyPage }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await tab.assetCards.first().click()
    await expect(tab.selectedCards).toHaveCount(1)

    await expect(tab.deselectAllButton).toBeVisible()
    await tab.deselectAllButton.click()
    await expect(tab.selectedCards).toHaveCount(0)
  })

  test('Selection is cleared when switching tabs', async ({ comfyPage }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await tab.assetCards.first().click()
    await expect(tab.selectedCards).toHaveCount(1)

    await tab.switchToImported()

    await tab.switchToGenerated()
    await tab.waitForAssets()
    await expect(tab.selectedCards).toHaveCount(0)
  })
})

// ==========================================================================
// 7. Context menu
// ==========================================================================

test.describe('Assets sidebar - context menu', () => {
  test.use({
    assetMocks: {
      setup: async (assets) => {
        await assets.mockOutputHistory(SAMPLE_JOBS)
        await assets.mockInputFiles([])
      },
    },
  })

  test.afterEach(async ({ comfyPage }) => {
    await comfyPage.assets.clearMocks()
  })

  test('Right-clicking an asset shows context menu', async ({ comfyPage }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await tab.assetCards.first().click({ button: 'right' })

    const contextMenu = comfyPage.page.getByRole('menu')
    await expect(contextMenu).toBeVisible()
  })

  test('Context menu contains Download action for output asset', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await tab.assetCards.first().click({ button: 'right' })
    await comfyPage.page
      .getByRole('menu')
      .waitFor({ state: 'visible', timeout: 3000 })

    await expect(tab.contextMenuItem('Download')).toBeVisible()
  })

  test('Context menu contains Inspect action for image assets', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await tab.assetCards.first().click({ button: 'right' })
    await comfyPage.page
      .getByRole('menu')
      .waitFor({ state: 'visible', timeout: 3000 })

    await expect(tab.contextMenuItem('Inspect asset')).toBeVisible()
  })

  test('Context menu contains Delete action for output assets', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await tab.assetCards.first().click({ button: 'right' })
    await comfyPage.page
      .getByRole('menu')
      .waitFor({ state: 'visible', timeout: 3000 })

    await expect(tab.contextMenuItem('Delete')).toBeVisible()
  })

  test('Context menu contains Copy job ID for output assets', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await tab.assetCards.first().click({ button: 'right' })
    await comfyPage.page
      .getByRole('menu')
      .waitFor({ state: 'visible', timeout: 3000 })

    await expect(tab.contextMenuItem('Copy job ID')).toBeVisible()
  })

  test('Context menu contains workflow actions for output assets', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await tab.assetCards.first().click({ button: 'right' })

    const contextMenu = comfyPage.page.getByRole('menu')
    await expect(contextMenu).toBeVisible()

    await expect(
      tab.contextMenuItem('Open as workflow in new tab'),
    ).toBeVisible()
    await expect(tab.contextMenuItem('Export workflow')).toBeVisible()
  })

  test('Cancelling export-workflow filename prompt does not show an error toast', async ({
    comfyPage,
  }) => {
    await comfyPage.assets.mockJobDetail('job-gamma', JOB_GAMMA_DETAIL)

    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await tab.assetCards.first().click({ button: 'right' })
    await tab.contextMenuItem('Export workflow').click()

    const promptDialog = comfyPage.page.getByRole('dialog', {
      name: 'Export Workflow',
    })
    await expect(promptDialog).toBeVisible()

    await comfyPage.page.keyboard.press('Escape')
    await expect(promptDialog).toBeHidden()

    await expect(comfyPage.toast.toastErrors).toBeHidden({ timeout: 1500 })
  })

  test('Confirming export-workflow prompt downloads the file and shows a success toast', async ({
    comfyPage,
  }) => {
    await comfyPage.assets.mockJobDetail('job-gamma', JOB_GAMMA_DETAIL)

    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await tab.assetCards.first().click({ button: 'right' })
    await tab.contextMenuItem('Export workflow').click()

    const promptDialog = comfyPage.page.getByRole('dialog', {
      name: 'Export Workflow',
    })
    await expect(promptDialog).toBeVisible()

    const downloadPromise = comfyPage.page.waitForEvent('download')
    await promptDialog.getByRole('button', { name: 'Confirm' }).click()

    const download = await downloadPromise
    expect(download.suggestedFilename()).toBe('abstract_art.json')

    await expect(comfyPage.toast.toastSuccesses).toBeVisible()
  })

  test('Export-workflow shows a warning toast when the asset has no workflow', async ({
    comfyPage,
  }) => {
    const { workflow: _, ...detailWithoutWorkflow } = JOB_GAMMA_DETAIL
    await comfyPage.assets.mockJobDetail('job-gamma', detailWithoutWorkflow)

    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await tab.assetCards.first().click({ button: 'right' })
    await tab.contextMenuItem('Export workflow').click()

    await expect(comfyPage.toast.toastWarnings).toBeVisible()
    await expect(comfyPage.toast.toastSuccesses).toBeHidden({ timeout: 1500 })
  })

  test('Bulk context menu shows when multiple assets selected', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    const cards = tab.assetCards
    await expect.poll(() => cards.count()).toBeGreaterThanOrEqual(2)

    await comfyPage.toast.closeToasts()

    // useKeyModifier('Control') needs keyboard events, not click modifiers.
    await cards.first().click()
    await comfyPage.page.keyboard.down('Control')
    await cards.nth(1).click()
    await comfyPage.page.keyboard.up('Control')

    await expect(tab.selectedCards).toHaveCount(2)
    await expect(tab.selectionFooter).toBeVisible()

    // dispatchEvent avoids the selection footer intercepting a right click.
    const contextMenu = comfyPage.page.getByRole('menu')
    await cards.first().dispatchEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      button: 2,
    })
    await expect(contextMenu).toBeVisible()

    await expect(tab.contextMenuItem('Download all')).toBeVisible()
  })
})

// ==========================================================================
// 8. Bulk actions (footer)
// ==========================================================================

test.describe('Assets sidebar - bulk actions', () => {
  test.use({
    assetMocks: {
      setup: async (assets) => {
        await assets.mockOutputHistory(SAMPLE_JOBS)
        await assets.mockInputFiles([])
      },
    },
  })

  test('Footer shows download button when assets selected', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await tab.assetCards.first().click()

    await expect(tab.downloadSelectedButton).toBeVisible()
  })

  test('Footer shows delete button when output assets selected', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await tab.assetCards.first().click()

    await expect(tab.deleteSelectedButton).toBeVisible()
  })

  test('Selection count displays correct number', async ({ comfyPage }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    const cards = tab.assetCards
    await expect.poll(() => cards.count()).toBeGreaterThanOrEqual(3)

    await cards.nth(1).click()
    await comfyPage.page.keyboard.down('Control')
    await cards.nth(2).click()
    await comfyPage.page.keyboard.up('Control')

    await expect(tab.selectionCountButton).toBeVisible()
    await expect(tab.selectionCountButton).toHaveText(/\b2 selected\b/)
  })

  test('Selection count sums the outputs of a stacked asset', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await tab.assetCards.first().click()

    await expect(tab.selectionCountButton).toBeVisible()
    await expect(tab.selectionCountButton).toHaveText(/\b2 selected\b/)
  })

  test('Selection bar stays capped, not stretched, on a wide panel', async ({
    comfyPage,
    comfyMouse,
  }) => {
    await comfyPage.page.setViewportSize({ width: 1600, height: 900 })
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await tab.resize(comfyMouse, 600)

    await tab.assetCards.first().click()
    await expect(tab.selectionFooter).toBeVisible()

    const sidebar = comfyPage.page.locator('.side-bar-panel').first()
    await expect
      .poll(async () => (await sidebar.boundingBox())?.width ?? 0)
      .toBeGreaterThan(520)
    await expect
      .poll(async () => {
        const bar = await tab.selectionFooter.boundingBox()
        const side = await sidebar.boundingBox()
        return bar && side ? side.width - bar.width : 0
      })
      .toBeGreaterThan(100)
  })
})

test.describe('Assets sidebar - cloud exports', { tag: '@cloud' }, () => {
  test.beforeEach(async ({ page }) => {
    await new AssetsHelper(page).mockCloudAssets({
      assets: CLOUD_ASSETS,
      total: CLOUD_ASSETS.length,
      has_more: false,
    })
  })

  test('Single job selection uses preserve naming strategy', async ({
    comfyPage,
  }) => {
    const exportRequests = await comfyPage.assets.captureAssetExportRequests()

    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await tab.assetCards.first().click()
    await expect(tab.downloadSelectedButton).toBeVisible()

    await tab.downloadSelectedButton.click()

    await expect.poll(() => exportRequests).toHaveLength(1)

    const payload = exportRequests[0]
    expect(payload.job_ids).toEqual([JOB_IDS.gamma])
    expect(payload.job_asset_name_filters).toBeUndefined()
    expect(payload.naming_strategy).toBe('preserve')
  })

  test('Multiple selected assets from one job use preserve naming strategy', async ({
    comfyPage,
  }) => {
    const exportRequests = await comfyPage.assets.captureAssetExportRequests()
    await comfyPage.assets.mockJobDetail(JOB_IDS.gamma, JOB_GAMMA_DETAIL)

    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await tab.assetCards
      .first()
      .getByRole('button', { name: 'See more outputs' })
      .click()
    await expect(tab.backToAssetsButton).toBeVisible()
    await expect.poll(() => tab.assetCards.count()).toBe(2)

    await tab.assetCards.first().click()
    await comfyPage.page.keyboard.down('Control')
    await tab.assetCards.nth(1).click()
    await comfyPage.page.keyboard.up('Control')

    await expect(tab.selectedCards).toHaveCount(2)
    await tab.downloadSelectedButton.click()

    await expect.poll(() => exportRequests).toHaveLength(1)

    const payload = exportRequests[0]
    expect(payload.job_ids).toEqual([JOB_IDS.gamma])
    const assetNames = payload.job_asset_name_filters?.[JOB_IDS.gamma] ?? []
    expect(assetNames).toHaveLength(2)
    expect(assetNames).toEqual(
      expect.arrayContaining(['abstract_art.png', 'abstract_art_alt.png']),
    )
    expect(payload.naming_strategy).toBe('preserve')
  })

  test('Multiple selected jobs use job-time naming strategy', async ({
    comfyPage,
  }) => {
    const exportRequests = await comfyPage.assets.captureAssetExportRequests()

    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await tab.assetCards.nth(1).click()
    await comfyPage.page.keyboard.down('Control')
    await tab.assetCards.nth(2).click()
    await comfyPage.page.keyboard.up('Control')

    await expect(tab.selectedCards).toHaveCount(2)
    await tab.downloadSelectedButton.click()

    await expect.poll(() => exportRequests).toHaveLength(1)

    const payload = exportRequests[0]
    expect(payload.job_ids).toHaveLength(2)
    expect(payload.job_ids).toEqual(
      expect.arrayContaining([JOB_IDS.alpha, JOB_IDS.beta]),
    )
    expect(payload.job_asset_name_filters).toBeUndefined()
    expect(payload.naming_strategy).toBe('group_by_job_time')
  })

  test('A finished export saves its ZIP without opening a new page', async ({
    comfyPage,
  }) => {
    const exportName = 'assets-export.zip'
    const context = comfyPage.page.context()
    const openedPages: Page[] = []
    context.on('page', (page) => openedPages.push(page))
    const exportRequests = await comfyPage.assets.captureAssetExportRequests()
    await comfyPage.assets.mockCrossOriginExportDownload(exportName)

    const tab = comfyPage.menu.assetsTab
    await tab.open()
    await tab.assetCards.first().click()
    await tab.downloadSelectedButton.click()
    await expect.poll(() => exportRequests).toHaveLength(1)

    const downloadPromise = context.waitForEvent('download')
    await comfyPage.assets.dispatchExport({
      task_id: 'asset-export-task',
      export_name: exportName,
      assets_total: 2,
      assets_attempted: 2,
      assets_failed: 0,
      bytes_total: 3,
      bytes_processed: 3,
      progress: 1,
      status: 'completed',
    })

    const download = await downloadPromise
    expect(download.suggestedFilename()).toBe(exportName)

    const pageOpenedAfterDownload = await context.newPage()
    const pagesOpenedByExport = openedPages.filter(
      (page) => page !== pageOpenedAfterDownload,
    )
    expect(pagesOpenedByExport, 'pages opened by the export').toHaveLength(0)
  })
})

// ==========================================================================
// 9. Pagination
// ==========================================================================

test.describe('Pathless JPEG XL Media Assets', () => {
  const fileId = '00000000-0000-4000-a000-000000000010'
  const thumbId = '00000000-0000-4000-a000-000000000011'
  const name = 'Friendly.JXL'
  const thumbnailUrl = `/api/assets/${thumbId}/content`
  const fileUrl = `/api/assets/${fileId}/content`

  test.use({
    assetMocks: {},
    modelLibraryOptions: {
      operators: [
        withOutputAssets([
          {
            ...makeCloudAsset(fileId, name, JOB_IDS.alpha, 1000),
            loader_path: null,
            mime_type: 'image/jxl',
            preview_id: thumbId,
            preview_url: thumbnailUrl,
          },
        ]),
      ],
    },
  })

  test('keeps the nominated thumbnail and inspects the original by file ID', async ({
    assetApi: _,
    comfyPage,
    page,
  }) => {
    await comfyPage.featureFlags.setServerFlagsPersistent({
      assets: true,
      asset_management: true,
    })
    await page.route(`**${thumbnailUrl}`, (route) =>
      route.fulfill({ contentType: 'image/png', body: transparentPng }),
    )
    await page.route(`**${fileUrl}?disposition=inline`, (route) =>
      route.fulfill({ contentType: 'image/png', body: transparentPng }),
    )
    const guessed: URL[] = []
    await page.route('**/api/view?**', (route) => {
      const url = new URL(route.request().url())
      if (url.searchParams.get('filename') !== name) return route.fallback()
      guessed.push(url)
      return route.fulfill({ status: 404 })
    })

    const tab = comfyPage.menu.assetsTab
    await tab.open()
    const card = tab.getAssetCardByName('Friendly')
    const thumbnail = card.getByRole('img', { name })
    await expect(thumbnail).toHaveAttribute('src', thumbnailUrl)
    await expect(thumbnail).toHaveJSProperty('naturalWidth', 1)
    await card.dblclick()
    const detail = page.getByTestId('asset-details-image')
    await expect(detail).toHaveAttribute('src', `${fileUrl}?disposition=inline`)
    await expect(detail).toHaveJSProperty('naturalWidth', 1)
    expect(guessed).toEqual([])
  })
})

test.describe('JPEG XL filmstrip fallback', () => {
  const fileId = '00000000-0000-4000-a000-000000000012'
  const thumbId = '00000000-0000-4000-a000-000000000013'
  const thumbnailUrl = `/api/assets/${thumbId}/content`

  test.use({
    assetMocks: {},
    modelLibraryOptions: {
      operators: [
        withOutputAssets([
          {
            ...makeCloudAsset(fileId, 'Fallback.JXL', JOB_IDS.alpha, 1000),
            loader_path: 'nested/Fallback.JXL',
            mime_type: 'image/jxl',
            preview_id: thumbId,
            preview_url: thumbnailUrl,
          },
        ]),
      ],
    },
  })

  test('decodes the nominated thumbnail on grid, list and filmstrip when conversion fails', async ({
    assetApi: _,
    comfyPage,
    page,
  }) => {
    await comfyPage.featureFlags.setServerFlagsPersistent({
      assets: true,
      asset_management: true,
    })
    const requests: string[] = []
    await page.route(`**${thumbnailUrl}`, (route) => {
      requests.push('thumbnail')
      return route.fulfill({ contentType: 'image/png', body: transparentPng })
    })
    await page.route('**/api/view?**', (route) => {
      const url = new URL(route.request().url())
      if (url.searchParams.get('prefer_original') !== 'jxl')
        return route.fallback()
      requests.push('conversion')
      return route.fulfill({ status: 422 })
    })

    const tab = comfyPage.menu.assetsTab
    await tab.open()
    const card = tab.getAssetCardByName('Fallback')
    const gridImage = card.getByRole('img', { name: 'Fallback.JXL' })
    await expect(gridImage).toHaveAttribute('src', thumbnailUrl)
    await expect(gridImage).toHaveJSProperty('naturalWidth', 1)
    expect(requests.slice(0, 2)).toEqual(['conversion', 'thumbnail'])

    requests.length = 0
    await tab.openSettingsMenu()
    await tab.listViewOption.click()
    await tab.closeSettingsMenu()
    const row = tab.listRowByName('Fallback')
    const listImage = row.getByRole('img', { name: 'Fallback.JXL' })
    await expect(listImage).toHaveAttribute('src', thumbnailUrl)
    await expect(listImage).toHaveJSProperty('naturalWidth', 1)
    expect(requests[0]).toBe('conversion')

    await row.dblclick()
    const thumbnail = page.getByTestId('asset-details-thumb-image')
    await expect(thumbnail).toHaveAttribute('src', thumbnailUrl)
    await expect(thumbnail).toHaveJSProperty('naturalWidth', 1)
  })

  const inspectCases = [false, true].flatMap((management) =>
    [false, true].flatMap((lineage) =>
      [false, true].flatMap((conversion) =>
        [false, true].map((original) => ({
          management,
          lineage,
          conversion,
          original,
          viewer: management
            ? '[data-testid=asset-details-viewer]'
            : '[role=dialog][aria-label=Gallery]',
          expected: conversion
            ? ('conversion' as const)
            : original
              ? ('original' as const)
              : ('failed' as const),
          originalRequests: conversion ? 0 : 1,
          flags: {
            assets: true,
            asset_management: management,
            lineage_panel_enabled: lineage,
          },
        })),
      ),
    ),
  )

  for (const scenario of inspectCases) {
    test(`Inspect model management=${scenario.management} lineage=${scenario.lineage} conversion=${scenario.conversion} original=${scenario.original}`, async ({
      assetApi: _,
      comfyPage,
      page,
    }) => {
      await comfyPage.featureFlags.setServerFlagsPersistent(scenario.flags)
      const originalUrl = `/api/assets/${fileId}/content?disposition=inline`
      const conversionUrl =
        '/api/view?filename=Fallback.JXL&type=output&subfolder=nested&preview=webp&prefer_original=jxl'
      const originals: string[] = []
      await page.route(`**${originalUrl}`, (route) => {
        originals.push(route.request().url())
        return route.fulfill({
          status: scenario.original ? 200 : 422,
          contentType: 'image/png',
          body: scenario.original ? transparentPng : Buffer.alloc(0),
        })
      })
      await page.route(`**${thumbnailUrl}`, (route) =>
        route.fulfill({ contentType: 'image/png', body: transparentPng }),
      )
      await page.route('**/api/view?**', (route) => {
        const url = new URL(route.request().url())
        if (url.searchParams.get('prefer_original') !== 'jxl')
          return route.fallback()
        return route.fulfill({
          status: scenario.conversion ? 200 : 422,
          contentType: 'image/png',
          body: scenario.conversion ? transparentPng : Buffer.alloc(0),
        })
      })
      const tab = comfyPage.menu.assetsTab
      await tab.open()
      await tab.getAssetCardByName('Fallback').dblclick()
      const viewer = page.locator(scenario.viewer)
      const expected = {
        conversion: { src: conversionUrl, width: 1 },
        original: { src: originalUrl, width: 1 },
        failed: { src: null, width: 0 },
      }[scenario.expected]
      await expect
        .poll(() =>
          viewer.evaluate((element) => {
            const image = element.querySelector('img')
            return {
              src: image?.getAttribute('src') ?? null,
              width:
                image?.naturalWidth ||
                (element.textContent.includes('Image failed to load') ? 0 : -1),
            }
          }),
        )
        .toEqual(expected)
      expect(originals).toHaveLength(scenario.originalRequests)
    })
  }

  for (const management of [false, true]) {
    const viewerSelector = management
      ? '[data-testid=asset-details-viewer]'
      : '[role=dialog][aria-label=Gallery]'

    test(`falls back to the representative original JXL in Inspect (management=${management})`, async ({
      assetApi: _,
      comfyPage,
      page,
    }) => {
      await comfyPage.featureFlags.setServerFlagsPersistent({
        assets: true,
        asset_management: management,
      })
      const synthetic3x2JxlBase64 =
        '/woIwAEAE4gCALwAtZ8gAAAVKqOMG7yc6/nyQ4fFtI3rDG21bWEJY7O9MEhIOIGNiw43R+7iARmpJAE='
      const nativeWidth = await page.evaluate(async (data) => {
        const image = new Image()
        image.src = `data:image/jxl;base64,${data}`
        return image.decode().then(
          () => image.naturalWidth,
          () => 0,
        )
      }, synthetic3x2JxlBase64)
      const originalUrl = `/api/assets/${fileId}/content?disposition=inline`
      const originals: string[] = []
      await page.route(`**${originalUrl}`, (route) => {
        originals.push(
          new URL(route.request().url()).pathname +
            new URL(route.request().url()).search,
        )
        return route.fulfill({
          contentType: 'image/jxl',
          body: Buffer.from(synthetic3x2JxlBase64, 'base64'),
        })
      })
      await page.route(`**${thumbnailUrl}`, (route) =>
        route.fulfill({ contentType: 'image/png', body: transparentPng }),
      )
      await page.route('**/api/view?**', (route) => {
        const url = new URL(route.request().url())
        if (url.searchParams.get('prefer_original') !== 'jxl')
          return route.fallback()
        return route.fulfill({ status: 422 })
      })

      const tab = comfyPage.menu.assetsTab
      await tab.open()
      await tab.getAssetCardByName('Fallback').dblclick()
      const viewer = page.locator(viewerSelector)
      await expect.poll(() => originals).toEqual([originalUrl])
      await expect
        .poll(() =>
          viewer.evaluate((element) => {
            const image = element.querySelector('img')
            return {
              src: image?.getAttribute('src') ?? null,
              width:
                image?.naturalWidth ||
                (element.textContent.includes('Image failed to load') ? 0 : -1),
            }
          }),
        )
        .toEqual(
          new Map<number, { src: string | null; width: number }>([
            [0, { src: null, width: 0 }],
            [3, { src: originalUrl, width: 3 }],
          ]).get(nativeWidth),
        )
    })
  }
})

test.describe('JPEG XL distinct thumbnail and preview', () => {
  const name = 'Triple.JXL'
  const thumbnail = '/api/view?filename=thumbnail.png&type=temp'
  const preview = '/api/view?filename=Triple.JXL&type=output'
  test.use({
    assetMocks: {
      setup: (assets) =>
        assets.mockOutputHistory([
          createMockJob({
            id: JOB_IDS.alpha,
            preview_output: {
              filename: name,
              subfolder: '',
              nodeId: '1',
              mediaType: 'images',
              type: 'output',
              previewUrl: thumbnail,
              url: preview,
            },
          }),
        ]),
    },
  })

  test('continues to the independent preview after conversion and thumbnail fail', async ({
    comfyPage,
    page,
  }) => {
    await comfyPage.featureFlags.setServerFlagsPersistent({
      assets: false,
      asset_management: true,
    })
    const requests: string[] = []
    await page.route('**/api/view?**', (route) => {
      const url = new URL(route.request().url())
      const filename = url.searchParams.get('filename')
      if (
        filename === name &&
        url.searchParams.get('prefer_original') === 'jxl'
      ) {
        requests.push('conversion')
        return route.fulfill({ status: 422 })
      }
      if (filename === 'thumbnail.png') {
        requests.push('thumbnail')
        return route.fulfill({ status: 404 })
      }
      if (filename === name) {
        requests.push('preview')
        return route.fulfill({ contentType: 'image/png', body: transparentPng })
      }
      return route.fallback()
    })
    const tab = comfyPage.menu.assetsTab
    await tab.open()
    const card = tab.getAssetCardByName('Triple')
    const gridImage = card.getByRole('img', { name })
    await expect(gridImage).toHaveAttribute('src', preview)
    await expect(gridImage).toHaveJSProperty('naturalWidth', 1)
    expect(requests.slice(0, 3)).toEqual(['conversion', 'thumbnail', 'preview'])

    await card.dblclick()
    const filmstrip = page.getByTestId('asset-details-thumb-image')
    await expect(filmstrip).toHaveAttribute('src', preview)
    await expect(filmstrip).toHaveJSProperty('naturalWidth', 1)
  })
})

test.describe('JPEG XL own-file preview routing', () => {
  const actualName = 'original.JXL'
  const fileId = '00000000-0000-4000-a000-000000000014'

  test.use({
    assetMocks: {},
    modelLibraryOptions: {
      operators: [
        withOutputAssets([
          {
            ...makeCloudAsset(fileId, 'Mount.JXL', JOB_IDS.alpha, 1000),
            loader_path: null,
            mime_type: 'image/jxl',
            preview_url:
              '/api/view?filename=original.JXL&type=output&subfolder=nested',
          },
        ]),
      ],
    },
  })

  test('uses the configured API mount for an unprefixed Core view URL', async ({
    assetApi: _,
    comfyPage,
    page,
  }) => {
    await comfyPage.featureFlags.setServerFlagsPersistent({
      assets: true,
      asset_management: true,
    })
    const requests: string[] = []
    await page.route('**/api/view?**', (route) => {
      const url = new URL(route.request().url())
      if (url.searchParams.get('filename') !== actualName)
        return route.fallback()
      requests.push(url.pathname + url.search)
      return route.fulfill({ contentType: 'image/png', body: transparentPng })
    })

    const tab = comfyPage.menu.assetsTab
    await tab.open()
    const card = tab.getAssetCardByName('Mount')
    const thumbnail = card.getByRole('img', { name: 'Mount.JXL' })
    const base = new URL(comfyPage.url).pathname.replace(/\/$/, '')
    const expected = `${base}/api/view?filename=original.JXL&type=output&subfolder=nested&preview=webp&prefer_original=jxl`
    await expect(thumbnail).toHaveAttribute('src', expected)
    await expect(thumbnail).toHaveJSProperty('naturalWidth', 1)
    await card.dblclick()
    const detail = page.getByTestId('asset-details-image')
    await expect(detail).toHaveAttribute('src', expected)
    await expect(detail).toHaveJSProperty('naturalWidth', 1)
    expect(requests).toContain(expected)
  })
})

test.describe('Assets sidebar - pagination', () => {
  test.use({
    assetMocks: {
      setup: async (assets) => assets.mockOutputHistory(createMockJobs(250)),
    },
  })

  test('initial load fetches first batch with offset 0', async ({
    comfyPage,
  }) => {
    const firstRequest = comfyPage.page.waitForRequest((req) => {
      if (!/\/api\/jobs\?/.test(req.url())) return false
      const url = new URL(req.url())
      const status = url.searchParams.get('status') ?? ''
      return status.includes('completed')
    })

    const tab = comfyPage.menu.assetsTab
    await tab.open()

    const req = await firstRequest
    const url = new URL(req.url())
    expect(url.searchParams.get('offset')).toBe('0')
    expect(Number(url.searchParams.get('limit'))).toBeGreaterThan(0)
  })

  test.describe('Assets enabled', () => {
    test.use({
      assetMocks: {},
      modelLibraryOptions: {
        operators: [withOutputAssets(30), withPagination({ limit: 1 })],
      },
      initialLocalStorage: { 'unified-sidebar': '[43, 57]' },
    })

    test('Pages assets to fill view', async ({ assetApi: _, comfyPage }) => {
      await comfyPage.featureFlags.setServerFlagsPersistent({ assets: true })
      const listRequests: URL[] = []
      comfyPage.page.on('request', (req) => {
        if (req.method() !== 'GET') return
        const url = new URL(req.url())
        if (url.pathname.endsWith('/api/assets')) listRequests.push(url)
      })

      const tab = comfyPage.menu.assetsTab
      await tab.open()

      await expect.poll(() => tab.assetCards.count()).toBeGreaterThan(3)
      expect(listRequests.length).toBeGreaterThan(3)
    })
  })
})

// ==========================================================================
// 10. Settings menu visibility
// ==========================================================================

test.describe('Assets sidebar - settings menu', () => {
  test.use({
    assetMocks: {
      setup: async (assets) => {
        await assets.mockOutputHistory(SAMPLE_JOBS)
        await assets.mockInputFiles([])
      },
    },
  })

  test('Settings menu shows view mode options', async ({ comfyPage }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await tab.openSettingsMenu()

    await expect(tab.listViewOption).toBeVisible()
    await expect(tab.gridSmallOption).toBeVisible()
    await expect(tab.gridLargeOption).toBeVisible()
  })
})

// ==========================================================================
// 11. Delete confirmation
// ==========================================================================

test.describe('Assets sidebar - delete confirmation', () => {
  test.beforeEach(async ({ comfyPage }) => {
    await comfyPage.assets.mockOutputHistory(SAMPLE_JOBS)
    await comfyPage.assets.mockDeleteHistory()
    await comfyPage.assets.mockInputFiles([])
  })

  test('Right-click delete shows confirmation dialog', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    await tab.assetCards.first().click({ button: 'right' })
    await tab.contextMenuItem('Delete').click()

    const dialog = comfyPage.confirmDialog.root
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('Delete these items')).toBeVisible()
    await expect(dialog.getByText('abstract_art.png')).toBeVisible()
  })

  test('Confirming delete removes asset and shows success toast', async ({
    comfyPage,
  }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    const initialCount = await tab.assetCards.count()

    await tab.assetCards.first().click({ button: 'right' })
    await tab.contextMenuItem('Delete').click()

    const dialog = comfyPage.confirmDialog.root
    await expect(dialog).toBeVisible()

    await comfyPage.confirmDialog.delete.click()

    await expect(dialog).toBeHidden()
    await expect(tab.assetCards).toHaveCount(initialCount - 1)

    await expect(comfyPage.toast.toastSuccesses).toBeVisible()
  })

  test('Cancelling delete preserves asset', async ({ comfyPage }) => {
    const tab = comfyPage.menu.assetsTab
    await tab.open()

    const initialCount = await tab.assetCards.count()

    await tab.assetCards.first().click({ button: 'right' })
    await tab.contextMenuItem('Delete').click()

    const dialog = comfyPage.confirmDialog.root
    await expect(dialog).toBeVisible()

    await comfyPage.confirmDialog.reject.click()

    await expect(dialog).toBeHidden()
    await expect(tab.assetCards).toHaveCount(initialCount)
  })
})

test.describe('Assets sidebar - drag and drop', () => {
  test('Dragging outputs from assets skips upload', async ({ comfyPage }) => {
    await comfyPage.assets.mockOutputHistory([
      createMockJob({
        id: 'job',
        preview_output: {
          filename: `test.png`,
          type: 'temp',
          nodeId: '1',
          mediaType: 'images',
        },
      }),
    ])
    await comfyPage.page.route('**/upload/image', (route) => {
      expect(true, 'file is not uploaded').toBe(false)
      return route.fulfill({ status: 405 })
    })

    await comfyPage.workflow.loadWorkflow('widgets/load_image_widget')

    const [loadImage] = await comfyPage.nodeOps.getNodeRefsByType('LoadImage')
    await loadImage.centerOnNode()

    const { assetsTab } = comfyPage.menu
    await assetsTab.open()
    await assetsTab.waitForAssets()
    await expect(assetsTab.assetCards).toHaveCount(1)

    const targetPosition =
      await comfyPage.canvasOps.getNodeCenterByTitle('Load Image')
    assert(targetPosition, 'Load Image node center not found')

    await assetsTab.assetCards.dragTo(comfyPage.canvas, { targetPosition })

    const fileComboWidget = await loadImage.getWidget(0)
    await expect.poll(() => fileComboWidget.getValue()).toBe('test.png [temp]')
  })

  test('Loading as workflow reuses asset name', async ({ comfyPage }) => {
    await comfyPage.assets.mockOutputHistory([
      createMockJob({
        id: 'job',
        preview_output: {
          filename: `testimage.png`,
          type: 'temp',
          nodeId: '1',
          mediaType: 'images',
        },
      }),
    ])
    const path = comfyPage.assetPath('workflowInMedia/workflow.webp')
    await comfyPage.page.route('**/view?**', (route) => route.fulfill({ path }))

    const { assetsTab } = comfyPage.menu
    await assetsTab.open()
    await assetsTab.waitForAssets()
    await expect(assetsTab.assetCards).toHaveCount(1)

    const targetPosition = { x: 400, y: 100 }
    await assetsTab.assetCards.dragTo(comfyPage.canvas, { targetPosition })

    const getTabName = () => comfyPage.menu.topbar.getActiveTabName()
    await expect.poll(getTabName).toContain('testimage')
  })
})

test('Insert as node', { tag: '@vue-nodes' }, async ({ comfyPage }) => {
  await comfyPage.assets.mockOutputHistory([
    createMockJob({
      id: 'job1',
      preview_output: {
        filename: `1.png`,
        type: 'temp',
        nodeId: '1',
        mediaType: 'images',
      },
    }),
    createMockJob({
      id: 'job2',
      preview_output: {
        filename: `2.png`,
        type: 'output',
        nodeId: '1',
        mediaType: 'images',
      },
    }),
    createMockJob({
      id: 'job3',
      preview_output: {
        filename: `3.png`,
        type: 'input',
        nodeId: '1',
        mediaType: 'images',
      },
    }),
  ])
  const { assetsTab } = comfyPage.menu
  await assetsTab.open()
  await assetsTab.waitForAssets()
  await expect(assetsTab.assetCards).toHaveCount(3)
  for (const [index, expectedName] of [
    [0, '1.png [temp]'],
    [1, '2.png [output]'],
    [2, '3.png'],
  ] as const) {
    await comfyPage.nodeOps.clearGraph()
    await assetsTab.assetCards.nth(index).scrollIntoViewIfNeeded()
    await assetsTab.assetCards.nth(index).click({ button: 'right' })

    await expect(comfyPage.contextMenu.ariaMenu).toBeVisible()
    await comfyPage.contextMenu.ariaMenu.getByText('Insert as node').click()

    await expect.poll(() => comfyPage.vueNodes.getNodeCount()).toBe(1)
    const nodes = await comfyPage.nodeOps.getNodeRefsByType('LoadImage')
    const fileWidget = await nodes[0].getWidget(0)
    await expect.poll(() => fileWidget.getValue()).toBe(expectedName)
  }
})
