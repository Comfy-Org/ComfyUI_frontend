import type { AgentThreadListResponse } from '@comfyorg/ingest-types'
import { agentConsentAccountSwitchTest } from '@e2e/fixtures/agentConsentAccountSwitchFixture'
import { dismissErrorOverlay } from '@e2e/fixtures/helpers/ErrorsTabHelper'
import { TestIds } from '@e2e/fixtures/selectors'
import {
  CONFIRM_ATTEMPTS,
  FAILED_PROMPT,
  FAILED_READ_ATTEMPTS,
  HELD_THREAD_ID,
  NEWER_PROMPT,
  NEWER_TURN_ID,
  NODE_ASK_PROMPT,
  OTHER_THREAD_ID,
  OTHER_TURN_ID,
  QUEUED_PROMPT,
  RUNNING_PROMPT,
  TURN_ID,
  acceptConsentForEveryAccount,
  askNode,
  cancelAnswer,
  clickStopIfShown,
  doneFrame,
  doneFrameFor,
  dropSignInInAnotherTab,
  endedRows,
  expectHeldUntilMatchingCompletion,
  expectQueueDroppedForNewAccount,
  expectReadsQuiet,
  expectRemountReadSettled,
  heldThenClosed,
  heldThroughOutage,
  logTranscriptReads,
  mostReadsInFlight,
  newTurn,
  nextFrames,
  postedContents,
  queueBehindRunningTurn,
  reconnectSocket,
  remountIntoOutage,
  reopenUnreadable,
  serveTranscript,
  stopWhileUnreadable,
  threadIdOf,
  transcriptRows,
} from '@e2e/fixtures/utils/agentQueuedReconnect'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { webSocketFixture } from '@e2e/fixtures/ws'
import {
  MESSAGE_DONE_EVENT,
  pushAgentEvent,
} from '@e2e/tests/agent/agentPanelMocks'
import { expect, mergeTests } from '@playwright/test'
import type { Request, Route } from '@playwright/test'

const test = mergeTests(agentConsentAccountSwitchTest, webSocketFixture)

test.describe(
  'Agent queued prompt when the transcript read fails across a reconnect',
  {
    tag: ['@cloud', '@agent'],
    annotation: {
      type: 'issue',
      description: 'https://linear.app/comfyorg/issue/FRONT-5470',
    },
  },
  () => {
    test.use({ agentConsentWebSession: false, connectWebSocketToServer: false })
    test.setTimeout(120_000)

    test.describe(
      'r5059804866 alternate sends',
      {
        annotation: [
          {
            type: 'source',
            description:
              'https://github.com/Comfy-Org/ComfyUI_frontend/pull/26089#discussion_r5059804866',
          },
        ],
      },
      () => {
        test.use({
          initialSettings: { 'Comfy.Canvas.SelectionToolbox': true },
          viewport: { width: 1440, height: 900 },
        })

        test('retry waits for matching completion during a 503', async ({
          comfyPage,
          agentPanel,
          postedMessages,
          getAgentSocket,
          page,
        }) => {
          await acceptConsentForEveryAccount(page)
          const turn = newTurn()
          const queue = agentPanel.root.getByTestId('agent-prompt-queue')
          const retry = agentPanel.retryPendingButton
          await comfyPage.featureFlags.setServerFlagsPersistent({
            agent: { state: 'ready' },
          })
          await agentPanel.open()
          let fail = true
          await page.route('**/api/agent/threads/*/messages', (route) => {
            if (!fail || route.request().method() !== 'POST')
              return route.fallback()
            fail = false
            return route.fulfill({ status: 500, body: 'Unavailable' })
          })
          await agentPanel.sendMessage(FAILED_PROMPT)
          await expect(retry).toBeEnabled()
          await remountIntoOutage(
            comfyPage,
            agentPanel,
            page,
            turn,
            postedMessages,
            queue,
          )
          await expect(retry).toBeDisabled()
          await expectHeldUntilMatchingCompletion(
            agentPanel,
            turn,
            postedMessages,
            queue,
            getAgentSocket,
          )
          await expect(retry).toBeEnabled()
          await retry.click()
          await expect
            .poll(() => postedContents(postedMessages))
            .toEqual([RUNNING_PROMPT, QUEUED_PROMPT, FAILED_PROMPT])
        })

        test('node ask waits for matching completion during a 503', async ({
          comfyPage,
          agentPanel,
          postedMessages,
          getAgentSocket,
          page,
        }) => {
          await acceptConsentForEveryAccount(page)
          const turn = newTurn()
          const queue = agentPanel.root.getByTestId('agent-prompt-queue')
          await remountIntoOutage(
            comfyPage,
            agentPanel,
            page,
            turn,
            postedMessages,
            queue,
          )
          await askNode(comfyPage, page)
          await expect(agentPanel.composer).toContainText(NODE_ASK_PROMPT)
          await expectHeldUntilMatchingCompletion(
            agentPanel,
            turn,
            postedMessages,
            queue,
            getAgentSocket,
          )
          await agentPanel.composer.fill('')
          await askNode(comfyPage, page)
          await expect
            .poll(() => postedContents(postedMessages))
            .toEqual([RUNNING_PROMPT, QUEUED_PROMPT, NODE_ASK_PROMPT])
        })
      },
    )

    for (const mode of ['ok', '503', 'network'] as const) {
      test(`holds the queued prompt until the turn completes, then sends it once (${mode})`, async ({
        comfyPage,
        agentPanel,
        postedMessages,
        getAgentSocket,
        page,
      }) => {
        await acceptConsentForEveryAccount(page)
        const turn = newTurn()
        const queue = agentPanel.root.getByTestId('agent-prompt-queue')

        await test.step('a turn runs and a follow-up is queued', async () => {
          await comfyPage.featureFlags.setServerFlagsPersistent({
            agent: { state: 'ready' },
          })
          await agentPanel.open()
          await serveTranscript(page, mode, turn)
          await agentPanel.sendMessage(RUNNING_PROMPT)
          await expect.poll(() => postedMessages.length).toBe(1)
          await expect(agentPanel.stopButton).toBeVisible()
          await agentPanel.composer.fill(QUEUED_PROMPT)
          await agentPanel.sendButton.click()
          await expect(queue).toContainText(QUEUED_PROMPT)
        })

        await test.step('sign-in drops in another tab and the panel remounts', async () => {
          turn.failing = true
          const readsBefore = turn.reads
          await dropSignInInAnotherTab(page)
          await expect.poll(() => turn.reads).toBeGreaterThan(readsBefore)
          await expectRemountReadSettled(page, mode, turn, agentPanel.root)
        })

        await test.step('the queued prompt waits while the turn runs', async () => {
          await expect(queue).toContainText(QUEUED_PROMPT)
          await expect(agentPanel.stopButton).toBeVisible()
          expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])
        })

        await test.step('the reconnect re-reads the held turn and still holds', async () => {
          await expect
            .poll(() => turn.failedReads, { timeout: 30_000 })
            .toBe(FAILED_READ_ATTEMPTS[mode] * (1 + CONFIRM_ATTEMPTS))
          await nextFrames(page)
          await expect(queue).toContainText(QUEUED_PROMPT)
          expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])
        })

        await test.step('the turn completes and the queued prompt sends once', async () => {
          turn.done = true
          pushAgentEvent(await getAgentSocket(), MESSAGE_DONE_EVENT)
          await expect
            .poll(() => postedContents(postedMessages))
            .toEqual([RUNNING_PROMPT, QUEUED_PROMPT])
          await expect(queue).toHaveCount(0)
        })
      })
    }

    for (const cancel of [202, 404, 409] as const) {
      test(`Stop keeps the queued prompt held while the transcript stays unreadable (cancel ${cancel})`, async ({
        comfyPage,
        agentPanel,
        postedMessages,
        page,
      }) => {
        const { turn, queue } = await stopWhileUnreadable(
          comfyPage,
          agentPanel,
          page,
          postedMessages,
          cancel,
        )
        expect(turn.done).toBe(false)
        await expect(queue).toContainText(QUEUED_PROMPT)
        await expect(agentPanel.stopButton).toBeVisible()
        expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])
      })
    }

    test('after an accepted Stop, the turn completion frame releases the queued prompt once', async ({
      comfyPage,
      agentPanel,
      postedMessages,
      getAgentSocket,
      page,
    }) => {
      const { turn, queue } = await stopWhileUnreadable(
        comfyPage,
        agentPanel,
        page,
        postedMessages,
        202,
      )
      await expect(queue).toContainText(QUEUED_PROMPT)
      turn.done = true
      pushAgentEvent(await getAgentSocket(), MESSAGE_DONE_EVENT)
      await expect
        .poll(() => postedContents(postedMessages))
        .toEqual([RUNNING_PROMPT, QUEUED_PROMPT])
      await expect(queue).toHaveCount(0)
    })

    for (const cancel of [404, 409] as const) {
      test(`after Stop answers ${cancel}, a terminal transcript releases the queued prompt once`, async ({
        comfyPage,
        agentPanel,
        postedMessages,
        page,
      }) => {
        const { turn, queue, canceled } = await stopWhileUnreadable(
          comfyPage,
          agentPanel,
          page,
          postedMessages,
          cancel,
        )
        await expect(queue).toContainText(QUEUED_PROMPT)
        turn.done = true
        turn.failing = false
        await expect
          .poll(
            async () => {
              await clickStopIfShown(agentPanel)
              return postedContents(postedMessages)
            },
            { timeout: 30_000, intervals: [500] },
          )
          .toEqual([RUNNING_PROMPT, QUEUED_PROMPT])
        await expect(queue).toHaveCount(0)
        expect(canceled.length).toBeLessThanOrEqual(2)
      })
    }

    test('a confirming read that answers after its deadline is discarded, and Stop is not sent twice at once', async ({
      comfyPage,
      agentPanel,
      postedMessages,
      page,
    }) => {
      await acceptConsentForEveryAccount(page)
      const turn = newTurn()
      const queue = agentPanel.root.getByTestId('agent-prompt-queue')
      const canceled: Route[] = []
      await page.route('**/api/agent/threads/*/messages/*/cancel', (route) => {
        canceled.push(route)
        return canceled.length === 1
          ? route.fulfill(cancelAnswer(202))
          : undefined
      })

      await queueBehindRunningTurn(
        comfyPage,
        agentPanel,
        page,
        turn,
        postedMessages,
        queue,
      )
      turn.failing = true
      await dropSignInInAnotherTab(page)
      await expectRemountReadSettled(page, '503', turn, agentPanel.root)
      await expectReadsQuiet(
        turn,
        FAILED_READ_ATTEMPTS['503'] * (1 + CONFIRM_ATTEMPTS),
      )
      await nextFrames(page)

      turn.parked = []
      const parked = turn.parked
      await agentPanel.stopButton.click()
      await expect
        .poll(
          () => postedMessages.length > 1 || parked.length === CONFIRM_ATTEMPTS,
          { timeout: 30_000 },
        )
        .toBe(true)
      expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])
      await expect
        .poll(
          async () => {
            await agentPanel.stopButton.click()
            return canceled.length
          },
          { timeout: 60_000, intervals: [500] },
        )
        .toBeGreaterThanOrEqual(2)

      turn.done = true
      await Promise.all(
        parked
          .splice(0)
          .map((route) =>
            route.fulfill(jsonRoute(transcriptRows(route, true))),
          ),
      )
      await nextFrames(page)
      await expect(queue).toContainText(QUEUED_PROMPT)
      await expect(agentPanel.stopButton).toBeVisible()
      expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])
      await agentPanel.stopButton.click()
      await nextFrames(page)
      expect(canceled).toHaveLength(2)

      turn.parked = null
      turn.failing = false
      await canceled[1].fulfill(cancelAnswer(202))
      await expect
        .poll(() => postedContents(postedMessages))
        .toEqual([RUNNING_PROMPT, QUEUED_PROMPT])
      await expect(queue).toHaveCount(0)
    })

    test('an account change after a failed read drops the queued prompt instead of sending it', async ({
      comfyPage,
      agentPanel,
      postedMessages,
      getAgentSocket,
      accountSwitch,
      page,
    }) => {
      await acceptConsentForEveryAccount(page)
      const turn = newTurn()
      const queue = agentPanel.root.getByTestId('agent-prompt-queue')
      await queueBehindRunningTurn(
        comfyPage,
        agentPanel,
        page,
        turn,
        postedMessages,
        queue,
      )
      turn.failing = true
      const restoreSignIn = await dropSignInInAnotherTab(page)
      await expectRemountReadSettled(page, '503', turn, agentPanel.root)
      await expect(queue).toContainText(QUEUED_PROMPT)
      expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])

      await restoreSignIn()
      await accountSwitch.signInInAnotherTab('B')
      await expectQueueDroppedForNewAccount(
        page,
        agentPanel,
        queue,
        turn,
        getAgentSocket,
      )
      expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])
    })

    test('an account change while Stop is confirming drops the queued prompt instead of sending it', async ({
      comfyPage,
      agentPanel,
      postedMessages,
      getAgentSocket,
      accountSwitch,
      page,
    }) => {
      await acceptConsentForEveryAccount(page)
      const turn = newTurn()
      const queue = agentPanel.root.getByTestId('agent-prompt-queue')
      const canceled: string[] = []
      await page.route('**/api/agent/threads/*/messages/*/cancel', (route) => {
        canceled.push(new URL(route.request().url()).pathname)
        return route.fulfill(cancelAnswer(202))
      })
      await queueBehindRunningTurn(
        comfyPage,
        agentPanel,
        page,
        turn,
        postedMessages,
        queue,
      )
      turn.failing = true
      const restoreSignIn = await dropSignInInAnotherTab(page)
      await expectRemountReadSettled(page, '503', turn, agentPanel.root)

      const failedBeforeStop = turn.failedReads
      await agentPanel.stopButton.click()
      await expect.poll(() => canceled).toHaveLength(1)
      await expect
        .poll(() => turn.failedReads)
        .toBeGreaterThan(failedBeforeStop)

      await restoreSignIn()
      await accountSwitch.signInInAnotherTab('B')
      await expectQueueDroppedForNewAccount(
        page,
        agentPanel,
        queue,
        turn,
        getAgentSocket,
      )
      expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])
      expect(canceled).toHaveLength(1)
    })

    test('a reconnect during the last confirming read gets one more read, and the queued prompt sends once', async ({
      comfyPage,
      agentPanel,
      postedMessages,
      getAgentSocket,
      nextAgentSocket,
      page,
    }) => {
      await acceptConsentForEveryAccount(page)
      const turn = newTurn()
      const queue = agentPanel.root.getByTestId('agent-prompt-queue')
      await comfyPage.featureFlags.setServerFlagsPersistent({
        agent: { state: 'ready' },
      })
      await agentPanel.open()
      await serveTranscript(page, 'network', turn)
      await agentPanel.sendMessage(RUNNING_PROMPT)
      await expect.poll(() => postedMessages.length).toBe(1)
      await agentPanel.composer.fill(QUEUED_PROMPT)
      await agentPanel.sendButton.click()
      await expect(queue).toContainText(QUEUED_PROMPT)

      turn.failing = true
      await dropSignInInAnotherTab(page)
      await expect
        .poll(() => turn.failedReads, { timeout: 30_000 })
        .toBe(FAILED_READ_ATTEMPTS.network * CONFIRM_ATTEMPTS)
      const parked: Route[] = []
      turn.parked = parked
      await expect.poll(() => parked.length, { timeout: 30_000 }).toBe(1)

      const reconnected = nextAgentSocket()
      await (await getAgentSocket()).close()
      await reconnected
      turn.parked = null
      turn.failing = false
      turn.done = true
      await parked[0].abort('failed')

      await expect
        .poll(() => postedContents(postedMessages), { timeout: 30_000 })
        .toEqual([RUNNING_PROMPT, QUEUED_PROMPT])
      await expect(queue).toHaveCount(0)
      await expectReadsQuiet(turn, 0)
      expect(postedContents(postedMessages)).toEqual([
        RUNNING_PROMPT,
        QUEUED_PROMPT,
      ])
    })

    test(
      'a reconnect while the last confirming read is pending gets a fresh read after it expires, one at a time, and the queued prompt waits for it',
      {
        annotation: [
          {
            type: 'source',
            description:
              'https://github.com/Comfy-Org/ComfyUI_frontend/pull/26089#discussion_r5060369995',
          },
        ],
      },
      async ({
        comfyPage,
        agentPanel,
        postedMessages,
        getAgentSocket,
        nextAgentSocket,
        page,
      }) => {
        await acceptConsentForEveryAccount(page)
        const turn = newTurn()
        const queue = agentPanel.root.getByTestId('agent-prompt-queue')
        await comfyPage.featureFlags.setServerFlagsPersistent({
          agent: { state: 'ready' },
        })
        await agentPanel.open()
        await serveTranscript(page, 'network', turn)
        await agentPanel.sendMessage(RUNNING_PROMPT)
        await expect.poll(() => postedMessages.length).toBe(1)
        await agentPanel.composer.fill(QUEUED_PROMPT)
        await agentPanel.sendButton.click()
        await expect(queue).toContainText(QUEUED_PROMPT)

        turn.failing = true
        await dropSignInInAnotherTab(page)
        await expect
          .poll(() => turn.failedReads, { timeout: 30_000 })
          .toBe(FAILED_READ_ATTEMPTS.network * CONFIRM_ATTEMPTS)
        const parked: Route[] = []
        turn.parked = parked
        await expect.poll(() => parked.length, { timeout: 30_000 }).toBe(1)
        const lastRead = parked[0].request()

        const events = logTranscriptReads(page)

        const reconnected = nextAgentSocket()
        await (await getAgentSocket()).close()
        await reconnected
        turn.parked = null

        await expect
          .poll(
            () =>
              events.some((e) => e.kind === 'end' && e.request === lastRead) &&
              turn.failedReads >
                FAILED_READ_ATTEMPTS.network * CONFIRM_ATTEMPTS,
            { timeout: 30_000 },
          )
          .toBe(true)
        await nextFrames(page)
        await expect(queue).toContainText(QUEUED_PROMPT)
        await expect(agentPanel.stopButton).toBeVisible()
        expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])

        turn.failing = false
        turn.done = true
        await expect
          .poll(() => postedContents(postedMessages), { timeout: 30_000 })
          .toEqual([RUNNING_PROMPT, QUEUED_PROMPT])
        await expect(queue).toHaveCount(0)
        await expectReadsQuiet(turn, 0)
        expect(postedContents(postedMessages)).toEqual([
          RUNNING_PROMPT,
          QUEUED_PROMPT,
        ])

        const lastReadEnd = events.findIndex(
          (e) => e.kind === 'end' && e.request === lastRead,
        )
        const firstNewStart = events.findIndex(
          (e) => e.kind === 'start' && e.request !== lastRead,
        )
        expect(lastReadEnd).toBeGreaterThanOrEqual(0)
        expect(firstNewStart).toBeGreaterThan(lastReadEnd)
        expect(mostReadsInFlight(events, 1)).toBe(1)
      },
    )

    test('a turn that completes while the panel is closed does not hold the queued prompt after reopening', async ({
      comfyPage,
      agentPanel,
      postedMessages,
      agentSocketTracker,
      page,
    }) => {
      await acceptConsentForEveryAccount(page)
      const turn = newTurn()
      const queue = agentPanel.root.getByTestId('agent-prompt-queue')
      await queueBehindRunningTurn(
        comfyPage,
        agentPanel,
        page,
        turn,
        postedMessages,
        queue,
      )
      turn.failing = true
      await dropSignInInAnotherTab(page)
      await expectRemountReadSettled(page, '503', turn, agentPanel.root)
      await expectReadsQuiet(
        turn,
        FAILED_READ_ATTEMPTS['503'] * (1 + CONFIRM_ATTEMPTS),
      )
      await expect(queue).toContainText(QUEUED_PROMPT)

      await agentPanel.close()
      const socket = agentSocketTracker.current()
      expect(socket).toBeDefined()
      pushAgentEvent(socket!, MESSAGE_DONE_EVENT)
      await nextFrames(page)

      await agentPanel.open()
      await expect
        .poll(() => postedContents(postedMessages), { timeout: 30_000 })
        .toEqual([RUNNING_PROMPT, QUEUED_PROMPT])
      await expect(queue).toHaveCount(0)
      await expectReadsQuiet(turn, 0)
      expect(postedContents(postedMessages)).toEqual([
        RUNNING_PROMPT,
        QUEUED_PROMPT,
      ])
    })

    test(
      'a confirming read held past its deadline is canceled, and its late answer does not release the queued prompt',
      {
        annotation: [
          {
            type: 'source',
            description:
              'https://github.com/Comfy-Org/ComfyUI_frontend/pull/26089#discussion_r5061524639',
          },
        ],
      },
      async ({ comfyPage, agentPanel, postedMessages, page }) => {
        await acceptConsentForEveryAccount(page)
        const turn = newTurn()
        const queue = agentPanel.root.getByTestId('agent-prompt-queue')
        const canceled: string[] = []
        await page.route(
          '**/api/agent/threads/*/messages/*/cancel',
          (route) => {
            canceled.push(new URL(route.request().url()).pathname)
            return route.fulfill(cancelAnswer(202))
          },
        )
        const canceledReads: Request[] = []
        page.on('requestfailed', (request) => {
          if (
            request.method() === 'GET' &&
            /\/api\/agent\/threads\/[^/]+\/messages$/.test(
              new URL(request.url()).pathname,
            )
          )
            canceledReads.push(request)
        })

        await queueBehindRunningTurn(
          comfyPage,
          agentPanel,
          page,
          turn,
          postedMessages,
          queue,
        )
        turn.failing = true
        await dropSignInInAnotherTab(page)
        await expectRemountReadSettled(page, '503', turn, agentPanel.root)
        await expectReadsQuiet(
          turn,
          FAILED_READ_ATTEMPTS['503'] * (1 + CONFIRM_ATTEMPTS),
        )
        await nextFrames(page)

        turn.parked = []
        const parked = turn.parked
        await agentPanel.stopButton.click()
        await expect.poll(() => parked.length).toBeGreaterThanOrEqual(1)
        const firstRead = parked[0].request()
        await expect
          .poll(() => canceledReads.includes(firstRead), { timeout: 15_000 })
          .toBe(true)

        turn.done = true
        await parked[0]
          .fulfill(jsonRoute(transcriptRows(parked[0], true)))
          .catch(() => {})
        await nextFrames(page)
        await expect(queue).toContainText(QUEUED_PROMPT)
        await expect(agentPanel.stopButton).toBeVisible()
        expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])

        turn.failing = false
        turn.parked = null
        await Promise.all(
          parked
            .splice(1)
            .map((route) =>
              route.fulfill(jsonRoute(transcriptRows(route, true))),
            ),
        )
        await expect
          .poll(() => postedContents(postedMessages), { timeout: 30_000 })
          .toEqual([RUNNING_PROMPT, QUEUED_PROMPT])
        await expect(queue).toHaveCount(0)
        await expectReadsQuiet(turn, 0)
        expect(postedContents(postedMessages)).toEqual([
          RUNNING_PROMPT,
          QUEUED_PROMPT,
        ])
        expect(canceled).toHaveLength(1)
      },
    )

    test(
      'Stop pressed again after the panel remounts during a pending cancel sends no second cancel, and the queued prompt sends once',
      {
        annotation: [
          {
            type: 'source',
            description:
              'https://github.com/Comfy-Org/ComfyUI_frontend/pull/26089#discussion_r5060918781',
          },
        ],
      },
      async ({ comfyPage, agentPanel, postedMessages, page }) => {
        await acceptConsentForEveryAccount(page)
        const turn = newTurn()
        const queue = agentPanel.root.getByTestId('agent-prompt-queue')
        const canceled: Route[] = []
        await page.route(
          '**/api/agent/threads/*/messages/*/cancel',
          (route) => {
            canceled.push(route)
          },
        )

        await queueBehindRunningTurn(
          comfyPage,
          agentPanel,
          page,
          turn,
          postedMessages,
          queue,
        )
        turn.failing = true
        await dropSignInInAnotherTab(page)
        await expectRemountReadSettled(page, '503', turn, agentPanel.root)
        await expectReadsQuiet(
          turn,
          FAILED_READ_ATTEMPTS['503'] * (1 + CONFIRM_ATTEMPTS),
        )
        await nextFrames(page)

        await agentPanel.stopButton.click()
        await expect.poll(() => canceled.length).toBe(1)

        const failedBeforeReopen = turn.failedReads
        await agentPanel.close()
        await agentPanel.open()
        await expect
          .poll(() => turn.failedReads - failedBeforeReopen, {
            timeout: 30_000,
          })
          .toBeGreaterThanOrEqual(FAILED_READ_ATTEMPTS['503'])
        await expect(queue).toContainText(QUEUED_PROMPT)
        await expect(agentPanel.stopButton).toBeVisible()
        await agentPanel.stopButton.click()
        await nextFrames(page)
        await agentPanel.stopButton.click()
        await nextFrames(page)
        expect(canceled).toHaveLength(1)
        expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])

        turn.done = true
        turn.failing = false
        await canceled[0].fulfill(cancelAnswer(202))
        await expect
          .poll(() => postedContents(postedMessages), { timeout: 30_000 })
          .toEqual([RUNNING_PROMPT, QUEUED_PROMPT])
        await expect(queue).toHaveCount(0)
        await expectReadsQuiet(turn, 0)
        expect(postedContents(postedMessages)).toEqual([
          RUNNING_PROMPT,
          QUEUED_PROMPT,
        ])
        expect(canceled).toHaveLength(1)
      },
    )

    test(
      'a stalled cancel fails on the remounted panel, a second Stop sends a new cancel, and the queued prompt stays held until the turn ends',
      {
        annotation: [
          {
            type: 'source',
            description:
              'https://github.com/Comfy-Org/ComfyUI_frontend/pull/26089#discussion_r5061700387',
          },
          {
            type: 'source',
            description:
              'https://github.com/Comfy-Org/ComfyUI_frontend/pull/26089#discussion_r5061700390',
          },
        ],
      },
      async ({
        comfyPage,
        agentPanel,
        postedMessages,
        page,
        getAgentSocket,
      }) => {
        await comfyPage.settings.setSetting(
          'Comfy.RightSidePanel.ShowErrorsTab',
          true,
        )
        await acceptConsentForEveryAccount(page)
        const turn = newTurn()
        const queue = agentPanel.root.getByTestId('agent-prompt-queue')
        const overlay = page.getByTestId(TestIds.dialogs.errorOverlay)
        const canceled: Route[] = []
        await page.route(
          '**/api/agent/threads/*/messages/*/cancel',
          (route) => {
            canceled.push(route)
            if (canceled.length > 1) return route.fulfill(cancelAnswer(202))
          },
        )

        await queueBehindRunningTurn(
          comfyPage,
          agentPanel,
          page,
          turn,
          postedMessages,
          queue,
        )
        turn.failing = true
        await dropSignInInAnotherTab(page)
        await expectRemountReadSettled(page, '503', turn, agentPanel.root)
        await expectReadsQuiet(
          turn,
          FAILED_READ_ATTEMPTS['503'] * (1 + CONFIRM_ATTEMPTS),
        )

        await agentPanel.stopButton.click()
        await expect.poll(() => canceled.length).toBe(1)

        const failedBeforeReopen = turn.failedReads
        await agentPanel.close()
        await agentPanel.open()
        await expect
          .poll(() => turn.failedReads - failedBeforeReopen, {
            timeout: 10_000,
          })
          .toBeGreaterThanOrEqual(FAILED_READ_ATTEMPTS['503'])
        await nextFrames(page)
        await dismissErrorOverlay(comfyPage)
        await expect(queue).toContainText(QUEUED_PROMPT)
        await expect(agentPanel.stopButton).toBeVisible()
        await agentPanel.stopButton.click()

        await expect(overlay).toBeVisible({ timeout: 30_000 })
        await overlay.getByTestId(TestIds.dialogs.errorOverlaySeeErrors).click()
        await expect(comfyPage.menu.propertiesPanel.root).toContainText(
          'Agent cancel timeout',
        )
        await comfyPage.menu.propertiesPanel.close()
        expect(canceled).toHaveLength(1)
        await expect(queue).toContainText(QUEUED_PROMPT)
        expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])

        const failedBeforeSecondStop = turn.failedReads
        await agentPanel.stopButton.click()
        await expect.poll(() => canceled.length).toBe(2)
        await expect
          .poll(() => turn.failedReads - failedBeforeSecondStop, {
            timeout: 30_000,
          })
          .toBeGreaterThanOrEqual(FAILED_READ_ATTEMPTS['503'])
        await nextFrames(page)
        await expect(queue).toContainText(QUEUED_PROMPT)
        expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])

        turn.done = true
        turn.failing = false
        pushAgentEvent(await getAgentSocket(), MESSAGE_DONE_EVENT)
        await expect
          .poll(() => postedContents(postedMessages), { timeout: 30_000 })
          .toEqual([RUNNING_PROMPT, QUEUED_PROMPT])
        await expect(queue).toHaveCount(0)
        await expectReadsQuiet(turn, 0)
        expect(postedContents(postedMessages)).toEqual([
          RUNNING_PROMPT,
          QUEUED_PROMPT,
        ])
        expect(canceled).toHaveLength(2)
      },
    )

    test(
      'a held chat reopened from history after its turn ended sends the queued prompt once',
      {
        annotation: [
          {
            type: 'source',
            description:
              'https://github.com/Comfy-Org/ComfyUI_frontend/pull/26089#discussion_r5060918778',
          },
        ],
      },
      async ({ comfyPage, agentPanel, postedMessages, page }) => {
        await acceptConsentForEveryAccount(page)
        const turn = newTurn()
        const queue = agentPanel.root.getByTestId('agent-prompt-queue')
        const threadIds = new Set<string>()
        page.on('request', (request) => {
          const match = /\/api\/agent\/threads\/([^/]+)\/messages$/.exec(
            new URL(request.url()).pathname,
          )
          if (match && request.method() === 'GET') threadIds.add(match[1])
        })
        await queueBehindRunningTurn(
          comfyPage,
          agentPanel,
          page,
          turn,
          postedMessages,
          queue,
        )
        turn.failing = true
        await dropSignInInAnotherTab(page)
        await expectRemountReadSettled(page, '503', turn, agentPanel.root)
        await expectReadsQuiet(
          turn,
          FAILED_READ_ATTEMPTS['503'] * (1 + CONFIRM_ATTEMPTS),
        )
        await expect(queue).toContainText(QUEUED_PROMPT)
        expect(threadIds.size).toBe(1)
        const [threadId] = threadIds

        turn.done = true
        turn.failing = false
        const threads: AgentThreadListResponse = {
          threads: [
            {
              id: threadId,
              title: RUNNING_PROMPT,
              preview: RUNNING_PROMPT,
              workflow_id: 'a81718a4-02ae-41e6-ae85-c33b7bb880f6',
              status: 'active',
              message_count: 2,
              created_at: '2026-09-09T00:00:00Z',
              updated_at: '2026-09-09T00:00:00Z',
              last_message_at: '2026-09-09T00:00:00Z',
            },
          ],
          pagination: { offset: 0, limit: 100, total: 1, has_more: false },
        }
        await page.route('**/api/agent/threads?*', (route) =>
          route.fulfill(jsonRoute(threads)),
        )
        const readsBeforeLeaving = turn.reads
        await agentPanel.newChatButton.click()
        await expect.poll(() => turn.reads).toBeGreaterThan(readsBeforeLeaving)
        await nextFrames(page)
        const readsBeforeReopen = turn.reads
        await agentPanel.openChatFromHistory(RUNNING_PROMPT)
        await expect(agentPanel.userMessageBubbles.first()).toContainText(
          RUNNING_PROMPT,
        )
        await expect.poll(() => turn.reads).toBeGreaterThan(readsBeforeReopen)

        await expect
          .poll(() => postedContents(postedMessages), { timeout: 30_000 })
          .toEqual([RUNNING_PROMPT, QUEUED_PROMPT])
        await expect(queue).toHaveCount(0)
        await expectReadsQuiet(turn, 0)
        expect(postedContents(postedMessages)).toEqual([
          RUNNING_PROMPT,
          QUEUED_PROMPT,
        ])
      },
    )

    test.describe(
      'completion while the panel is closed and the transcript stays unreadable',
      {
        annotation: [
          {
            type: 'source',
            description:
              'https://github.com/Comfy-Org/ComfyUI_frontend/pull/26089#discussion_r5060369991',
          },
        ],
      },
      () => {
        for (const [label, swap] of [
          ['another turn on the same chat', { message_id: OTHER_TURN_ID }],
          ['the same turn id on another chat', { thread_id: OTHER_THREAD_ID }],
        ] as const) {
          test(`a done frame for ${label} keeps the queued prompt held after reopening`, async ({
            comfyPage,
            agentPanel,
            postedMessages,
            agentSocketTracker,
            page,
          }) => {
            const { turn, queue, socket } = await heldThenClosed(
              comfyPage,
              agentPanel,
              page,
              postedMessages,
              agentSocketTracker,
            )
            pushAgentEvent(socket, doneFrame(swap))
            await nextFrames(page)
            expect(agentSocketTracker.current()).toBe(socket)
            expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])

            await reopenUnreadable(agentPanel, turn)
            await expect(queue).toContainText(QUEUED_PROMPT)
            await expect(agentPanel.stopButton).toBeVisible()
            expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])

            pushAgentEvent(socket, MESSAGE_DONE_EVENT)
            await expect
              .poll(() => postedContents(postedMessages), { timeout: 30_000 })
              .toEqual([RUNNING_PROMPT, QUEUED_PROMPT])
            await expect(queue).toHaveCount(0)
          })
        }

        test('the matching done frame heard while closed releases the queued prompt exactly once, even when repeated', async ({
          comfyPage,
          agentPanel,
          postedMessages,
          agentSocketTracker,
          page,
        }) => {
          const { turn, queue, socket } = await heldThenClosed(
            comfyPage,
            agentPanel,
            page,
            postedMessages,
            agentSocketTracker,
          )
          pushAgentEvent(socket, MESSAGE_DONE_EVENT)
          pushAgentEvent(socket, MESSAGE_DONE_EVENT)
          await nextFrames(page)
          expect(agentSocketTracker.current()).toBe(socket)

          await agentPanel.open()
          await expect
            .poll(() => postedContents(postedMessages), { timeout: 30_000 })
            .toEqual([RUNNING_PROMPT, QUEUED_PROMPT])
          await expect(queue).toHaveCount(0)
          expect(turn.done).toBe(false)

          pushAgentEvent(socket, MESSAGE_DONE_EVENT)
          await expectReadsQuiet(turn, 0)
          expect(postedContents(postedMessages)).toEqual([
            RUNNING_PROMPT,
            QUEUED_PROMPT,
          ])
        })
      },
    )

    test.describe(
      'r5059804884 lost completion',
      {
        annotation: [
          {
            type: 'source',
            description:
              'https://github.com/Comfy-Org/ComfyUI_frontend/pull/26089#discussion_r5059804884',
          },
        ],
      },
      () => {
        test('a turn that fails with no done frame is released by the next reconnect read, and the queued prompt sends once', async ({
          comfyPage,
          agentPanel,
          postedMessages,
          getAgentSocket,
          nextAgentSocket,
          page,
        }) => {
          const { turn, queue, ended } = await heldThroughOutage(
            comfyPage,
            agentPanel,
            page,
            postedMessages,
          )

          pushAgentEvent(await getAgentSocket(), {
            type: 'agent_turn_status',
            data: {
              phase: 'fail',
              reason: 'provider_error',
              position: 0,
              wait_seconds: 0,
              thread_id: HELD_THREAD_ID,
              message_id: TURN_ID,
            },
          })
          await nextFrames(page)
          await expect(queue).toContainText(QUEUED_PROMPT)
          expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])

          ended.serve = (route) => endedRows(route, 'error', false)
          turn.failing = false
          await reconnectSocket(getAgentSocket, nextAgentSocket)

          await expect
            .poll(() => postedContents(postedMessages), { timeout: 30_000 })
            .toEqual([RUNNING_PROMPT, QUEUED_PROMPT])
          await expect(queue).toHaveCount(0)
          await expectReadsQuiet(turn, 0)
          expect(postedContents(postedMessages)).toEqual([
            RUNNING_PROMPT,
            QUEUED_PROMPT,
          ])
        })

        test('a reconnect read that shows a newer running turn keeps the queued prompt held until that turn is done', async ({
          comfyPage,
          agentPanel,
          postedMessages,
          getAgentSocket,
          nextAgentSocket,
          page,
        }) => {
          const { turn, queue, ended } = await heldThroughOutage(
            comfyPage,
            agentPanel,
            page,
            postedMessages,
          )

          ended.serve = (route) => endedRows(route, 'complete', true)
          turn.failing = false
          await reconnectSocket(getAgentSocket, nextAgentSocket)
          await expect(agentPanel.userMessageBubbles.last()).toContainText(
            NEWER_PROMPT,
          )

          await expectReadsQuiet(turn, 0)
          await expect(queue).toContainText(QUEUED_PROMPT)
          await expect(agentPanel.stopButton).toBeVisible()
          expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])

          ended.serve = (route) => endedRows(route, 'complete', false)
          pushAgentEvent(await getAgentSocket(), doneFrameFor(NEWER_TURN_ID))
          await expect
            .poll(() => postedContents(postedMessages), { timeout: 30_000 })
            .toEqual([RUNNING_PROMPT, QUEUED_PROMPT])
          await expect(queue).toHaveCount(0)
        })

        test('a history recheck that shows a newer running turn keeps the queued prompt held until that turn is done', async ({
          comfyPage,
          agentPanel,
          postedMessages,
          getAgentSocket,
          page,
        }) => {
          const { turn, queue, ended } = await heldThroughOutage(
            comfyPage,
            agentPanel,
            page,
            postedMessages,
          )
          const threadId = HELD_THREAD_ID

          ended.serve = (route) => endedRows(route, 'complete', true)
          turn.failing = false
          const threads: AgentThreadListResponse = {
            threads: [
              {
                id: threadId,
                title: RUNNING_PROMPT,
                preview: RUNNING_PROMPT,
                workflow_id: 'a81718a4-02ae-41e6-ae85-c33b7bb880f6',
                status: 'active',
                message_count: 4,
                created_at: '2026-09-09T00:00:00Z',
                updated_at: '2026-09-09T00:00:00Z',
                last_message_at: '2026-09-09T00:00:00Z',
              },
            ],
            pagination: { offset: 0, limit: 100, total: 1, has_more: false },
          }
          await page.route('**/api/agent/threads?*', (route) =>
            route.fulfill(jsonRoute(threads)),
          )
          const readsBeforeLeaving = turn.reads
          await agentPanel.newChatButton.click()
          await expect
            .poll(() => turn.reads)
            .toBeGreaterThan(readsBeforeLeaving)
          await nextFrames(page)
          const readsBeforeReopen = turn.reads
          await agentPanel.openChatFromHistory(RUNNING_PROMPT)
          await expect.poll(() => turn.reads).toBeGreaterThan(readsBeforeReopen)
          await expect(agentPanel.userMessageBubbles.last()).toContainText(
            NEWER_PROMPT,
          )

          await expectReadsQuiet(turn, 0)
          await expect(queue).toContainText(QUEUED_PROMPT)
          await expect(agentPanel.stopButton).toBeVisible()
          expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])

          ended.serve = (route) => endedRows(route, 'complete', false)
          pushAgentEvent(await getAgentSocket(), doneFrameFor(NEWER_TURN_ID))
          await expect
            .poll(() => postedContents(postedMessages), { timeout: 30_000 })
            .toEqual([RUNNING_PROMPT, QUEUED_PROMPT])
          await expect(queue).toHaveCount(0)
        })
      },
    )

    test(
      'a follow-up released by an older remount read waits for the reconnect confirmation still reading, then runs in the selected chat with Stop',
      {
        annotation: [
          {
            type: 'source',
            description:
              'https://github.com/Comfy-Org/ComfyUI_frontend/pull/26089#pullrequestreview-6518570227',
          },
        ],
      },
      async ({
        comfyPage,
        agentPanel,
        postedMessages,
        getAgentSocket,
        nextAgentSocket,
        page,
      }) => {
        await acceptConsentForEveryAccount(page)
        const turn = newTurn()
        const queue = agentPanel.root.getByTestId('agent-prompt-queue')
        await queueBehindRunningTurn(
          comfyPage,
          agentPanel,
          page,
          turn,
          postedMessages,
          queue,
        )
        const parked: Route[] = []
        turn.parked = parked
        await agentPanel.close()
        await agentPanel.open()
        await expect.poll(() => parked.length, { timeout: 30_000 }).toBe(1)
        const reconnected = nextAgentSocket()
        await (await getAgentSocket()).close()
        await reconnected
        await expect.poll(() => parked.length, { timeout: 30_000 }).toBe(2)
        const [remountRead, confirmingRead] = parked
        let confirmationSettled = false
        const confirmationEnded = page
          .waitForEvent('requestfailed', {
            predicate: (request) => request === confirmingRead.request(),
            timeout: 30_000,
          })
          .then(() => {
            confirmationSettled = true
          })

        turn.done = true
        await remountRead.fulfill(jsonRoute(transcriptRows(remountRead, true)))
        await expect(agentPanel.conversation).toContainText(
          'Portrait workflow ready.',
        )
        await nextFrames(page)
        await expect(queue).toContainText(QUEUED_PROMPT)
        expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])
        expect(confirmationSettled).toBe(false)

        turn.parked = null
        await confirmationEnded
        await expect
          .poll(() => postedContents(postedMessages), { timeout: 15_000 })
          .toEqual([RUNNING_PROMPT, QUEUED_PROMPT])
        await expect(queue).toHaveCount(0)
        await expect(agentPanel.stopButton).toBeVisible()
        const reply = 'Adding the upscaler now.'
        pushAgentEvent(await getAgentSocket(), {
          type: 'agent_message_delta',
          data: {
            delta: reply,
            message_id: `${TURN_ID}-2`,
            thread_id: threadIdOf(remountRead),
          },
        })
        await expect(agentPanel.conversation).toContainText(reply)
        await expect(agentPanel.stopButton).toBeVisible()
        pushAgentEvent(await getAgentSocket(), doneFrameFor(`${TURN_ID}-2`))
        await expect(agentPanel.stopButton).toBeHidden()
        expect(postedContents(postedMessages)).toEqual([
          RUNNING_PROMPT,
          QUEUED_PROMPT,
        ])
      },
    )
  },
)
