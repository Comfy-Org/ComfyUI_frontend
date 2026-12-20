import { expect } from '@playwright/test'

import { agentConsentAccountSwitchTest as test } from '@e2e/fixtures/agentConsentAccountSwitchFixture'
import { closePanelInAnotherTab } from '@e2e/fixtures/utils/agentPanelOtherTab'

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
