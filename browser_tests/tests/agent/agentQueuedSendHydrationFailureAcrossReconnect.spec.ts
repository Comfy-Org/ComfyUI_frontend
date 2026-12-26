import type { AgentMessage } from '@comfyorg/ingest-types'
import { agentConsentAccountSwitchTest } from '@e2e/fixtures/agentConsentAccountSwitchFixture'
import { inAnotherTab } from '@e2e/fixtures/utils/agentPanelOtherTab'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { webSocketFixture } from '@e2e/fixtures/ws'
import {
  MESSAGE_DONE_EVENT,
  pushAgentEvent,
} from '@e2e/tests/agent/agentPanelMocks'
import { expect, mergeTests } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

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
  reads: number
  failedReads: number
}

function newTurn(): TurnState {
  return { done: false, failing: false, reads: 0, failedReads: 0 }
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
    if (turn.failing && !turn.done && mode !== 'ok') {
      turn.failedReads += 1
      if (mode === 'network') return route.abort('failed')
      return route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'service unavailable' }),
      })
    }
    const threadId = new URL(route.request().url()).pathname.split('/').at(-2)!
    const rows: AgentMessage[] = [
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
        status: turn.done ? 'complete' : 'streaming',
        content: { text: turn.done ? 'Portrait workflow ready.' : '' },
      },
    ]
    return route.fulfill(jsonRoute(rows))
  })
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
const FAILED_READ_ATTEMPTS: Record<Exclude<Hydration, 'ok'>, number> = {
  '503': 3,
  network: 1,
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
    await expect.poll(() => turn.failedReads).toBe(FAILED_READ_ATTEMPTS[mode])
  }
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  )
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

    test('Stop reaches the running turn after a failed read, then the queued prompt sends once', async ({
      comfyPage,
      agentPanel,
      postedMessages,
      page,
    }) => {
      await acceptConsentForEveryAccount(page)
      const turn = newTurn()
      const queue = agentPanel.root.getByTestId('agent-prompt-queue')
      const canceled: string[] = []
      await page.route('**/api/agent/threads/*/messages/*/cancel', (route) => {
        canceled.push(new URL(route.request().url()).pathname)
        return route.fulfill(jsonRoute({ status: 'cancelling' }))
      })

      await comfyPage.featureFlags.setServerFlagsPersistent({
        agent: { state: 'ready' },
      })
      await agentPanel.open()
      await serveTranscript(page, '503', turn)
      await agentPanel.sendMessage(RUNNING_PROMPT)
      await expect.poll(() => postedMessages.length).toBe(1)
      await agentPanel.composer.fill(QUEUED_PROMPT)
      await agentPanel.sendButton.click()
      await expect(queue).toContainText(QUEUED_PROMPT)

      turn.failing = true
      await dropSignInInAnotherTab(page)
      await expectRemountReadSettled(page, '503', turn, agentPanel.root)
      await expect(queue).toContainText(QUEUED_PROMPT)
      expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])

      await agentPanel.stopButton.click()
      await expect
        .poll(() => canceled)
        .toEqual([expect.stringContaining(`/messages/${TURN_ID}/cancel`)])
      await expect
        .poll(() => postedContents(postedMessages))
        .toEqual([RUNNING_PROMPT, QUEUED_PROMPT])
      await expect(queue).toHaveCount(0)
      expect(canceled).toHaveLength(1)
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

      await comfyPage.featureFlags.setServerFlagsPersistent({
        agent: { state: 'ready' },
      })
      await agentPanel.open()
      await serveTranscript(page, '503', turn)
      await agentPanel.sendMessage(RUNNING_PROMPT)
      await expect.poll(() => postedMessages.length).toBe(1)
      await agentPanel.composer.fill(QUEUED_PROMPT)
      await agentPanel.sendButton.click()
      await expect(queue).toContainText(QUEUED_PROMPT)

      turn.failing = true
      const restoreSignIn = await dropSignInInAnotherTab(page)
      await expectRemountReadSettled(page, '503', turn, agentPanel.root)
      await expect(queue).toContainText(QUEUED_PROMPT)
      expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])

      await restoreSignIn()
      await accountSwitch.signInInAnotherTab('B')
      await expect(queue).toHaveCount(0)
      await expect(agentPanel.stopButton).toBeHidden()
      turn.done = true
      pushAgentEvent(await getAgentSocket(), MESSAGE_DONE_EVENT)
      await expect(agentPanel.composer).toBeEditable()
      expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])
    })
  },
)
