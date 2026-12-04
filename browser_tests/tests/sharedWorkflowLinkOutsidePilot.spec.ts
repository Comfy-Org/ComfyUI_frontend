import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import type { z } from 'zod'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { TestIds } from '@e2e/fixtures/selectors'
import type { WorkspaceStore } from '@e2e/types/globals'
import type { zSharedWorkflowResponse } from '@/platform/workflow/sharing/schemas/shareSchemas'

type SharedWorkflowResponse = z.input<typeof zSharedWorkflowResponse>

const APP_URL = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'
const shareId = 'outside-pilot-shared-app'
const saveNodeId = 9

const sharedAppResponse: SharedWorkflowResponse = {
  share_id: shareId,
  workflow_id: 'outside-pilot-shared-app-workflow',
  name: 'Outside Pilot Shared App',
  listed: true,
  publish_time: '2026-12-01T00:00:00Z',
  workflow_json: {
    version: 0.4,
    last_node_id: saveNodeId,
    last_link_id: 0,
    nodes: [
      {
        id: saveNodeId,
        type: 'SaveImage',
        pos: [400, 200],
        size: [315, 270],
        flags: {},
        order: 0,
        mode: 0,
        inputs: [{ name: 'images', type: 'IMAGE', link: null }],
        outputs: [],
        properties: { 'Node name for S&R': 'SaveImage' },
        widgets_values: ['ComfyUI']
      }
    ],
    links: [],
    groups: [],
    config: {},
    extra: {
      ds: { offset: [0, 0], scale: 1 },
      linearData: { inputs: [], outputs: [saveNodeId] }
    }
  },
  assets: []
}

async function mockSharedApp(page: Page): Promise<void> {
  await page.route(`**/workflows/published/${shareId}`, (route) =>
    route.fulfill({ status: 200, json: sharedAppResponse })
  )
}

function recordSignedOutRequests(page: Page): string[] {
  const urls: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.includes('/api/signed_out/'))
      urls.push(request.url())
  })
  return urls
}

async function activeWorkflowMode(comfyPage: ComfyPage): Promise<string> {
  return comfyPage.page.evaluate(() => {
    const workflow = (window.app!.extensionManager as WorkspaceStore).workflow
      .activeWorkflow
    return workflow?.activeMode ?? workflow?.initialMode ?? 'graph'
  })
}

test.describe('Share link outside the pilot', { tag: '@cloud' }, () => {
  test('signed out without preview=1 goes to sign-in and never asks the signed-out share API', async ({
    page
  }) => {
    const signedOutRequests = recordSignedOutRequests(page)

    await page.goto(new URL(`/?share=${shareId}`, APP_URL).toString())

    await expect(page).toHaveURL(/\/cloud\/login/, { timeout: 10_000 })
    await expect(
      page.getByRole('heading', { name: 'Log in to your account' })
    ).toBeVisible()
    expect(signedOutRequests).toEqual([])
  })

  test.describe('signed in on a phone-width screen', () => {
    test.use({
      viewport: { width: 390, height: 844 },
      initialUrl: `/?share=${shareId}`
    })

    test.beforeEach(async ({ page }) => {
      await mockSharedApp(page)
    })

    test('a shared app asks to open, then opens in the editor', async ({
      comfyPage
    }) => {
      const { page } = comfyPage

      const dialog = page.getByTestId(TestIds.dialogs.openSharedWorkflow)
      await expect(
        dialog.getByTestId(TestIds.dialogs.openSharedWorkflowTitle)
      ).toBeVisible()

      await dialog
        .getByTestId(TestIds.dialogs.openSharedWorkflowConfirm)
        .click()

      await expect(dialog).toBeHidden()
      await expect
        .poll(() =>
          page.evaluate(() => window.app!.graph.nodes.map((node) => node.type))
        )
        .toEqual(['SaveImage'])
      await expect.poll(() => activeWorkflowMode(comfyPage)).toBe('graph')
      await expect(page.getByTestId(TestIds.canvas.main)).toBeVisible()
      await expect(page.getByTestId(TestIds.linear.mobile)).toBeHidden()
    })
  })
})
