import assert from 'node:assert/strict'

import type { AgentMessage, AgentRunMode } from '@comfyorg/ingest-types'
import { zAgentPostMessageRequest } from '@comfyorg/ingest-types/zod'
import { AGENT_SOCKET_URL } from '@e2e/fixtures/agentSocket'
import { workflowSelectionTest as test } from '@e2e/fixtures/agentWorkflowSelectionFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  agentThreadPage,
  agentThreadSummary,
  agentUserTranscript,
} from '@e2e/fixtures/data/agent/agentThreadList'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { expect } from '@playwright/test'
import type { WebSocketRoute } from '@playwright/test'

import type { AgentTurnAccepted } from '@/workbench/extensions/agent/schemas/agentApiSchema'

const TURN = {
  thread_id: '5b0c2f4e-8d1a-4c3e-9f27-6a4d1e8b3c90',
  message_id: '0f6e2d9a-3b7c-4e1f-8a5d-2c9b7e4f1a63',
  workflow_id: 'c4a9e1d7-6f2b-4a8e-b3c5-9d1e7f2a4b68',
} satisfies AgentTurnAccepted
const PROMPT = 'Help me refine this workflow'
const FOLLOW_UP = 'Now make the copy brighter'
const ORIGINAL_FOLLOW_UP = 'Keep the original as it is'
const SAVED_NAME = 'Portrait Study'
const COPY_NAME = 'Portrait Study v2'

test(
  'keeps the Agent chat on the copy Save As makes of a saved workflow, and each tab sends under its own id',
  { tag: ['@cloud', '@agent'] },
  async ({ page, workflowSelection }) => {
    let socket: WebSocketRoute | undefined
    let transcript: AgentMessage[] = []
    const postedWorkflowIds: (string | undefined)[] = []
    await page.routeWebSocket(AGENT_SOCKET_URL, (connection) => {
      socket = connection
    })
    await page.route('**/api/experiment/models', (route) =>
      route.fulfill(jsonRoute([])),
    )
    const runMode: AgentRunMode = { mode: 'ask_approval', credit_limit: null }
    await page.route('**/api/agent/run-mode', (route) =>
      route.fulfill(jsonRoute(runMode)),
    )
    const thread = agentThreadSummary(TURN.thread_id, PROMPT, {
      workflow_id: TURN.workflow_id,
    })
    await page.route('**/api/agent/threads{,?*}', (route) => {
      const workflowId = new URL(route.request().url()).searchParams.get(
        'workflow_id',
      )
      const hasChat =
        transcript.length > 0 &&
        (!workflowId || workflowId === TURN.workflow_id)
      return route.fulfill(jsonRoute(agentThreadPage(hasChat ? [thread] : [])))
    })
    await page.route('**/api/agent/threads/*/messages', (route) => {
      const request = route.request()
      if (request.method() === 'GET')
        return route.fulfill(jsonRoute(transcript))
      const { client_message_id, workflow_id } = zAgentPostMessageRequest.parse(
        request.postDataJSON(),
      )
      postedWorkflowIds.push(workflow_id)
      if (transcript.length === 0)
        transcript = agentUserTranscript(
          TURN.thread_id,
          TURN.workflow_id,
          PROMPT,
        ).map((message) => ({
          ...message,
          content: { text: PROMPT, client_message_id },
        }))
      return route.fulfill({
        ...jsonRoute({ ...TURN, workflow_id: workflow_id ?? TURN.workflow_id }),
        status: 202,
      })
    })

    const panel = new AgentPanel(page)
    const topbar = new Topbar(page)
    await panel.open()
    await panel.sendMessage(PROMPT)
    await expect(panel.stopButton).toBeVisible()
    assert(socket, 'Agent WebSocket was not connected')
    socket.send(
      JSON.stringify({
        type: 'agent_message_done',
        data: { message_id: TURN.message_id, thread_id: TURN.thread_id },
      }),
    )
    await expect(panel.stopButton).toHaveCount(0)
    await expect(panel.userMessageBubbles).toHaveText([PROMPT])

    const saving = topbar.saveWorkflowAs(SAVED_NAME)
    await expect
      .poll(() => workflowSelection.savedPaths)
      .toEqual([`workflows/${SAVED_NAME}.json`])
    workflowSelection.finishSave(true)
    await saving
    const savedTab = topbar.getWorkflowTab(SAVED_NAME)
    await expect(savedTab.and(topbar.getActiveTab())).toBeVisible()
    await expect(panel.userMessageBubbles).toHaveText([PROMPT])

    const forking = topbar.saveWorkflowAs(COPY_NAME)
    await expect
      .poll(() => workflowSelection.savedPaths)
      .toEqual([`workflows/${SAVED_NAME}.json`, `workflows/${COPY_NAME}.json`])
    workflowSelection.finishSave(true)
    await forking
    const copyId = workflowSelection.savedWorkflowId(COPY_NAME)
    expect(copyId).toBeDefined()
    const copyTab = topbar.getWorkflowTab(COPY_NAME)
    await expect(copyTab.and(topbar.getActiveTab())).toBeVisible()
    await expect(topbar.tabs).toHaveCount(2)
    await expect(panel.userMessageBubbles).toHaveText([PROMPT])

    await topbar.newWorkflowButton.click()
    await expect(topbar.tabs).toHaveCount(3)
    await expect(panel.userMessageBubbles).toHaveCount(0)

    await copyTab.click()
    await expect(copyTab.and(topbar.getActiveTab())).toBeVisible()
    await expect(panel.userMessageBubbles).toHaveText([PROMPT])

    await panel.sendMessage(FOLLOW_UP)
    await expect.poll(() => postedWorkflowIds.at(-1)).toBe(copyId)
    expect(postedWorkflowIds).toHaveLength(2)
    await expect(copyTab.and(topbar.getActiveTab())).toBeVisible()
    socket.send(
      JSON.stringify({
        type: 'agent_message_done',
        data: { message_id: TURN.message_id, thread_id: TURN.thread_id },
      }),
    )
    await expect(panel.stopButton).toHaveCount(0)

    const originalId = workflowSelection.savedWorkflowId(SAVED_NAME)
    expect(originalId).toBeDefined()
    await savedTab.click()
    await expect(savedTab.and(topbar.getActiveTab())).toBeVisible()
    await panel.sendMessage(ORIGINAL_FOLLOW_UP)
    await expect.poll(() => postedWorkflowIds.at(-1)).toBe(originalId)
    expect(postedWorkflowIds).toHaveLength(3)
  },
)
