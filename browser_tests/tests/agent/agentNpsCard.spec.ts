import { agentTest as test } from '@e2e/tests/agent/agentPanelMocks'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

const NPS_STATE_KEY = 'Comfy.AgentPanel.npsSurvey'

function sampledAfter(turns: number) {
  return { [NPS_STATE_KEY]: JSON.stringify({ turns, roll: 0.1 }) }
}

test.describe('Agent score question', { tag: ['@cloud', '@ui'] }, () => {
  test.describe('for a sampled person after three finished turns', () => {
    test.use({ initialLocalStorage: sampledAfter(3) })

    test('asks inside the open panel, sends the score, and does not ask again', async ({
      agentPanel,
      page,
    }) => {
      await agentPanel.open()
      const card = agentPanel.composerStack.getByTestId('agent-nps-card')
      await expect(card).toContainText(enMessages.agent.npsSurvey.question)

      await card.getByTestId('agent-nps-score-8').click()
      await card.getByTestId('agent-nps-reason').fill('Saves me time')
      await card.getByTestId('agent-nps-send').click()
      await expect(card).toHaveCount(0)

      await expect
        .poll(() =>
          page.evaluate(
            (key) => JSON.parse(localStorage.getItem(key) ?? '{}').shownAt,
            NPS_STATE_KEY,
          ),
        )
        .toEqual(expect.any(Number))

      await agentPanel.close()
      await agentPanel.open()
      await expect(
        agentPanel.composerStack.getByTestId('agent-nps-card'),
      ).toHaveCount(0)
    })
  })

  test.describe('before three finished turns', () => {
    test.use({ initialLocalStorage: sampledAfter(2) })

    test('stays out of the panel', async ({ agentPanel }) => {
      await agentPanel.open()
      await expect(agentPanel.composer).toBeVisible()
      await expect(
        agentPanel.composerStack.getByTestId('agent-nps-card'),
      ).toHaveCount(0)
    })
  })
})
