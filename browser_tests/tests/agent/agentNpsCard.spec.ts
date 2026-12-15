import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import { agentTest as test } from '@e2e/tests/agent/agentPanelMocks'

const SAMPLED_AFTER_THREE_TURNS = {
  'Comfy.AgentPanel.npsSampleRoll': '0.1',
  'Comfy.AgentPanel.npsCompletedTurns': '3'
}

test.describe('Agent score question', { tag: ['@cloud', '@ui'] }, () => {
  test.describe('for a sampled person after three finished turns', () => {
    test.use({ initialLocalStorage: SAMPLED_AFTER_THREE_TURNS })

    test('asks inside the open panel, sends the score, and does not ask again', async ({
      agentPanel,
      page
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
          page.evaluate(() =>
            localStorage.getItem('Comfy.AgentPanel.npsLastShownAt')
          )
        )
        .not.toBeNull()

      await agentPanel.close()
      await agentPanel.open()
      await expect(
        agentPanel.composerStack.getByTestId('agent-nps-card')
      ).toHaveCount(0)
    })
  })

  test.describe('before three finished turns', () => {
    test.use({
      initialLocalStorage: {
        ...SAMPLED_AFTER_THREE_TURNS,
        'Comfy.AgentPanel.npsCompletedTurns': '2'
      }
    })

    test('stays out of the panel', async ({ agentPanel }) => {
      await agentPanel.open()
      await expect(agentPanel.composer).toBeVisible()
      await expect(
        agentPanel.composerStack.getByTestId('agent-nps-card')
      ).toHaveCount(0)
    })
  })
})
