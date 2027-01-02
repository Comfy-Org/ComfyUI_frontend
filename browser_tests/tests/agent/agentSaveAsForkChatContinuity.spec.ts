import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type {
  AgentMessage,
  AgentRunMode,
  WorkflowResponse,
} from '@comfyorg/ingest-types'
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
  await page.evaluate((noteTitle) => {
    const workflow = (window.app!.extensionManager as WorkspaceStore).workflow
      .activeWorkflow!
    const note = window.LiteGraph!.createNode('Note')!
    note.title = noteTitle
    window.app!.graph.add(note)
    workflow.changeTracker.captureCanvasState()
  }, title)
}

interface PostedMessage {
  content: string
  workflowId: string | undefined
  nodeTitles: string[]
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
    const { client_message_id, workflow_id, content, draft } =
      zAgentPostMessageRequest.parse(request.postDataJSON())
    posted.push({
      content,
      workflowId: workflow_id,
      nodeTitles: nodeTitlesOf(draft?.content),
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
  const finishTurn = async () => {
    assert(socket, 'Agent WebSocket was not connected')
    socket.send(
      JSON.stringify({
        type: 'agent_message_done',
        data: { message_id: messageId, thread_id: TURN.thread_id },
      }),
    )
    await expect(panel.stopButton).toHaveCount(0)
  }
  const finishTurnOf = (turn: AgentTurnAccepted) => {
    assert(socket, 'Agent WebSocket was not connected')
    socket.send(
      JSON.stringify({
        type: 'agent_message_done',
        data: { message_id: turn.message_id, thread_id: turn.thread_id },
      }),
    )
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
    finishTurn,
    finishTurnOf,
    targetMismatch,
  }
}

/** Serves a second chat, started from the workflow's New chat button. */
async function serveSecondChat(page: Page, workflowId: string) {
  const turn = {
    thread_id: '7d2e4f60-9a1b-4c3d-8e5f-1a2b3c4d5e6f',
    message_id: '2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091',
    workflow_id: workflowId,
  } satisfies AgentTurnAccepted
  const transcript = agentUserTranscript(
    turn.thread_id,
    workflowId,
    SECOND_PROMPT,
  )
  await page.route('**/api/agent/threads/*/messages', (route) => {
    const request = route.request()
    const isSecondChat = request.url().includes(turn.thread_id)
    if (request.method() === 'GET')
      return isSecondChat
        ? route.fulfill(jsonRoute(transcript))
        : route.fallback()
    const { content, client_message_id } = zAgentPostMessageRequest.parse(
      request.postDataJSON(),
    )
    if (content !== SECOND_PROMPT) return route.fallback()
    transcript[0].content = { text: content, client_message_id }
    return route.fulfill({ ...jsonRoute(turn), status: 202 })
  })
  return turn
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
  },
)

test.describe(
  'Agent chats after the original of a Save As starts a new one',
  { tag: ['@cloud', '@agent'] },
  () => {
    test('keeps the first chat on the copy and the new chat on the original', async ({
      page,
      workflowSelection,
    }) => {
      const chat = await chatOnSavedWorkflow(page, workflowSelection, true)
      const { panel, topbar, posted, savedTab, originalId } = chat
      assert(originalId)
      const secondChat = await serveSecondChat(page, originalId)
      const copyTab = await chat.saveAs(COPY_NAME)
      const copyId = workflowSelection.savedWorkflowId(COPY_NAME)

      await savedTab.click()
      await expect(savedTab.and(topbar.getActiveTab())).toBeVisible()
      await panel.newChatButton.click()
      await panel.sendMessage(SECOND_PROMPT)
      await expect(panel.stopButton).toBeVisible()
      chat.finishTurnOf(secondChat)
      await expect(panel.stopButton).toHaveCount(0)
      await expect(panel.userMessageBubbles).toHaveText([SECOND_PROMPT])

      await copyTab.click()
      await expect(copyTab.and(topbar.getActiveTab())).toBeVisible()
      await expect(panel.userMessageBubbles).toHaveText([PROMPT])

      await savedTab.click()
      await expect(panel.userMessageBubbles).toHaveText([SECOND_PROMPT])

      await copyTab.click()
      await expect(panel.userMessageBubbles).toHaveText([PROMPT])

      await panel.reload()
      await expect(panel.userMessageBubbles).toHaveText([PROMPT])
      await expect(copyTab.and(topbar.getActiveTab())).toBeVisible()
      await panel.sendMessage(FOLLOW_UP)
      await expect
        .poll(() => posted.at(-1))
        .toMatchObject({ content: FOLLOW_UP, workflowId: copyId })
    })
  },
)

test.describe(
  'Agent chat of a draft the user saved to a file',
  { tag: ['@cloud', '@agent'] },
  () => {
    async function closeSavedDraft(
      page: Page,
      workflowSelection: WorkflowSelection,
    ) {
      const draftRow: WorkflowResponse = {
        id: TURN.workflow_id,
        name: PROMPT,
        latest_version: 0,
        created_by: 'user-1',
        created_at: '2027-01-02T00:00:00Z',
        updated_at: '2027-01-02T00:00:00Z',
      }
      await page.route(`**/api/workflows/${TURN.workflow_id}`, (route) =>
        route.fulfill(jsonRoute(draftRow)),
      )
      const chat = await chatOnSavedWorkflow(page, workflowSelection)
      await chat.topbar.newWorkflowButton.click()
      await expect(chat.topbar.tabs).toHaveCount(2)
      await chat.topbar.closeWorkflowTab(SAVED_NAME)
      await expect(chat.topbar.tabs).toHaveCount(1)
      await expect(chat.panel.userMessageBubbles).toHaveCount(0)
      return chat
    }

    test('reopens the saved file from Chat History after its tab closes', async ({
      page,
      workflowSelection,
    }) => {
      const { panel, topbar, savedTab } = await closeSavedDraft(
        page,
        workflowSelection,
      )

      await panel.openChatFromHistory(PROMPT)

      await expect(savedTab.and(topbar.getActiveTab())).toBeVisible()
      await expect(topbar.tabs).toHaveCount(2)
      await expect(panel.userMessageBubbles).toHaveText([PROMPT])
    })

    test('shows the chat again when the saved file is opened from the sidebar', async ({
      page,
      workflowSelection,
    }) => {
      const { panel, topbar, savedTab } = await closeSavedDraft(
        page,
        workflowSelection,
      )

      const sidebar = new WorkflowsSidebarTab(page)
      await sidebar.open()
      await sidebar.getPersistedItem(SAVED_NAME).click()
      await sidebar.close()

      await expect(savedTab.and(topbar.getActiveTab())).toBeVisible()
      await expect(panel.userMessageBubbles).toHaveText([PROMPT])
    })
  },
)
