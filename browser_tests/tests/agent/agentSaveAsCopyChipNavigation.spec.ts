import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import type { AgentMessage, AgentRunMode } from '@comfyorg/ingest-types'
import { zAgentPostMessageRequest } from '@comfyorg/ingest-types/zod'
import { AGENT_SOCKET_URL } from '@e2e/fixtures/agentSocket'
import { workflowSelectionTest as base } from '@e2e/fixtures/agentWorkflowSelectionFixture'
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
import type { Locator, Route, WebSocketRoute } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { DOC_PROTOCOL_VERSION } from '@/workbench/extensions/agent/crdt/docFrameClient'
import type { AgentTurnAccepted } from '@/workbench/extensions/agent/schemas/agentApiSchema'

const ORIGINAL = 'Landscape Study'
const COPY = 'Portrait Study'
const PROMPT = 'Help me refine this workflow'
const FOLLOW_UP = 'Now brighten the portrait'
const listing = /\/api\/workflows\?/

const test = base.extend<{
  draft: {
    panel: AgentPanel
    topbar: Topbar
    chip: Locator
    other: string
    copyId: string
    threadId: string
    socket: WebSocketRoute
  }
}>({
  draft: async ({ page, workflowSelection }, use) => {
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
        transcript.length > 0 &&
        (!workflowId || workflowId === turn.workflow_id)
      return route.fulfill(jsonRoute(agentThreadPage(hasChat ? [thread] : [])))
    })
    await page.route('**/api/agent/threads/*/messages', (route) => {
      const request = route.request()
      if (request.method() === 'GET')
        return route.fulfill(jsonRoute(transcript))
      if (transcript.length > 0)
        return route.fulfill({ ...jsonRoute(turn), status: 202 })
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
    await expect(panel.userMessageBubbles).toHaveText([PROMPT])

    await topbar.newWorkflowButton.click()
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26119#discussion_r5064839533
    await expect(topbar.tabs).toHaveCount(2)
    await expect(topbar.getActiveTab()).not.toHaveText(COPY)
    const other = await topbar.getActiveTab().innerText()
    await expect(panel.userMessageBubbles).toHaveCount(0)
    const row = (name: string) =>
      panel.root.getByRole('menuitem', { name, exact: true })
    await page.unroute(listing)
    await panel.composer.fill('@')
    await row(enMessages.agent.workflows).click()
    await expect.poll(workflowSelection.listingsServed).toBeGreaterThan(0)
    await expect(row(ORIGINAL).or(row(COPY).nth(1))).toBeVisible()
    await row(COPY).last().click()
    const chip = panel.root
      .getByTestId('workflow-reference-chip')
      .getByRole('button', { name: `Open ${COPY}`, exact: true })
    await expect(chip).toBeVisible()
    const copyId = workflowSelection.savedWorkflowId(COPY)
    assert(copyId, 'the copy was never listed')
    expect(copyId).not.toBe(originalId)

    await use({
      panel,
      topbar,
      chip,
      other,
      copyId,
      threadId: turn.thread_id,
      socket,
    })
  },
})

test(
  'refuses a stale chip after a late listing gives the original the copy name',
  { tag: ['@cloud', '@agent'] },
  async ({ page, workflowSelection, draft }) => {
    const { panel, topbar, chip, other } = draft
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26119
    // Keep the ID-bearing chip in the draft while another tab refreshes.
    await topbar.newWorkflowButton.click()
    await expect(topbar.getActiveTab()).not.toHaveText(other)
    workflowSelection.renameListedWorkflow(ORIGINAL, COPY)
    const before = workflowSelection.listingsServed()
    const requested = page.waitForRequest(listing)
    workflowSelection.pauseWorkflowLookups()
    await panel.composer.fill('@')
    await panel.root
      .getByRole('menuitem', { name: enMessages.agent.workflows, exact: true })
      .click()
    await requested
    await topbar.getWorkflowTab(other).click()
    await expect(topbar.getActiveTab()).toHaveText(other)
    workflowSelection.resumeWorkflowLookups()
    await expect.poll(workflowSelection.listingsServed).toBeGreaterThan(before)
    await expect(chip).toBeVisible()
    await expect(panel.userMessageBubbles).toHaveCount(0)
    await chip.click()
    await expect(
      page
        .getByTestId('toast')
        .getByText(enMessages.agent.targetNavigationUnavailable, {
          exact: true,
        }),
    ).toBeVisible()
    await expect(topbar.getActiveTab()).toHaveText(other)
    await expect(panel.userMessageBubbles).toHaveCount(0)
    await expect(chip).toBeVisible()
  },
)

test(
  'keeps the Save As copy chat when a turn activates the copy by its own id',
  { tag: ['@cloud', '@agent'] },
  async ({ draft }) => {
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26119#discussion_r5064839531
    const { panel, topbar, chip, other, copyId, socket } = draft
    const copyTab = topbar.getWorkflowTab(COPY)
    await chip.click()
    await expect(topbar.getActiveTab()).toHaveText(COPY)
    await topbar.getWorkflowTab(other).click()
    await expect(topbar.getActiveTab()).toHaveText(other)
    await copyTab.click()
    await expect(topbar.getActiveTab()).toHaveText(COPY)
    await expect(panel.userMessageBubbles).toHaveText([PROMPT])

    await topbar.getWorkflowTab(other).click()
    await expect(topbar.getActiveTab()).toHaveText(other)
    await expect(panel.userMessageBubbles).toHaveCount(0)
    // The agent names the copy by its own id as the tab it is working on.
    socket.send(
      JSON.stringify({
        type: 'agent_active_tab',
        data: { workflow_id: copyId },
      }),
    )
    await expect(topbar.getActiveTab()).toHaveText(COPY)

    await topbar.getWorkflowTab(other).click()
    await expect(topbar.getActiveTab()).toHaveText(other)
    await expect(panel.userMessageBubbles).toHaveCount(0)
    await copyTab.click()
    await expect(topbar.getActiveTab()).toHaveText(COPY)
    await expect(panel.userMessageBubbles).toHaveText([PROMPT])
    await panel.close()
    await panel.open()
    await expect(panel.userMessageBubbles).toHaveText([PROMPT])
  },
)

test(
  'reuses the open Save As copy when a turn activates it again after two incomplete listings omit it',
  { tag: ['@cloud', '@agent'] },
  async ({ page, draft }) => {
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26119#discussion_r5065152296
    const { panel, topbar, chip, other, copyId, socket } = draft
    const activateCopy = () =>
      socket.send(
        JSON.stringify({
          type: 'agent_active_tab',
          data: { workflow_id: copyId },
        }),
      )
    await chip.click()
    await expect(topbar.getActiveTab()).toHaveText(COPY)
    await topbar.getWorkflowTab(other).click()
    await expect(topbar.getActiveTab()).toHaveText(other)
    const copyTab = topbar.getWorkflowTab(COPY)
    const expectCopyChat = async () => {
      await topbar.getWorkflowTab(other).click()
      await expect(topbar.getActiveTab()).toHaveText(other)
      await expect(panel.userMessageBubbles).toHaveCount(0)
      await copyTab.click()
      await expect(topbar.getActiveTab()).toHaveText(COPY)
      await expect(panel.userMessageBubbles).toHaveText([PROMPT])
    }
    activateCopy()
    await expect(topbar.getActiveTab()).toHaveText(COPY)
    await expectCopyChat()

    // Each listing stops after a first page that does not hold the copy. Its
    // one synthetic entry shows in the menu once the app has published it.
    let incompleteListings = 0
    const marker = (n: number) => `Listing marker ${n}`
    await page.route(listing, async (route) => {
      const url = new URL(route.request().url())
      if (url.searchParams.has('name')) return route.fallback()
      if (url.searchParams.has('offset'))
        return route.fulfill({ status: 503, json: { error: 'unavailable' } })
      const n = ++incompleteListings
      await route.fulfill(
        jsonRoute({
          data: [{ id: `wf-listing-marker-${n}`, name: marker(n) }],
          pagination: { offset: 0, limit: 100, total: 3, has_more: true },
        }),
      )
    })
    await topbar.getWorkflowTab(other).click()
    await expect(topbar.getActiveTab()).toHaveText(other)
    const workflowsMenu = panel.root.getByRole('menuitem', {
      name: enMessages.agent.workflows,
      exact: true,
    })
    await expect(panel.userMessageBubbles).toHaveCount(0)
    const publishIncompleteListing = async (atLeast: number) => {
      // The tab switch restores that tab's composer draft, which can wipe a
      // freshly typed trigger, so retype until the mention menu is up.
      await expect(async () => {
        await panel.composer.fill('')
        await panel.composer.pressSequentially('@')
        await expect(workflowsMenu).toBeVisible({ timeout: 2000 })
      }).toPass({ timeout: 30_000 })
      await workflowsMenu.click()
      await expect
        .poll(() => incompleteListings)
        .toBeGreaterThanOrEqual(atLeast)
      await expect(async () => {
        await expect(
          panel.root.getByRole('menuitem', {
            name: marker(incompleteListings),
            exact: true,
          }),
        ).toBeVisible({ timeout: 1000 })
      }).toPass({ timeout: 30_000 })
      await panel.composer.press('Escape')
      await expect(workflowsMenu).toHaveCount(0)
    }
    await publishIncompleteListing(1)
    await publishIncompleteListing(2)

    activateCopy()
    await expect(topbar.getActiveTab()).toHaveText(COPY)
    await expect(topbar.tabs).toHaveCount(2)
    await expectCopyChat()
    await expect(topbar.tabs).toHaveCount(2)
    await panel.close()
    await panel.open()
    await expect(panel.userMessageBubbles).toHaveText([PROMPT])
  },
)

const SECOND = 'Second Portrait'
const RENAMED = 'Renamed Portrait'

type DraftArgs = Parameters<Parameters<typeof test>[2]>[0]

/**
 * Routes the first copy by chip and by activation, takes the chat to a second
 * Save As copy, then renames the first copy through the Workflows sidebar.
 */
async function renameFirstCopyAfterSecondSaveAs({
  page,
  workflowSelection,
  draft,
}: Pick<DraftArgs, 'page' | 'workflowSelection' | 'draft'>) {
  const { panel, topbar, chip, other, copyId, socket } = draft
  const activate = (workflowId: string) =>
    socket.send(
      JSON.stringify({
        type: 'agent_active_tab',
        data: { workflow_id: workflowId },
      }),
    )
  const showTab = async (name: string, bubbles: string[]) => {
    await topbar.getWorkflowTab(other).click()
    await expect(topbar.getActiveTab()).toHaveText(other)
    await expect(panel.userMessageBubbles).toHaveCount(0)
    await topbar.getWorkflowTab(name).click()
    await expect(topbar.getActiveTab()).toHaveText(name)
    await expect(panel.userMessageBubbles).toHaveText(bubbles)
  }
  await chip.click()
  await expect(topbar.getActiveTab()).toHaveText(COPY)
  activate(copyId)
  await expect(topbar.getActiveTab()).toHaveText(COPY)
  await showTab(COPY, [PROMPT])

  // A second Save As from the first copy takes the chat with it.
  const saving = topbar.saveWorkflowAs(SECOND)
  await expect
    .poll(() => workflowSelection.savedPaths)
    .toContain(`workflows/${SECOND}.json`)
  workflowSelection.finishSave(true)
  await saving
  await expect(topbar.getActiveTab()).toHaveText(SECOND)
  await expect(topbar.tabs).toHaveCount(3)
  await expect(panel.userMessageBubbles).toHaveText([PROMPT])
  const secondId = workflowSelection.savedWorkflowId(SECOND)
  assert(secondId, 'the second copy was never saved')
  expect(secondId).not.toBe(copyId)

  const sidebar = new WorkflowsSidebarTab(page)
  await sidebar.open()
  await sidebar.renameWorkflow(sidebar.getPersistedItem(COPY), RENAMED)
  await sidebar.close()
  await expect(topbar.getWorkflowTab(RENAMED)).toBeVisible()
  await expect(topbar.tabs).toHaveCount(3)
  return { activate, showTab, secondId }
}

test(
  'keeps a renamed first copy and a second Save As copy apart when a turn activates the first with listings absent',
  { tag: ['@cloud', '@agent'] },
  async ({ page, workflowSelection, draft }) => {
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26119#discussion_r5065152296
    test.setTimeout(60_000)
    const { panel, topbar, other, copyId, threadId } = draft
    const { activate, showTab, secondId } =
      await renameFirstCopyAfterSecondSaveAs({ page, workflowSelection, draft })

    // No listing or name lookup can find either copy from here on.
    const absent = (route: Route) =>
      route.fulfill({ status: 503, json: { error: 'unavailable' } })
    await page.route(listing, absent)
    await showTab(SECOND, [PROMPT])
    await topbar.getWorkflowTab(other).click()
    await expect(topbar.getActiveTab()).toHaveText(other)
    activate(copyId)
    await expect(topbar.getActiveTab()).toHaveText(RENAMED)
    await expect(topbar.tabs).toHaveCount(3)
    await showTab(SECOND, [PROMPT])
    await showTab(RENAMED, [])
    await expect(topbar.tabs).toHaveCount(3)

    const survivesReopen = async (name: string, bubbles: string[]) => {
      await showTab(name, bubbles)
      await panel.close()
      await panel.open()
      await expect(panel.userMessageBubbles).toHaveText(bubbles)
    }
    await survivesReopen(RENAMED, [])
    await survivesReopen(SECOND, [PROMPT])
    // Sending needs the copy's own id from a listing, so restore them.
    await page.unroute(listing, absent)
    const posted = page.waitForRequest(
      (request) =>
        request.method() === 'POST' &&
        new URL(request.url()).pathname ===
          `/api/agent/threads/${threadId}/messages`,
    )
    await panel.sendMessage(FOLLOW_UP)
    const body = zAgentPostMessageRequest.parse((await posted).postDataJSON())
    expect(body.workflow_id).toBe(secondId)
    await expect(topbar.tabs).toHaveCount(3)
  },
)

test(
  'keeps both copy routes when other listed workflows share their labels',
  { tag: ['@cloud', '@agent'] },
  async ({ page, workflowSelection, draft }) => {
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26119#discussion_r5065152296
    test.setTimeout(60_000)
    const { panel, topbar, other, copyId } = draft
    const { activate, showTab } = await renameFirstCopyAfterSecondSaveAs({
      page,
      workflowSelection,
      draft,
    })
    workflowSelection.addListedWorkflow({
      id: 'wf-decoy-renamed',
      name: RENAMED,
    })
    workflowSelection.addListedWorkflow({ id: 'wf-decoy-second', name: SECOND })

    // Publish a listing that names each copy label twice.
    await topbar.getWorkflowTab(other).click()
    await expect(topbar.getActiveTab()).toHaveText(other)
    const workflowsMenu = panel.root.getByRole('menuitem', {
      name: enMessages.agent.workflows,
      exact: true,
    })
    const before = workflowSelection.listingsServed()
    await expect(async () => {
      await panel.composer.fill('')
      await panel.composer.pressSequentially('@')
      await expect(workflowsMenu).toBeVisible({ timeout: 2000 })
    }).toPass({ timeout: 30_000 })
    await workflowsMenu.click()
    await expect.poll(workflowSelection.listingsServed).toBeGreaterThan(before)
    const listed = (name: string) =>
      panel.root.getByRole('menuitem', { name, exact: true }).nth(1)
    await expect(listed(RENAMED)).toBeVisible()
    await expect(listed(SECOND)).toBeVisible()
    await panel.composer.press('Escape')
    await expect(workflowsMenu).toHaveCount(0)

    // A workflow that only shares a label opens its own tab.
    const expectOwnTab = async (count: number) => {
      await expect(topbar.tabs).toHaveCount(count)
      await expect(topbar.getActiveTab()).not.toHaveText(RENAMED)
      await expect(topbar.getActiveTab()).not.toHaveText(SECOND)
    }
    activate('wf-decoy-renamed')
    await expectOwnTab(4)
    activate('wf-decoy-second')
    await expectOwnTab(5)

    await topbar.getWorkflowTab(other).click()
    await expect(topbar.getActiveTab()).toHaveText(other)
    activate(copyId)
    await expect(topbar.getActiveTab()).toHaveText(RENAMED)
    await expect(topbar.tabs).toHaveCount(5)
    await showTab(SECOND, [PROMPT])
    await showTab(RENAMED, [])
    await panel.close()
    await panel.open()
    await expect(panel.userMessageBubbles).toHaveCount(0)
    await showTab(SECOND, [PROMPT])
  },
)

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102#discussion_r5064006564
const openers: {
  via: string
  open: (tab: Locator, chip: Locator, panel: AgentPanel) => Promise<void>
}[] = [
  { via: 'tab', open: (tab) => tab.click() },
  { via: 'chip', open: (_tab, chip) => chip.click() },
  {
    via: 'history',
    open: async (_tab, _chip, panel) => {
      await panel.root
        .getByRole('button', { name: enMessages.agent.showChatHistory })
        .click()
      await panel.root
        .getByRole('region', { name: enMessages.agent.historyRecent })
        .getByRole('button', { name: PROMPT, exact: true })
        .click()
    },
  },
]

for (const { via, open } of openers) {
  test(
    `keeps the Save As copy chat after opening the copy by its ${via}`,
    { tag: ['@cloud', '@agent'] },
    async ({ page, draft }) => {
      const { panel, topbar, chip, other, copyId, threadId } = draft
      const copyTab = topbar.getWorkflowTab(COPY)
      await open(copyTab, chip, panel)
      await expect(topbar.getActiveTab()).toHaveText(COPY)

      await topbar.getWorkflowTab(other).click()
      await expect(topbar.getActiveTab()).toHaveText(other)
      await expect(panel.userMessageBubbles).toHaveCount(0)
      await copyTab.click()
      await expect(topbar.getActiveTab()).toHaveText(COPY)
      await expect(panel.userMessageBubbles).toHaveText([PROMPT])

      await panel.close()
      await panel.open()
      await expect(panel.userMessageBubbles).toHaveText([PROMPT])
      const posted = page.waitForRequest(
        (request) =>
          request.method() === 'POST' &&
          new URL(request.url()).pathname ===
            `/api/agent/threads/${threadId}/messages`,
      )
      await panel.sendMessage(FOLLOW_UP)
      const body = zAgentPostMessageRequest.parse((await posted).postDataJSON())
      expect(body.content).toBe(FOLLOW_UP)
      expect(body.workflow_id).toBe(copyId)
    },
  )
}

const REPLACEMENT_GRAPH_ID = '2b7e4c1a-9f3d-4e8b-a6c5-0d1f2e3a4b5c'
const MOVED = 'Portrait Study Moved'

test(
  'refuses the old copy id once another document replaces the copy and the chat rebinds',
  { tag: ['@cloud', '@agent'] },
  async ({ page, workflowSelection, draft }) => {
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26119#discussion_r5066093775
    test.setTimeout(60_000)
    const { panel, topbar, chip, other, copyId, socket } = draft
    const copyTab = topbar.getWorkflowTab(COPY)
    const showCopyChat = async () => {
      await topbar.getWorkflowTab(other).click()
      await expect(topbar.getActiveTab()).toHaveText(other)
      await expect(panel.userMessageBubbles).toHaveCount(0)
      await copyTab.click()
      await expect(topbar.getActiveTab()).toHaveText(COPY)
      await expect(panel.userMessageBubbles).toHaveText([PROMPT])
    }
    // The chip records the copy's id on the record that carries its chat.
    await chip.click()
    await expect(topbar.getActiveTab()).toHaveText(COPY)
    await showCopyChat()

    // Another document takes over the copy's tab at the same path.
    await page.evaluate(async (id) => {
      const workflow = (window.app!.extensionManager as WorkspaceStore).workflow
        .activeWorkflow
      await window.app!.loadGraphData(
        {
          id,
          revision: 0,
          last_node_id: 0,
          last_link_id: 0,
          nodes: [],
          links: [],
          groups: [],
          config: {},
          extra: {},
          version: 0.4,
        },
        true,
        true,
        workflow,
      )
    }, REPLACEMENT_GRAPH_ID)
    await expect(topbar.getActiveTab()).toHaveText(COPY)
    await expect(topbar.tabs).toHaveCount(2)

    // Restoring the chat from another tab rebinds it to that tab.
    await topbar.getWorkflowTab(other).click()
    await expect(topbar.getActiveTab()).toHaveText(other)
    await expect(panel.userMessageBubbles).toHaveCount(0)
    await panel.root
      .getByRole('button', { name: enMessages.agent.showChatHistory })
      .click()
    await panel.root
      .getByRole('region', { name: enMessages.agent.historyRecent })
      .getByRole('button', { name: PROMPT, exact: true })
      .click()
    await expect(topbar.getActiveTab()).toHaveText(COPY)
    await expect(panel.userMessageBubbles).toHaveText([PROMPT])

    // The listing now names the copy's id differently, so only the stale
    // route could still lead that id to the replacement document.
    workflowSelection.renameListedWorkflow(COPY, MOVED)
    await topbar.getWorkflowTab(other).click()
    await expect(topbar.getActiveTab()).toHaveText(other)
    const workflowsMenu = panel.root.getByRole('menuitem', {
      name: enMessages.agent.workflows,
      exact: true,
    })
    const before = workflowSelection.listingsServed()
    await expect(async () => {
      await panel.composer.fill('')
      await panel.composer.pressSequentially('@')
      await expect(workflowsMenu).toBeVisible({ timeout: 2000 })
    }).toPass({ timeout: 30_000 })
    await workflowsMenu.click()
    await expect.poll(workflowSelection.listingsServed).toBeGreaterThan(before)
    await panel.root.getByRole('menuitem', { name: MOVED, exact: true }).click()
    const movedChip = panel.root
      .getByTestId('workflow-reference-chip')
      .getByRole('button', { name: `Open ${MOVED}`, exact: true })
    await expect(movedChip).toBeVisible()

    await movedChip.click()
    await expect(
      page
        .getByTestId('toast')
        .getByText(enMessages.agent.targetNavigationUnavailable, {
          exact: true,
        }),
    ).toBeVisible()
    await expect(topbar.getActiveTab()).toHaveText(other)
    await expect(topbar.tabs).toHaveCount(2)
    await expect(panel.userMessageBubbles).toHaveCount(0)

    // A turn naming the old copy id opens its own tab instead.
    socket.send(
      JSON.stringify({
        type: 'agent_active_tab',
        data: { workflow_id: copyId },
      }),
    )
    await expect(topbar.tabs).toHaveCount(3)
    await expect(topbar.getActiveTab()).not.toHaveText(COPY)
    await expect(topbar.getActiveTab()).not.toHaveText(other)

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26119#discussion_r5066422860
    // The turn creates a temporary graph. The moved chip must reopen that
    // same document, even though its listing name differs from the tab.
    const exportedId = async (name: string) => {
      const download = page.waitForEvent('download')
      await topbar.exportWorkflow(name)
      const path = test.info().outputPath(`${name}.json`)
      await (await download).saveAs(path)
      const graph = zComfyWorkflow.parse(
        JSON.parse(await readFile(path, 'utf8')),
      )
      return graph.id
    }
    const turnGraphId = await exportedId('turn')
    expect(turnGraphId).toBeTruthy()
    expect(turnGraphId).not.toBe(REPLACEMENT_GRAPH_ID)
    await topbar.getWorkflowTab(other).click()
    await expect(topbar.getActiveTab()).toHaveText(other)
    await movedChip.click()
    await expect(topbar.getActiveTab()).not.toHaveText(other)
    await expect(topbar.tabs).toHaveCount(3)
    expect(await exportedId('chip')).toBe(turnGraphId)

    await showCopyChat()
    await panel.close()
    await panel.open()
    await expect(panel.userMessageBubbles).toHaveText([PROMPT])
  },
)

const COPY_LINEAGE = 9
const SECOND_COPY = 'Portrait Study Final'

test.describe('with tab restore', () => {
  test.use({ workflowSelectionSettings: { 'Comfy.Workflow.Persist': true } })
  test.describe.configure({ timeout: 90_000 })

  test(
    'keeps the confirmed lineage of a copy reached by its own id across a second Save As and reload',
    { tag: ['@cloud', '@agent'] },
    async ({ page, workflowSelection, draft }) => {
      // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26119#pullrequestreview-6522274630
      const { panel, topbar, chip, other, copyId, socket } = draft
      const copyPath = `workflows/${COPY}.json`
      const copyTab = topbar.getWorkflowTab(COPY)
      const knownLineages: Array<number | null> = []
      const answerSubscribes = (connection: WebSocketRoute) =>
        connection.onMessage((raw) => {
          const frame = JSON.parse(String(raw)) as {
            type?: string
            data?: { workflow_id?: string; known_lineage_seq?: number }
          }
          if (
            frame.type !== 'doc_subscribe' ||
            frame.data?.workflow_id !== copyId
          )
            return
          knownLineages.push(frame.data.known_lineage_seq ?? null)
          connection.send(
            JSON.stringify({
              type: 'doc_subscribed',
              data: {
                v: DOC_PROTOCOL_VERSION,
                workflow_id: copyId,
                ok: true,
                seq: 1,
                lineage_seq: COPY_LINEAGE,
              },
            }),
          )
        })
      answerSubscribes(socket)
      const copyDraftLineage = () =>
        page.evaluate((path) => {
          const draftStore = document
            .getElementById('vue-app')
            ?.__vue_app__?.config.globalProperties.$pinia._s.get(
              'workflowDraftV2',
            )
          if (!draftStore)
            throw new Error('workflow draft store is not mounted')
          return draftStore.getDraft(path)?.lineage ?? null
        }, copyPath)
      const showCopyChat = async () => {
        await topbar.getWorkflowTab(other).click()
        await expect(topbar.getActiveTab()).toHaveText(other)
        await copyTab.click()
        await expect(topbar.getActiveTab()).toHaveText(COPY)
        await expect(panel.userMessageBubbles).toContainText([PROMPT])
      }

      // The chip routes the copy's id to it; the chat stays on the
      // original's Save As record.
      await chip.click()
      await expect(topbar.getActiveTab()).toHaveText(COPY)
      await showCopyChat()

      // A chat started on another tab names the copy as its workflow, and
      // the turn then shows the copy. Its id still reaches the copy only
      // through the chip's route.
      const followUpMessageId = '5a0f3c2e-8d41-4b7a-9e6c-2f1d0b9a8c7e'
      let followUpThreadId: string | undefined
      await page.route('**/api/agent/threads/*/messages', (route) => {
        if (route.request().method() !== 'POST') return route.fallback()
        followUpThreadId = new URL(route.request().url()).pathname.split('/')[4]
        return route.fulfill({
          ...jsonRoute({
            thread_id: followUpThreadId,
            message_id: followUpMessageId,
            workflow_id: copyId,
          } satisfies AgentTurnAccepted),
          status: 202,
        })
      })
      await topbar.getWorkflowTab(other).click()
      await expect(topbar.getActiveTab()).toHaveText(other)
      await expect(panel.userMessageBubbles).toHaveCount(0)
      await panel.sendMessage(FOLLOW_UP)
      await expect.poll(() => followUpThreadId).toBeDefined()
      socket.send(
        JSON.stringify({
          type: 'agent_active_tab',
          data: { workflow_id: copyId },
        }),
      )
      await expect(topbar.getActiveTab()).toHaveText(COPY)
      await expect.poll(() => knownLineages.length).toBeGreaterThan(0)
      socket.send(
        JSON.stringify({
          type: 'agent_message_done',
          data: { message_id: followUpMessageId, thread_id: followUpThreadId },
        }),
      )
      await expect(panel.stopButton).toHaveCount(0)

      // Editing the copy writes its draft, which carries the lineage.
      await page.evaluate(async () => {
        const app = window.app!
        app.rootGraph.add(window.LiteGraph!.createNode('Note'))
        const workflow = (app.extensionManager as WorkspaceStore).workflow
          .activeWorkflow
        if (!workflow) throw new Error('Copy is not active')
        workflow.changeTracker.checkState()
      })
      await expect
        .poll(copyDraftLineage)
        .toEqual({ workflowId: copyId, lineageSeq: COPY_LINEAGE })
      await expect(topbar.tabs).toHaveCount(2)
      await showCopyChat()

      // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26119#pullrequestreview-6522274630
      // A second Save As takes the chat. After a reload, the first copy
      // still holds the lineage it confirmed while it was only routed.
      const saving = topbar.saveWorkflowAs(SECOND_COPY)
      await expect
        .poll(() => workflowSelection.savedPaths)
        .toContain(`workflows/${SECOND_COPY}.json`)
      workflowSelection.finishSave(true)
      await saving
      await expect(topbar.getActiveTab()).toHaveText(SECOND_COPY)

      await page.routeWebSocket(AGENT_SOCKET_URL, answerSubscribes)
      const beforeReload = knownLineages.length
      await panel.reload()
      await expect(topbar.getActiveTab()).toHaveText(SECOND_COPY)
      await expect(panel.userMessageBubbles).toContainText([PROMPT])
      await copyTab.click()
      await expect(topbar.getActiveTab()).toHaveText(COPY)
      expect(await copyDraftLineage()).toEqual({
        workflowId: copyId,
        lineageSeq: COPY_LINEAGE,
      })
      // A turn on the reopened copy recovers from the stored lineage.
      await panel.sendMessage(FOLLOW_UP)
      await expect
        .poll(() => knownLineages.slice(beforeReload))
        .toEqual([COPY_LINEAGE])
    },
  )
})
