import { zAgentPostMessageRequest } from '@comfyorg/ingest-types/zod'
import type { AgentConversationHarness } from '@e2e/fixtures/agentConversationFixture'
import { THREAD_ID } from '@e2e/fixtures/agentConversationFixture'
import {
  agentNewChatTest as test,
  completeNewChat,
} from '@e2e/fixtures/agentNewChatFixture'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

const CONVERSATION_CASE = 'agent-rec-three-sequential-adds'

type Step = (
  harness: AgentConversationHarness,
  tabName: string,
) => Promise<void>

const unsavedTab: Step = async () => {}
const savedTab: Step = async (harness) => {
  await harness.persistSavedWorkflow()
  await harness.topbar.saveWorkflowAs('Unsaved Workflow')
}

const sameTab: Step = async () => {}
const newTab: Step = async ({ topbar }, tabName) => {
  await topbar.openBlankWorkflows(1)
  await expect
    .poll(async () => (await topbar.getActiveTabName()).trim())
    .not.toBe(tabName)
}

type FillChat = (
  harness: AgentConversationHarness,
  postedCount: () => number,
) => Promise<void>
const leaveEmpty: FillChat = async () => {}
const sendInNewChat: FillChat = async (harness, postedCount) => {
  const { panel } = harness
  const prompt = 'Second chat request'
  await panel.getByRole('textbox').fill(prompt)
  const accepted = panel.page().waitForResponse((response) => {
    const request = response.request()
    return (
      request.method() === 'POST' &&
      /\/api\/agent\/threads\/[^/]+\/messages$/.test(
        new URL(response.url()).pathname,
      ) &&
      zAgentPostMessageRequest.parse(request.postDataJSON()).content === prompt
    )
  })
  await panel.getByRole('button', { name: enMessages.agent.send }).click()
  await expect(panel.getByTestId('user-message-bubble')).toHaveText([prompt])
  const response = await accepted
  expect(response.status()).toBe(202)
  expect(await response.finished()).toBeNull()
  await expect.poll(postedCount).toBe(2)
  await expect(panel.getByTestId('pending-send-spinner')).toHaveCount(0)
  const answer = 'Second chat reply'
  completeNewChat(harness, answer)
  const reply = panel.getByTestId('markdown-stream')
  await expect(reply).toBeVisible()
  await expect(reply).toHaveText(answer)
  await harness.waitForTurnComplete()
}

const workflows = [
  { label: 'unsaved tab', prepare: unsavedTab },
  { label: 'saved tab', prepare: savedTab },
]
const places = [
  { label: 'same tab', open: sameTab },
  { label: 'new tab', open: newTab },
]
const newChats = [
  { label: 'new chat left empty', fill: leaveEmpty, sends: 1 },
  { label: 'new chat sent', fill: sendInNewChat, sends: 2 },
]
const cases = workflows.flatMap((workflow) =>
  places.flatMap((place) =>
    newChats.map((newChat) => ({
      name: `${workflow.label}, ${place.label}, ${newChat.label}`,
      prepare: workflow.prepare,
      open: place.open,
      fill: newChat.fill,
      sends: newChat.sends,
    })),
  ),
)

test.describe(
  'Agent returns to an earlier chat after starting a new one',
  { tag: ['@cloud', '@vue-nodes'] },
  () => {
    test.use({ conversationCase: CONVERSATION_CASE, humanOpsHost: 'apply' })

    for (const { name, prepare, open, fill, sends } of cases) {
      test(`${name}: the earlier chat keeps its workflow`, async ({
        agentConversation,
        newChat,
        page,
      }) => {
        test.setTimeout(90_000)
        const { panel, topbar, summaries } = agentConversation
        const reply = panel.getByTestId('markdown-stream')
        const firstPrompt =
          agentConversation.conversation.turns[0].request.content
        const unavailable = panel.getByText(
          enMessages.agent.targetWorkflowUnavailable,
        )
        const bubbles = panel.getByTestId('user-message-bubble')
        const nodeTitles = page.getByTestId('node-title')

        const tabName =
          await test.step('agent builds nodes in the first chat', async () => {
            await prepare(agentConversation, '')
            await agentConversation.runTurns()
            expect(newChat.postedTurns()).toHaveLength(1)
            await expect(nodeTitles).not.toHaveCount(0)
            await expect(unavailable).toBeHidden()
            return (await topbar.getActiveTabName()).trim()
          })

        await expect(reply).toBeVisible()
        const replyText = await reply.innerText()
        const summaryText = await summaries.innerText()

        await test.step('user starts a new chat', async () => {
          await open(agentConversation, tabName)
          await panel
            .getByRole('button', { name: enMessages.agent.newChat })
            .click()
          await expect(bubbles).toHaveCount(0)
          await expect(reply).toHaveCount(0)
          await expect(summaries).toHaveCount(0)
          await fill(agentConversation, () => newChat.postedTurns().length)
          expect(newChat.postedTurns()).toHaveLength(sends)
        })

        await test.step('user returns to the first chat from history', async () => {
          const tabCount = await topbar.tabs.count()
          await panel
            .getByRole('button', { name: enMessages.agent.showChatHistory })
            .click()
          const row = panel
            .getByRole('region', { name: enMessages.agent.historyRecent })
            .getByRole('button', { name: firstPrompt.slice(0, 60) })
          await expect(row).toBeEnabled()
          await row.click()
          await expect(bubbles).toHaveCount(1)
          await expect(bubbles).toContainText(firstPrompt.slice(0, 60))
          await expect(reply).toBeVisible()
          await expect(reply).toHaveText(replyText, { useInnerText: true })
          await expect(summaries).toBeVisible()
          await expect(summaries).toHaveText(summaryText)
          expect(newChat.postedTurns()).toHaveLength(sends)
          await expect
            .poll(async () => (await topbar.getActiveTabName()).trim())
            .toBe(tabName)
          await expect(nodeTitles).not.toHaveCount(0)
          await expect(topbar.tabs).toHaveCount(tabCount)
          await expect(unavailable).toBeHidden()
        })

        await test.step('the next send goes to the first chat and its workflow', async () => {
          const before = newChat.postedTurns().length
          await panel.getByRole('textbox').fill('Follow-up for the first chat')
          await panel
            .getByRole('button', { name: enMessages.agent.send })
            .click()
          await expect.poll(() => newChat.postedTurns().length).toBe(before + 1)
          const followUp = newChat.postedTurns()[before]
          expect(followUp.threadId).toBe(THREAD_ID)
          expect(followUp.body.workflow_id).toBe(
            agentConversation.conversation.workflow.id,
          )
        })
      })
    }
  },
)
