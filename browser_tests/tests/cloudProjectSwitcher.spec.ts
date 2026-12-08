import type { ListProjectsResponse, Project } from '@comfyorg/ingest-types'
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

const STUDIO_PROJECT: Project = {
  id: 'proj-studio',
  workspace_id: TEAM_WORKSPACE.id,
  name: 'Studio',
  is_default: false,
  writable: true,
  shared_cloud_allowed: true,
  capabilities: { can_change_run_on: true, can_edit: true },
  permissions: {},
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

test.describe('Cloud project switcher model picker', { tag: '@cloud' }, () => {
  test.beforeEach(async ({ page }) => {
    await new CloudWorkspaceMockHelper(page).setup()
  })

  test('reloads mounted model picker choices when switching projects', async ({
    page
  }) => {
    const checkpointRequests: Array<string | null> = []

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
        checkpointRequests.push(projectId)
        const assets =
          projectId === 'proj-studio'
            ? [modelAsset('asset-studio', 'studio-model.safetensors')]
            : [modelAsset('asset-default', 'default-model.safetensors')]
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

    await page.evaluate(async () => {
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
      await win.app.loadGraphData({
        version: 0.4,
        last_node_id: 1,
        last_link_id: 0,
        nodes: [
          {
            id: 1,
            type: 'CheckpointLoaderSimple',
            pos: [300, 200],
            size: [300, 100],
            widgets_values: ['default-model.safetensors']
          }
        ],
        links: [],
        groups: [],
        config: {},
        extra: {}
      })
    })

    await initialCheckpointLoad
    await expect(page.getByText('default-model.safetensors')).toBeVisible()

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
    expect(checkpointRequests).toContain(null)
    expect(checkpointRequests).toContain('proj-studio')
  })
})
