import { expect } from '@playwright/test'
import type { Locator, WebSocketRoute } from '@playwright/test'

import { zAgentPostMessageRequest } from '@comfyorg/ingest-types/zod'

import { AGENT_SOCKET_URL } from '@e2e/fixtures/agentSocket'
import { workflowSelectionTest } from '@e2e/fixtures/agentWorkflowSelectionFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

const ORIGINAL = 'Landscape Study'
const TARGET = 'Portrait Study'
const PROMPT = 'Describe this workflow'
const REPLY = 'This is the Portrait Study workflow.'
const THREAD_ID = 'cfed3583-4ff7-4233-9674-0e4547ea9343'
const MESSAGE_ID = 'e7e55393-1235-4c3c-807e-11bb94250404'

function holdResponse() {
  let release!: () => void
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

interface PagedSend {
  panel: AgentPanel
  targetTab: Locator
  targetId: string
  postedWorkflowIds: (string | undefined)[]
  nextPage: ReturnType<typeof holdResponse>
  releaseRestart: ReturnType<typeof holdResponse>
  openWhilePaging: () => Promise<void>
  expectReplyOnlyOnTarget: () => Promise<void>
}

const test = workflowSelectionTest.extend<{ pagedSend: PagedSend }>({
  pagedSend: async ({ page, workflowSelection }, use) => {
    const panel = new AgentPanel(page)
    const topbar = new Topbar(page)
    await workflowSelection.suppressActivationNudge()
    await panel.open()
    await panel.close()

    for (const name of [ORIGINAL, TARGET]) {
      const saving = topbar.saveWorkflowAs(name)
      await expect
        .poll(() => workflowSelection.savedPaths)
        .toContain(`workflows/${name}.json`)
      workflowSelection.finishSave(true)
      await saving
      if (name === ORIGINAL) await topbar.newWorkflowButton.click()
    }

    const originalId = workflowSelection.savedWorkflowId(ORIGINAL)!
    const targetId = workflowSelection.savedWorkflowId(TARGET)!
    const originalTab = topbar.getWorkflowTab(ORIGINAL)
    const targetTab = topbar.getWorkflowTab(TARGET)
    await expect(originalTab).toBeVisible()
    await expect(targetTab.and(topbar.getActiveTab())).toBeVisible()

    let socket: WebSocketRoute | undefined
    await page.routeWebSocket(AGENT_SOCKET_URL, (connection) => {
      socket = connection
    })
    await page.route('**/api/experiment/models', (route) =>
      route.fulfill(jsonRoute([]))
    )
    await page.route('**/api/agent/run-mode', (route) =>
      route.fulfill(jsonRoute({ mode: 'ask_approval', credit_limit: null }))
    )
    let reply = ''
    const postedWorkflowIds: (string | undefined)[] = []
    await page.route('**/api/agent/threads/*/messages', (route) => {
      const request = route.request()
      if (request.method() !== 'POST') return route.fallback()
      const { workflow_id } = zAgentPostMessageRequest.parse(
        request.postDataJSON()
      )
      postedWorkflowIds.push(workflow_id)
      reply =
        workflow_id === targetId ? REPLY : 'I could not find Portrait Study.'
      return route.fulfill({
        ...jsonRoute({
          thread_id: THREAD_ID,
          message_id: MESSAGE_ID,
          workflow_id: workflow_id ?? originalId
        }),
        status: 202
      })
    })

    const nextPage = holdResponse()
    const releaseRestart = holdResponse()
    let firstPageServed = false
    await page.route('**/api/workflows?*', async (route) => {
      const isNextPage = new URL(route.request().url()).searchParams.has(
        'offset'
      )
      if (isNextPage) {
        await nextPage.promise
      } else if (firstPageServed) {
        // A restarted walk cannot catch up before the composer sends.
        await releaseRestart.promise
      } else {
        firstPageServed = true
      }
      return route.fulfill(
        jsonRoute({
          data: [
            { id: originalId, name: ORIGINAL },
            ...(isNextPage ? [{ id: targetId, name: TARGET }] : [])
          ],
          pagination: {
            offset: 0,
            limit: 100,
            total: 2,
            has_more: !isNextPage
          }
        })
      )
    })

    const openWhilePaging = async () => {
      const pageRequested = page.waitForRequest((request) => {
        const url = new URL(request.url())
        return (
          url.pathname === '/api/workflows' && url.searchParams.has('offset')
        )
      })
      await panel.open()
      await pageRequested
    }

    const expectReplyOnlyOnTarget = async () => {
      // The client persists the thread id only once the turn can take frames.
      await page.waitForFunction(
        (threadId) =>
          Object.entries(localStorage).some(
            ([key, value]) =>
              key.startsWith('Comfy.Agent.ThreadId:') && value === threadId
          ),
        THREAD_ID
      )
      if (!socket) throw new Error('Agent WebSocket was not connected')
      const ids = { message_id: MESSAGE_ID, thread_id: THREAD_ID }
      socket.send(
        JSON.stringify({
          type: 'agent_message_delta',
          data: { ...ids, delta: reply }
        })
      )
      socket.send(JSON.stringify({ type: 'agent_message_done', data: ids }))
      await panel.expectTurnSettled()

      const answer = panel.root.getByText(REPLY, { exact: true })
      await expect(targetTab.and(topbar.getActiveTab())).toBeVisible()
      await expect(answer).toBeVisible()
      expect(postedWorkflowIds).toEqual([targetId])
      await originalTab.click()
      await expect(originalTab.and(topbar.getActiveTab())).toBeVisible()
      await expect(answer).toHaveCount(0)
      await expect(panel.userMessageBubbles).toHaveCount(0)
    }

    await use({
      panel,
      targetTab,
      targetId,
      postedWorkflowIds,
      nextPage,
      releaseRestart,
      openWhilePaging,
      expectReplyOnlyOnTarget
    })
    nextPage.release()
    releaseRestart.release()
  }
})

// PM-2743: https://github.com/Comfy-Org/ComfyUI_frontend/pull/24868
test(
  'keeps the reply on the saved tab when workflow paging finishes before the deadline',
  { tag: ['@cloud', '@agent'] },
  async ({ pagedSend }) => {
    const { panel, nextPage } = pagedSend
    await pagedSend.openWhilePaging()
    await panel.sendMessage(PROMPT)
    await expect(panel.userMessageBubbles).toHaveText([PROMPT])
    nextPage.release()
    await pagedSend.expectReplyOnlyOnTarget()
  }
)

test(
  'keeps the reply on the saved tab when workflow paging finishes after the deadline',
  { tag: ['@cloud', '@agent'] },
  async ({ page, pagedSend }) => {
    const { panel, targetTab, postedWorkflowIds, nextPage, releaseRestart } =
      pagedSend
    await pagedSend.openWhilePaging()
    await page.clock.install()
    await panel.sendMessage(PROMPT)
    await expect(panel.userMessageBubbles).toHaveText([PROMPT])
    await page.clock.runFor(3_001)
    await expect
      .poll(
        async () =>
          postedWorkflowIds.length > 0 ||
          (await panel.retryPendingButton.isVisible())
      )
      .toBe(true)
    expect(postedWorkflowIds).toHaveLength(0)
    await expect(panel.retryPendingButton).toBeEnabled()
    await expect(panel.pendingSendError).toContainText(
      "ComfyUI couldn't identify this saved workflow"
    )
    await expect(targetTab.and(new Topbar(page).getActiveTab())).toBeVisible()
    nextPage.release()
    releaseRestart.release()
    await panel.retryPendingButton.click()
    await pagedSend.expectReplyOnlyOnTarget()
  }
)
