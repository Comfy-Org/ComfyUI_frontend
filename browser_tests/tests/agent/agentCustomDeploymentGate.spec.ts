import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { DEPLOYMENT_LISTING } from '@e2e/fixtures/data/deploymentListing'
import { FeatureFlagHelper } from '@e2e/fixtures/helpers/FeatureFlagHelper'
import { bootCloudWithBuilds } from '@e2e/fixtures/utils/customBuildOfferCloud'
/**
 * Source: https://linear.app/comfyorg/issue/PM-2802 — Comfy Agent is offered
 * on a Cloud editor booted on a workspace's custom deployment (Custom Build),
 * where it is not implemented yet. Hide it there; keep it on Comfy Cloud.
 */
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import type { ComfyAgentFeature } from '@/platform/remoteConfig/comfyAgentFeature'

const NO_BUILDS = {
  builds_visible: true,
  pick_required: false,
  pick_source: 'browser' as const,
  items: [],
}
const COMPATIBLE = { cloud: { missing_node_types: [] }, deployments: [] }
const AGENT_ON = { 'agent-in-app-experience': true }

async function publishAgent(page: Page, agent: ComfyAgentFeature) {
  await new FeatureFlagHelper(page).setServerFlagsPersistent({ agent })
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(resolve)),
  )
}

test.describe(
  'Agent entry point on custom deployments',
  { tag: ['@cloud', '@ui'] },
  () => {
    test.beforeEach(async ({ page }) => {
      const offer = page.getByRole('dialog', { name: /Custom Build/ })
      await page.addLocatorHandler(offer, async () => {
        await offer.getByRole('button', { name: 'Close', exact: true }).click()
      })
    })

    test('is shown on Comfy Cloud', async ({ page }) => {
      test.slow()
      await bootCloudWithBuilds(page, NO_BUILDS, COMPATIBLE, {
        features: AGENT_ON,
      })

      await expect(
        page.getByRole('button', { name: 'Agent', exact: true }),
      ).toBeVisible()
    })

    test('is hidden when the editor booted on a custom deployment', async ({
      page,
    }) => {
      test.slow()
      await bootCloudWithBuilds(page, DEPLOYMENT_LISTING, COMPATIBLE, {
        features: AGENT_ON,
      })

      await expect(
        page.getByTestId('deployment-switcher-trigger'),
      ).toContainText('Legacy Browser Studio')
      await expect(
        page.getByRole('button', { name: 'Agent', exact: true }),
      ).toBeHidden()
      await expect(page.getByTestId('agent-entry-separator')).toBeHidden()
    })

    test('shows a starting agent on Comfy Cloud', async ({ page }) => {
      test.slow()
      await bootCloudWithBuilds(page, NO_BUILDS, COMPATIBLE, {
        features: AGENT_ON,
      })

      await publishAgent(page, { state: 'starting' })

      await expect(
        page.getByRole('button', {
          name: enMessages.agent.entryStarting,
          exact: true,
        }),
      ).toBeVisible()
      await expect(page.getByTestId('agent-entry-separator')).toBeVisible()
    })

    test('hides a starting or failed agent on a custom deployment', async ({
      page,
    }) => {
      test.slow()
      await bootCloudWithBuilds(page, DEPLOYMENT_LISTING, COMPATIBLE, {
        features: AGENT_ON,
      })
      await expect(
        page.getByTestId('deployment-switcher-trigger'),
      ).toContainText('Legacy Browser Studio')
      const actions = page.getByTestId('integrated-tab-bar-actions')

      await publishAgent(page, { state: 'starting' })
      await expect(
        actions.getByRole('button', { name: enMessages.agent.entryStarting }),
      ).toHaveCount(0)
      await expect(page.getByTestId('agent-entry-separator')).toHaveCount(0)

      await publishAgent(page, { state: 'failed', reason: 'not_found' })
      await expect(
        actions.getByRole('button', { name: enMessages.agent.entryFailed }),
      ).toHaveCount(0)
      await expect(page.getByTestId('agent-entry-separator')).toHaveCount(0)
    })
  },
)
