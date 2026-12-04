import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { APP_URL, setupCloudApp } from '@e2e/fixtures/utils/cloudAppSetup'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { workspace } from '@e2e/fixtures/utils/workspaceMocks'

const PLATFORM_ORIGIN = 'https://platform.e2e.test'
const MISSING_NODE_TYPES = ['ApplyInstantID', 'InstantIDModelLoader']

const workflowWithMissingPack: ComfyWorkflowJSON = {
  last_node_id: MISSING_NODE_TYPES.length,
  last_link_id: 0,
  nodes: MISSING_NODE_TYPES.map((type, index) => ({
    id: index + 1,
    type,
    pos: [380 + index * 360, 260],
    size: [300, 160],
    flags: {},
    order: index,
    mode: 0,
    inputs: [],
    outputs: [],
    properties: { cnr_id: 'comfyui_instantid' },
    widgets_values: []
  })),
  links: [],
  groups: [],
  config: {},
  extra: {},
  version: 0.4
}

async function bootCloudWithoutBuilds(page: Page) {
  await setupCloudApp(page, {
    workspace: workspace('personal', 'owner'),
    features: {
      comfy_platform_base_url: PLATFORM_ORIGIN,
      custom_deployments_editor_enabled: true,
      deployment_compatibility_marks_enabled: true
    }
  })
  await page.route('**/api/settings', (route) =>
    route.fulfill(
      jsonRoute({
        'Comfy.DeploymentSwitcher.Seen': true,
        'Comfy.Minimap.Visible': false,
        'Comfy.TutorialCompleted': true
      })
    )
  )
  await page.route('**/templates/index*.json', (route) =>
    route.fulfill(jsonRoute([]))
  )
  await page.route('**/api/experiment/models', (route) =>
    route.fulfill(jsonRoute([]))
  )
  await page.route('**/api/default_workflow', (route) =>
    route.fulfill(jsonRoute({}))
  )
  await page.route('**/api/internal/cloud_analytics', (route) =>
    route.fulfill(jsonRoute({}))
  )
  await page.route('https://api.comfy.org/**', (route) => route.abort())
  await page.route('**/api/workspaces/*/deployments', (route) =>
    route.fulfill(
      jsonRoute({
        builds_visible: true,
        picked_deployment_id: null,
        pick_source: 'browser',
        items: []
      })
    )
  )
  await page.route('**/api/workspaces/*/deployments/compatibility', (route) =>
    route.fulfill(
      jsonRoute({
        cloud: { missing_node_types: MISSING_NODE_TYPES },
        deployments: []
      })
    )
  )
  await page.route(`${PLATFORM_ORIGIN}/**`, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<html></html>' })
  )
  await page.goto(APP_URL)
  await expect(page.getByTestId('deployment-switcher-trigger')).toBeVisible({
    timeout: 45_000
  })
  await page.waitForFunction(() => window.app?.isGraphReady)
}

test.describe(
  'Custom Build offer from the keyboard',
  { tag: ['@cloud', '@ui'] },
  () => {
    test('focus moves into the offer, stays there, and lands on the toast offer when it closes', async ({
      page
    }) => {
      test.slow()
      await bootCloudWithoutBuilds(page)
      await page.locator('#graph-canvas').focus()

      const dialog = page.getByRole('dialog')
      const create = dialog.getByRole('link', {
        name: 'Create a Custom Build'
      })
      const toastOffer = page.getByTestId('error-overlay-custom-build')

      await test.step('The offer opens with focus on Create', async () => {
        await page.evaluate(
          (workflow) => window.app!.loadGraphData(workflow),
          workflowWithMissingPack
        )
        await expect(create).toBeFocused({ timeout: 15_000 })
      })

      await test.step('Tab stays inside the offer', async () => {
        for (let press = 0; press < 4; press++) {
          await page.keyboard.press('Tab')
          await expect(dialog.locator(':focus')).toHaveCount(1)
        }
      })

      await test.step('Escape hands focus to the toast offer', async () => {
        await page.keyboard.press('Escape')
        await expect(dialog).toBeHidden()
        await expect(toastOffer).toBeFocused()
      })

      await test.step('The toast offer reopens it and gets focus back', async () => {
        await page.keyboard.press('Enter')
        await expect(create).toBeFocused()
        await page.keyboard.press('Escape')
        await expect(toastOffer).toBeFocused()
      })
    })
  }
)
