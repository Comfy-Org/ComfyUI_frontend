import type {
  AgentMessage,
  AgentThreadListResponse,
} from '@comfyorg/ingest-types'
import { agentConsentAccountSwitchTest } from '@e2e/fixtures/agentConsentAccountSwitchFixture'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import type { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { dismissErrorOverlay } from '@e2e/fixtures/helpers/ErrorsTabHelper'
import { TestIds } from '@e2e/fixtures/selectors'
import { inAnotherTab } from '@e2e/fixtures/utils/agentPanelOtherTab'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { webSocketFixture } from '@e2e/fixtures/ws'
import {
  MESSAGE_DONE_EVENT,
  pushAgentEvent,
} from '@e2e/tests/agent/agentPanelMocks'
import { expect, mergeTests } from '@playwright/test'
import type {
  Locator,
  Page,
  Request,
  Route,
  WebSocketRoute,
} from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { AGENT_CONSENT_SETTING_ID } from '@/platform/settings/constants/agent'

/**
 * FRONT-5470: a same-account reconnect remounts the Agent panel while a turn
 * runs. Teardown settles the local turn, so the remount's transcript read is
 * the only thing that can say the turn is still running. When that read fails
 * (HTTP 503 or a transport failure) the queued follow-up used to send at once,
 * while the first turn was still running.
 */
const test = mergeTests(agentConsentAccountSwitchTest, webSocketFixture)

const RUNNING_PROMPT = 'Build a portrait workflow'
const QUEUED_PROMPT = 'Then add an upscaler'
const TURN_ID = '3818ba00-d772-4a3f-98c1-9312725b577d'

type Hydration = 'ok' | '503' | 'network'
interface TurnState {
  done: boolean
  failing: boolean
  /** When set, reads are parked here unanswered instead of served. */
  parked: Route[] | null
  reads: number
  failedReads: number
}

function newTurn(): TurnState {
  return {
    done: false,
    failing: false,
    parked: null,
    reads: 0,
    failedReads: 0,
  }
}

function postedContents(posted: string[]): string[] {
  return posted.map((body) => (JSON.parse(body) as { content: string }).content)
}

async function acceptConsentForEveryAccount(page: Page): Promise<void> {
  await page.route(`**/api/global-settings/${AGENT_CONSENT_SETTING_ID}`, (r) =>
    r.fulfill(
      jsonRoute({
        key: AGENT_CONSENT_SETTING_ID,
        value: true,
        updated_at: '2026-09-09T00:00:00Z',
      }),
    ),
  )
}

async function answerSocketHandshakes(page: Page): Promise<void> {
  await page.routeWebSocket(/\/ws(?:\?|$)/, (ws) => {
    ws.send(
      JSON.stringify({
        type: 'status',
        data: { status: { exec_info: { queue_remaining: 0 } } },
      }),
    )
    ws.send(
      JSON.stringify({
        type: 'feature_flags',
        data: { agent: { state: 'ready' } },
      }),
    )
  })
}

/** Serves the running transcript, failing it in `mode` while `failing`. */
async function serveTranscript(
  page: Page,
  mode: Hydration,
  turn: TurnState,
): Promise<void> {
  await page.route('**/api/agent/threads/*/messages', (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    turn.reads += 1
    if (turn.parked !== null) {
      turn.parked.push(route)
      return
    }
    if (turn.failing && !turn.done && mode !== 'ok') {
      turn.failedReads += 1
      if (mode === 'network') return route.abort('failed')
      return route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'service unavailable' }),
      })
    }
    return route.fulfill(jsonRoute(transcriptRows(route, turn.done)))
  })
}

function threadIdOf(route: Route): string {
  return new URL(route.request().url()).pathname.split('/').at(-2)!
}

function transcriptRows(route: Route, done: boolean): AgentMessage[] {
  const threadId = threadIdOf(route)
  return [
    {
      id: 'user-1',
      thread_id: threadId,
      turn_id: TURN_ID,
      seq: 1,
      role: 'user',
      status: 'complete',
      content: { text: RUNNING_PROMPT },
    },
    {
      id: TURN_ID,
      thread_id: threadId,
      turn_id: TURN_ID,
      seq: 2,
      role: 'assistant',
      status: done ? 'complete' : 'streaming',
      content: { text: done ? 'Portrait workflow ready.' : '' },
    },
  ]
}

/** Drops the stored sign-in from another tab; returns a restorer. */
async function dropSignInInAnotherTab(
  page: Page,
): Promise<() => Promise<void>> {
  await answerSocketHandshakes(page)
  const [key, value] = await page.evaluate(() => {
    const k =
      Object.keys(localStorage).find((k) =>
        k.startsWith('firebase:authUser:'),
      ) ?? ''
    return [k, localStorage.getItem(k) ?? '']
  })
  expect(key).not.toBe('')
  await inAnotherTab(page, (otherTab) =>
    otherTab.evaluate((k) => localStorage.removeItem(k), key),
  )
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange')),
  )
  return () =>
    inAnotherTab(page, (otherTab) =>
      otherTab.evaluate(([k, v]) => localStorage.setItem(k, v), [key, value]),
    )
}

// The client retries a 5xx transcript read and not a transport failure.
const FAILED_READ_ATTEMPTS: Record<Hydration, number> = {
  ok: 0,
  '503': 3,
  network: 1,
}

/** Starts the running turn behind a failing-on-demand transcript and queues a follow-up. */
async function queueBehindRunningTurn(
  comfyPage: ComfyPage,
  agentPanel: AgentPanel,
  page: Page,
  turn: TurnState,
  postedMessages: string[],
  queue: Locator,
): Promise<void> {
  await comfyPage.featureFlags.setServerFlagsPersistent({
    agent: { state: 'ready' },
  })
  await agentPanel.open()
  await serveTranscript(page, '503', turn)
  await agentPanel.sendMessage(RUNNING_PROMPT)
  await expect.poll(() => postedMessages.length).toBe(1)
  await expect(agentPanel.stopButton).toBeVisible()
  await agentPanel.composer.fill(QUEUED_PROMPT)
  await agentPanel.sendButton.click()
  await expect(queue).toContainText(QUEUED_PROMPT)
}

/** Confirming re-reads after a Stop on a turn the panel lost at teardown. */
const CONFIRM_ATTEMPTS = 3

async function nextFrames(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  )
}

/**
 * The readiness boundary for "the queue would already have pumped": the
 * remount's transcript read has failed for good (or, in the control, shows
 * the running turn again) and the panel has rendered a frame since. There is
 * no visible failure surface for a remount read, so the boundary is the
 * client's last read attempt.
 */
async function expectRemountReadSettled(
  page: Page,
  mode: Hydration,
  turn: TurnState,
  panel: Locator,
): Promise<void> {
  if (mode === 'ok') {
    await expect(panel.getByTestId('user-message-bubble')).toBeVisible()
  } else {
    await expect
      .poll(() => turn.failedReads)
      .toBeGreaterThanOrEqual(FAILED_READ_ATTEMPTS[mode])
  }
  await nextFrames(page)
}

/** One confirming attempt's deadline plus its longest backoff, with margin. */
const READS_QUIET_MS = 8000

/**
 * Waits until at least `min` reads have failed and none has been attempted
 * for longer than one confirming attempt plus its backoff, so no confirmation
 * is still running.
 */
async function expectReadsQuiet(turn: TurnState, min: number): Promise<void> {
  let seen = -1
  let quietSince = Date.now()
  await expect
    .poll(
      () => {
        if (turn.reads !== seen) {
          seen = turn.reads
          quietSince = Date.now()
        }
        return (
          turn.failedReads >= min && Date.now() - quietSince > READS_QUIET_MS
        )
      },
      { timeout: 60_000, intervals: [250] },
    )
    .toBe(true)
}

interface ReadEvent {
  request: Request
  kind: 'start' | 'end'
}

function isTranscriptRead(request: Request): boolean {
  return (
    request.method() === 'GET' &&
    /\/api\/agent\/threads\/[^/]+\/messages$/.test(
      new URL(request.url()).pathname,
    )
  )
}

/** Logs each transcript read as it starts and as it ends, from now on. */
function logTranscriptReads(page: Page): ReadEvent[] {
  const events: ReadEvent[] = []
  page.on('request', (request) => {
    if (isTranscriptRead(request)) events.push({ request, kind: 'start' })
  })
  const onEnd = (request: Request) => {
    if (isTranscriptRead(request)) events.push({ request, kind: 'end' })
  }
  page.on('requestfinished', onEnd)
  page.on('requestfailed', onEnd)
  return events
}

/** The most transcript reads ever in flight together, from `initial` open. */
function mostReadsInFlight(
  events: ReadonlyArray<ReadEvent>,
  initial: number,
): number {
  let inFlight = initial
  let most = initial
  for (const e of events) {
    inFlight += e.kind === 'start' ? 1 : -1
    most = Math.max(most, inFlight)
  }
  return most
}

function cancelAnswer(status: 202 | 404 | 409) {
  return status === 202
    ? { ...jsonRoute({ status: 'cancelling' }), status }
    : {
        status,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'no active turn' }),
      }
}

async function clickStopIfShown(agentPanel: AgentPanel): Promise<void> {
  if (await agentPanel.stopButton.isVisible())
    await agentPanel.stopButton.click({ timeout: 1000 }).catch(() => {})
}

/**
 * Runs a turn, queues a follow-up, remounts with failing reads, and presses
 * Stop answered with `cancel`. Returns once Stop's own confirming re-reads
 * have all failed (each attempt retried by the client) or the queue has
 * already sent.
 */
async function stopWhileUnreadable(
  comfyPage: ComfyPage,
  agentPanel: AgentPanel,
  page: Page,
  postedMessages: string[],
  cancel: 202 | 404 | 409,
): Promise<{ turn: TurnState; queue: Locator; canceled: string[] }> {
  await acceptConsentForEveryAccount(page)
  const turn = newTurn()
  const queue = agentPanel.root.getByTestId('agent-prompt-queue')
  const canceled: string[] = []
  await page.route('**/api/agent/threads/*/messages/*/cancel', (route) => {
    canceled.push(new URL(route.request().url()).pathname)
    return route.fulfill(cancelAnswer(cancel))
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

  const failedAtStop = turn.failedReads
  await agentPanel.stopButton.click()
  await expect
    .poll(() => canceled)
    .toEqual([expect.stringContaining(`/messages/${TURN_ID}/cancel`)])
  await expect
    .poll(
      () =>
        postedMessages.length > 1 ||
        turn.failedReads - failedAtStop >=
          FAILED_READ_ATTEMPTS['503'] * CONFIRM_ATTEMPTS,
      { timeout: 60_000 },
    )
    .toBe(true)
  await nextFrames(page)
  return { turn, queue, canceled }
}

async function expectQueueDroppedForNewAccount(
  page: Page,
  agentPanel: AgentPanel,
  queue: Locator,
  turn: TurnState,
  getAgentSocket: () => Promise<Parameters<typeof pushAgentEvent>[0]>,
): Promise<void> {
  await expect(queue).toHaveCount(0)
  await expect(agentPanel.stopButton).toBeHidden()
  turn.done = true
  turn.failing = false
  pushAgentEvent(await getAgentSocket(), MESSAGE_DONE_EVENT)
  await expect(agentPanel.composer).toBeEditable()
  await nextFrames(page)
}

const FAILED_PROMPT = 'Explain the previous result'
const NODE_ASK_PROMPT = 'Explain this node'

async function askNode(comfyPage: ComfyPage, page: Page): Promise<void> {
  const [node] = await comfyPage.nodeOps.getNodeRefsByType('KSampler')
  await node.centerOnNode()
  await node.click('title')
  await page
    .getByTestId('selection-toolbox')
    .getByRole('button', { name: enMessages.agent.nodeAsk.button, exact: true })
    .click()
  const input = page.getByRole('textbox', {
    name: enMessages.agent.nodeAsk.placeholder,
  })
  await input.fill(NODE_ASK_PROMPT)
  await input.press('Enter')
}

/** Queue behind a running turn, then remount while every history read 503s. */
async function remountIntoOutage(
  comfyPage: ComfyPage,
  agentPanel: AgentPanel,
  page: Page,
  turn: TurnState,
  postedMessages: string[],
  queue: Locator,
): Promise<void> {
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
  await expect(queue).toContainText(QUEUED_PROMPT)
}

function doneFrameFor(messageId: string): typeof MESSAGE_DONE_EVENT {
  return {
    ...MESSAGE_DONE_EVENT,
    data: { ...MESSAGE_DONE_EVENT.data, message_id: messageId },
  } as typeof MESSAGE_DONE_EVENT
}

/**
 * An unrelated completion keeps everything held; the matching one releases the
 * queued prompt once while reads still fail, and the follow-up turn then ends.
 */
async function expectHeldUntilMatchingCompletion(
  agentPanel: AgentPanel,
  turn: TurnState,
  postedMessages: string[],
  queue: Locator,
  getAgentSocket: () => Promise<Parameters<typeof pushAgentEvent>[0]>,
): Promise<void> {
  pushAgentEvent(await getAgentSocket(), doneFrameFor('other-turn'))
  await expectReadsQuiet(turn, 3)
  await expect(queue).toContainText(QUEUED_PROMPT)
  await expect(agentPanel.stopButton).toBeVisible()
  expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])
  pushAgentEvent(await getAgentSocket(), MESSAGE_DONE_EVENT)
  await expect
    .poll(() => postedContents(postedMessages))
    .toEqual([RUNNING_PROMPT, QUEUED_PROMPT])
  await expect(queue).toHaveCount(0)
  await expect(agentPanel.stopButton).toBeVisible()
  turn.done = true
  pushAgentEvent(await getAgentSocket(), doneFrameFor(TURN_ID + '-2'))
  await expect(agentPanel.stopButton).toBeHidden()
}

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
    // Each Stop confirmation is up to three reads bounded at 5s each, and
    // several cases wait one out; the cloud project's 15s default cannot.
    test.setTimeout(120_000)

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26089#discussion_r5059804866
    test.describe('r5059804866 alternate sends', () => {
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
    })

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
          // The socket reconnects across the remount, so the held turn is
          // asked for again: the remount read plus every confirming attempt,
          // each failing (none fail in the control).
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
        // A confirmation still running reads it; otherwise a retried Stop
        // starts one. Stop is ignored while one is in flight.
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
        // The first cancel is accepted; the retry is held so its own
        // confirmation cannot start while the late reads are answered.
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
      // Only once the reconnect's confirming re-reads have all failed is every
      // read that follows one of Stop's own. A second reconnect can add a
      // confirmation, so wait for reads to go quiet rather than for a count.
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
      // Stop stays clickable, but one cancel is in flight at a time: the
      // retry goes out only once the first confirmation has timed out.
      await expect
        .poll(
          async () => {
            await agentPanel.stopButton.click()
            return canceled.length
          },
          { timeout: 60_000, intervals: [500] },
        )
        .toBeGreaterThanOrEqual(2)

      // The timed-out reads now answer that the turn is over. They no longer
      // own the panel, so the hold stays.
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

      // The held retry is answered and its own, current read releases it.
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

      // The switch lands while Stop's confirming re-reads are failing.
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
      // The remount read and the first two confirming attempts fail; the last
      // attempt's read is held open.
      await expect
        .poll(() => turn.failedReads, { timeout: 30_000 })
        .toBe(FAILED_READ_ATTEMPTS.network * CONFIRM_ATTEMPTS)
      const parked: Route[] = []
      turn.parked = parked
      await expect.poll(() => parked.length, { timeout: 30_000 }).toBe(1)

      // The socket drops and comes back while that last read is out. The
      // turn has ended by now, but no done frame was sent.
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

    test('a reconnect while the last confirming read is pending gets a fresh read after it expires, one at a time, and the queued prompt waits for it', async ({
      comfyPage,
      agentPanel,
      postedMessages,
      getAgentSocket,
      nextAgentSocket,
      page,
    }) => {
      // Source: https://github.com/Comfy-Org/ComfyUI_frontend/pull/26089#discussion_r5060369995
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
      // The remount read and the first two confirming attempts fail; the last
      // attempt's read is held open and never answered.
      await expect
        .poll(() => turn.failedReads, { timeout: 30_000 })
        .toBe(FAILED_READ_ATTEMPTS.network * CONFIRM_ATTEMPTS)
      const parked: Route[] = []
      turn.parked = parked
      await expect.poll(() => parked.length, { timeout: 30_000 }).toBe(1)
      const lastRead = parked[0].request()

      // From here every transcript read is logged as it starts and ends, so
      // two reads in flight at once would show.
      const events = logTranscriptReads(page)

      // The socket drops and comes back while that last read is out. New
      // reads still fail.
      const reconnected = nextAgentSocket()
      await (await getAgentSocket()).close()
      await reconnected
      turn.parked = null

      // The page ends the last read at its deadline, then reads again.
      await expect
        .poll(
          () =>
            events.some((e) => e.kind === 'end' && e.request === lastRead) &&
            turn.failedReads > FAILED_READ_ATTEMPTS.network * CONFIRM_ATTEMPTS,
          { timeout: 30_000 },
        )
        .toBe(true)
      await nextFrames(page)
      await expect(queue).toContainText(QUEUED_PROMPT)
      await expect(agentPanel.stopButton).toBeVisible()
      expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])

      // The turn has ended, with no done frame. A later read says so.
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

      // The last read ended before any read after it started, and no two
      // reads overlapped.
      const lastReadEnd = events.findIndex(
        (e) => e.kind === 'end' && e.request === lastRead,
      )
      const firstNewStart = events.findIndex(
        (e) => e.kind === 'start' && e.request !== lastRead,
      )
      expect(lastReadEnd).toBeGreaterThanOrEqual(0)
      expect(firstNewStart).toBeGreaterThan(lastReadEnd)
      expect(mostReadsInFlight(events, 1)).toBe(1)
    })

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

      // The panel closes. The page keeps its agent socket, and the turn's
      // done frame arrives on it. The transcript stays unreadable.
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

    test('a confirming read held past its deadline is canceled, and its late answer does not release the queued prompt', async ({
      comfyPage,
      agentPanel,
      postedMessages,
      page,
    }) => {
      // Source: https://github.com/Comfy-Org/ComfyUI_frontend/pull/26089#discussion_r5061524639
      await acceptConsentForEveryAccount(page)
      const turn = newTurn()
      const queue = agentPanel.root.getByTestId('agent-prompt-queue')
      const canceled: string[] = []
      await page.route('**/api/agent/threads/*/messages/*/cancel', (route) => {
        canceled.push(new URL(route.request().url()).pathname)
        return route.fulfill(cancelAnswer(202))
      })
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

      // Stop's first confirming read is held open past its five-second
      // deadline. The page, not the server, must end that request.
      turn.parked = []
      const parked = turn.parked
      await agentPanel.stopButton.click()
      await expect.poll(() => parked.length).toBeGreaterThanOrEqual(1)
      const firstRead = parked[0].request()
      await expect
        .poll(() => canceledReads.includes(firstRead), { timeout: 15_000 })
        .toBe(true)

      // Its answer, that the turn is over, arrives too late to count.
      turn.done = true
      await parked[0]
        .fulfill(jsonRoute(transcriptRows(parked[0], true)))
        .catch(() => {})
      await nextFrames(page)
      await expect(queue).toContainText(QUEUED_PROMPT)
      await expect(agentPanel.stopButton).toBeVisible()
      expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])

      // The next attempt's own read answers in time and releases it, once.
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
    })

    test('Stop pressed again after the panel remounts during a pending cancel sends no second cancel, and the queued prompt sends once', async ({
      comfyPage,
      agentPanel,
      postedMessages,
      page,
    }) => {
      // Source: https://github.com/Comfy-Org/ComfyUI_frontend/pull/26089#discussion_r5060918781
      await acceptConsentForEveryAccount(page)
      const turn = newTurn()
      const queue = agentPanel.root.getByTestId('agent-prompt-queue')
      const canceled: Route[] = []
      await page.route('**/api/agent/threads/*/messages/*/cancel', (route) => {
        // Held unanswered until the remounted panel has pressed Stop.
        canceled.push(route)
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

      await agentPanel.stopButton.click()
      await expect.poll(() => canceled.length).toBe(1)

      // The panel closes and reopens while that cancel is still pending.
      // The reopened panel still holds the turn and offers Stop.
      const failedBeforeReopen = turn.failedReads
      await agentPanel.close()
      await agentPanel.open()
      await expect
        .poll(() => turn.failedReads - failedBeforeReopen, { timeout: 30_000 })
        .toBeGreaterThanOrEqual(FAILED_READ_ATTEMPTS['503'])
      await expect(queue).toContainText(QUEUED_PROMPT)
      await expect(agentPanel.stopButton).toBeVisible()
      await agentPanel.stopButton.click()
      await nextFrames(page)
      await agentPanel.stopButton.click()
      await nextFrames(page)
      expect(canceled).toHaveLength(1)
      expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])

      // The first cancel is accepted, and the turn is over. The reopened
      // panel confirms it and sends the queued prompt once.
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
    })

    test('a stalled cancel fails on the remounted panel, a second Stop sends a new cancel, and the queued prompt stays held until the turn ends', async ({
      comfyPage,
      agentPanel,
      postedMessages,
      page,
      getAgentSocket,
    }) => {
      // Source: https://github.com/Comfy-Org/ComfyUI_frontend/pull/26089#discussion_r5061700387
      // and https://github.com/Comfy-Org/ComfyUI_frontend/pull/26089#discussion_r5061700390
      await comfyPage.settings.setSetting(
        'Comfy.RightSidePanel.ShowErrorsTab',
        true,
      )
      await acceptConsentForEveryAccount(page)
      const turn = newTurn()
      const queue = agentPanel.root.getByTestId('agent-prompt-queue')
      const overlay = page.getByTestId(TestIds.dialogs.errorOverlay)
      const canceled: Route[] = []
      await page.route('**/api/agent/threads/*/messages/*/cancel', (route) => {
        canceled.push(route)
        // The first cancel never answers; the second is accepted.
        if (canceled.length > 1) return route.fulfill(cancelAnswer(202))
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

      await agentPanel.stopButton.click()
      await expect.poll(() => canceled.length).toBe(1)

      // The panel remounts while that cancel is still pending. Its own
      // transcript read fails as well; once that has surfaced, clear the
      // overlay so only the cancel's failure can bring it back.
      const failedBeforeReopen = turn.failedReads
      await agentPanel.close()
      await agentPanel.open()
      await expect
        .poll(() => turn.failedReads - failedBeforeReopen, { timeout: 10_000 })
        .toBeGreaterThanOrEqual(FAILED_READ_ATTEMPTS['503'])
      await nextFrames(page)
      await dismissErrorOverlay(comfyPage)
      await expect(queue).toContainText(QUEUED_PROMPT)
      await expect(agentPanel.stopButton).toBeVisible()
      await agentPanel.stopButton.click()

      // The stalled cancel ends at its deadline, and the remounted panel
      // shows the failure. The queued prompt stays held.
      await expect(overlay).toBeVisible({ timeout: 30_000 })
      await overlay.getByTestId(TestIds.dialogs.errorOverlaySeeErrors).click()
      await expect(comfyPage.menu.propertiesPanel.root).toContainText(
        'Agent cancel timeout',
      )
      await comfyPage.menu.propertiesPanel.close()
      expect(canceled).toHaveLength(1)
      await expect(queue).toContainText(QUEUED_PROMPT)
      expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])

      // A second Stop sends a new cancel. Accepted, it still does not
      // release the queued prompt while the transcript cannot confirm.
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

      // The turn's completion frame releases the queued prompt once.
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
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26089#discussion_r5060918778
    test('a held chat reopened from history after its turn ended sends the queued prompt once', async ({
      comfyPage,
      agentPanel,
      postedMessages,
      page,
    }) => {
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

      // The turn ends and the transcript becomes readable. The user leaves
      // the chat, which warms its finished transcript, and reopens it from
      // history, so it opens from the warmed copy and is rechecked.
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
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26089#discussion_r5060369991
    test.describe('completion while the panel is closed and the transcript stays unreadable', () => {
      const OTHER_TURN_ID = '6f1d2c8e-0b7a-4c55-9e3f-2a4b6c8d0e1f'
      const OTHER_THREAD_ID = '0c9b8a7f-6e5d-4c3b-a291-807f6e5d4c3b'

      /** The held turn's done frame, with its chat or turn swapped out. */
      function doneFrame(swap: { thread_id?: string; message_id?: string }) {
        return {
          ...MESSAGE_DONE_EVENT,
          data: { ...MESSAGE_DONE_EVENT.data, ...swap },
        } as typeof MESSAGE_DONE_EVENT
      }

      /**
       * Queues behind a running turn, remounts with every read failing, waits
       * out every confirming read, then closes the panel. Returns the agent
       * socket, proven to stay open (and not replaced) while the panel is
       * closed.
       */
      async function heldThenClosed(
        comfyPage: ComfyPage,
        agentPanel: AgentPanel,
        page: Page,
        postedMessages: string[],
        agentSocketTracker: { current: () => WebSocketRoute | undefined },
      ) {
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
        expect([...threadIds]).toEqual([MESSAGE_DONE_EVENT.data.thread_id])

        const socket = agentSocketTracker.current()
        expect(socket).toBeDefined()
        await agentPanel.close()
        await expect(agentPanel.root).toBeHidden()
        await nextFrames(page)
        // The page keeps the same agent socket open while the panel is closed.
        expect(agentSocketTracker.current()).toBe(socket)
        return { turn, queue, socket: socket! }
      }

      /** Reopens with the transcript still unreadable and waits out its reads. */
      async function reopenUnreadable(
        agentPanel: AgentPanel,
        turn: TurnState,
      ): Promise<void> {
        expect(turn.failing && !turn.done).toBe(true)
        await agentPanel.open()
        await expectReadsQuiet(turn, 0)
      }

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
          // Not released early: the hold still stands and nothing was sent.
          await expect(queue).toContainText(QUEUED_PROMPT)
          await expect(agentPanel.stopButton).toBeVisible()
          expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])

          // The matching done frame then releases it exactly once.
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
        // Not stuck: the queued prompt sends with the transcript unreadable.
        await expect
          .poll(() => postedContents(postedMessages), { timeout: 30_000 })
          .toEqual([RUNNING_PROMPT, QUEUED_PROMPT])
        await expect(queue).toHaveCount(0)
        expect(turn.done).toBe(false)

        // A late repeat of the same frame after reopening sends nothing more.
        pushAgentEvent(socket, MESSAGE_DONE_EVENT)
        await expectReadsQuiet(turn, 0)
        expect(postedContents(postedMessages)).toEqual([
          RUNNING_PROMPT,
          QUEUED_PROMPT,
        ])
      })
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26089#discussion_r5059804884
    test.describe('r5059804884 lost completion', () => {
      const NEWER_PROMPT = 'Make it black and white'
      const NEWER_TURN_ID = '9a6c3e1f-2b4d-4f80-8c7e-5d1a0b3f6e29'
      const HELD_THREAD_ID = (MESSAGE_DONE_EVENT.data as { thread_id: string })
        .thread_id

      /** The held turn ended with `status`; optionally a newer turn runs. */
      function endedRows(
        route: Route,
        status: 'complete' | 'error',
        newerRunning: boolean,
      ): AgentMessage[] {
        const [user, assistant] = transcriptRows(route, true)
        const ended: AgentMessage[] = [
          user,
          {
            ...assistant,
            status,
            content: {
              text: status === 'error' ? '' : 'Portrait workflow ready.',
            },
          },
        ]
        if (!newerRunning) return ended
        const threadId = assistant.thread_id
        return [
          ...ended,
          {
            id: 'user-2',
            thread_id: threadId,
            turn_id: NEWER_TURN_ID,
            seq: 3,
            role: 'user',
            status: 'complete',
            content: { text: NEWER_PROMPT },
          },
          {
            id: NEWER_TURN_ID,
            thread_id: threadId,
            turn_id: NEWER_TURN_ID,
            seq: 4,
            role: 'assistant',
            status: 'streaming',
            content: { text: '' },
          },
        ]
      }

      /**
       * Once `serve` is set, the transcript answers with it instead of the
       * running turn. Registered after `serveTranscript`, so it runs first.
       */
      async function serveEnded(
        page: Page,
        turn: TurnState,
      ): Promise<{ serve: ((route: Route) => AgentMessage[]) | null }> {
        const state: { serve: ((route: Route) => AgentMessage[]) | null } = {
          serve: null,
        }
        await page.route('**/api/agent/threads/*/messages', (route) => {
          if (route.request().method() !== 'GET' || state.serve === null)
            return route.fallback()
          turn.reads += 1
          return route.fulfill(jsonRoute(state.serve(route)))
        })
        return state
      }

      async function reconnectSocket(
        getAgentSocket: () => Promise<WebSocketRoute>,
        nextAgentSocket: () => Promise<WebSocketRoute>,
      ): Promise<void> {
        const reconnected = nextAgentSocket()
        await (await getAgentSocket()).close()
        await reconnected
      }

      /** Remounts into an outage and waits out the remount and reconnect reads. */
      async function heldThroughOutage(
        comfyPage: ComfyPage,
        agentPanel: AgentPanel,
        page: Page,
        postedMessages: string[],
      ) {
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
        const ended = await serveEnded(page, turn)
        // Wait out the remount read and any confirming reads after it.
        await expectReadsQuiet(turn, FAILED_READ_ATTEMPTS['503'])
        await expect(queue).toContainText(QUEUED_PROMPT)
        await expect(agentPanel.stopButton).toBeVisible()
        expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])
        return { turn, queue, ended }
      }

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

        // The turn fails. Only a fail status reaches the panel, no done frame,
        // and the transcript is still unreadable: nothing says it ended.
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

        // The transcript becomes readable with the failed turn, and the
        // socket reconnects.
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

        // While the socket is down the held turn completes (its done frame is
        // lost) and a newer turn starts on the same chat from elsewhere.
        ended.serve = (route) => endedRows(route, 'complete', true)
        turn.failing = false
        await reconnectSocket(getAgentSocket, nextAgentSocket)
        await expect(agentPanel.userMessageBubbles.last()).toContainText(
          NEWER_PROMPT,
        )

        // The held turn's record is gone, but the newer turn is live: the
        // queued prompt must not be sent into it.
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

        // The held turn's done frame never arrived; it completed and a newer
        // turn started elsewhere. The user leaves the chat, which warms its
        // transcript, and reopens it from history.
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
        await expect.poll(() => turn.reads).toBeGreaterThan(readsBeforeLeaving)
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
    })

    test('a follow-up released by an older remount read waits for the reconnect confirmation still reading, then runs in the selected chat with Stop', async ({
      comfyPage,
      agentPanel,
      postedMessages,
      getAgentSocket,
      nextAgentSocket,
      page,
    }) => {
      // Source: https://github.com/Comfy-Org/ComfyUI_frontend/pull/26089#pullrequestreview-4363104566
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
    })
  },
)
