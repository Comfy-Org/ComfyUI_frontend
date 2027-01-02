import { zAgentPostMessageRequest } from '@comfyorg/ingest-types/zod'
import { tabChatTransitionsTest as test } from '@e2e/fixtures/agentTabChatTransitionsFixture'
import type { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { deferred } from '@e2e/fixtures/utils/agentDeferred'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

const FIRST_PROMPT = 'Build a portrait workflow'
const QUEUED_PROMPT = 'Then add an upscaler'

test.describe(
  'Agent queued send and retry',
  {
    tag: ['@cloud', '@agent'],
    annotation: {
      type: 'issue',
      description: 'https://linear.app/comfyorg/issue/FRONT-4422',
    },
  },
  () => {
    test('a prompt sent during a turn waits in the queue and sends when the turn ends', async ({
      tabChats,
    }) => {
      const { panel } = tabChats
      const queue = panel.root.getByTestId('agent-prompt-queue')

      await test.step('start a turn', async () => {
        await panel.sendMessage(FIRST_PROMPT)
        await expect(tabChats.working(0)).toBeVisible()
        await expect.poll(() => tabChats.posted.length).toBe(1)
      })

      await test.step('a follow-up sent while the agent works is queued, not posted', async () => {
        await panel.composer.fill(QUEUED_PROMPT)
        await panel.sendButton.click()
        await expect(queue).toContainText(
          enMessages.agent.queue.queued.replace('{count}', '1'),
        )
        await expect(panel.composer).toHaveText('')
        await expect(
          panel.userMessageBubbles.filter({ hasText: QUEUED_PROMPT }),
        ).toHaveCount(0)
        expect(tabChats.posted).toHaveLength(1)
      })

      await test.step('ending the turn sends the queued prompt to the same chat', async () => {
        tabChats.complete(0)
        await expect(
          panel.userMessageBubbles.filter({ hasText: QUEUED_PROMPT }),
        ).toHaveCount(1)
        await expect(queue).toHaveCount(0)
        await expect.poll(() => tabChats.posted.length).toBe(2)
        expect(tabChats.posted[1]).toMatchObject({
          requestedThreadId: tabChats.posted[0].threadId,
          body: { content: QUEUED_PROMPT },
        })
        expect(tabChats.posted[1].body.client_message_id).not.toBe(
          tabChats.posted[0].body.client_message_id,
        )
      })

      await test.step('the queued turn completes', async () => {
        tabChats.complete(0)
        await panel.expectTurnSettled()
      })
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26128#discussion_r5103631057
    for (const { scenario, remount, succeeds } of [
      { scenario: 'failure', remount: false, succeeds: false },
      { scenario: 'remount failure', remount: true, succeeds: false },
      { scenario: 'remount success', remount: true, succeeds: true },
    ]) {
      const afterResponse = succeeds
        ? (complete: () => Promise<void>) => complete()
        : async () => {}
      const duringRequest = remount
        ? async (panel: AgentPanel) => {
            await panel.close()
            await panel.open()
          }
        : async () => {}

      test(`next queued prompt sends once after ${scenario}`, async ({
        page,
        tabChats,
      }) => {
        const { panel } = tabChats
        const queue = panel.root.getByTestId('agent-prompt-queue')
        const last = 'Finally save the image'
        await panel.sendMessage(FIRST_PROMPT)
        await expect(tabChats.working(0)).toBeVisible()
        await panel.sendMessage(QUEUED_PROMPT)
        await expect(queue).toContainText(QUEUED_PROMPT)
        await panel.sendMessage(last)
        await expect(queue).toContainText(last)
        const pending = deferred<void>()
        const attempts: string[] = []
        await page.route('**/api/agent/threads/*/messages', async (route) => {
          const request = route.request()
          if (request.method() !== 'POST') return route.fallback()
          attempts.push(
            zAgentPostMessageRequest.parse(request.postDataJSON()).content,
          )
          if (attempts.length === 1) {
            await pending.promise
            if (!succeeds)
              return route.fulfill({
                status: 500,
                body: 'Agent temporarily unavailable',
              })
          }
          return route.fallback()
        })
        tabChats.complete(0)
        try {
          await expect.poll(() => attempts).toEqual([QUEUED_PROMPT])
          await duringRequest(panel)
          await expect(queue).toContainText(last)
          expect(attempts).toEqual([QUEUED_PROMPT])
        } finally {
          pending.resolve()
        }
        await afterResponse(async () => {
          await expect(tabChats.working(0)).toBeVisible()
          expect(attempts).toEqual([QUEUED_PROMPT])
          tabChats.complete(0)
        })
        await expect.poll(() => attempts).toEqual([QUEUED_PROMPT, last])
        await expect(tabChats.working(0)).toBeVisible()
        tabChats.complete(0)
        await panel.expectTurnSettled()
        expect(attempts).toEqual([QUEUED_PROMPT, last])
      })
    }

    test('a queued prompt whose send fails can be retried in place', async ({
      page,
      tabChats,
    }) => {
      const { panel } = tabChats
      const queued = panel.userMessageBubbles.filter({
        hasText: QUEUED_PROMPT,
      })

      await test.step('start a turn and queue a follow-up', async () => {
        await panel.sendMessage(FIRST_PROMPT)
        await expect(tabChats.working(0)).toBeVisible()
        await panel.composer.fill(QUEUED_PROMPT)
        await panel.sendButton.click()
        await expect(panel.root.getByTestId('agent-prompt-queue')).toBeVisible()
      })

      let failedPosts = 0
      await page.route('**/api/agent/threads/*/messages', async (route) => {
        if (route.request().method() !== 'POST' || failedPosts > 0)
          return route.fallback()
        failedPosts += 1
        await route.fulfill({
          status: 500,
          body: 'Agent temporarily unavailable',
        })
      })

      await test.step('the queued send fails when the turn ends', async () => {
        tabChats.complete(0)
        await expect(panel.pendingSendError).toContainText(
          enMessages.agent.sendFailed,
        )
        await expect(queued).toHaveCount(1)
        await expect(panel.retryPendingButton).toBeEnabled()
        expect(failedPosts).toBe(1)
        expect(tabChats.posted).toHaveLength(1)
      })

      await test.step('retry posts the queued prompt once and clears the failure', async () => {
        await panel.retryPendingButton.click()
        await expect.poll(() => tabChats.posted.length).toBe(2)
        expect(tabChats.posted[1].body.content).toBe(QUEUED_PROMPT)
        await expect(panel.pendingSendError).toHaveCount(0)
        await expect(panel.retryPendingButton).toHaveCount(0)
        await expect(queued).toHaveCount(1)
      })

      await test.step('the retried turn completes', async () => {
        tabChats.complete(0)
        await panel.expectTurnSettled()
        expect(tabChats.posted).toHaveLength(2)
      })
    })
  },
)
