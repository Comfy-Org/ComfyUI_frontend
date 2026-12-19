import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import { agentLostSendTest as test } from '@e2e/fixtures/agentLostSendFixture'
import { askIdFor } from '@e2e/fixtures/data/agent/agentAskFrames'

const askId = askIdFor('call-style')
const lostSend = {
  prompt: 'Paint a landscape.',
  askId,
  question: 'Which style should I use?',
  replacement: 'Make it a portrait instead.',
  reply: 'Switching to a portrait.'
}
const { agent } = enMessages

test.describe(
  'A message sent over an open question whose response is lost',
  { tag: ['@cloud', '@agent'] },
  () => {
    test('gives the question back without a click when the chat can be read', async ({
      loseSendOverQuestion
    }) => {
      const { panel, card, answer, answers, posts } =
        await loseSendOverQuestion({ ...lostSend, server: 'waiting' })

      await expect(panel.getByTestId('pending-send-error')).toHaveText(
        agent.sendNotReceived
      )
      await expect(card).not.toContainText(agent.askDismissed)

      await answer(lostSend.question, 'Ink sketch')
      await expect
        .poll(() => answers().map(({ body }) => body))
        .toEqual([expect.objectContaining({ selected: ['ink'] })])
      expect(posts()).toBe(1)
    })

    test('gives the question back once a check shows the agent still waits on it', async ({
      loseSendOverQuestion
    }) => {
      const { panel, card, checkAgain, answer, answers, posts, serverIs } =
        await loseSendOverQuestion(lostSend)
      const failure = panel.getByTestId('pending-send-error')

      await expect(failure).toHaveText(agent.sendCheckFailed)
      await expect(card).toContainText(agent.askDismissed)
      await expect(
        panel.getByRole('button', { name: enMessages.g.retry })
      ).toHaveCount(0)

      serverIs('waiting')
      await checkAgain.click()
      await expect(failure).toHaveText(agent.sendNotReceived)
      await expect(card).not.toContainText(agent.askDismissed)

      await answer(lostSend.question, 'Ink sketch')
      await expect
        .poll(() => answers().map(({ body }) => body))
        .toEqual([expect.objectContaining({ selected: ['ink'] })])
      expect(posts()).toBe(1)
    })

    test('shows the message and its reply once a check shows the agent had taken it', async ({
      loseSendOverQuestion
    }) => {
      const { panel, card, checkAgain, answers, posts, serverIs } =
        await loseSendOverQuestion(lostSend)
      const failure = panel.getByTestId('pending-send-error')

      await expect(failure).toHaveText(agent.sendCheckFailed)
      await expect(card).toContainText(agent.askDismissed)

      serverIs('taken')
      await checkAgain.click()

      await expect(panel.getByText(lostSend.reply)).toBeVisible()
      await expect(panel.getByText(lostSend.replacement)).toHaveCount(1)
      await expect(card).toHaveCount(0)
      await expect(failure).toHaveCount(0)
      await expect(checkAgain).toHaveCount(0)
      expect(posts()).toBe(1)
      expect(answers()).toEqual([])
    })
  }
)
