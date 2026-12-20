import { expect } from '@playwright/test'

import {
  APPROVAL_RUN_OPTION_ID,
  RUN_APPROVAL_EVENT,
  TURN_IN_PROGRESS_MESSAGE,
  agentTurnLockTest as test,
} from '@e2e/fixtures/agentTurnLockFixture'

test.describe.configure({ timeout: 120_000 })
test.use({ connectWebSocketToServer: false })

test.describe(
  'Agent approval ask across a transient websocket reconnect',
  { tag: ['@cloud', '@ui'] },
  () => {
    const PROMPT = 'build an img2img workflow and then turn it into img2video'

    test.beforeEach(async ({ turnLock }) => {
      await turnLock.openOnBlankWorkflow()
      await turnLock.startTurn(PROMPT)
    })

    test('restores and answers an earlier row’s approval after a socket drop', async ({
      turnLock,
    }) => {
      const nextPrompt = 'now raise the video length to 48 frames'

      const reconnected =
        await test.step('the turn parks on an approval whose frame never arrives', async () => {
          turnLock.parkOnApproval({ followedByStreamingRow: true })
          await expect(turnLock.approvalCard).toHaveCount(0)
          return turnLock.dropSocket()
        })

      await test.step('the approval surfaces without a reload', async () => {
        await expect(turnLock.approvalCard).toBeVisible({ timeout: 30_000 })
        await expect(turnLock.approvalWorkflowLink).toBeVisible()
        await expect(turnLock.stopButton).toBeVisible()
      })

      await test.step('answering it reaches the server', async () => {
        await turnLock.runApprovalButton.click()

        await expect
          .poll(() => turnLock.answeredAsks(), {
            message:
              'the server recorded an answer; its route 404s every ask id but the parked one',
          })
          .toEqual([APPROVAL_RUN_OPTION_ID])

        turnLock.resolveApproval(reconnected)
        await expect(turnLock.approvalCard).toHaveCount(0)
      })

      await test.step('the thread is usable again', async () => {
        turnLock.finishTurn(reconnected)
        await expect(turnLock.sendButton).toBeVisible()

        await turnLock.composer.fill(nextPrompt)
        await turnLock.sendButton.click()

        await expect
          .poll(() => turnLock.postAttempts(), {
            message:
              'the second post reached the server, so a missing turn-in-progress alert is meaningful',
          })
          .toBeGreaterThanOrEqual(2)
        await expect(turnLock.userBubbles).toHaveCount(2)
        await expect(turnLock.userBubbles.last()).toHaveText(nextPrompt)
        await expect(
          turnLock.panel
            .getByRole('alert')
            .filter({ hasText: TURN_IN_PROGRESS_MESSAGE }),
        ).toHaveCount(0)
        expect(turnLock.rejectedPosts()).toBe(0)
      })
    })

    test('waits to show the next recovered approval until the current answer settles', async ({
      turnLock,
      page,
    }) => {
      let releaseAnswer = () => {}
      const answerResponse = new Promise<void>((resolve) => {
        releaseAnswer = resolve
      })
      const answerRoute = '**/api/agent/threads/*/asks/*/answer'
      await page.route(answerRoute, async (route) => {
        await answerResponse
        await route.fulfill({
          json: { status: 'answered', selected: [APPROVAL_RUN_OPTION_ID] },
        })
      })

      turnLock.holdNextTranscript()
      const reconnected = await turnLock.dropSocket()
      try {
        await turnLock.waitForHeldTranscript()
        turnLock.push(reconnected, RUN_APPROVAL_EVENT)
        const answerStarted = page.waitForRequest(answerRoute)
        await turnLock.runApprovalButton.click()
        await answerStarted
        await expect(turnLock.runApprovalButton).toBeDisabled()
        turnLock.primePendingAsk({
          ...RUN_APPROVAL_EVENT,
          data: { ...RUN_APPROVAL_EVENT.data, ask_id: 'next-run-approval' },
        })

        let recoveryResponses = 0
        const confirmedReplacement = page.waitForResponse(
          (response) =>
            response.request().method() === 'GET' &&
            new URL(response.url()).pathname.endsWith('/messages') &&
            ++recoveryResponses === 3,
        )
        turnLock.releaseHeldTranscript()
        await (await confirmedReplacement).finished()
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => resolve()),
              ),
            ),
        )
        await expect(turnLock.approvalCard).toHaveCount(1)
        await expect(turnLock.runApprovalButton).toBeDisabled()
      } finally {
        turnLock.releaseHeldTranscript()
        releaseAnswer()
      }

      turnLock.resolveApproval(reconnected)
      await expect(turnLock.runApprovalButton).toBeEnabled({ timeout: 20_000 })
      const nextAnswer = page.waitForRequest(
        '**/api/agent/threads/*/asks/next-run-approval/answer',
      )
      await turnLock.runApprovalButton.click()
      await nextAnswer
    })

    test('does not redraw an approval the socket already delivered', async ({
      turnLock,
      page,
    }) => {
      turnLock.parkOnApproval()
      turnLock.push(await turnLock.liveSocket(), RUN_APPROVAL_EVENT)
      await expect(turnLock.approvalCard).toBeVisible()
      let recoveryResponses = 0
      const secondRecoveryResponse = page.waitForResponse((response) => {
        const request = response.request()
        if (
          request.method() !== 'GET' ||
          !new URL(response.url()).pathname.endsWith('/messages')
        )
          return false
        return ++recoveryResponses === 2
      })

      await turnLock.dropSocket()

      await secondRecoveryResponse
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      )
      await expect(turnLock.approvalCard).toHaveCount(1)
      await expect(turnLock.runApprovalButton).toHaveCount(1)
    })
  },
)
