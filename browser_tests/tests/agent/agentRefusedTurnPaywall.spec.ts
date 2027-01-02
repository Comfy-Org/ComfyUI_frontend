import { test } from '@e2e/tests/agent/agentCreditsExhaustionLifecycleMocks'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

const REFUSAL_TEXT = "I couldn't run this: you are out of model credit."

test.describe(
  'Agent turn refused for credit',
  { tag: ['@cloud', '@ui'] },
  () => {
    test.use({ connectWebSocketToServer: false })

    test('offers Add credits even when the billing read after the turn fails', async ({
      agentBilling,
      agentPanel,
      creditsLifecycle,
    }) => {
      await agentPanel.open()
      await agentBilling.waitForInitialStatusResponse()
      agentBilling.failSubsequentRefreshes()

      await creditsLifecycle.completeTurn('Build a red fox workflow', {
        fundingState: 'exhausted',
        refusalText: REFUSAL_TEXT,
      })

      await expect(agentPanel.root.getByText(REFUSAL_TEXT)).toBeVisible()
      await expect(agentPanel.creditsExhaustedPaywall).toHaveCount(1)
      await expect(
        agentPanel.creditsExhaustedPaywall.getByRole('button', {
          name: enMessages.agent.paywall.addCredits,
        }),
      ).toBeVisible()
    })
  },
)
