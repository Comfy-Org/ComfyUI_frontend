import type {
  BillingStatusResponse,
  GetFeaturesResponse,
} from '@comfyorg/ingest-types'
import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { FreeTierQuota } from '@e2e/fixtures/components/FreeTierQuota'
import { DEPLOYMENT_LISTING } from '@e2e/fixtures/data/deploymentListing'
import { ExecutionHelper } from '@e2e/fixtures/helpers/ExecutionHelper'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { webSocketFixture } from '@e2e/fixtures/ws'
import { expect, mergeTests } from '@playwright/test'

const wstest = mergeTests(test, webSocketFixture)

test.describe('Free Tier Quota', { tag: ['@cloud', '@vue-nodes'] }, () => {
  test.beforeEach(async ({ page }) => {
    const features = {
      free_tier_balance: { allowance: 5, remaining: 3, used: 2 },
    } satisfies GetFeaturesResponse
    await page.route('**/api/features', (r) => r.fulfill(jsonRoute(features)))
    await page.route('**/api/billing/status', (r) =>
      r.fulfill(
        jsonRoute({
          is_active: true,
          has_funds: true,
          subscription_tier: 'FREE',
          ended_at: null,
          max_seats: 1,
          occupied_seats: 1,
          next_charge: null,
          scheduled_change: null,
          team_credit_stop: null,
        } satisfies BillingStatusResponse),
      ),
    )
  })

  test.describe('Custom deployment', () => {
    test.beforeEach(async ({ page }) => {
      await page.route('**/api/features', (route) =>
        route.fulfill(
          jsonRoute({
            custom_deployments_editor_enabled: true,
            free_tier_balance: { allowance: 5, used: 4, remaining: 1 },
          } satisfies GetFeaturesResponse),
        ),
      )
      await page.route('**/api/workspaces/*/deployments', (route) =>
        route.fulfill(jsonRoute(DEPLOYMENT_LISTING)),
      )
    })

    test('keeps the last free run after accepting a prompt', async ({
      comfyPage,
      page,
    }) => {
      const target = page.getByTestId('deployment-switcher-trigger')
      await expect(target).toContainText('Legacy Browser Studio')
      const quota = new FreeTierQuota(comfyPage)
      await expect.poll(() => quota.getAvailable()).toBe('1')

      const [balance] = await Promise.all([
        page.waitForResponse('**/api/features'),
        new ExecutionHelper(comfyPage).run(),
      ])
      await balance.finished()
      await comfyPage.nextFrame()
      expect(await quota.getAvailable()).toBe('1')
    })
  })

  wstest('Free Tier Quota', async ({ comfyPage, comfyMouse, getWebSocket }) => {
    const execution = new ExecutionHelper(comfyPage, await getWebSocket())
    const freeTierQuota = new FreeTierQuota(comfyPage)
    let used = 2
    await comfyPage.page.route('**/api/features', (route) =>
      route.fulfill(
        jsonRoute({
          free_tier_balance: { allowance: 5, used, remaining: 5 - used },
        } satisfies GetFeaturesResponse),
      ),
    )
    const run = () =>
      execution.run({
        beforePromptResponse: () => {
          used = Math.min(used + 1, 5)
        },
      })

    await test.step('Populates initial state from config', async () => {
      await expect.poll(() => freeTierQuota.getAvailable()).toBe('3')
      expect(await freeTierQuota.getMax()).toBe('5')
      await expect(freeTierQuota.maxDuration).toBeVisible()
      await expect(freeTierQuota.maxDuration).toHaveText('max 10 min each')
    })

    await test.step('available decrements on run', async () => {
      await run()
      await expect.poll(() => freeTierQuota.getAvailable()).toBe('2')
    })

    await test.step('connects to detached run button', async () => {
      const handle = comfyPage.actionbar.dragHandle
      await comfyMouse.dragElementBy(handle, { x: -100, y: 100 })
      await expect.poll(() => comfyPage.actionbar.isDocked()).toBe(false)
      expect(await freeTierQuota.getAvailable()).toBe('2')
      await comfyMouse.dragElementBy(handle, { x: 100, y: -100 })
      await expect.poll(() => comfyPage.actionbar.isDocked()).toBe(true)
    })

    await test.step('Detects workflows with Partner nodes', async () => {
      await comfyPage.searchBoxV2.addNode('Node With Price Badge')
      const node = await comfyPage.vueNodes.getFixtureByTitle('Price Badge')
      await expect.poll(() => freeTierQuota.getAvailable()).toBe(undefined)
      await node.delete()
      await expect.poll(() => freeTierQuota.getAvailable()).toBe('2')
    })

    await test.step('Does not decrease past 0', async () => {
      await run()
      await expect.poll(() => freeTierQuota.getAvailable()).toBe('1')
      await run()
      await expect.poll(() => freeTierQuota.getAvailable()).toBe('0')
      await run()
      await run()
      await run()
      await comfyPage.nextFrame()
      expect(await freeTierQuota.getAvailable()).toBe('0')
    })
  })
})
