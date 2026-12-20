import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import type { WebSocketRoute } from '@playwright/test'

import type { AgentMessage, AgentRunMode } from '@comfyorg/ingest-types'
import { zAgentPostMessageRequest } from '@comfyorg/ingest-types/zod'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import type { AgentTurnAccepted } from '@/workbench/extensions/agent/schemas/agentApiSchema'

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

const TURN = {
  thread_id: 'cfed3583-4ff7-4233-9674-0e4547ea9343',
  message_id: 'e7e55393-1235-4c3c-807e-11bb94250404',
  workflow_id: 'd381ce72-2d44-470f-ad00-cd29f3d63bbe',
} satisfies AgentTurnAccepted
const PROMPT = 'Help me refine this workflow'
const SAVED_NAME = 'Portrait Study'
const LISTED_WORKFLOW = {
  id: '3e6f6bd7-a3a8-4e06-b474-1a0d17d85a6b',
  name: 'Landscape Study',
}

// PM-2721: https://github.com/Comfy-Org/ComfyUI_frontend/pull/24654
test(
  'restores the original Agent chat when returning to a workflow after Save As',
  { tag: ['@cloud', '@agent'] },
  async ({ page, workflowSelection }) => {
    let socket: WebSocketRoute | undefined
    let transcript: AgentMessage[] = []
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
      const { client_message_id } = zAgentPostMessageRequest.parse(
        request.postDataJSON(),
      )
      transcript = agentUserTranscript(
        TURN.thread_id,
        TURN.workflow_id,
        PROMPT,
      ).map((message) => ({
        ...message,
        content: { text: PROMPT, client_message_id },
      }))
      return route.fulfill({ ...jsonRoute(TURN), status: 202 })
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
    const savedId = workflowSelection.savedWorkflowId(SAVED_NAME)
    expect(savedId).toBeDefined()
    expect(savedId).not.toBe(TURN.workflow_id)
    const savedTab = topbar.getWorkflowTab(SAVED_NAME)
    await expect(savedTab.and(topbar.getActiveTab())).toBeVisible()

    await topbar.newWorkflowButton.click()
    await expect(topbar.tabs).toHaveCount(2)
    await expect(savedTab.and(topbar.getActiveTab())).toHaveCount(0)
    await expect(panel.userMessageBubbles).toHaveCount(0)

    // This workflow has no tab, so its menu item can only come from the
    // refreshed listing that also contains the saved workflow's new ID.
    workflowSelection.addListedWorkflow(LISTED_WORKFLOW)
    await panel.composer.fill('@')
    await panel.root
      .getByRole('menuitem', { name: enMessages.agent.workflows, exact: true })
      .click()
    await expect(
      panel.root.getByRole('menuitem', {
        name: LISTED_WORKFLOW.name,
        exact: true,
      }),
    ).toBeVisible()
    await expect(
      panel.root.getByRole('menuitem', { name: SAVED_NAME, exact: true }),
    ).toBeVisible()
    await panel.composer.fill('')

    await savedTab.click()
    await expect(savedTab.and(topbar.getActiveTab())).toBeVisible()
    await expect(panel.userMessageBubbles).toHaveText([PROMPT])
  },
)
