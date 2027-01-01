import { agentConsentAccountSwitchTest } from '@e2e/fixtures/agentConsentAccountSwitchFixture'
import { waitForCloudApp } from '@e2e/fixtures/cloudAppFixture'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  agentThreadPage,
  agentThreadSummary,
  agentUserTranscript,
} from '@e2e/fixtures/data/agent/agentThreadList'
import { deferred } from '@e2e/fixtures/utils/agentDeferred'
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

/** Serves the unset consent setting until the user accepts, then the accept. */
async function consentCanBeGivenLater(page: Page): Promise<void> {
  const saved: boolean[] = []
  await page.route('**/api/global-settings', async (route) => {
    const body = route.request().postDataJSON() as { value: boolean } | null
    if (body) saved.push(body.value)
    await route.fallback()
  })
  await page.route(`**/api/global-settings/${AGENT_CONSENT_SETTING_ID}`, (r) =>
    r.fulfill(
      saved.length === 0
        ? {
            ...jsonRoute({
              code: 'NOT_FOUND',
              message: 'Setting is not set for this user and workspace',
            }),
            status: 404,
          }
        : jsonRoute({
            key: AGENT_CONSENT_SETTING_ID,
            value: saved.at(-1),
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

async function reconnectSession(page: Page) {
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

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26128#pullrequestreview-6568938374
    const historyTest = test.extend<{
      blankSend: {
        fail: () => Promise<void>
        visitHistory: (action?: 'New Chat' | 'Delete') => Promise<void>
        attempts: string[]
        draft: string
      }
    }>({
      blankSend: async ({ page, comfyPage, agentPanel: panel }, use) => {
        const pending = deferred<void>()
        const attempts: string[] = []
        const draft = 'Explain a different workflow'
        const queue = panel.root.getByTestId('agent-prompt-queue')
        const row = queue.locator('[data-status]')
        const title = 'Previous chat'
        const previous = 'A previous prompt'
        const id = 'e43232b2-1f56-4f7f-a905-a808dce1b811'
        await page.route('**/api/agent/threads?*', (route) =>
          route.fulfill(
            jsonRoute(agentThreadPage([agentThreadSummary(id, title)])),
          ),
        )
        await page.route('**/api/agent/threads/*/messages', async (route) => {
          const request = route.request()
          if (request.method() !== 'POST') {
            if (!request.url().includes(id)) return route.fallback()
            return route.fulfill(
              jsonRoute(agentUserTranscript(id, '', previous)),
            )
          }
          attempts.push(request.postData() ?? '')
          await pending.promise
          return route.fulfill({
            status: 500,
            body: 'Agent temporarily unavailable',
          })
        })
        await comfyPage.featureFlags.setServerFlagsPersistent({
          agent: { state: 'ready' },
        })
        await panel.open()
        try {
          await panel.sendMessage(RUNNING_PROMPT)
          await expect
            .poll(() => postedContents(attempts))
            .toEqual([RUNNING_PROMPT])
          await panel.sendMessage(QUEUED_PROMPT)
          await expect(queue).toContainText(QUEUED_PROMPT)
          await panel.composer.fill(draft)
          await use({
            attempts,
            draft,
            fail: async () => {
              await page.route(
                `**/api/global-settings/${AGENT_CONSENT_SETTING_ID}`,
                (route) =>
                  route.fulfill(
                    jsonRoute({
                      key: AGENT_CONSENT_SETTING_ID,
                      value: false,
                      updated_at: '2026-09-09T00:00:00Z',
                    }),
                  ),
              )
              const consent = page.waitForResponse((response) =>
                response
                  .url()
                  .endsWith('/global-settings/' + AGENT_CONSENT_SETTING_ID),
              )
              await reconnectSession(page)
              await consent
              pending.resolve()
              await panel.consentRejectButton.click()
              await expect(panel.consentDialog).toBeHidden()
              await expect(row).toHaveAttribute('data-status', 'held')
              await expect(panel.composer).toHaveText(draft)
            },
            visitHistory: async (action) => {
              await panel.openChatFromHistory(title)
              await panel.expectUserMessages([previous])
              if (action === 'Delete') {
                const url = `**/api/agent/threads/${id}`
                await page.route(url, (route) =>
                  route.request().method() === 'DELETE'
                    ? route.fulfill({ status: 204 })
                    : route.fallback(),
                )
                const deleted = page.waitForResponse(
                  (response) =>
                    response.url().endsWith('/threads/' + id) &&
                    response.request().method() === 'DELETE',
                )
                await panel.chatControls
                  .getByRole('button', { name: enMessages.agent.chatOptions })
                  .click()
                await page
                  .getByRole('menuitem', {
                    name: enMessages.g.delete,
                    exact: true,
                  })
                  .click()
                expect((await deleted).status()).toBe(204)
              } else {
                await panel.newChatButton.click()
              }
              await panel.expectUserMessages([])
            },
          })
        } finally {
          pending.resolve()
        }
      },
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26128#discussion_r5105559804
    for (const action of ['New Chat', 'Delete'] as const) {
      historyTest(
        `History then ${action} after a failed blank send`,
        async ({ blankSend, agentPanel: panel }) => {
          await blankSend.fail()
          await blankSend.visitHistory(action)
          const row = panel.root
            .getByTestId('agent-prompt-queue')
            .locator('[data-status]')
          await expect(row).toHaveAttribute('data-status', 'held')
          await expect(row).toContainText(QUEUED_PROMPT)
          await expect(panel.composer).toHaveText(blankSend.draft)
          expect(postedContents(blankSend.attempts)).toEqual([RUNNING_PROMPT])
        },
      )
    }

    historyTest(
      'History then New Chat during an active blank send',
      async ({ blankSend, agentPanel: panel }) => {
        await blankSend.visitHistory()
        await expect(panel.root.getByTestId('agent-prompt-queue')).toHaveCount(
          0,
        )
        await expect(panel.composer).toHaveText('')
        expect(postedContents(blankSend.attempts)).toEqual([RUNNING_PROMPT])
      },
    )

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
            await reconnectSession(page)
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
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26128
    reconnectTest(
      'three queued messages survive repeated Skip',
      async ({
        agentPanel,
        page,
        postedMessages,
        reconnect,
        acceptedTurns,
        getAgentSocket,
        nextAgentSocket,
      }) => {
        const { complete } = await reconnect(false)
        const queue = agentPanel.root.getByTestId('agent-prompt-queue')
        const rows = queue.locator('[data-status]')
        const middle = 'Change the lighting'
        const last = 'Adjust the contrast'
        const draft = 'Keep this draft'
        const edit = (text: string) =>
          rows
            .filter({ hasText: text })
            .getByRole('button', { name: enMessages.agent.queue.edit })
            .click()
        const cancel = () =>
          agentPanel.root
            .getByRole('button', { name: enMessages.agent.queue.cancelEdit })
            .click()
        const enqueue = async (text: string) => {
          await agentPanel.composer.fill(text)
          await agentPanel.sendButton.click()
        }
        // The shared mock records a turn as accepted inside its route handler,
        // before the 202 reaches the page, so completing the turn at that point
        // races its registration. Only the session's hold on frames that
        // arrive while a send is in flight keeps that done frame alive; with
        // that hold removed the turn stays running and the next queued send
        // never goes out. Hold every later 202 so the window is always open,
        // and complete a turn only after the panel has consumed its accept and
        // rendered a frame addressed to that turn id.
        // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26128#discussion_r5067659906
        expect(acceptedTurns).toHaveLength(1)
        const heldAccepts: Array<() => void> = []
        await page.route('**/api/agent/threads/*/messages', async (route) => {
          const request = route.request()
          if (request.method() !== 'POST') return route.fallback()
          postedMessages.push(request.postData() ?? '')
          const accepted: AgentTurnAccepted = {
            ...acceptedTurns[0],
            message_id: `${acceptedTurns[0].message_id}-${postedMessages.length}`,
          }
          acceptedTurns.push(accepted)
          await new Promise<void>((release) => heldAccepts.push(release))
          return route.fulfill({
            status: 202,
            contentType: 'application/json',
            body: JSON.stringify(accepted),
          })
        })
        const sent = [RUNNING_PROMPT]
        const delivered = async (text: string) => {
          sent.push(text)
          await expect.poll(() => postedContents(postedMessages)).toEqual(sent)
          await expect(
            agentPanel.userMessageBubbles.filter({ hasText: text }),
          ).toHaveCount(1)
          await expect(agentPanel.sendingSpinner).toBeVisible()
          await expect.poll(() => heldAccepts.length).toBe(1)
          const { message_id, thread_id } = acceptedTurns[sent.length - 1]
          heldAccepts.shift()?.()
          await expect(agentPanel.sendingSpinner).toBeHidden()
          const progress = `Working on: ${text}`
          pushAgentEvent(await getAgentSocket(), {
            type: 'agent_message_delta',
            data: { delta: progress, message_id, thread_id },
          })
          await expect(agentPanel.root.getByText(progress)).toBeVisible()
          await expect(agentPanel.stopButton).toBeVisible()
          pushAgentEvent(await getAgentSocket(), {
            type: 'agent_message_done',
            data: { message_id, thread_id },
          })
        }
        await enqueue(middle)
        await enqueue(last)
        await agentPanel.composer.fill(draft)
        await expect(rows).toContainText([QUEUED_PROMPT, middle, last])
        await complete()
        await agentPanel.consentRejectButton.click()
        await expect(queue.getByText(enMessages.agent.queue.held)).toHaveCount(
          1,
        )
        await expect(agentPanel.composer).toHaveText(draft)
        await consentCanBeGivenLater(page)
        await edit(QUEUED_PROMPT)
        await cancel()
        await agentPanel.consentRejectButton.click({ timeout: 5000 })
        await expect(queue.getByText(enMessages.agent.queue.held)).toHaveCount(
          2,
        )
        await expect(rows).toContainText([QUEUED_PROMPT, middle, last])
        await expect(agentPanel.composer).toHaveText(draft)
        expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])
        await consentCanBeGivenLater(page)
        await edit(middle)
        await expect(agentPanel.composer).toHaveText(middle)
        await agentPanel.sendButton.click()
        await agentPanel.consentAcceptButton.click({ timeout: 5000 })
        await delivered(middle)
        await delivered(last)
        await expect(agentPanel.stopButton).toBeHidden()
        await expect(rows).toHaveCount(1)
        await expect(agentPanel.composer).toHaveText(draft)
        await edit(QUEUED_PROMPT)
        await expect(agentPanel.composer).toHaveText(QUEUED_PROMPT)
        await cancel()
        const connected = nextAgentSocket()
        await (await getAgentSocket()).close()
        await connected
        await expect(agentPanel.composer).toHaveText(draft)
        await expect(rows).toHaveCount(1)
        await expect(rows).toContainText(QUEUED_PROMPT)
        await expect(
          queue.getByText(enMessages.agent.queue.held),
        ).toBeAttached()
        await edit(QUEUED_PROMPT)
        await expect(agentPanel.composer).toHaveText(QUEUED_PROMPT)
        expect(postedContents(postedMessages)).toEqual(sent)
      },
    )

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26128
    reconnectTest(
      'an edited retry withdrawn by Skip is never resent after reconnect and reload',
      async ({
        agentPanel,
        comfyPage,
        page,
        postedMessages,
        reconnect,
        getAgentSocket,
        nextAgentSocket,
      }) => {
        reconnectTest.slow()
        const signedIn = await page.evaluate(() =>
          Object.entries(localStorage).find(([k]) =>
            k.startsWith('firebase:authUser:'),
          ),
        )
        expect(signedIn).toBeDefined()
        const { complete } = await reconnect(false)
        const queue = agentPanel.root.getByTestId('agent-prompt-queue')
        const rows = queue.locator('[data-status]')
        const held = queue.getByText(enMessages.agent.queue.held)
        const middle = 'Change the lighting'
        const edited = 'Then add a face detailer instead'
        const draft = 'Keep this draft'
        const next = 'Now render it at 1024 pixels'
        const editedText = agentPanel.root.getByText(edited)

        await test.step('the held prompt is edited, sent again and withdrawn by Skip', async () => {
          await agentPanel.composer.fill(middle)
          await agentPanel.sendButton.click()
          await agentPanel.composer.fill(draft)
          await expect(rows).toContainText([QUEUED_PROMPT, middle])
          await complete()
          await agentPanel.consentRejectButton.click()
          await expect(held).toHaveCount(1)
          await consentCanBeGivenLater(page)
          await rows
            .filter({ hasText: QUEUED_PROMPT })
            .getByRole('button', { name: enMessages.agent.queue.edit })
            .click()
          await expect(agentPanel.composer).toHaveText(QUEUED_PROMPT)
          await agentPanel.composer.fill(edited)
          await agentPanel.sendButton.click()
          await agentPanel.consentRejectButton.click({ timeout: 5000 })
          // Skip does not offer the waiting prompt; it stays queued, not held.
          await expect(held).toHaveCount(1)
          await expect(rows).toHaveText([
            new RegExp(edited),
            new RegExp(middle),
          ])
          await expect(agentPanel.composer).toHaveText(draft)
          expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])
        })

        await test.step('a socket reconnect keeps the held prompt and sends nothing', async () => {
          const connected = nextAgentSocket()
          await (await getAgentSocket()).close()
          await connected
          await expect(held).toHaveCount(1)
          await expect(rows).toHaveText([
            new RegExp(edited),
            new RegExp(middle),
          ])
          await expect(agentPanel.composer).toHaveText(draft)
          expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])
        })

        await test.step('after a reload the withdrawn text is not restored', async () => {
          await page.evaluate(([k, v]) => localStorage.setItem(k, v), signedIn!)
          await page.reload()
          await waitForCloudApp(page)
          await comfyPage.featureFlags.setServerFlagsPersistent({
            agent: { state: 'ready' },
          })
          await agentPanel.open()
          await expect(
            agentPanel.userMessageBubbles.filter({ hasText: RUNNING_PROMPT }),
          ).toHaveCount(1)
          await expect(agentPanel.composer).toHaveText(draft)
          await expect(queue).toHaveCount(0)
          await expect(editedText).toHaveCount(0)
          expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])
        })

        // The reloaded chat keeps restoring its unsaved workflow under these
        // mocks, so its composer stays disabled; the next prompt goes to a new chat.
        await test.step('the next prompt accepted at consent in a new chat is the only one sent', async () => {
          await agentPanel.root
            .getByRole('button', { name: enMessages.agent.newChat })
            .click()
          await expect(agentPanel.composer).toHaveText('')
          await expect(editedText).toHaveCount(0)
          await agentPanel.composer.fill(next)
          await expect(agentPanel.composer).toHaveText(next)
          await agentPanel.sendButton.click()
          await agentPanel.consentAcceptButton.click({ timeout: 5000 })
          await expect
            .poll(() => postedContents(postedMessages))
            .toEqual([RUNNING_PROMPT, next])
          await expect(
            agentPanel.userMessageBubbles.filter({ hasText: next }),
          ).toHaveCount(1)
          await expect(agentPanel.composer).not.toContainText(next)
          const settledAt = Date.now()
          await expect
            .poll(() => Date.now() - settledAt)
            .toBeGreaterThanOrEqual(1500)
          expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT, next])
          await expect(editedText).toHaveCount(0)
          await expect(agentPanel.composer).not.toContainText(edited)
        })
      },
    )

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
        await expect(queue).toContainText(QUEUED_PROMPT)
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

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26121#discussion_r5066234258
    reconnectTest(
      'a queued prompt withdrawn by Skip returns to an empty composer and sends once after consent',
      async ({ agentPanel, page, postedMessages, reconnect }) => {
        const { complete } = await reconnect(false)
        const queue = agentPanel.root.getByTestId('agent-prompt-queue')
        await complete()
        await agentPanel.consentRejectButton.click()
        await expect(agentPanel.consentDialog).toBeHidden()
        await expect(agentPanel.composer).toHaveText(QUEUED_PROMPT)
        await expect(queue).toHaveCount(0)
        expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])

        await consentCanBeGivenLater(page)
        await agentPanel.sendButton.click()
        await agentPanel.consentAcceptButton.click()
        await expect
          .poll(() => postedContents(postedMessages))
          .toEqual([RUNNING_PROMPT, QUEUED_PROMPT])
        await expect(agentPanel.composer).toHaveText('')
      },
    )

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26121#discussion_r5066234258
    for (const order of ['before', 'after'] as const) {
      reconnectTest(
        `a queued prompt withdrawn by Skip keeps a newer draft and is not resent after a later consent (completion frames ${order} 202)`,
        async ({
          agentPanel,
          postedMessages,
          acceptedTurns,
          getAgentSocket,
          page,
          reconnect,
        }) => {
          const { complete } = await reconnect(false)
          const queue = agentPanel.root.getByTestId('agent-prompt-queue')
          const draft = 'Explain a different workflow'
          const expectHeldPrompt = async () => {
            const row = queue.locator('[data-status]')
            await expect(row).toHaveCount(1)
            await expect(row).toHaveAttribute('data-status', 'held')
            await expect(row).toContainText(QUEUED_PROMPT)
          }
          await agentPanel.composer.fill(draft)
          await complete()
          await agentPanel.consentRejectButton.click()
          await expect(agentPanel.consentDialog).toBeHidden()
          await expect(agentPanel.composer).toHaveText(draft)
          await expectHeldPrompt()
          expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])

          await consentCanBeGivenLater(page)
          let release!: () => void
          const ack = new Promise<void>((resolve) => {
            release = resolve
          })
          const turn = { ...acceptedTurns[0], message_id: 'draft-turn' }
          await page.route('**/api/agent/threads/*/messages', async (route) => {
            if (
              route.request().method() !== 'POST' ||
              postedMessages.length !== 1
            )
              return route.fallback()
            postedMessages.push(route.request().postData() ?? '')
            acceptedTurns.push(turn)
            await ack
            await route.fulfill({ ...jsonRoute(turn), status: 202 })
          })
          await agentPanel.sendButton.click()
          await agentPanel.consentAcceptButton.click()
          await expect
            .poll(() => postedContents(postedMessages))
            .toEqual([RUNNING_PROMPT, draft])
          await expect(agentPanel.sendingSpinner).toBeVisible()
          await expectHeldPrompt()
          const socket = await getAgentSocket()
          const { message_id, thread_id } = turn
          const delta = 'Here is the other workflow'
          const reply = agentPanel.root.getByText(delta)
          const progress = () =>
            pushAgentEvent(socket, {
              type: 'agent_message_delta',
              data: { message_id, thread_id, delta },
            })
          const finish = () =>
            pushAgentEvent(socket, {
              type: 'agent_message_done',
              data: { message_id, thread_id },
            })
          const deliver = {
            before: async () => {
              progress()
              finish()
              await expect(agentPanel.sendingSpinner).toBeVisible()
              await expect(reply).toBeHidden()
              await expectHeldPrompt()
              release()
            },
            after: async () => {
              release()
              await expect(agentPanel.sendingSpinner).toBeHidden()
              progress()
              await expect(reply).toBeVisible()
              finish()
            },
          }
          await deliver[order]()
          await expect(reply).toBeVisible()
          await expect(agentPanel.sendingSpinner).toBeHidden()
          await expect(agentPanel.stopButton).toBeHidden()
          await expectHeldPrompt()
          const settledAt = Date.now()
          await expect
            .poll(() => Date.now() - settledAt)
            .toBeGreaterThanOrEqual(1500)
          expect(queuedSends(postedMessages)).toBe(0)
          await expectHeldPrompt()
          await expect(
            queue.getByText(enMessages.agent.queue.held),
          ).toBeAttached()

          await test.step('editing and sending the held prompt sends it once', async () => {
            await queue
              .getByRole('button', { name: enMessages.agent.queue.edit })
              .click()
            await expect(agentPanel.composer).toHaveText(QUEUED_PROMPT)
            await agentPanel.sendButton.click()
            await expect
              .poll(() => postedContents(postedMessages))
              .toEqual([RUNNING_PROMPT, draft, QUEUED_PROMPT])
            await expect(queue).toHaveCount(0)
          })
        },
      )
    }

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26121#discussion_r5066234258
    reconnectTest(
      'a queued prompt withdrawn by Skip stays with its own workflow tab',
      async ({ agentPanel, page, postedMessages, reconnect }) => {
        const { complete } = await reconnect(false)
        const topbar = new Topbar(page)
        const queue = agentPanel.root.getByTestId('agent-prompt-queue')
        const draft = 'Explain a different workflow'
        await agentPanel.composer.fill(draft)
        await complete()
        await agentPanel.consentRejectButton.click()
        await expect(agentPanel.consentDialog).toBeHidden()
        await expect(queue).toContainText(QUEUED_PROMPT)

        await test.step('another workflow tab has neither the held prompt nor the draft', async () => {
          await topbar.newWorkflowButton.click()
          await expect(topbar.tabs).toHaveCount(2)
          await expect(
            topbar.getTab(1).and(topbar.getActiveTab()),
          ).toBeVisible()
          await expect(queue).toHaveCount(0)
          await expect(agentPanel.composer).not.toContainText(QUEUED_PROMPT)
          await expect(agentPanel.composer).not.toContainText(draft)
        })

        await test.step('the first tab still holds both, and nothing was sent', async () => {
          await topbar.getTab(0).click()
          await expect(
            topbar.getTab(0).and(topbar.getActiveTab()),
          ).toBeVisible()
          await expect(queue).toContainText(QUEUED_PROMPT)
          await expect(agentPanel.composer).toHaveText(draft)
          expect(postedContents(postedMessages)).toEqual([RUNNING_PROMPT])
        })
      },
    )

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26121#discussion_r5066234258
    reconnectTest(
      'a queued prompt withdrawn by Skip does not follow the user into another account',
      async ({
        agentPanel,
        page,
        postedMessages,
        accountSwitch,
        reconnect,
      }) => {
        const signedIn = await page.evaluate(() =>
          Object.entries(localStorage).find(([k]) =>
            k.startsWith('firebase:authUser:'),
          ),
        )
        expect(signedIn).toBeDefined()
        const { complete } = await reconnect(false)
        const queue = agentPanel.root.getByTestId('agent-prompt-queue')
        const draft = 'Explain a different workflow'
        await agentPanel.composer.fill(draft)
        await complete()
        await agentPanel.consentRejectButton.click()
        await expect(queue).toContainText(QUEUED_PROMPT)

        await inAnotherTab(page, (otherTab) =>
          otherTab.evaluate(([k, v]) => localStorage.setItem(k, v), signedIn!),
        )
        await accountSwitch.signInInAnotherTab('B')
        await expect(queue).toHaveCount(0)
        await expect(agentPanel.composer).not.toContainText(QUEUED_PROMPT)
        await expect(agentPanel.composer).not.toContainText(draft)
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
