import fs from 'node:fs'
import path from 'node:path'

import type {
  Asset,
  ListAssetsResponse,
  ListProjectsResponse,
  Project
} from '@comfyorg/ingest-types'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import { expect } from '@playwright/test'

import {
  cloudAppFixture as test,
  waitForCloudApp
} from '@e2e/fixtures/cloudAppFixture'
import { PROJECTS_AVAILABLE } from '@e2e/fixtures/data/cloudProjects'
import { TEAM_WORKSPACE } from '@e2e/fixtures/data/cloudWorkspace'
import { CloudWorkspaceMockHelper } from '@e2e/fixtures/helpers/CloudWorkspaceMockHelper'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

const APP_URL = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'

const CHECKPOINT_WORKFLOW_PATH = path.resolve(
  import.meta.dirname,
  '../assets/inputs/checkpoint_loader.json'
)

const STUDIO_PROJECT: Project = {
  id: 'proj-studio',
  workspace_id: TEAM_WORKSPACE.id,
  name: 'Studio',
  is_default: false,
  writable: true,
  shared_cloud_allowed: true,
  capabilities: { can_change_run_on: true, can_edit: true },
  permissions: {
    project: 'write',
    'project.assets': 'write_all',
    'project.deployments': 'write',
    'project.members': 'write',
    'project.queue': 'write_all',
    'project.usage': 'read_all',
    'project.workflow': 'write'
  },
  create_time: '2026-01-01T00:00:00Z',
  update_time: '2026-01-01T00:00:00Z'
}

const PROJECTS_WITH_STUDIO: ListProjectsResponse = {
  ...PROJECTS_AVAILABLE,
  projects: [PROJECTS_AVAILABLE.projects[0], STUDIO_PROJECT],
  projects_in_use: true,
  quota: { active: 1, max_active: 25, can_create: true }
}

const CHECKPOINT_OBJECT_INFO: Record<string, ComfyNodeDef> = {
  CheckpointLoaderSimple: {
    input: {
      required: {
        ckpt_name: [['default-model.safetensors']]
      }
    },
    input_order: {
      required: ['ckpt_name']
    },
    output: ['MODEL', 'CLIP', 'VAE'],
    output_is_list: [false, false, false],
    output_name: ['MODEL', 'CLIP', 'VAE'],
    name: 'CheckpointLoaderSimple',
    display_name: 'Load Checkpoint',
    description: '',
    python_module: 'nodes',
    category: 'loaders',
    output_node: false
  }
}

function modelAsset(id: string, filename: string) {
  return {
    id,
    name: filename,
    size: 1024,
    mime_type: 'application/octet-stream',
    tags: ['models', 'checkpoints'],
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    user_metadata: { filename }
  }
}

function outputAsset(id: string, name: string, projectId: string): Asset {
  return {
    id,
    name,
    size: 1024,
    mime_type: 'image/png',
    tags: ['output'],
    project_id: projectId,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    user_metadata: { assetId: id }
  }
}

const ASSETS_VISIBILITY_NOTICE =
  'Admins can see uploaded and generated files in this project.'

const TRANSPARENT_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
)

function loadCheckpointWorkflow(ckptValue: string) {
  const workflow = JSON.parse(
    fs.readFileSync(CHECKPOINT_WORKFLOW_PATH, 'utf8')
  ) as { nodes: Array<{ widgets_values?: unknown[] }> }
  workflow.nodes[0].widgets_values = [ckptValue]
  return workflow
}

test.describe('Cloud project switcher model picker', { tag: '@cloud' }, () => {
  test.beforeEach(async ({ page }) => {
    await new CloudWorkspaceMockHelper(page).setup()
  })

  test('reloads mounted model picker choices when switching projects', async ({
    page
  }) => {
    await page.route('**/api/projects', (route) =>
      route.fulfill(jsonRoute(PROJECTS_WITH_STUDIO))
    )
    await page.route('**/api/object_info', (route) =>
      route.fulfill(jsonRoute(CHECKPOINT_OBJECT_INFO))
    )
    await page.route('**/api/assets**', (route) => {
      const url = new URL(route.request().url())
      const tags = url.searchParams.get('include_tags') ?? ''
      const projectId = route.request().headers()['x-comfy-project-id'] ?? null
      if (tags.includes('checkpoints')) {
        const assets =
          projectId === 'proj-studio'
            ? [modelAsset('asset-studio', 'studio-model.safetensors')]
            : [
                modelAsset('asset-default', 'default-model.safetensors'),
                modelAsset(
                  'asset-default-only',
                  'default-only-model.safetensors'
                )
              ]
        return route.fulfill(
          jsonRoute({ assets, total: assets.length, has_more: false })
        )
      }
      return route.fulfill(jsonRoute({ assets: [], total: 0, has_more: false }))
    })

    await page.goto(APP_URL)
    await waitForCloudApp(page)

    const initialCheckpointLoad = page.waitForResponse(
      (res) =>
        res.url().includes('/api/assets') &&
        res.url().includes('checkpoints') &&
        !res.request().headers()['x-comfy-project-id']
    )

    const workflow = loadCheckpointWorkflow('default-model.safetensors')
    await page.evaluate(async (graphData) => {
      const win = window as unknown as {
        app: {
          extensionManager?: {
            setting?: { set?: (id: string, value: unknown) => Promise<void> }
          }
          loadGraphData: (data: unknown) => Promise<void>
        }
      }
      await win.app.extensionManager?.setting?.set?.(
        'Comfy.VueNodes.Enabled',
        true
      )
      await win.app.loadGraphData(graphData)
    }, workflow)

    await initialCheckpointLoad
    const pickerTrigger = page.getByText('default-model.safetensors').first()
    await expect(pickerTrigger).toBeVisible()

    const studioCheckpointReload = page.waitForResponse(
      (res) =>
        res.url().includes('/api/assets') &&
        res.url().includes('checkpoints') &&
        res.request().headers()['x-comfy-project-id'] === 'proj-studio'
    )

    await page.getByTestId('project-switcher-trigger').click()
    await page.getByRole('menuitemradio', { name: 'Studio' }).click()

    const reloadResponse = await studioCheckpointReload
    expect(reloadResponse.ok()).toBe(true)

    await pickerTrigger.click()
    const pickerDialog = page.getByRole('dialog')
    await expect(
      pickerDialog.getByText('studio-model.safetensors')
    ).toBeVisible()
    await expect(
      pickerDialog.getByText('default-only-model.safetensors')
    ).toHaveCount(0)
  })

  test('shows Manage project on row hover, swaps out the current row check, and opens the platform page in a new tab without switching', async ({
    page
  }) => {
    await page.route('**/api/projects', (route) =>
      route.fulfill(jsonRoute(PROJECTS_WITH_STUDIO))
    )
    await page.addInitScript(() => {
      const opened: Array<{ url: string; target?: string; features?: string }> =
        []
      ;(
        window as unknown as {
          __openedTabs: typeof opened
        }
      ).__openedTabs = opened
      window.open = (
        url?: string | URL,
        target?: string,
        features?: string
      ) => {
        opened.push({
          url: String(url ?? ''),
          target,
          features
        })
        return null
      }
    })

    await page.goto(APP_URL)
    await waitForCloudApp(page)

    const trigger = page.getByTestId('project-switcher-trigger')
    await trigger.click()

    const defaultRow = page.getByRole('menuitemradio', { name: /^Project/ })
    const studioRow = page.getByRole('menuitemradio', { name: /^Studio/ })

    const defaultCheck = defaultRow.locator('.icon-\\[lucide--check\\]')
    await expect(defaultCheck).toBeVisible()

    await defaultRow.hover()
    await expect(defaultCheck).toBeHidden()
    const defaultManage = defaultRow.getByRole('button', {
      name: 'Manage project'
    })
    await expect(defaultManage).toHaveCSS('opacity', '1')

    await studioRow.hover()
    await expect(defaultCheck).toBeVisible()

    const studioManage = studioRow.getByRole('button', {
      name: 'Manage project'
    })
    await expect(studioManage).toHaveCSS('opacity', '1')
    await studioManage.hover()
    await expect(page.getByTestId('tooltip-content')).toHaveText(
      'Manage project'
    )

    await studioManage.click()

    const openedTabs = await page.evaluate(
      () =>
        (
          window as unknown as {
            __openedTabs: Array<{
              url: string
              target?: string
              features?: string
            }>
          }
        ).__openedTabs
    )
    expect(openedTabs).toHaveLength(1)
    const openedUrl = new URL(openedTabs[0].url)
    expect(openedUrl.pathname).toBe('/profile/projects/proj-studio')
    expect(openedUrl.searchParams.get('workspace')).toBe(TEAM_WORKSPACE.id)
    expect(openedTabs[0].target).toBe('_blank')
    expect(openedTabs[0].features).toContain('noopener')

    await expect(trigger).toContainText('Project')
  })
})

test.describe(
  'Cloud project switcher on touch devices',
  { tag: '@cloud' },
  () => {
    test.use({ hasTouch: true, isMobile: true })

    test.beforeEach(async ({ page }) => {
      await new CloudWorkspaceMockHelper(page).setup()
    })

    test('keeps Manage project visible beside the checkmark without hover and opens the platform page on tap without switching', async ({
      page
    }) => {
      await page.route('**/api/projects', (route) =>
        route.fulfill(jsonRoute(PROJECTS_WITH_STUDIO))
      )
      await page.addInitScript(() => {
        const opened: Array<{
          url: string
          target?: string
          features?: string
        }> = []
        ;(
          window as unknown as {
            __openedTabs: typeof opened
          }
        ).__openedTabs = opened
        window.open = (
          url?: string | URL,
          target?: string,
          features?: string
        ) => {
          opened.push({
            url: String(url ?? ''),
            target,
            features
          })
          return null
        }
      })

      await page.goto(APP_URL)
      await waitForCloudApp(page)

      const trigger = page.getByTestId('project-switcher-trigger')
      await trigger.tap()

      const defaultRow = page.getByRole('menuitemradio', { name: /^Project/ })
      const studioRow = page.getByRole('menuitemradio', { name: /^Studio/ })

      const defaultCheck = defaultRow.locator('.icon-\\[lucide--check\\]')
      const defaultManage = defaultRow.getByTestId('project-switcher-manage')
      const studioManage = studioRow.getByTestId('project-switcher-manage')

      await expect(defaultCheck).toBeVisible()
      await expect(defaultManage).toBeVisible()
      await expect(defaultManage).toHaveCSS('opacity', '1')
      await expect(defaultManage).toHaveCSS('pointer-events', 'auto')
      await expect(studioManage).toBeVisible()
      await expect(studioManage).toHaveCSS('opacity', '1')
      await expect(studioManage).toHaveCSS('pointer-events', 'auto')

      const checkBox = await defaultCheck.boundingBox()
      const manageBox = await defaultManage.boundingBox()
      expect(checkBox).not.toBeNull()
      expect(manageBox).not.toBeNull()
      expect(checkBox!.x + checkBox!.width).toBeLessThanOrEqual(
        manageBox!.x + 1
      )

      const studioManageBox = await studioManage.boundingBox()
      expect(studioManageBox).not.toBeNull()
      await page.touchscreen.tap(
        studioManageBox!.x - 6,
        studioManageBox!.y + studioManageBox!.height / 2
      )

      const openedTabs = await page.evaluate(
        () =>
          (
            window as unknown as {
              __openedTabs: Array<{
                url: string
                target?: string
                features?: string
              }>
            }
          ).__openedTabs
      )
      expect(openedTabs).toHaveLength(1)
      const openedUrl = new URL(openedTabs[0].url)
      expect(openedUrl.pathname).toBe('/profile/projects/proj-studio')
      expect(openedUrl.searchParams.get('workspace')).toBe(TEAM_WORKSPACE.id)
      expect(openedTabs[0].target).toBe('_blank')
      expect(openedTabs[0].features).toContain('noopener')

      await expect(page.getByRole('menu')).toBeVisible()
      await expect(trigger).toContainText('Project')
    })
  }
)

test.describe(
  'Cloud project assets disclosure and not-found',
  { tag: '@cloud' },
  () => {
    test.beforeEach(async ({ page }) => {
      await new CloudWorkspaceMockHelper(page).setup()
      await page.route('**/api/projects', (route) =>
        route.fulfill(jsonRoute(PROJECTS_WITH_STUDIO))
      )
      await page.route('**/api/view**', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'image/png',
          body: TRANSPARENT_PNG
        })
      )
    })

    test('shows the assets visibility notice only when a non-default project is selected', async ({
      page
    }) => {
      await page.route('**/api/assets**', (route) =>
        route.fulfill(
          jsonRoute({
            assets: [],
            total: 0,
            has_more: false
          } satisfies ListAssetsResponse)
        )
      )

      await page.goto(APP_URL)
      await waitForCloudApp(page)

      await page.getByTestId('assets-tab-button').click()
      await expect(page.getByRole('note')).toHaveCount(0)

      await page.getByTestId('project-switcher-trigger').click()
      await page.getByRole('menuitemradio', { name: 'Studio' }).click()

      const notice = page.getByRole('note')
      await expect(notice).toBeVisible()
      await expect(notice).toHaveText(ASSETS_VISIBILITY_NOTICE)
      await expect(notice.getByRole('button')).toHaveCount(0)

      await page.getByTestId('project-switcher-trigger').click()
      await page.getByRole('menuitemradio', { name: /Default/ }).click()

      await expect(page.getByRole('note')).toHaveCount(0)
    })

    test('shows the Item not found dialog without opening the viewer when opening an asset returns 404', async ({
      page
    }) => {
      const missingAsset = outputAsset(
        'asset-missing',
        'missing-render.png',
        STUDIO_PROJECT.id
      )
      await page.route('**/api/assets/asset-missing', (route) =>
        route.fulfill({ status: 404, body: '' })
      )
      await page.route('**/api/assets?*', (route) => {
        const projectId =
          route.request().headers()['x-comfy-project-id'] ?? null
        const assets = projectId === STUDIO_PROJECT.id ? [missingAsset] : []
        return route.fulfill(
          jsonRoute({
            assets,
            total: assets.length,
            has_more: false
          } satisfies ListAssetsResponse)
        )
      })

      await page.goto(APP_URL)
      await waitForCloudApp(page)

      await page.getByTestId('assets-tab-button').click()

      const studioAssetsLoaded = page.waitForResponse(
        (res) =>
          res.url().includes('/api/assets?') &&
          res.request().headers()['x-comfy-project-id'] === STUDIO_PROJECT.id
      )
      await page.getByTestId('project-switcher-trigger').click()
      await page.getByRole('menuitemradio', { name: 'Studio' }).click()
      await studioAssetsLoaded

      const assetCard = page.getByRole('tabpanel').getByText('missing-render')
      await expect(assetCard).toBeVisible()

      const notFoundResponse = page.waitForResponse(
        (res) =>
          res.url().includes('/api/assets/asset-missing') &&
          res.status() === 404
      )
      await assetCard.click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Inspect' }).click()
      await notFoundResponse

      const notFoundDialog = page.getByRole('dialog', {
        name: 'Item not found'
      })
      await expect(notFoundDialog).toBeVisible()
      await expect(
        notFoundDialog.getByText(
          "This item may have been deleted or isn't available to you."
        )
      ).toBeVisible()
      await expect(page.getByRole('dialog', { name: 'Gallery' })).toHaveCount(0)

      await notFoundDialog
        .getByRole('button', { name: 'Close', exact: true })
        .last()
        .click()
      await expect(notFoundDialog).toHaveCount(0)
      await expect(page.getByRole('dialog', { name: 'Gallery' })).toHaveCount(0)
    })
  }
)
