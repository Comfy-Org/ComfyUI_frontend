import {
  RUN_APPROVAL_EVENT,
  RUN_APPROVAL_RESOLVED_EVENT,
  agentTurnLockTest as test,
} from '@e2e/fixtures/agentTurnLockFixture'
import { TestIds } from '@e2e/fixtures/selectors'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

test.describe.configure({ timeout: 120_000 })
test.use({ connectWebSocketToServer: false })

test.describe(
  'approval ask recovery across socket drop and refresh',
  { tag: ['@cloud', '@ui'] },
  () => {
    const PROMPT = 'turn this image into a video'

    test.beforeEach(async ({ turnLock }) => {
      await turnLock.openOnBlankWorkflow()
      await turnLock.startTurn(PROMPT)
    })

    test('the approval card reaches the panel after a reconnect', async ({
      turnLock,
    }) => {
      const reconnected = await turnLock.dropSocket()

      await expect(turnLock.userBubbles).toHaveText([PROMPT])

      turnLock.push(reconnected, RUN_APPROVAL_EVENT)
      expect(turnLock.pendingAskIsPrimed()).toBe(false)

      await expect(
        turnLock.panel.getByText(enMessages.agent.runApproval.question),
      ).toBeVisible()
      await expect(turnLock.runApprovalButton).toBeVisible()
    })

    test('the user can answer the ask that arrived after the reconnect', async ({
      turnLock,
    }) => {
      const reconnected = await turnLock.dropSocket()
      await expect(turnLock.userBubbles).toHaveText([PROMPT])
      turnLock.push(reconnected, RUN_APPROVAL_EVENT)
      expect(turnLock.pendingAskIsPrimed()).toBe(false)

      await turnLock.runApprovalButton.click({ timeout: 10_000 })
      await expect.poll(() => turnLock.answeredAsks()).toEqual(['run'])
    })

    test('positive control: the same ask renders when the socket never drops', async ({
      turnLock,
    }) => {
      const live = await turnLock.liveSocket()

      turnLock.push(live, RUN_APPROVAL_EVENT)
      expect(turnLock.pendingAskIsPrimed()).toBe(false)

      await expect(
        turnLock.panel.getByText(enMessages.agent.runApproval.question),
      ).toBeVisible()
      await turnLock.runApprovalButton.click()
      await expect.poll(() => turnLock.answeredAsks()).toEqual(['run'])
    })

    test('a late approval across panel remount belongs only to its original chat', async ({
      page,
      turnLock,
    }) => {
      await turnLock.minimizePanel()
      turnLock.holdNextTranscript()
      try {
        await turnLock.beginRestorePanel()
        await turnLock.waitForHeldTranscript()
        await expect(turnLock.approvalCard).toHaveCount(0)

        await test.step('push the approval while the remounted panel is still restoring a transcript that predates it', async () => {
          turnLock.push(await turnLock.liveSocket(), RUN_APPROVAL_EVENT)
          await page.evaluate(
            () =>
              new Promise<void>((resolve) =>
                requestAnimationFrame(() =>
                  requestAnimationFrame(() => resolve()),
                ),
              ),
          )
        })
      } finally {
        turnLock.releaseHeldTranscript()
      }

      await expect(turnLock.userBubbles).toHaveText([PROMPT])
      await expect(turnLock.approvalCard).toHaveCount(1)
      await expect(turnLock.runApprovalButton).toBeEnabled()

      turnLock.parkOnApproval()
      await turnLock.selectHistoryThread('Earlier workflow')
      await expect(turnLock.userBubbles).toHaveText([
        'show my earlier workflow',
      ])
      await expect(turnLock.approvalCard).toHaveCount(0)
      await expect(turnLock.runApprovalButton).toHaveCount(0)

      await turnLock.selectHistoryThread('Audio workflow')
      await expect(turnLock.userBubbles).toHaveText([PROMPT])
      await expect(turnLock.approvalCard).toHaveCount(1)
      await turnLock.runApprovalButton.click()
      await expect.poll(() => turnLock.answeredAsks()).toEqual(['run'])
      turnLock.resolveApproval(await turnLock.liveSocket())
      await expect(turnLock.approvalCard).toHaveCount(0)
    })

    test('a refresh restores the persisted approval ask', async ({
      page,
      turnLock,
    }) => {
      turnLock.primePendingAsk(RUN_APPROVAL_EVENT)

      await page.reload()
      await expect(
        page.getByTestId(TestIds.topbar.integratedTabBarActions),
      ).toHaveAttribute('data-agent-gate-settled', 'true', { timeout: 30_000 })
      await expect(turnLock.panel).toBeVisible({ timeout: 30_000 })
      await expect(
        turnLock.panel.getByText(enMessages.agent.runApproval.question),
      ).toBeVisible({ timeout: 30_000 })

      await turnLock.runApprovalButton.click({ timeout: 10_000 })
      await expect
        .poll(() => turnLock.answeredAsks(), { timeout: 10_000 })
        .toEqual(['run'])

      turnLock.push(await turnLock.liveSocket(), RUN_APPROVAL_RESOLVED_EVENT)
      await expect(turnLock.runApprovalButton).toBeHidden({ timeout: 10_000 })
      expect(turnLock.answeredAsks()).toEqual(['run'])
    })
  },
)
