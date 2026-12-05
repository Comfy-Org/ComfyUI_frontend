import { expect, mergeTests } from '@playwright/test'

import {
  closeInAnotherTab,
  shownTriggers,
  startTeamOfferAfterPersonalClose
} from '@e2e/fixtures/helpers/AgentConsentRepeatTabClose'
import { hostTelemetryFixture } from '@e2e/fixtures/hostTelemetryFixture'
import { agentWorkspaceSwitcherTest } from '@e2e/tests/agent/agentWorkspaceSwitchFixture'

const test = mergeTests(agentWorkspaceSwitcherTest, hostTelemetryFixture)

test.describe(
  'Startup card after repeated closes in another tab',
  { tag: '@ui' },
  () => {
    test.use({ agentWorkspaceFeatures: { enable_telemetry: true } })

    test('keeps the next workspace card closed when another tab closes the panel again', async ({
      page,
      agentPanel,
      agentIdentityReads: _agentIdentityReads,
      hostTelemetry
    }) => {
      const dialog = agentPanel.consentDialog
      const teamConsentRead = await startTeamOfferAfterPersonalClose(
        page,
        agentPanel,
        hostTelemetry
      )

      await test.step('Another tab closes the panel again; the team offer ends without the card', async () => {
        await expect(dialog).toHaveCount(0)
        await closeInAnotherTab(page)
        teamConsentRead.release()
        await expect
          .poll(() =>
            hostTelemetry
              .filter((e) => e.event === 'app:agent_consent_offer_exited')
              .map((e) => e.properties.exit)
          )
          .toContain('activation_window_complete')
        await expect(dialog).toHaveCount(0)
      })

      await test.step('The Agent button still asks for consent', async () => {
        await agentPanel.openButton.click()
        await expect(dialog).toBeVisible()
        await expect
          .poll(() => shownTriggers(hostTelemetry))
          .toEqual(['button_click'])
      })
    })

    test('still shows the team workspace card after a close in the personal workspace', async ({
      page,
      agentPanel,
      agentIdentityReads: _agentIdentityReads,
      hostTelemetry
    }) => {
      const dialog = agentPanel.consentDialog
      const teamConsentRead = await startTeamOfferAfterPersonalClose(
        page,
        agentPanel,
        hostTelemetry
      )

      await test.step('The team offer shows its own card', async () => {
        teamConsentRead.release()
        await expect(dialog).toBeVisible()
        await expect
          .poll(() => shownTriggers(hostTelemetry))
          .toEqual(['first_load'])
      })
    })
  }
)
