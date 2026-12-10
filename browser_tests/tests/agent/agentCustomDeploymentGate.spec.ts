/**
 * Source: https://linear.app/comfyorg/issue/PM-2802 — Comfy Agent is offered
 * on a Cloud editor booted on a workspace's custom deployment (Custom Build),
 * where it is not implemented yet. Hide it there; keep it on Comfy Cloud.
 */
import { expect } from '@playwright/test'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { DEPLOYMENT_LISTING } from '@e2e/fixtures/data/deploymentListing'
import { bootCloudWithBuilds } from '@e2e/fixtures/utils/customBuildOfferCloud'

const NO_BUILDS = {
  builds_visible: true,
  pick_source: 'browser' as const,
  items: []
}
const COMPATIBLE = { cloud: { missing_node_types: [] }, deployments: [] }
const AGENT_ON = { 'agent-in-app-experience': true }

test.describe(
  'Agent entry point on custom deployments',
  { tag: ['@cloud', '@ui'] },
  () => {
    test('is shown on Comfy Cloud', async ({ page }) => {
      test.slow()
      await bootCloudWithBuilds(page, NO_BUILDS, COMPATIBLE, {
        features: AGENT_ON
      })

      await expect(
        page.getByRole('button', { name: 'Agent', exact: true })
      ).toBeVisible()
    })

    test('is hidden when the editor booted on a custom deployment', async ({
      page
    }) => {
      test.slow()
      await bootCloudWithBuilds(page, DEPLOYMENT_LISTING, COMPATIBLE, {
        features: AGENT_ON
      })

      await expect(
        page.getByTestId('deployment-switcher-trigger')
      ).toContainText('Legacy Browser Studio')
      await expect(
        page.getByRole('button', { name: 'Agent', exact: true })
      ).toBeHidden()
      await expect(page.getByTestId('agent-entry-separator')).toBeHidden()
    })
  }
)
