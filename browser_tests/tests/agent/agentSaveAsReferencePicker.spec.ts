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
const FOLLOW_UP = 'Now brighten the portrait'

// FRONT-5462 https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102
const listing = /\/api\/workflows\?/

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
    thread_id: 'cfed3583-4ff7-4233-9674-0e4547ea9343',
    message_id: 'e7e55393-1235-4c3c-807e-11bb94250404',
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

  // Keep the cloud index one revision behind the saved file.
  await page.route(listing, (route) =>
    route.fulfill(
      jsonRoute({
        data: [{ id: originalId, name: ORIGINAL }],
        pagination: { offset: 0, limit: 100, total: 1, has_more: false },
      }),
    ),
  )
  await saveAs(COPY)
  const originalTab = topbar.getWorkflowTab(ORIGINAL)
  await originalTab.hover()
  await originalTab.getByRole('button', { name: enMessages.g.close }).click()
  await expect(topbar.tabs).toHaveCount(1)
})

function picker(page: Page) {
  const panel = new AgentPanel(page)
  const topbar = new Topbar(page)
  async function showPicker() {
    await panel.composer.fill('@')
    await panel.root
      .getByRole('menuitem', {
        name: enMessages.agent.workflows,
        exact: true,
      })
      .click()
  }
  const row = (name: string) =>
    panel.root.getByRole('menuitem', { name, exact: true })
  const chips = panel.root.getByTestId('workflow-reference-chip')
  const open = (name: string) =>
    chips.getByRole('button', { name: `Open ${name}`, exact: true })
  return { panel, topbar, showPicker, row, open }
}

test(
  'references the closed original from the copy and opens it after rename',
  { tag: ['@cloud', '@agent'] },
  async ({ page }) => {
    const { topbar, showPicker, row, open } = picker(page)
    await expect(topbar.getActiveTab()).toHaveText(COPY)
    await showPicker()
    await expect(row(ORIGINAL)).toBeVisible()
    await expect(row(COPY)).toBeVisible()
    await row(ORIGINAL).click()
    await expect(open(ORIGINAL)).toBeVisible()
    await page.unroute(listing)
    const sidebar = new WorkflowsSidebarTab(page)
    await sidebar.open()
    const renamed = 'Renamed Landscape'
    await sidebar.renameWorkflow(sidebar.getPersistedItem(ORIGINAL), renamed)
    await sidebar.close()
    await open(ORIGINAL).click()
    await expect(topbar.getActiveTab()).toHaveText(renamed)
  },
)

test(
  'keeps the original selectable while a Save As copy awaits its own ID',
  { tag: ['@cloud', '@agent'] },
  async ({ page }) => {
    const { panel, topbar, showPicker, row, open } = picker(page)
    await topbar.newWorkflowButton.click()
    const target = topbar.getActiveTab()
    const targetName = await target.innerText()
    await expect(panel.userMessageBubbles).toHaveCount(0)
    await showPicker()
    await expect(row(ORIGINAL)).toBeVisible()
    await expect(row(COPY)).toBeVisible()
    await row(ORIGINAL).click()
    await expect(open(ORIGINAL)).toBeVisible()
    await page.unroute(listing)
    await panel.composer.pressSequentially(' @')
    await panel.root
      .getByRole('menuitem', { name: enMessages.agent.workflows, exact: true })
      .click()
    await row(COPY).click()
    await open(COPY).click()
    await expect(topbar.getActiveTab()).toHaveText(COPY)
    await topbar.getWorkflowTab(targetName).click()
    await open(ORIGINAL).click()
    await expect(topbar.getActiveTab()).toHaveText(ORIGINAL)
  },
)

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102#discussion_r5061269480
test(
  'refreshes the saved copy by path when its ID arrives after the menu opens',
  { tag: ['@cloud', '@agent'] },
  async ({ page }) => {
    const { topbar, showPicker, row, open } = picker(page)
    await topbar.newWorkflowButton.click()
    await showPicker()
    await expect(row(COPY)).toBeVisible()
    await page.unroute(listing)
    await row(COPY).click()
    await open(COPY).click()
    await expect(topbar.getActiveTab()).toHaveText(COPY)
  },
)

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102#discussion_r5063785704
async function expectCopyKeepsChat(page: Page, copyId: string | undefined) {
  const { panel, topbar } = picker(page)
  assert(copyId, 'the copy was never listed')
  await topbar.getWorkflowTab(COPY).click()
  await expect(topbar.getActiveTab()).toHaveText(COPY)
  await expect(panel.userMessageBubbles).toHaveText([PROMPT])
  await panel.close()
  await panel.open()
  await expect(panel.userMessageBubbles).toHaveText([PROMPT])
  const posted = page.waitForRequest(
    (request) =>
      request.method() === 'POST' &&
      /\/api\/agent\/threads\/[^/]+\/messages$/.test(
        new URL(request.url()).pathname,
      ),
  )
  await panel.sendMessage(FOLLOW_UP)
  const body = zAgentPostMessageRequest.parse((await posted).postDataJSON())
  expect(body.content).toBe(FOLLOW_UP)
  expect(body.workflow_id).toBe(copyId)
}

test(
  'keeps the copy chat when the copy is picked before its delayed listing arrives',
  { tag: ['@cloud', '@agent'] },
  async ({ page, workflowSelection }) => {
    const { topbar, showPicker, row, open } = picker(page)
    await topbar.newWorkflowButton.click()
    await showPicker()
    await expect(row(COPY)).toBeVisible()
    await page.unroute(listing)
    await row(COPY).click()
    await expect(open(COPY)).toBeVisible()
    const copyId = workflowSelection.savedWorkflowId(COPY)
    expect(copyId).not.toBe(workflowSelection.savedWorkflowId(ORIGINAL))
    await expectCopyKeepsChat(page, copyId)
  },
)

test(
  'lists the copy once and keeps its chat when an incomplete listing omits its name',
  { tag: ['@cloud', '@agent'] },
  async ({ page, workflowSelection }) => {
    const { panel, topbar, showPicker, row, open } = picker(page)
    await topbar.newWorkflowButton.click()
    // Only the listing can show this row, so its arrival means the copy's
    // listed entry has been read too.
    const listedOnly = 'Listed Sketch'
    workflowSelection.addListedWorkflow({
      id: '0b5d7c8e-3f1a-4e2b-9c6d-7a8b9c0d1e2f',
      name: listedOnly,
    })
    workflowSelection.stopListingShort()
    await page.unroute(listing)
    await showPicker()
    await expect(row(listedOnly)).toBeVisible()
    await expect(row(ORIGINAL)).toBeVisible()
    await expect(panel.root.getByRole('menuitem', { name: COPY })).toHaveCount(
      1,
    )
    await row(COPY).click()
    await expect(open(COPY)).toBeVisible()
    const copyId = workflowSelection.savedWorkflowId(COPY)
    expect(copyId).not.toBe(workflowSelection.savedWorkflowId(ORIGINAL))
    await expectCopyKeepsChat(page, copyId)
  },
)
