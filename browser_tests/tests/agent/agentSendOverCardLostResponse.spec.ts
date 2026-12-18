import type { Route } from '@playwright/test'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import {
  RUN_APPROVAL_EVENT,
  agentTurnLockTest as test
} from '@e2e/fixtures/agentTurnLockFixture'

// A message sent over an open approval card dismisses the card before the
// POST goes out. When that POST gets no answer and the reload meant to settle
// it fails too, the client cannot tell whether the agent took the message:
// reopening the card could race a replacement the server accepted, and
// leaving it greyed strands the user with Stop as the only way out. The
// failed message offers "Check again", which reloads the chat and lets the
// server's transcript decide.
test.describe.configure({ timeout: 120_000 })
test.use({ connectWebSocketToServer: false })

test.describe(
  'send over an approval card with a lost response',
  { tag: ['@cloud', '@ui'] },
  () => {
    const PROMPT = 'turn this image into a video'
    const REPLACEMENT = 'make it red instead'
    const MESSAGES_ROUTE = '**/api/agent/threads/*/messages'

    test('keeps the card paused, then reopens it from the transcript on Check again', async ({
      page,
      turnLock
    }) => {
      await turnLock.openOnBlankWorkflow()
      await turnLock.startTurn(PROMPT)
      turnLock.parkOnApproval()
      turnLock.push(await turnLock.liveSocket(), RUN_APPROVAL_EVENT)
      await expect(turnLock.runApprovalButton).toBeVisible()
      const postsBefore = turnLock.postAttempts()

      const offline = (route: Route) => route.abort('internetdisconnected')
      await page.route(MESSAGES_ROUTE, offline)

      await test.step('the send and the reload both fail', async () => {
        await turnLock.composer.fill(REPLACEMENT)
        await turnLock.sendButton.click()
        await expect(
          turnLock.panel.getByText(enMessages.agent.askSendUnconfirmed, {
            exact: true
          })
        ).toBeVisible({ timeout: 15_000 })
        await expect(
          turnLock.panel.getByText(enMessages.agent.askDismissed, {
            exact: true
          })
        ).toBeVisible()
        await expect(turnLock.runApprovalButton).toBeHidden()
      })

      await test.step('Check again reloads instead of re-sending', async () => {
        await page.unroute(MESSAGES_ROUTE, offline)
        await turnLock.panel
          .getByRole('button', { name: enMessages.agent.checkAgain })
          .click()
        await expect(turnLock.runApprovalButton).toBeVisible()
        await expect(
          turnLock.panel.getByText(enMessages.agent.askSendNotReceived, {
            exact: true
          })
        ).toBeVisible()
        await expect(
          turnLock.panel.getByRole('button', {
            name: enMessages.agent.checkAgain
          })
        ).toBeHidden()
        expect(turnLock.postAttempts()).toBe(postsBefore)
      })

      await test.step('the reopened card still answers', async () => {
        await turnLock.runApprovalButton.click()
        await expect.poll(() => turnLock.answeredAsks()).toEqual(['run'])
      })
    })
  }
)
