import { agentConsentAccountSwitchTest } from '@e2e/fixtures/agentConsentAccountSwitchFixture'
import { inAnotherTab } from '@e2e/fixtures/utils/agentPanelOtherTab'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { webSocketFixture } from '@e2e/fixtures/ws'
import {
  MESSAGE_DONE_EVENT,
  pushAgentEvent,
} from '@e2e/tests/agent/agentPanelMocks'
import { expect, mergeTests } from '@playwright/test'
import type { Page } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { AGENT_CONSENT_SETTING_ID } from '@/platform/settings/constants/agent'
import type {
  AgentMessages,
  AgentTurnAccepted,
} from '@/workbench/extensions/agent/schemas/agentApiSchema'

const test = mergeTests(agentConsentAccountSwitchTest, webSocketFixture)

const RUNNING_PROMPT = 'Build a portrait workflow'
const QUEUED_PROMPT = 'Then add an upscaler'
const PARTIAL_REPLY = 'Building the portrait workflow'

function postedContents(posted: string[]): string[] {
  return posted.map((body) => (JSON.parse(body) as { content: string }).content)
}

function queuedSends(posted: string[]): number {
  return postedContents(posted).filter((content) => content === QUEUED_PROMPT)
    .length
}

/** Resolves once at least one transcript read happened and none for `quietMs`. */
async function readsGoQuiet(reads: number[], quietMs = 1000): Promise<void> {
  await expect
    .poll(
      () => {
        const last = reads.at(-1)
        return last !== undefined && Date.now() - last >= quietMs
      },
      { timeout: 15_000 },
    )
    .toBe(true)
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

async function serveRunningTranscript(
  page: Page,
  { thread_id: threadId, message_id: turnId }: AgentTurnAccepted,
  turn: { done: boolean },
  reads: number[],
): Promise<void> {
  await page.route(`**/api/agent/threads/${threadId}/messages`, (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    reads.push(Date.now())
    const rows: AgentMessages = [
      {
        id: 'user-1',
        thread_id: threadId,
        turn_id: turnId,
        seq: 1,
        role: 'user',
        status: 'complete',
        content: { text: RUNNING_PROMPT },
      },
      {
        id: turnId,
        thread_id: threadId,
        turn_id: turnId,
        seq: 2,
        role: 'assistant',
        status: turn.done ? 'complete' : 'streaming',
        content: {
          text: turn.done ? 'Portrait workflow ready.' : PARTIAL_REPLY,
        },
      },
    ]
    return route.fulfill(jsonRoute(rows))
  })
}

test.describe(
  'Agent queued prompt across a same-account reconnect',
  {
    tag: ['@cloud', '@agent'],
    annotation: {
      type: 'issue',
      description: 'https://linear.app/comfyorg/issue/FRONT-5470',
    },
  },
  () => {
    test.use({ agentConsentWebSession: false, connectWebSocketToServer: false })

    const reconnectTest = test.extend<{
      reconnect: (accepted: boolean) => Promise<{
        reads: number[]
        complete: () => Promise<void>
      }>
    }>({
      reconnect: async (
        {
          comfyPage,
          agentPanel,
          postedMessages,
          acceptedTurns,
          getAgentSocket,
          page,
        },
        use,
      ) => {
        await use(async (accepted) => {
          await page.route(
            `**/api/global-settings/${AGENT_CONSENT_SETTING_ID}`,
            (route) =>
              route.fulfill(
                jsonRoute({
                  key: AGENT_CONSENT_SETTING_ID,
                  value: accepted,
                  updated_at: '2026-09-09T00:00:00Z',
                }),
              ),
          )
          const turn = { done: false }
          const reads: number[] = []
          const queuedBubble = agentPanel.userMessageBubbles.filter({
            hasText: QUEUED_PROMPT,
          })
          const queue = agentPanel.root.getByTestId('agent-prompt-queue')

          await test.step('a turn runs and a follow-up is queued', async () => {
            await comfyPage.featureFlags.setServerFlagsPersistent({
              agent: { state: 'ready' },
            })
            await agentPanel.open()
            await agentPanel.sendMessage(RUNNING_PROMPT)
            await expect.poll(() => postedMessages.length).toBe(1)
            await expect(agentPanel.stopButton).toBeVisible()
            await agentPanel.composer.fill(QUEUED_PROMPT)
            await agentPanel.sendButton.click()
            await expect(queue).toContainText(QUEUED_PROMPT)
          })

          await test.step('the Firebase sign-in drops in another tab while the web session stays live', async () => {
            await serveRunningTranscript(page, acceptedTurns[0], turn, reads)
            await answerSocketHandshakes(page)
            const key = await page.evaluate(
              () =>
                Object.keys(localStorage).find((k) =>
                  k.startsWith('firebase:authUser:'),
                ) ?? '',
            )
            expect(key).not.toBe('')
            await inAnotherTab(page, (otherTab) =>
              otherTab.evaluate((k) => localStorage.removeItem(k), key),
            )
            await page.evaluate(() =>
              document.dispatchEvent(new Event('visibilitychange')),
            )
          })

          await test.step('the remounted panel still shows the running turn and holds the queue', async () => {
            await expect(
              agentPanel.root.getByText(PARTIAL_REPLY).or(queuedBubble),
            ).toBeVisible()
            await expect(agentPanel.root.getByText(PARTIAL_REPLY)).toBeVisible()
            await readsGoQuiet(reads)
            expect(queuedSends(postedMessages)).toBe(0)
            expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])
            await expect(agentPanel.stopButton).toBeVisible()
            await expect(queue).toContainText(QUEUED_PROMPT)
            await expect(queuedBubble).toHaveCount(0)
            await expect(page).not.toHaveURL(/\/login/)
          })

          return {
            reads,
            complete: async () => {
              turn.done = true
              pushAgentEvent(await getAgentSocket(), MESSAGE_DONE_EVENT)
            },
          }
        })
      },
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26121#discussion_r5065034220
    reconnectTest(
      'explains queued withdrawal without attributing it to a new draft',
      async ({ agentPanel, postedMessages, reconnect }) => {
        const { complete } = await reconnect(false)
        const queue = agentPanel.root.getByTestId('agent-prompt-queue')
        const queuedBubble = agentPanel.userMessageBubbles.filter({
          hasText: QUEUED_PROMPT,
        })
        const draft = 'Explain a different workflow'
        await agentPanel.composer.fill(draft)
        await complete()
        await agentPanel.consentRejectButton.click()
        await expect(queue).toHaveCount(0)
        await expect(queuedBubble).toHaveCount(0)
        await expect(agentPanel.composer).toHaveText(draft)
        await expect(
          agentPanel.root.getByText(enMessages.agent.consent.skippedSend),
        ).toHaveCount(0)
        await expect(
          agentPanel.root.getByRole('status').filter({
            hasText: enMessages.agent.consent.skippedQueuedSend,
          }),
        ).toBeVisible()
        expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])
      },
    )

    reconnectTest(
      'a queued prompt waits for the running turn after the panel remounts, then sends once',
      async ({ agentPanel, postedMessages, reconnect }) => {
        const { complete, reads } = await reconnect(true)
        const queue = agentPanel.root.getByTestId('agent-prompt-queue')
        const queuedBubble = agentPanel.userMessageBubbles.filter({
          hasText: QUEUED_PROMPT,
        })

        await test.step('the queued prompt sends exactly once when the turn completes', async () => {
          await complete()
          await expect
            .poll(() => postedContents(postedMessages))
            .toEqual([RUNNING_PROMPT, QUEUED_PROMPT])
          await expect(queuedBubble).toHaveCount(1)
          await expect(queue).toHaveCount(0)
          // A pre-completion read cannot establish quiet after the queued POST.
          const sentAt = Date.now()
          await expect
            .poll(() => Date.now() - sentAt)
            .toBeGreaterThanOrEqual(1000)
          await readsGoQuiet(reads)
          expect(queuedSends(postedMessages)).toBe(1)
          expect(postedContents(postedMessages)).toEqual([
            RUNNING_PROMPT,
            QUEUED_PROMPT,
          ])
        })
      },
    )
  },
)
