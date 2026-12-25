import { agentConsentAccountSwitchTest as test } from '@e2e/fixtures/agentConsentAccountSwitchFixture'
import {
  closePanelInAnotherTab,
  inAnotherTab,
} from '@e2e/fixtures/utils/agentPanelOtherTab'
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

// https://linear.app/comfyorg/issue/FRONT-5421
test.describe(
  'Sign-out during consent lookup',
  { tag: ['@cloud', '@ui'] },
  () => {
    test.use({ agentConsentWebSession: true })
    for (const next of ['A', 'B'] as const)
      test(`discards the previous session decision for ${next}`, async ({
        comfyPage,
        accountSwitch,
        agentPanel,
      }) => {
        const page = comfyPage.page
        await comfyPage.featureFlags.setServerFlagsPersistent({
          agent: { state: 'ready' },
        })
        const held = deferred<void>()
        const release = deferred<void>()
        await page.route(
          `**/api/global-settings/${AGENT_CONSENT_SETTING_ID}`,
          async (route) => {
            held.resolve()
            await release.promise
            await route.fulfill({
              json: {
                key: AGENT_CONSENT_SETTING_ID,
                value: true,
                updated_at: '2026-09-09T00:00:00Z',
              },
            })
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
        await held.promise
        await expect(agentPanel.consentDialog).toHaveCount(0)
        const signedOut = (route: Route) => route.fulfill({ status: 401 })
        await page.route('**/api/auth/session', signedOut)
        const revoked = page.waitForResponse(
          (r) => r.url().endsWith('/api/auth/session') && r.status() === 401,
        )
        await expect
          .poll(() =>
            page.evaluate(() =>
              sessionStorage.getItem('Comfy.Workspace.Current'),
            ),
          )
          .not.toBeNull()
        const previousUser = deferred<{
          key: string
          value: string
        }>()
        await inAnotherTab(page, async (tab) => {
          previousUser.resolve(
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
        await expect
          .poll(() =>
            page.evaluate(() =>
              sessionStorage.getItem('Comfy.Workspace.Current'),
            ),
          )
          .toBeNull()
        await (await revoked).finished()
        await page.unroute('**/api/auth/session', signedOut)
        await expect(agentPanel.consentDialog).toHaveCount(0)
        // Seed the switch helper in this tab without sending a cross-tab sign-in.
        await page.evaluate(
          ({ key, value }) => localStorage.setItem(key, value),
          await previousUser.promise,
        )
        await accountSwitch.signInInAnotherTab(next)
        await comfyPage.currentUserPopover.open()
        await expect(
          comfyPage.currentUserPopover.root.getByText(
            `account-${next.toLowerCase()}@test.comfy.org`,
          ),
        ).toBeVisible()
        await comfyPage.currentUserPopover.close()
        await comfyPage.featureFlags.setServerFlags({
          agent: { state: 'ready' },
        })
        await expect(agentPanel.consentDialog).toBeVisible()
        const response = page.waitForResponse(
          (r) =>
            r.url().endsWith(AGENT_CONSENT_SETTING_ID) && r.status() === 200,
        )
        release.resolve()
        await (await response).finished()
        await expect(agentPanel.consentDialog).toBeVisible()
      })
  },
)

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
