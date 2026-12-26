import assert from 'node:assert/strict'

import type { AgentMessage, AgentRunMode } from '@comfyorg/ingest-types'
import { zAgentPostMessageRequest } from '@comfyorg/ingest-types/zod'
import { AGENT_SOCKET_URL } from '@e2e/fixtures/agentSocket'
import { workflowSelectionTest as test } from '@e2e/fixtures/agentWorkflowSelectionFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { WorkflowsSidebarTab } from '@e2e/fixtures/components/SidebarTab'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  agentThreadPage,
  agentThreadSummary,
  agentUserTranscript,
} from '@e2e/fixtures/data/agent/agentThreadList'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { expect } from '@playwright/test'
import type { Page, WebSocketRoute } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import type { AgentTurnAccepted } from '@/workbench/extensions/agent/schemas/agentApiSchema'

const ORIGINAL = 'Landscape Study'
const COPY = 'Portrait Study'
const PROMPT = 'Help me refine this workflow'

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102#discussion_r5061645059
// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102#discussion_r5061645063
const listing = /\/api\/workflows\?/
let partialWalks = 0

test.beforeEach(async ({ page, workflowSelection }) => {
  const panel = new AgentPanel(page)
  const topbar = new Topbar(page)
  let socket: WebSocketRoute | undefined
  let transcript: AgentMessage[] = []
  await page.routeWebSocket(AGENT_SOCKET_URL, (connection) => {
    socket = connection
  })
  await panel.open()
  async function saveAs(name: string) {
    const saving = topbar.saveWorkflowAs(name)
    await expect
      .poll(() => workflowSelection.savedPaths)
      .toContain(`workflows/${name}.json`)
    workflowSelection.finishSave(true)
    await saving
    await expect(topbar.getActiveTab()).toHaveText(name)
  }
  await saveAs(ORIGINAL)
  const originalId = workflowSelection.savedWorkflowId(ORIGINAL)
  assert(originalId)
  const turn = {
    thread_id: 'b2f1c7a4-8d3e-4f60-9a51-3c7e2d9b8f14',
    message_id: '5a9d2e81-7c4b-4e3f-8b16-2d0f9c7a6e53',
    workflow_id: originalId,
  } satisfies AgentTurnAccepted
  await page.route('**/api/experiment/models', (route) =>
    route.fulfill(jsonRoute([])),
  )
  const runMode: AgentRunMode = { mode: 'ask_approval', credit_limit: null }
  await page.route('**/api/agent/run-mode', (route) =>
    route.fulfill(jsonRoute(runMode)),
  )
  const thread = agentThreadSummary(turn.thread_id, PROMPT, {
    workflow_id: turn.workflow_id,
  })
  await page.route('**/api/agent/threads{,?*}', (route) => {
    const workflowId = new URL(route.request().url()).searchParams.get(
      'workflow_id',
    )
    const hasChat =
      transcript.length > 0 && (!workflowId || workflowId === turn.workflow_id)
    return route.fulfill(jsonRoute(agentThreadPage(hasChat ? [thread] : [])))
  })
  await page.route('**/api/agent/threads/*/messages', (route) => {
    const request = route.request()
    if (request.method() === 'GET') return route.fulfill(jsonRoute(transcript))
    const { client_message_id } = zAgentPostMessageRequest.parse(
      request.postDataJSON(),
    )
    transcript = agentUserTranscript(
      turn.thread_id,
      turn.workflow_id,
      PROMPT,
    ).map((message) => ({
      ...message,
      content: { text: PROMPT, client_message_id },
    }))
    return route.fulfill({ ...jsonRoute(turn), status: 202 })
  })

  await panel.sendMessage(PROMPT)
  await expect(panel.stopButton).toBeVisible()
  assert(socket, 'Agent WebSocket was not connected')
  socket.send(
    JSON.stringify({
      type: 'agent_message_done',
      data: { message_id: turn.message_id, thread_id: turn.thread_id },
    }),
  )
  await expect(panel.stopButton).toHaveCount(0)
  await expect(panel.userMessageBubbles).toHaveText([PROMPT])

  // From here on the library walk names the original on its first page and
  // then loses the connection. A confirmed name survives one such walk, so
  // after two the original is listed but unconfirmed, and the copy never
  // appears.
  partialWalks = 0
  await page.route(listing, (route) => {
    const url = new URL(route.request().url())
    if (url.searchParams.has('name')) return route.fallback()
    if (url.searchParams.has('offset')) {
      partialWalks++
      return route.abort('connectionfailed')
    }
    return route.fulfill(
      jsonRoute({
        data: [{ id: originalId, name: ORIGINAL }],
        pagination: { offset: 0, limit: 100, total: 2, has_more: true },
      }),
    )
  })
  await saveAs(COPY)
  await expect(topbar.tabs).toHaveCount(2)
})

function picker(page: Page) {
  const panel = new AgentPanel(page)
  const topbar = new Topbar(page)
  const workflowsMenu = panel.root.getByRole('menuitem', {
    name: enMessages.agent.workflows,
    exact: true,
  })
  async function referenceOriginal() {
    const walksBefore = partialWalks
    await panel.composer.fill('@')
    await workflowsMenu.click()
    await expect.poll(() => partialWalks).toBeGreaterThan(walksBefore)
    await panel.composer.fill('')
    await panel.composer.fill('@')
    await workflowsMenu.click()
    await expect.poll(() => partialWalks).toBeGreaterThan(walksBefore + 1)
    const row = panel.root.getByRole('menuitem', {
      name: ORIGINAL,
      exact: true,
    })
    await expect(row).toBeVisible()
    await row.click()
  }
  const chip = panel.root
    .getByTestId('workflow-reference-chip')
    .getByRole('button', { name: `Open ${ORIGINAL}`, exact: true })
  return { panel, topbar, referenceOriginal, chip }
}

test(
  'opens the still-open original from the copy while a partial listing names it',
  { tag: ['@cloud', '@agent'] },
  async ({ page }) => {
    const { topbar, referenceOriginal, chip } = picker(page)
    await expect(topbar.getActiveTab()).toHaveText(COPY)
    await referenceOriginal()
    await chip.click()
    await expect(topbar.getActiveTab()).toHaveText(ORIGINAL)
    await expect(topbar.tabs).toHaveCount(2)
  },
)

test(
  'opens the original from the copy after a reload',
  { tag: ['@cloud', '@agent'] },
  async ({ page }) => {
    const { panel, topbar, referenceOriginal, chip } = picker(page)
    await panel.reload()
    // Tab restore does not bring the original back here, so reopen it.
    const sidebar = new WorkflowsSidebarTab(page)
    await sidebar.open()
    await sidebar.openSavedWorkflow(ORIGINAL)
    await sidebar.close()
    await expect(topbar.getWorkflowTab(ORIGINAL)).toBeVisible()
    await topbar.getWorkflowTab(COPY).click()
    await expect(topbar.getActiveTab()).toHaveText(COPY)
    await referenceOriginal()
    const tabCount = await topbar.tabs.count()
    await chip.click()
    await expect(topbar.getActiveTab()).toHaveText(ORIGINAL)
    await expect(topbar.tabs).toHaveCount(tabCount)
  },
)
