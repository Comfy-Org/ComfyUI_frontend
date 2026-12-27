import assert from 'node:assert/strict'

import type { AgentMessage, AgentRunMode } from '@comfyorg/ingest-types'
import { zAgentPostMessageRequest } from '@comfyorg/ingest-types/zod'
import { AGENT_SOCKET_URL } from '@e2e/fixtures/agentSocket'
import { workflowSelectionTest as base } from '@e2e/fixtures/agentWorkflowSelectionFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  agentThreadPage,
  agentThreadSummary,
  agentUserTranscript,
} from '@e2e/fixtures/data/agent/agentThreadList'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { expect } from '@playwright/test'
import type { Locator, WebSocketRoute } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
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

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102#discussion_r5064006564
const openers = [
  { via: 'tab', pick: (tab: Locator, _chip: Locator) => tab },
  { via: 'chip', pick: (_tab: Locator, chip: Locator) => chip },
]

for (const { via, pick } of openers) {
  test(
    `keeps the Save As copy chat after opening the copy by its ${via}`,
    { tag: ['@cloud', '@agent'] },
    async ({ page, draft }) => {
      const { panel, topbar, chip, other, copyId, threadId } = draft
      const copyTab = topbar.getWorkflowTab(COPY)
      await pick(copyTab, chip).click()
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
