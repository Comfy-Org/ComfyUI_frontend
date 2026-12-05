import { expect } from '@playwright/test'

import { tabChatTransitionsTest as test } from '@e2e/fixtures/agentTabChatTransitionsFixture'

test.describe('Agent turn wait UX', { tag: ['@cloud', '@agent'] }, () => {
  test('shows own-limit notice with limit copy, keeps Send enabled, persists dismiss across tab switch and remount, reappears on new episode, and clears on work', async ({
    tabChats
  }) => {
    await test.step('own-limit wait shows fallback copy, hourglass row, and busy tab indicator', async () => {
      await tabChats.panel.sendMessage('Wait on own limit')
      await expect(tabChats.working(0)).toBeVisible()

      await expect(async () => {
        tabChats.sendTurnStatus(0, { reason: 'turn_user_full' })
        await expect(tabChats.panel.turnWaitNotice).toBeVisible({
          timeout: 1_000
        })
        await expect(tabChats.panel.turnWaitNotice).toHaveText(
          'Your agents are all busy. This starts when one of them finishes.',
          { timeout: 1_000 }
        )
        await expect(tabChats.panel.turnWaitStartingRow).toBeVisible({
          timeout: 1_000
        })
      }).toPass({ timeout: 5_000 })
      await expect(tabChats.working(0)).toBeVisible()
    })

    await test.step('limit present updates plural and singular notice copy', async () => {
      await expect(async () => {
        tabChats.sendTurnStatus(0, { reason: 'turn_user_full', limit: 4 })
        await expect(tabChats.panel.turnWaitNotice).toHaveText(
          '4 agents are working. This starts when one of them finishes.',
          { timeout: 1_000 }
        )
      }).toPass({ timeout: 5_000 })

      await expect(async () => {
        tabChats.sendTurnStatus(0, { reason: 'turn_user_full', limit: 1 })
        await expect(tabChats.panel.turnWaitNotice).toHaveText(
          '1 agent is working. This starts when it finishes.',
          { timeout: 1_000 }
        )
      }).toPass({ timeout: 5_000 })
    })

    await test.step('Send stays enabled while waiting and queues a follow-up', async () => {
      await tabChats.panel.composer.fill('Follow-up while waiting')
      await expect(tabChats.panel.stopButton).toHaveCount(0)
      await expect(tabChats.panel.sendButton).toBeEnabled()
      await tabChats.panel.sendButton.click()
      await expect(
        tabChats.panel.composerStack.getByText('Follow-up while waiting')
      ).toBeVisible()
      await expect(tabChats.panel.turnWaitNotice).toBeVisible()
    })

    await test.step('dismissing the notice keeps the hourglass row and persists across tab switch and panel remount', async () => {
      await tabChats.panel.turnWaitNoticeDismissButton.click()
      await expect(tabChats.panel.turnWaitNotice).toBeHidden()
      await expect(tabChats.panel.turnWaitStartingRow).toBeVisible()

      await tabChats.tab(1).click()
      await expect(tabChats.panel.turnWaitNotice).toBeHidden()
      await expect(tabChats.panel.turnWaitStartingRow).toHaveCount(0)
      await tabChats.tab(0).click()
      await expect(tabChats.panel.turnWaitNotice).toBeHidden()
      await expect(tabChats.panel.turnWaitStartingRow).toBeVisible()

      await tabChats.panel.close()
      await tabChats.panel.open()
      await expect(tabChats.panel.stopButton).toBeVisible()
      await expect(async () => {
        tabChats.sendTurnStatus(0, { reason: 'turn_user_full', limit: 1 })
        await expect(tabChats.panel.turnWaitStartingRow).toBeVisible({
          timeout: 1_000
        })
        await expect(tabChats.panel.turnWaitNotice).toBeHidden({
          timeout: 1_000
        })
      }).toPass({ timeout: 5_000 })
    })

    await test.step('work clears the wait and a subsequent wait episode resurfaces the notice', async () => {
      tabChats.sendThinking(0, 'Reviewing workflow graph')
      await expect(tabChats.panel.turnWaitStartingRow).toHaveCount(0)
      await expect(tabChats.panel.turnWaitNotice).toBeHidden()

      await expect(async () => {
        tabChats.sendTurnStatus(0, { reason: 'queue_position', limit: 4 })
        await expect(tabChats.panel.turnWaitNotice).toBeVisible({
          timeout: 1_000
        })
        await expect(tabChats.panel.turnWaitNotice).toHaveText(
          '4 agents are working. This starts when one of them finishes.',
          { timeout: 1_000 }
        )
        await expect(tabChats.panel.turnWaitStartingRow).toBeVisible({
          timeout: 1_000
        })
      }).toPass({ timeout: 5_000 })
    })

    await test.step('starting reply clears both surfaces and completing settles the turn', async () => {
      tabChats.sendDelta(0, 'First reply ready.')
      await expect(tabChats.panel.turnWaitNotice).toBeHidden()
      await expect(tabChats.panel.turnWaitStartingRow).toHaveCount(0)
      await expect(
        tabChats.panel.conversation.getByText('First reply ready.')
      ).toBeVisible()

      tabChats.complete(0)
      await expect(
        tabChats.panel.userMessageBubbles.filter({
          hasText: 'Follow-up while waiting'
        })
      ).toBeVisible()
      await expect(
        tabChats.panel.conversation.getByText('Thinking...', { exact: true })
      ).toBeVisible()
      tabChats.sendDelta(0, 'Queued follow-up done.')
      await expect(
        tabChats.panel.conversation.getByText('Queued follow-up done.')
      ).toBeVisible()
      tabChats.complete(0)
      await tabChats.panel.expectTurnSettled()
      await expect(tabChats.working(0)).toHaveCount(0)
    })
  })

  test('shows row only for shared waits, suppresses wait surfaces during an open ask, and preserves wait across background stash and resume', async ({
    tabChats
  }) => {
    await test.step('shared fleet and unknown wait reasons show hourglass row without composer notice', async () => {
      await tabChats.panel.sendMessage('Wait on shared capacity')
      await expect(tabChats.working(0)).toBeVisible()

      await expect(async () => {
        tabChats.sendTurnStatus(0, { reason: 'fleet_capacity', limit: 4 })
        await expect(tabChats.panel.turnWaitBusyRow).toBeVisible({
          timeout: 1_000
        })
        await expect(tabChats.panel.turnWaitNotice).toBeHidden({
          timeout: 1_000
        })
      }).toPass({ timeout: 5_000 })

      await expect(async () => {
        tabChats.sendTurnStatus(0, { reason: 'turn_user_full', limit: 4 })
        await expect(tabChats.panel.turnWaitNotice).toBeVisible({
          timeout: 1_000
        })
        await expect(tabChats.panel.turnWaitStartingRow).toBeVisible({
          timeout: 1_000
        })
      }).toPass({ timeout: 5_000 })

      await expect(async () => {
        tabChats.sendTurnStatus(0, { reason: 'unknown_future_reason' })
        await expect(tabChats.panel.turnWaitNotice).toBeHidden({
          timeout: 1_000
        })
        await expect(tabChats.panel.turnWaitBusyRow).toBeVisible({
          timeout: 1_000
        })
      }).toPass({ timeout: 5_000 })
    })

    await test.step('an open ask card suppresses both wait surfaces', async () => {
      tabChats.sendAsk(0, 'ask-wait-suppression', 'Which style should I try?')
      await expect(
        tabChats.panel.conversation.getByText('Which style should I try?')
      ).toBeVisible()

      await expect(async () => {
        tabChats.sendTurnStatus(0, { reason: 'turn_user_full', limit: 4 })
        await expect(tabChats.panel.turnWaitNotice).toBeHidden({
          timeout: 1_000
        })
        await expect(tabChats.panel.turnWaitStartingRow).toHaveCount(0, {
          timeout: 1_000
        })
        await expect(tabChats.panel.turnWaitBusyRow).toHaveCount(0, {
          timeout: 1_000
        })
      }).toPass({ timeout: 5_000 })

      tabChats.resolveAsk(0, 'ask-wait-suppression', ['oil'])
      await expect(async () => {
        tabChats.sendTurnStatus(0, { reason: 'turn_user_full', limit: 4 })
        await expect(tabChats.panel.turnWaitNotice).toBeVisible({
          timeout: 1_000
        })
        await expect(tabChats.panel.turnWaitStartingRow).toBeVisible({
          timeout: 1_000
        })
      }).toPass({ timeout: 5_000 })
    })

    await test.step('stashing an active wait and receiving a wait in the background both survive tab resume', async () => {
      await tabChats.tab(1).click()
      await expect(tabChats.working(0)).toBeVisible()
      await expect(tabChats.panel.turnWaitNotice).toBeHidden()
      await expect(tabChats.panel.turnWaitStartingRow).toHaveCount(0)

      await tabChats.panel.sendMessage('Background wait turn')
      await expect(tabChats.working(1)).toBeVisible()
      await tabChats.tab(0).click()
      await expect(tabChats.panel.turnWaitNotice).toBeVisible()
      await expect(tabChats.panel.turnWaitNotice).toHaveText(
        '4 agents are working. This starts when one of them finishes.'
      )
      await expect(tabChats.panel.turnWaitStartingRow).toBeVisible()

      await expect(async () => {
        tabChats.sendTurnStatus(1, { reason: 'turn_user_full', limit: 2 })
        await expect(tabChats.panel.turnWaitNotice).toHaveText(
          '4 agents are working. This starts when one of them finishes.',
          { timeout: 1_000 }
        )
      }).toPass({ timeout: 5_000 })

      await tabChats.tab(1).click()
      await expect(tabChats.panel.turnWaitNotice).toBeVisible()
      await expect(tabChats.panel.turnWaitNotice).toHaveText(
        '2 agents are working. This starts when one of them finishes.'
      )
      await expect(tabChats.panel.turnWaitStartingRow).toBeVisible()

      tabChats.complete(0)
      tabChats.complete(1)
      await tabChats.panel.expectTurnSettled()
    })
  })
})
