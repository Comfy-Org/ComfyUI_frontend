import type {
  AgentRunMode,
  GetModelFoldersResponse,
  WorkflowListResponse,
  WorkflowResponse
} from '@comfyorg/ingest-types'
import { zAgentPostMessageRequest } from '@comfyorg/ingest-types/zod'
import { expect } from '@playwright/test'
import type { Locator, WebSocketRoute } from '@playwright/test'

import type { AgentTurnAccepted } from '@/workbench/extensions/agent/schemas/agentApiSchema'

import { AGENT_SOCKET_URL } from '@e2e/fixtures/agentSocket'
import { workflowSelectionTest } from '@e2e/fixtures/agentWorkflowSelectionFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

const ORIGINAL = 'Landscape Study'
const TARGET = 'Portrait Study'
const REPLY = 'This is the Portrait Study workflow.'
const THREAD_ID = 'cfed3583-4ff7-4233-9674-0e4547ea9343'
const MESSAGE_ID = 'e7e55393-1235-4c3c-807e-11bb94250404'
const SAVED_AT = '2026-01-01T00:00:00Z'

function listedWorkflow(id: string, name: string): WorkflowResponse {
  return {
    id,
    name,
    created_at: SAVED_AT,
    created_by: 'e2e-user',
    updated_at: SAVED_AT,
    latest_version: 1
  }
}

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

export const sendDuringPagingTest = workflowSelectionTest.extend<{
  pagedSend: PagedSend
}>({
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
    const modelFolders: GetModelFoldersResponse = []
    await page.route('**/api/experiment/models', (route) =>
      route.fulfill(jsonRoute(modelFolders))
    )
    const runMode: AgentRunMode = { mode: 'ask_approval', credit_limit: null }
    await page.route('**/api/agent/run-mode', (route) =>
      route.fulfill(jsonRoute(runMode))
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
      const accepted: AgentTurnAccepted = {
        thread_id: THREAD_ID,
        message_id: MESSAGE_ID,
        workflow_id: workflow_id ?? originalId
      }
      return route.fulfill({ ...jsonRoute(accepted), status: 202 })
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
        await releaseRestart.promise
      } else {
        firstPageServed = true
      }
      const listed: WorkflowListResponse = {
        data: [
          listedWorkflow(originalId, ORIGINAL),
          ...(isNextPage ? [listedWorkflow(targetId, TARGET)] : [])
        ],
        pagination: {
          offset: 0,
          limit: 100,
          total: 2,
          has_more: !isNextPage
        }
      }
      return route.fulfill(jsonRoute(listed))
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
