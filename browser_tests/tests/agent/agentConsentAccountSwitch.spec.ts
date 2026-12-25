import { agentConsentAccountSwitchTest as test } from '@e2e/fixtures/agentConsentAccountSwitchFixture'
import { ACCEPTED_AGENT_CONSENT } from '@e2e/fixtures/data/agentConsent'
import {
  closePanelInAnotherTab,
  inAnotherTab,
} from '@e2e/fixtures/utils/agentPanelOtherTab'
import { deferred } from '@e2e/fixtures/utils/deferred'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import type { Route } from '@playwright/test'
import { expect } from '@playwright/test'

import { AGENT_CONSENT_SETTING_ID } from '@/platform/settings/constants/agent'

test.describe(
  'Startup consent card after an account switch',
  { tag: ['@cloud', '@ui'] },
  () => {
    test.use({ agentConsentWebSession: true })

    test('still shows the card to an account that replaces the one a close was made for', async ({
      comfyPage,
      agentPanel,
      accountSwitch,
      consentTelemetry,
    }) => {
      const page = comfyPage.page

      await test.step('Account A signs in while its workspace is still loading', async () => {
        await expect(agentPanel.consentDialog).toHaveCount(0)
        await comfyPage.featureFlags.setServerFlagsPersistent({
          agent: { state: 'ready' },
        })
        accountSwitch.holdWorkspaceList()
        await accountSwitch.signInInAnotherTab('A')
        await comfyPage.currentUserPopover.open()
        await expect(
          comfyPage.currentUserPopover.root.getByText(
            'account-a@test.comfy.org',
            {
              exact: true,
            },
          ),
        ).toBeVisible()
        await comfyPage.currentUserPopover.close()
        await expect
          .poll(() => accountSwitch.heldWorkspaceListReads)
          .toContain('A')
      })

      await test.step('Another tab closes the Agent panel for account A', async () => {
        await closePanelInAnotherTab(page)
      })

      await test.step('Another tab signs in account B, replacing account A', async () => {
        await accountSwitch.signInInAnotherTab('B')
        await comfyPage.currentUserPopover.open()
        await expect(
          comfyPage.currentUserPopover.root.getByText(
            'account-b@test.comfy.org',
            {
              exact: true,
            },
          ),
        ).toBeVisible()
        await comfyPage.currentUserPopover.close()
        await comfyPage.featureFlags.setServerFlags({
          agent: { state: 'ready' },
        })
      })

      await test.step("Account B's workspace loads and B is offered the card", async () => {
        accountSwitch.releaseWorkspaceList()
        await expect(agentPanel.consentDialog).toBeVisible()
        expect(
          consentTelemetry
            .filter((e) => e.event === 'app:agent_consent_offer_exited')
            .map((e) => e.properties.exit),
        ).not.toContain('activation_window_complete')
      })
    })
  },
)

test.describe(
  'Sign-out during consent lookup',
  {
    tag: ['@cloud', '@ui'],
    annotation: {
      type: 'issue',
      description: 'https://linear.app/comfyorg/issue/FRONT-5421',
    },
  },
  () => {
    test.use({ agentConsentWebSession: true })
    for (const next of ['A', 'B'] as const)
      test(`discards the previous session decision for ${next}`, async ({
        comfyPage,
        accountSwitch,
        agentPanel,
      }) => {
        const page = comfyPage.page
        const consentRoute = `**/api/global-settings/${AGENT_CONSENT_SETTING_ID}`
        const heldRead = deferred<void>()
        const releaseHeldRead = deferred<void>()
        const identityConfirmed = deferred<void>()
        const removedUser = deferred<{ key: string; value: string }>()
        const workspaceInSession = () =>
          page.evaluate(() => sessionStorage.getItem('Comfy.Workspace.Current'))

        await test.step('Account A signs in and its consent read is held', async () => {
          await comfyPage.featureFlags.setServerFlagsPersistent({
            agent: { state: 'ready' },
          })
          await page.route(
            consentRoute,
            async (route) => {
              heldRead.resolve()
              await releaseHeldRead.promise
              await route.fulfill(jsonRoute(ACCEPTED_AGENT_CONSENT))
            },
            { times: 1 },
          )
          await accountSwitch.signInInAnotherTab('A')
          await comfyPage.currentUserPopover.open()
          await expect(
            comfyPage.currentUserPopover.root.getByText(
              'account-a@test.comfy.org',
            ),
          ).toBeVisible()
          await comfyPage.currentUserPopover.close()
          await comfyPage.featureFlags.setServerFlags({
            agent: { state: 'ready' },
          })
          await heldRead.promise
          await page.route(consentRoute, async (route) => {
            await identityConfirmed.promise
            await route.fallback()
          })
          await expect(agentPanel.consentDialog).toHaveCount(0)
          await expect.poll(workspaceInSession).not.toBeNull()
        })

        await test.step('Another tab signs out while the read is pending', async () => {
          const signedOut = (route: Route) => route.fulfill({ status: 401 })
          await page.route('**/api/auth/session', signedOut)
          const revoked = page.waitForResponse(
            (r) => r.url().endsWith('/api/auth/session') && r.status() === 401,
          )
          await inAnotherTab(page, async (tab) => {
            removedUser.resolve(
              await tab.evaluate(() => {
                const key = Object.keys(localStorage).find((k) =>
                  k.startsWith('firebase:authUser:'),
                )
                if (!key) throw new Error('Missing Firebase user')
                const value = localStorage.getItem(key)
                if (!value) throw new Error('No user record')
                localStorage.removeItem(key)
                return { key, value }
              }),
            )
          })
          await page.evaluate(() =>
            document.dispatchEvent(new Event('visibilitychange')),
          )
          await expect.poll(workspaceInSession).toBeNull()
          expect(await (await revoked).finished()).toBeNull()
          await page.unroute('**/api/auth/session', signedOut)
          await expect(agentPanel.consentDialog).toHaveCount(0)
        })

        await test.step(`Another tab signs account ${next} in`, async () => {
          const restored = page.waitForResponse(
            (r) => r.url().endsWith('/api/auth/session') && r.status() === 200,
          )
          const user = await removedUser.promise
          await inAnotherTab(page, (tab) =>
            tab.evaluate(
              ({ key, value }) => localStorage.setItem(key, value),
              user,
            ),
          )
          await accountSwitch.signInInAnotherTab(next)
          await restored
          await comfyPage.currentUserPopover.open()
          await expect(
            comfyPage.currentUserPopover.root.getByText(
              `account-${next.toLowerCase()}@test.comfy.org`,
            ),
          ).toBeVisible()
          await comfyPage.currentUserPopover.close()
          await expect(agentPanel.consentDialog).toHaveCount(0)
        })

        await test.step(`Account ${next} is offered consent`, async () => {
          identityConfirmed.resolve()
          await comfyPage.featureFlags.setServerFlags({
            agent: { state: 'ready' },
          })
          await expect(agentPanel.consentDialog).toBeVisible()
        })

        await test.step("A's earlier acceptance arrives and is ignored", async () => {
          const staleRead = page.waitForResponse(
            (r) =>
              r.url().endsWith(AGENT_CONSENT_SETTING_ID) && r.status() === 200,
          )
          releaseHeldRead.resolve()
          expect(await (await staleRead).finished()).toBeNull()
          await expect(agentPanel.consentDialog).toBeVisible()
        })

        await test.step(`Declining leaves account ${next} without consent`, async () => {
          await agentPanel.consentRejectButton.click()
          await expect(agentPanel.consentDialog).toHaveCount(0)
          await expect(
            page.getByTestId('agent-coach-scrim'),
            'a declined offer must not start the Agent tour',
          ).toHaveCount(0)
          await agentPanel.sendMessage('Build a text-to-image workflow')
          await expect(agentPanel.consentDialog).toBeVisible()
        })
      })
  },
)
