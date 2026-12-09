import fs from 'node:fs'
import path from 'node:path'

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
    await expect(page.getByTestId('project-switcher-trigger')).toHaveText(
      'Studio'
    )

    await page.evaluate(async (graphData) => {
      const win = window as unknown as {
        app: {
          loadGraphData: (data: unknown) => Promise<void>
        }
      }
      await win.app.loadGraphData(graphData)
    }, workflow)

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
})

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
  version: 0.4
}

interface SavedUserdataRequest {
  path: string
  projectId: string | null
}

function listUserdataFiles(
  files: Map<string, string>,
  url: URL
): Array<{ path: string; size: number; modified: number }> {
  const dir = url.searchParams.get('dir') ?? ''
  const prefix = dir ? `${dir.replace(/\/+$/, '')}/` : ''
  return [...files.entries()]
    .filter(([filePath]) => filePath.startsWith(prefix))
    .map(([filePath, content]) => ({
      path: filePath.slice(prefix.length),
      size: content.length,
      modified: 1_700_000_000
    }))
}

function userdataFilePath(url: URL): string {
  const encodedFile = url.pathname.split('/api/userdata/')[1]
  return encodedFile ? decodeURIComponent(encodedFile) : ''
}

function readUserdataFile(files: Map<string, string>, url: URL) {
  const content = files.get(userdataFilePath(url))
  if (!content) return { status: 404, body: 'Not found' }
  return { status: 200, contentType: 'application/json', body: content }
}

function writeUserdataFile(
  files: Map<string, string>,
  savedRequests: SavedUserdataRequest[],
  url: URL,
  body: string,
  projectId: string | null
) {
  const filePath = userdataFilePath(url)
  files.set(filePath, body)
  savedRequests.push({ path: filePath, projectId })
  return jsonRoute({
    path: filePath.replace(/^workflows\//, ''),
    size: body.length,
    modified: Math.floor(Date.now() / 1000)
  })
}

async function mockWorkspaceUserdata(
  page: Parameters<typeof waitForCloudApp>[0]
) {
  const files = new Map<string, string>([
    ['workflows/default-flow.json', JSON.stringify(BLANK_WORKFLOW)],
    ['workflows/studio-flow.json', JSON.stringify(BLANK_WORKFLOW)]
  ])
  const savedRequests: SavedUserdataRequest[] = []

  await page.route('**/api/projects', (route) =>
    route.fulfill(jsonRoute(PROJECTS_WITH_STUDIO))
  )
  await page.route('**/api/userdata', (route) =>
    route.fulfill(
      jsonRoute(listUserdataFiles(files, new URL(route.request().url())))
    )
  )
  await page.route('**/api/userdata?**', (route) =>
    route.fulfill(
      jsonRoute(listUserdataFiles(files, new URL(route.request().url())))
    )
  )
  await page.route('**/api/userdata/*', (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'GET') {
      return route.fulfill(readUserdataFile(files, url))
    }
    if (request.method() === 'POST') {
      const projectId: string | null =
        request.headers()['x-comfy-project-id'] || null
      return route.fulfill(
        writeUserdataFile(
          files,
          savedRequests,
          url,
          request.postData() ?? '{}',
          projectId
        )
      )
    }
    return route.fulfill(jsonRoute({}))
  })

  return { savedRequests }
}

async function openSavedWorkflowFromSidebar(
  page: Parameters<typeof waitForCloudApp>[0],
  filename: string
) {
  const treeItem = page.getByRole('treeitem', { name: filename })
  if (!(await page.getByRole('tree').first().isVisible())) {
    await page.getByRole('button', { name: /Workflows/ }).click()
  }
  await expect(treeItem).toBeVisible()
  await treeItem.click()
  await expect(page.getByRole('tab', { name: filename })).toHaveAttribute(
    'aria-selected',
    'true'
  )
}

async function modifyActiveGraph(page: Parameters<typeof waitForCloudApp>[0]) {
  await page.evaluate(() => {
    const win = window as unknown as {
      app: {
        graph: {
          extra: Record<string, unknown>
          change: () => void
        }
      }
    }
    win.app.graph.extra = {
      ...win.app.graph.extra,
      editedAt: Date.now()
    }
    win.app.graph.change()
  })
}

test.describe(
  'Cloud project switcher unsaved edits and per-project tabs',
  { tag: '@cloud' },
  () => {
    test.beforeEach(async ({ page }) => {
      await new CloudWorkspaceMockHelper(page).setup()
      await page.addInitScript(() => {
        sessionStorage.setItem('clientId', 'e2e-client-id')
      })
    })

    test('prompts on unsaved edits, stays on X, sends source X-Comfy-Project-ID header on save, and discards on Switch without saving', async ({
      page
    }) => {
      const { savedRequests } = await mockWorkspaceUserdata(page)

      await page.goto(APP_URL)
      await waitForCloudApp(page)
      await openSavedWorkflowFromSidebar(page, 'default-flow')
      await modifyActiveGraph(page)

      await page.getByTestId('project-switcher-trigger').click()
      await page.getByRole('menuitemradio', { name: 'Studio' }).click()

      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      await expect(
        dialog.getByText('Save your workflows before switching?')
      ).toBeVisible()
      await expect(
        dialog.getByText("These workflows have changes that aren't saved yet.")
      ).toBeVisible()
      await expect(
        dialog.getByText('Open tabs stay with each project.')
      ).toBeVisible()
      await expect(
        dialog.getByText('workflows/default-flow.json')
      ).toBeVisible()

      await dialog.getByRole('button', { name: 'Close' }).click()
      await expect(dialog).toBeHidden()
      await expect(page.getByTestId('project-switcher-trigger')).toHaveText(
        'Project'
      )
      expect(savedRequests).toHaveLength(0)

      await page.getByTestId('project-switcher-trigger').click()
      await page.getByRole('menuitemradio', { name: 'Studio' }).click()
      await expect(dialog).toBeVisible()
      await dialog.getByRole('button', { name: 'Save and switch' }).click()

      await expect(page.getByTestId('project-switcher-trigger')).toHaveText(
        'Studio'
      )
      expect(savedRequests).toEqual([
        { path: 'workflows/default-flow.json', projectId: null }
      ])

      await openSavedWorkflowFromSidebar(page, 'studio-flow')
      await modifyActiveGraph(page)

      await page.getByTestId('project-switcher-trigger').click()
      await page.getByRole('menuitemradio', { name: /^Project/ }).click()
      await expect(dialog).toBeVisible()
      await expect(dialog.getByText('workflows/studio-flow.json')).toBeVisible()
      await dialog.getByRole('button', { name: 'Save and switch' }).click()

      await expect(page.getByTestId('project-switcher-trigger')).toHaveText(
        'Project'
      )
      await expect(
        page.getByRole('tab', { name: 'default-flow' })
      ).toHaveAttribute('aria-selected', 'true')
      expect(savedRequests).toEqual([
        { path: 'workflows/default-flow.json', projectId: null },
        { path: 'workflows/studio-flow.json', projectId: 'proj-studio' }
      ])

      await modifyActiveGraph(page)
      await page.getByTestId('project-switcher-trigger').click()
      await page.getByRole('menuitemradio', { name: 'Studio' }).click()
      await expect(dialog).toBeVisible()
      await dialog
        .getByRole('button', { name: 'Switch without saving' })
        .click()

      await expect(page.getByTestId('project-switcher-trigger')).toHaveText(
        'Studio'
      )
      expect(savedRequests).toHaveLength(2)
    })

    test('restores each project open tabs (saved and temporary drafts) after a page reload', async ({
      page
    }) => {
      await mockWorkspaceUserdata(page)

      await page.goto(APP_URL)
      await waitForCloudApp(page)
      await openSavedWorkflowFromSidebar(page, 'default-flow')

      await page.getByTestId('project-switcher-trigger').click()
      await page.getByRole('menuitemradio', { name: 'Studio' }).click()
      await expect(page.getByTestId('project-switcher-trigger')).toHaveText(
        'Studio'
      )
      await openSavedWorkflowFromSidebar(page, 'studio-flow')
      await page
        .getByRole('button', { name: 'Create a new blank workflow' })
        .click()
      await modifyActiveGraph(page)
      await expect
        .poll(() =>
          page.evaluate(() =>
            Object.keys(localStorage).some((key) =>
              key.includes('~proj-studio')
            )
          )
        )
        .toBe(true)

      await page.reload()
      await waitForCloudApp(page)
      await expect(
        page.getByRole('tab', { name: 'default-flow' })
      ).toHaveAttribute('aria-selected', 'true')

      await page.getByTestId('project-switcher-trigger').click()
      await page.getByRole('menuitemradio', { name: 'Studio' }).click()
      await expect(page.getByRole('tab', { name: 'studio-flow' })).toBeVisible()
      await expect(
        page.getByRole('tab', { name: /Unsaved Workflow/, selected: true })
      ).toBeVisible()
    })

    test('preserves edits in an unloaded background tab across reload and project switch A -> B -> A', async ({
      page
    }) => {
      await mockWorkspaceUserdata(page)

      await page.goto(APP_URL)
      await waitForCloudApp(page)
      await openSavedWorkflowFromSidebar(page, 'default-flow')
      await page.evaluate(() => {
        const win = window as unknown as {
          app: {
            graph: {
              groups: Array<{
                id: number
                title: string
                bounding: [number, number, number, number]
                color: string
                font_size: number
                flags: Record<string, unknown>
                serialize: () => Record<string, unknown>
              }>
            }
          }
        }
        document.dispatchEvent(
          new CustomEvent('litegraph:canvas', {
            detail: { subType: 'before-change' }
          })
        )
        const group = {
          id: 1,
          title: 'Preserved background group',
          bounding: [10, 10, 200, 100] as [number, number, number, number],
          color: '#3f789e',
          font_size: 24,
          flags: {},
          serialize() {
            return {
              id: this.id,
              title: this.title,
              bounding: this.bounding,
              color: this.color,
              font_size: this.font_size,
              flags: this.flags
            }
          }
        }
        win.app.graph.groups.push(group)
        document.dispatchEvent(
          new CustomEvent('litegraph:canvas', {
            detail: { subType: 'after-change' }
          })
        )
      })
      await expect
        .poll(() =>
          page.evaluate(() =>
            Object.entries(localStorage).some(
              ([key, value]) =>
                key.startsWith('Comfy.Workflow.Draft.v2:') &&
                value.includes('Preserved background group')
            )
          )
        )
        .toBe(true)

      await openSavedWorkflowFromSidebar(page, 'studio-flow')
      await page.reload()
      await waitForCloudApp(page)
      await expect(
        page.getByRole('tab', { name: 'studio-flow' })
      ).toHaveAttribute('aria-selected', 'true')
      await expect(
        page.getByRole('tab', { name: 'default-flow' })
      ).toBeVisible()

      await page.getByTestId('project-switcher-trigger').click()
      await page.getByRole('menuitemradio', { name: 'Studio' }).click()
      await expect(page.getByTestId('project-switcher-trigger')).toHaveText(
        'Studio'
      )

      await page.getByTestId('project-switcher-trigger').click()
      await page.getByRole('menuitemradio', { name: /^Project/ }).click()
      await expect(page.getByTestId('project-switcher-trigger')).toHaveText(
        'Project'
      )

      await page.getByRole('tab', { name: 'default-flow' }).click()
      await expect(
        page.getByRole('tab', { name: 'default-flow' })
      ).toHaveAttribute('aria-selected', 'true')
      await expect
        .poll(() =>
          page.evaluate(() => {
            const win = window as unknown as {
              app: { graph: { groups: Array<{ title?: string }> } }
            }
            return win.app.graph.groups[0]?.title
          })
        )
        .toBe('Preserved background group')
    })
  }
)
