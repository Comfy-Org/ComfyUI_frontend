import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { AgentMessage, AgentRunMode } from '@comfyorg/ingest-types'
import { zAgentPostMessageRequest } from '@comfyorg/ingest-types/zod'
import { AGENT_SOCKET_URL } from '@e2e/fixtures/agentSocket'
import { workflowSelectionTest as test } from '@e2e/fixtures/agentWorkflowSelectionFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { ConfirmDialog } from '@e2e/fixtures/components/ConfirmDialog'
import { WorkflowsSidebarTab } from '@e2e/fixtures/components/SidebarTab'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  agentThreadPage,
  agentThreadSummary,
  agentUserTranscript,
} from '@e2e/fixtures/data/agent/agentThreadList'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import type { WorkspaceStore } from '@e2e/types/globals'
import { expect } from '@playwright/test'
import type { Page, WebSocketRoute } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import type { AgentTurnAccepted } from '@/workbench/extensions/agent/schemas/agentApiSchema'

const TURN = {
  thread_id: '5b0c2f4e-8d1a-4c3e-9f27-6a4d1e8b3c90',
  message_id: '0f6e2d9a-3b7c-4e1f-8a5d-2c9b7e4f1a63',
  workflow_id: 'c4a9e1d7-6f2b-4a8e-b3c5-9d1e7f2a4b68',
} satisfies AgentTurnAccepted
const PROMPT = 'Help me refine this workflow'
const SECOND_PROMPT = 'Add a sharper upscale pass'
const FOLLOW_UP = 'Now make the copy brighter'
const ORIGINAL_FOLLOW_UP = 'Keep the original as it is'
const SAVED_NAME = 'Portrait Study'
const COPY_NAME = 'Portrait Study v2'

type WorkflowSelection = Parameters<
  Parameters<typeof test>[2]
>[0]['workflowSelection']

function nodeTitlesOf(graph: Record<string, unknown> | undefined): string[] {
  const nodes = graph?.nodes
  if (!Array.isArray(nodes)) return []
  return nodes.flatMap((node: unknown) =>
    typeof node === 'object' &&
    node !== null &&
    'title' in node &&
    typeof node.title === 'string'
      ? [node.title]
      : [],
  )
}

/** Adds a titled note to the visible tab's graph, so its sent graph can be recognized. */
async function markVisibleGraph(page: Page, title: string) {
  return page.evaluate((noteTitle) => {
    const workflow = (window.app!.extensionManager as WorkspaceStore).workflow
      .activeWorkflow!
    const note = window.LiteGraph!.createNode('Note')!
    note.title = noteTitle
    window.app!.graph.add(note)
    workflow.changeTracker.captureCanvasState()
    return String(note.id)
  }, title)
}

interface PostedMessage {
  content: string
  workflowId: string | undefined
  nodeTitles: string[]
  selectedNodeIds: unknown
}

/**
 * Starts a chat on a saved workflow, then leaves it on that tab with the
 * chat's turn finished. The original's own cloud id is the chat's.
 */
async function chatOnSavedWorkflow(
  page: Page,
  workflowSelection: WorkflowSelection,
  saveFirst = false,
) {
  let socket: WebSocketRoute | undefined
  let transcript: AgentMessage[] = []
  const posted: PostedMessage[] = []
  let messageId: string = TURN.message_id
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
  const chatId = () =>
    saveFirst
      ? (workflowSelection.savedWorkflowId(SAVED_NAME) ?? TURN.workflow_id)
      : TURN.workflow_id
  const thread = () =>
    agentThreadSummary(TURN.thread_id, PROMPT, {
      workflow_id: chatId(),
    })
  await page.route('**/api/agent/threads{,?*}', (route) => {
    const workflowId = new URL(route.request().url()).searchParams.get(
      'workflow_id',
    )
    const hasChat =
      transcript.length > 0 && (!workflowId || workflowId === chatId())
    return route.fulfill(jsonRoute(agentThreadPage(hasChat ? [thread()] : [])))
  })
  await page.route('**/api/agent/threads/*/messages', (route) => {
    const request = route.request()
    if (request.method() === 'GET') return route.fulfill(jsonRoute(transcript))
    const { client_message_id, workflow_id, content, draft, selection } =
      zAgentPostMessageRequest.parse(request.postDataJSON())
    posted.push({
      content,
      workflowId: workflow_id,
      nodeTitles: nodeTitlesOf(draft?.content),
      selectedNodeIds: selection?.node_ids,
    })
    if (transcript.length === 0)
      transcript = agentUserTranscript(TURN.thread_id, chatId(), PROMPT).map(
        (message) => ({
          ...message,
          content: { text: PROMPT, client_message_id },
        }),
      )
    if (posted.length > 1) messageId = randomUUID()
    return route.fulfill({
      ...jsonRoute({
        ...TURN,
        message_id: messageId,
        workflow_id: workflow_id ?? chatId(),
      }),
      status: 202,
    })
  })

  const panel = new AgentPanel(page)
  const topbar = new Topbar(page)
  const endTurn = () => {
    assert(socket, 'Agent WebSocket was not connected')
    socket.send(
      JSON.stringify({
        type: 'agent_message_done',
        data: { message_id: messageId, thread_id: TURN.thread_id },
      }),
    )
  }
  const finishTurn = async () => {
    endTurn()
    await expect(panel.stopButton).toHaveCount(0)
  }
  const saveAs = async (name: string) => {
    const count = workflowSelection.savedPaths.length
    const saving = topbar.saveWorkflowAs(name)
    await expect
      .poll(() => workflowSelection.savedPaths)
      .toHaveLength(count + 1)
    expect(workflowSelection.savedPaths.at(-1)).toBe(`workflows/${name}.json`)
    workflowSelection.finishSave(true)
    await saving
    const tab = topbar.getWorkflowTab(name)
    await expect(tab.and(topbar.getActiveTab())).toBeVisible()
    return tab
  }
  const targetMismatch = panel.root.getByText(
    enMessages.agent.viewingDifferentWorkflow,
  )

  const existingTab = saveFirst ? await saveAs(SAVED_NAME) : undefined
  await panel.open()
  await panel.sendMessage(PROMPT)
  await expect(panel.stopButton).toBeVisible()
  await finishTurn()
  await expect(panel.userMessageBubbles).toHaveText([PROMPT])

  const savedTab = existingTab ?? (await saveAs(SAVED_NAME))
  await expect(panel.userMessageBubbles).toHaveText([PROMPT])
  const originalId = workflowSelection.savedWorkflowId(SAVED_NAME)
  expect(originalId).toBeDefined()

  return {
    panel,
    topbar,
    posted,
    savedTab,
    originalId,
    saveAs,
    endTurn,
    finishTurn,
    targetMismatch,
  }
}

async function sendFromOriginal(
  page: Page,
  chat: Awaited<ReturnType<typeof chatOnSavedWorkflow>>,
) {
  const { panel, topbar, posted, savedTab, originalId } = chat
  await expect(savedTab.and(topbar.getActiveTab())).toBeVisible()
  await expect(panel.userMessageBubbles).toHaveText([PROMPT])
  await markVisibleGraph(page, 'Original only')
  await panel.sendMessage(ORIGINAL_FOLLOW_UP)
  await expect.poll(() => posted.length).toBe(2)
  expect.soft(posted[1].workflowId).toBe(originalId)
  expect(posted[1].nodeTitles).toContain('Original only')
}

test.describe(
  'Agent chat follows Save As of a saved workflow',
  { tag: ['@cloud', '@agent'] },
  () => {
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26017#discussion_r5053001555
    test('sends the original graph and id after reopening from the sidebar on reload', async ({
      page,
      workflowSelection,
    }) => {
      const chat = await chatOnSavedWorkflow(page, workflowSelection, true)
      await chat.saveAs(COPY_NAME)
      await chat.panel.reload()
      await expect(chat.panel.userMessageBubbles).toHaveText([PROMPT])
      const sidebar = new WorkflowsSidebarTab(page)
      await sidebar.open()
      await sidebar
        .getPersistedItem(SAVED_NAME)
        .filter({ hasText: /^Portrait Study$/ })
        .click()
      await sidebar.close()
      await sendFromOriginal(page, chat)
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26017#discussion_r5055625606
    test('sends the copy graph and id after reload, visiting the original and going back', async ({
      page,
      workflowSelection,
    }) => {
      const chat = await chatOnSavedWorkflow(page, workflowSelection, true)
      const { panel, topbar, posted, originalId } = chat
      await chat.saveAs(COPY_NAME)
      const copyId = workflowSelection.savedWorkflowId(COPY_NAME)
      expect(copyId).toBeDefined()
      expect(copyId).not.toBe(originalId)
      await panel.reload()
      await expect(panel.userMessageBubbles).toHaveText([PROMPT])
      const sidebar = new WorkflowsSidebarTab(page)
      await sidebar.open()
      await sidebar
        .getPersistedItem(SAVED_NAME)
        .filter({ hasText: /^Portrait Study$/ })
        .click()
      await sidebar.close()
      await expect(chat.savedTab.and(topbar.getActiveTab())).toBeVisible()

      const copyTab = topbar.getWorkflowTab(COPY_NAME)
      await copyTab.click()
      await expect(copyTab.and(topbar.getActiveTab())).toBeVisible()
      await expect(panel.userMessageBubbles).toHaveText([PROMPT])
      await markVisibleGraph(page, 'Copy only')
      await panel.sendMessage(FOLLOW_UP)
      await expect.poll(() => posted.length).toBe(2)
      expect.soft(posted[1].workflowId).toBe(copyId)
      expect(posted[1].nodeTitles).toContain('Copy only')
    })

    test('sends the original graph and id after a second Save As', async ({
      page,
      workflowSelection,
    }) => {
      const chat = await chatOnSavedWorkflow(page, workflowSelection, true)
      await chat.saveAs(COPY_NAME)
      await chat.saveAs('Portrait Study v3')
      await expect(chat.topbar.tabs).toHaveCount(3)
      await chat.savedTab.click()
      await sendFromOriginal(page, chat)
    })

    test('keeps the chat on the copy, and each tab sends under its own id', async ({
      page,
      workflowSelection,
    }) => {
      const chat = await chatOnSavedWorkflow(page, workflowSelection)
      const { panel, topbar, posted, savedTab, originalId } = chat

      const copyTab = await chat.saveAs(COPY_NAME)
      const copyId = workflowSelection.savedWorkflowId(COPY_NAME)
      expect(copyId).toBeDefined()
      await expect(topbar.tabs).toHaveCount(2)
      await expect(panel.userMessageBubbles).toHaveText([PROMPT])

      await topbar.newWorkflowButton.click()
      await expect(topbar.tabs).toHaveCount(3)
      await expect(panel.userMessageBubbles).toHaveCount(0)

      await copyTab.click()
      await expect(copyTab.and(topbar.getActiveTab())).toBeVisible()
      await expect(panel.userMessageBubbles).toHaveText([PROMPT])

      await panel.sendMessage(FOLLOW_UP)
      await expect.poll(() => posted.at(-1)?.workflowId).toBe(copyId)
      expect(posted).toHaveLength(2)
      await expect(copyTab.and(topbar.getActiveTab())).toBeVisible()
      await chat.finishTurn()

      await savedTab.click()
      await expect(savedTab.and(topbar.getActiveTab())).toBeVisible()
      await panel.sendMessage(ORIGINAL_FOLLOW_UP)
      await expect.poll(() => posted.at(-1)?.workflowId).toBe(originalId)
      expect(posted).toHaveLength(3)
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26017#discussion_r5052311254
    test('sends from the copy under its own id straight after Save As', async ({
      page,
      workflowSelection,
    }) => {
      const chat = await chatOnSavedWorkflow(page, workflowSelection)
      const { panel, topbar, posted, originalId } = chat

      const copyTab = await chat.saveAs(COPY_NAME)
      const copyId = workflowSelection.savedWorkflowId(COPY_NAME)
      expect(copyId).toBeDefined()
      expect(copyId).not.toBe(originalId)
      await expect(panel.userMessageBubbles).toHaveText([PROMPT])

      await panel.sendMessage(FOLLOW_UP)
      await expect.poll(() => posted.length).toBe(2)
      expect(posted.at(-1)).toMatchObject({
        content: FOLLOW_UP,
        workflowId: copyId,
      })
      await expect(copyTab.and(topbar.getActiveTab())).toBeVisible()
      await expect(panel.userMessageBubbles).toHaveText([PROMPT, FOLLOW_UP])
      await expect(chat.targetMismatch).toHaveCount(0)
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26017#discussion_r5052311254
    test('sends from the copy under its own id after visiting the original and coming back', async ({
      page,
      workflowSelection,
    }) => {
      const chat = await chatOnSavedWorkflow(page, workflowSelection)
      const { panel, topbar, posted, savedTab, originalId } = chat

      const copyTab = await chat.saveAs(COPY_NAME)
      const copyId = workflowSelection.savedWorkflowId(COPY_NAME)
      expect(copyId).toBeDefined()
      expect(copyId).not.toBe(originalId)
      await expect(topbar.tabs).toHaveCount(2)

      await savedTab.click()
      await expect(savedTab.and(topbar.getActiveTab())).toBeVisible()
      await copyTab.click()
      await expect(copyTab.and(topbar.getActiveTab())).toBeVisible()
      await expect(topbar.tabs).toHaveCount(2)
      await expect(panel.userMessageBubbles).toHaveText([PROMPT])

      await panel.sendMessage(FOLLOW_UP)
      await expect.poll(() => posted.length).toBe(2)
      expect(posted.at(-1)).toMatchObject({
        content: FOLLOW_UP,
        workflowId: copyId,
      })
      await expect(panel.userMessageBubbles).toHaveText([PROMPT, FOLLOW_UP])
      await expect(chat.targetMismatch).toHaveCount(0)
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26017#discussion_r5052311254
    test('lets a turn running at Save As finish on the original, then sends from the copy under its own id', async ({
      page,
      workflowSelection,
    }) => {
      const chat = await chatOnSavedWorkflow(page, workflowSelection)
      const { panel, topbar, posted, originalId } = chat

      await panel.sendMessage(SECOND_PROMPT)
      await expect(panel.stopButton).toBeVisible()
      await expect.poll(() => posted.length).toBe(2)
      expect(posted.at(-1)).toMatchObject({
        content: SECOND_PROMPT,
        workflowId: originalId,
      })

      const copyTab = await chat.saveAs(COPY_NAME)
      const copyId = workflowSelection.savedWorkflowId(COPY_NAME)
      expect(copyId).toBeDefined()
      expect(copyId).not.toBe(originalId)
      await expect(panel.stopButton).toBeVisible()
      await expect(chat.targetMismatch).toBeVisible()

      await chat.finishTurn()
      await expect(copyTab.and(topbar.getActiveTab())).toBeVisible()

      await panel.sendMessage(FOLLOW_UP)
      await expect.poll(() => posted.length).toBe(3)
      expect(posted.at(-1)).toMatchObject({
        content: FOLLOW_UP,
        workflowId: copyId,
      })
      await expect(panel.userMessageBubbles).toHaveText([
        PROMPT,
        SECOND_PROMPT,
        FOLLOW_UP,
      ])
      await expect(chat.targetMismatch).toHaveCount(0)
    })

    test('sends a queued prompt to the copy with the node it was tagged with before Save As', async ({
      page,
      workflowSelection,
    }) => {
      const chat = await chatOnSavedWorkflow(page, workflowSelection)
      const { panel, posted } = chat
      const nodeId = await markVisibleGraph(page, 'Tagged note')

      await panel.sendMessage(SECOND_PROMPT)
      await expect(panel.stopButton).toBeVisible()
      await expect.poll(() => posted.length).toBe(2)

      await panel.composer.pressSequentially(`${FOLLOW_UP} @`)
      await panel.root
        .getByRole('menuitem', { name: enMessages.agent.nodes, exact: true })
        .click()
      await panel.root.getByRole('menuitem', { name: 'Tagged note' }).click()
      await expect(panel.root.getByTestId('node-reference-chip')).toContainText(
        `#${nodeId}`,
      )
      await panel.sendButton.click()
      await expect(panel.composer).toHaveText('')

      await chat.saveAs(COPY_NAME)
      chat.endTurn()

      await expect.poll(() => posted.length).toBe(3)
      expect(posted[2]).toMatchObject({
        workflowId: workflowSelection.savedWorkflowId(COPY_NAME),
        selectedNodeIds: [nodeId],
      })
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26017#discussion_r5052693412
    test('sends from the original under its own id after Save As and going back to it', async ({
      page,
      workflowSelection,
    }) => {
      const chat = await chatOnSavedWorkflow(page, workflowSelection)
      const { panel, topbar, posted, savedTab, originalId } = chat

      await chat.saveAs(COPY_NAME)
      expect(workflowSelection.savedWorkflowId(COPY_NAME)).not.toBe(originalId)

      await savedTab.click()
      await expect(savedTab.and(topbar.getActiveTab())).toBeVisible()
      await expect(chat.targetMismatch).toHaveCount(0)

      await panel.sendMessage(ORIGINAL_FOLLOW_UP)
      await expect.poll(() => posted.length).toBe(2)
      expect(posted.at(-1)).toMatchObject({
        content: ORIGINAL_FOLLOW_UP,
        workflowId: originalId,
      })
      await expect(savedTab.and(topbar.getActiveTab())).toBeVisible()
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26017#discussion_r5052693412
    test('keeps the original as the target when the user is back on it as a turn running at Save As finishes', async ({
      page,
      workflowSelection,
    }) => {
      const chat = await chatOnSavedWorkflow(page, workflowSelection)
      const { panel, topbar, posted, savedTab, originalId } = chat

      await panel.sendMessage(SECOND_PROMPT)
      await expect(panel.stopButton).toBeVisible()
      await expect.poll(() => posted.length).toBe(2)

      await chat.saveAs(COPY_NAME)
      await expect(panel.stopButton).toBeVisible()
      await savedTab.click()
      await expect(savedTab.and(topbar.getActiveTab())).toBeVisible()

      await chat.finishTurn()
      await expect(chat.targetMismatch).toHaveCount(0)

      await panel.sendMessage(ORIGINAL_FOLLOW_UP)
      await expect.poll(() => posted.length).toBe(3)
      expect(posted.at(-1)).toMatchObject({
        content: ORIGINAL_FOLLOW_UP,
        workflowId: originalId,
      })
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26017#discussion_r5052693412
    test('sends from the original under its own id after the copy is closed', async ({
      page,
      workflowSelection,
    }) => {
      const chat = await chatOnSavedWorkflow(page, workflowSelection)
      const { panel, topbar, posted, savedTab, originalId } = chat

      await chat.saveAs(COPY_NAME)
      await expect(topbar.tabs).toHaveCount(2)

      await topbar.closeWorkflowTab(COPY_NAME)
      await expect(topbar.tabs).toHaveCount(1)
      await expect(savedTab.and(topbar.getActiveTab())).toBeVisible()
      await expect(panel.sendButton).toBeVisible()

      await panel.sendMessage(ORIGINAL_FOLLOW_UP)
      await expect.poll(() => posted.length).toBe(2)
      expect(posted.at(-1)).toMatchObject({
        content: ORIGINAL_FOLLOW_UP,
        workflowId: originalId,
      })
    })

    test('sends from the original under its own id after the open copy is deleted in the sidebar', async ({
      page,
      workflowSelection,
    }) => {
      const chat = await chatOnSavedWorkflow(page, workflowSelection)
      const { panel, topbar, posted, savedTab, originalId } = chat

      await chat.saveAs(COPY_NAME)
      await expect(topbar.tabs).toHaveCount(2)

      const sidebar = new WorkflowsSidebarTab(page)
      await sidebar.open()
      await sidebar.getPersistedItem(COPY_NAME).click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
      await new ConfirmDialog(page).click('delete')
      await expect(sidebar.getPersistedItem(COPY_NAME)).toHaveCount(0)
      await sidebar.close()

      await expect(topbar.tabs).toHaveCount(1)
      await expect(savedTab.and(topbar.getActiveTab())).toBeVisible()
      await expect(panel.userMessageBubbles).toHaveText([PROMPT])

      await panel.sendMessage(ORIGINAL_FOLLOW_UP)
      await expect.poll(() => posted.length).toBe(2)
      expect(posted.at(-1)).toMatchObject({
        content: ORIGINAL_FOLLOW_UP,
        workflowId: originalId,
      })
    })
  },
)
