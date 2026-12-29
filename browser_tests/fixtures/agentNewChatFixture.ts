import type { AgentThreadListResponse } from '@comfyorg/ingest-types'
import { zAgentPostMessageRequest } from '@comfyorg/ingest-types/zod'
import type { AgentConversationHarness } from '@e2e/fixtures/agentConversationFixture'
import { agentConversationTest } from '@e2e/fixtures/agentConversationFixture'
import type { ParsedAgentPostMessageRequest } from '@e2e/fixtures/parsedAgentPostMessageRequest'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { expect } from '@playwright/test'
import type { Page, Request, Response, Route } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import type { AgentTurnAccepted } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import { zAgentTurnAccepted } from '@/workbench/extensions/agent/schemas/agentApiSchema'

const NEW_CHAT_THREAD_ID = '4b8e2c6a-1d3f-4e57-9a80-2c7d5e9f1b33'
const NEW_CHAT_TURN_ID = '9f1d3b5c-7a2e-4c68-8d41-6e0a2b4c8d55'
const FRESH_WORKFLOW_ID = 'c2d4e6f8-0a1b-4c3d-9e5f-7a8b9c0d1e2f'
const MESSAGES_PATH = /\/api\/agent\/threads\/([^/]+)\/messages$/
const SETTLE_PASSES = 10

function completeNewChat(
  harness: AgentConversationHarness,
  reply: string,
): void {
  harness.sendAssistantReply(NEW_CHAT_THREAD_ID, NEW_CHAT_TURN_ID, reply)
}

export const returnToChatConversationCase = 'agent-rec-three-sequential-adds'

type PrepareWorkflow = (harness: AgentConversationHarness) => Promise<void>

const unsavedTab: PrepareWorkflow = async () => {}
const savedTab: PrepareWorkflow = async (harness) => {
  await harness.persistSavedWorkflow()
  await harness.topbar.saveWorkflowAs('Unsaved Workflow')
}

type Step = (
  harness: AgentConversationHarness,
  tabName: string,
) => Promise<void>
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
    return (
      isTurnAck(response) &&
      zAgentPostMessageRequest.parse(response.request().postDataJSON())
        .content === prompt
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
export const returnToChatCases = workflows.flatMap((workflow) =>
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

interface PostedTurn {
  threadId: string
  body: ParsedAgentPostMessageRequest
}

interface AcceptedThread {
  id: string
  title: string
  workflowId: string
}

function tryPostDataJson(request: Request): unknown {
  try {
    return request.postDataJSON()
  } catch {
    return undefined
  }
}

function isTurnAck(response: Response): boolean {
  return (
    response.request().method() === 'POST' &&
    MESSAGES_PATH.test(new URL(response.url()).pathname)
  )
}

async function readAck(
  response: Response,
): Promise<{ thread: AcceptedThread } | { failure: string }> {
  let body: unknown
  try {
    body = await response.json()
  } catch (error) {
    return { failure: `${response.url()}: body unreadable — ${String(error)}` }
  }
  const accepted = zAgentTurnAccepted.safeParse(body)
  if (!accepted.success)
    return { failure: `${response.url()}: ${accepted.error.message}` }
  const posted = zAgentPostMessageRequest.safeParse(
    tryPostDataJson(response.request()),
  )
  if (!posted.success)
    return { failure: `${response.url()}: ${posted.error.message}` }
  return {
    thread: {
      id: accepted.data.thread_id,
      title: posted.data.content,
      workflowId: accepted.data.workflow_id ?? posted.data.workflow_id ?? '',
    },
  }
}

function threadIdOf(url: string): string {
  const match = MESSAGES_PATH.exec(new URL(url).pathname)
  if (match === null)
    throw new Error(`Expected a thread messages URL, got ${url}`)
  return match[1]
}

/**
 * The server's half of a second chat started on the conversation harness.
 * Records every turn the panel posts; the first falls through to the
 * harness, which acks it against the recording's workflow, and the ones
 * after are acked the way the server does: the workflow the client named,
 * or a freshly minted one when it named none. Every acked thread is listed,
 * titled by its first prompt, so the history screen has a row to delete.
 */
class AgentNewChatServer {
  private readonly posted: PostedTurn[] = []
  private readonly accepted: AcceptedThread[] = []
  private readonly ackFailures: string[] = []
  private readonly recording = new Set<Promise<void>>()

  constructor(private readonly page: Page) {}

  async install(): Promise<void> {
    this.page.on('response', (response) => {
      if (!isTurnAck(response)) return
      const record = this.recordAccepted(response).catch((error: unknown) => {
        this.ackFailures.push(`${response.url()}: ${String(error)}`)
      })
      this.recording.add(record)
      void record.finally(() => this.recording.delete(record))
    })
    await this.page.route('**/api/agent/threads?*', async (route) => {
      await this.settled().catch((error: unknown) => {
        this.ackFailures.push(`${route.request().url()}: ${String(error)}`)
      })
      await route.fulfill(jsonRoute(this.threadList()))
    })
    await this.page.route('**/api/agent/threads/*/messages', (route) =>
      this.answerPost(route),
    )
  }

  postedTurns(): readonly PostedTurn[] {
    return this.posted
  }

  failedAcks(): readonly string[] {
    return this.ackFailures
  }

  async settled(): Promise<void> {
    for (let pass = 0; pass < SETTLE_PASSES; pass++) {
      if (this.recording.size === 0) return
      await Promise.all(this.recording)
    }
    if (this.recording.size === 0) return
    throw new Error(
      `Agent turn acks still recording after ${SETTLE_PASSES} passes`,
    )
  }

  private async recordAccepted(response: Response): Promise<void> {
    if (!response.ok()) {
      this.ackFailures.push(`${response.status()} ${response.url()}`)
      return
    }
    const outcome = await readAck(response)
    if ('failure' in outcome) this.ackFailures.push(outcome.failure)
    else this.accepted.push(outcome.thread)
  }

  private answerPost(route: Route): Promise<void> {
    const request = route.request()
    if (request.method() !== 'POST') return route.fallback()
    const turn: PostedTurn = {
      threadId: threadIdOf(request.url()),
      body: zAgentPostMessageRequest.parse(request.postDataJSON()),
    }
    this.posted.push(turn)
    if (this.posted.length === 1) return route.fallback()
    const accepted: AgentTurnAccepted = {
      thread_id: NEW_CHAT_THREAD_ID,
      message_id: NEW_CHAT_TURN_ID,
      workflow_id: turn.body.workflow_id ?? FRESH_WORKFLOW_ID,
    }
    return route.fulfill({ ...jsonRoute(accepted), status: 202 })
  }

  private threadList(): AgentThreadListResponse {
    return {
      threads: this.accepted.map(({ id, title, workflowId }) => ({
        id,
        title,
        preview: title,
        workflow_id: workflowId,
        status: 'active',
        message_count: 2,
        created_at: '2026-09-18T10:00:00Z',
        updated_at: '2026-09-18T10:00:00Z',
        last_message_at: '2026-09-18T10:00:00Z',
      })),
      pagination: {
        offset: 0,
        limit: 100,
        total: this.accepted.length,
        has_more: false,
      },
    }
  }
}

// Depends on `agentConversation` so these routes register after the
// harness's and answer first.
export const agentNewChatTest = agentConversationTest.extend<{
  newChat: Pick<AgentNewChatServer, 'postedTurns'>
}>({
  newChat: async ({ page, agentConversation: _harness }, use) => {
    const server = new AgentNewChatServer(page)
    await server.install()
    await use(server)
    await server.settled()
    expect(server.failedAcks()).toEqual([])
  },
})
