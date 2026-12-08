import { expect } from '@playwright/test'
import type { Locator, Page, Route, WebSocketRoute } from '@playwright/test'

import type { ExecutionErrorWsMessage } from '@comfyorg/api-client/executionTypes'
import { zAgentPostMessageRequest } from '@comfyorg/ingest-types/zod'
import enMessages from '@/locales/en/main.json' with { type: 'json' }
import type {
  AgentTurnAccepted,
  AgentWsEvent
} from '@/workbench/extensions/agent/schemas/agentApiSchema'

import { agentTest, bootAgentApp } from '@e2e/fixtures/agentPanelFixture'
import { AGENT_SOCKET_URL } from '@e2e/fixtures/agentSocket'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import { agentComposerRunMode } from '@e2e/fixtures/data/agent/agentComposerPerformance'
import { agentThreadSummary } from '@e2e/fixtures/data/agent/agentThreadList'
import {
  GROUPED_HISTORY_NODE_DEFS,
  GROUPED_HISTORY_THREADS,
  GROUPED_HISTORY_WORKFLOWS,
  createGroupedChatHistoryData
} from '@e2e/fixtures/data/agent/chatHistoryGrouped'
import { AgentWorkflowChatsMock } from '@e2e/fixtures/helpers/agentWorkflowChats'
import { TestIds } from '@e2e/fixtures/selectors'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import type { WorkspaceStore } from '@e2e/types/globals'

class GroupedChatHistoryHarness {
  readonly panel: AgentPanel
  readonly topbar: Topbar
  private readonly baseNowMs = Date.now()
  private readonly data = createGroupedChatHistoryData(this.baseNowMs)
  private readonly chats = new AgentWorkflowChatsMock(this.data)
  private agentSocket?: WebSocketRoute
  private comfySocket?: WebSocketRoute
  private acceptedCount = 0
  private unsavedCount = 0
  private lastAcceptedThreadId?: string
  private readonly lastAssistantMessageId = new Map<string, string>()

  constructor(private readonly page: Page) {
    this.panel = new AgentPanel(page)
    this.topbar = new Topbar(page)
  }

  async install(): Promise<void> {
    await this.page.routeWebSocket(AGENT_SOCKET_URL, (ws) => {
      this.agentSocket = ws
    })
    await this.page.routeWebSocket(/\/ws(?:\?|$)/, (ws) => {
      this.comfySocket = ws
      ws.send(
        JSON.stringify({
          type: 'status',
          data: { status: { exec_info: { queue_remaining: 0 } } }
        })
      )
    })
  }

  async routeBeforeNavigate(page: Page): Promise<void> {
    await this.chats.route(page)
    await page.route('**/api/agent/threads/*/messages', (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      return this.acceptMessage(route)
    })
    await page.route(/\/api\/agent\/threads\/[^/]+$/, (route) => {
      if (route.request().method() !== 'DELETE') return route.fallback()
      const threadId = new URL(route.request().url()).pathname.split('/')[4]
      const index = this.data.threads.findIndex(({ id }) => id === threadId)
      if (index !== -1) this.data.threads.splice(index, 1)
      delete this.data.transcripts[threadId]
      return route.fulfill({ status: 204 })
    })
    await page.route('**/api/agent/run-mode', (route) =>
      route.fulfill(jsonRoute(agentComposerRunMode))
    )
    await page.route('**/api/experiment/models', (route) =>
      route.fulfill(jsonRoute([]))
    )
    await page.route('**/api/internal/cloud_analytics', (route) =>
      route.fulfill({ status: 204 })
    )
  }

  private async acceptMessage(route: Route): Promise<void> {
    const body = zAgentPostMessageRequest.parse(route.request().postDataJSON())
    const routeThreadId = new URL(route.request().url()).pathname.split('/')[4]
    this.acceptedCount++
    const isNewThread = routeThreadId === 'new'
    const threadId = isNewThread
      ? `c1000000-0000-4000-8000-${String(this.acceptedCount).padStart(12, '0')}`
      : routeThreadId
    const workflowId =
      body.workflow_id ??
      (isNewThread
        ? `d1000000-0000-4000-8000-${String(this.acceptedCount).padStart(12, '0')}`
        : undefined)
    const messageId = `${threadId}-msg-${this.acceptedCount}`
    const turnId = `turn-${this.acceptedCount}`
    const existing = this.data.transcripts[threadId] ?? []
    this.data.transcripts[threadId] = [
      ...existing,
      {
        id: `user-${messageId}`,
        thread_id: threadId,
        turn_id: turnId,
        role: 'user',
        status: 'complete',
        seq: existing.length + 1,
        workflow_id: workflowId,
        content: { text: body.content }
      },
      {
        id: messageId,
        thread_id: threadId,
        turn_id: turnId,
        role: 'assistant',
        status: 'streaming',
        seq: existing.length + 2,
        workflow_id: workflowId,
        content: { text: '' }
      }
    ]
    if (isNewThread) {
      const createdAt = new Date(
        this.baseNowMs - 10_000 + this.acceptedCount * 1_000
      ).toISOString()
      this.data.threads.unshift(
        agentThreadSummary(threadId, body.content, {
          preview: body.content,
          workflow_id: workflowId ?? '',
          created_at: createdAt,
          updated_at: createdAt,
          last_message_at: createdAt
        })
      )
    }
    this.lastAcceptedThreadId = threadId
    this.lastAssistantMessageId.set(threadId, messageId)
    const accepted: AgentTurnAccepted = {
      message_id: messageId,
      thread_id: threadId,
      workflow_id: workflowId
    }
    await route.fulfill({ ...jsonRoute(accepted), status: 202 })
  }

  async openUnsavedWorkflow(name?: string): Promise<string> {
    this.unsavedCount++
    const graphId = `e1000000-0000-4000-8000-${String(this.unsavedCount).padStart(12, '0')}`
    await this.page.waitForFunction(() => {
      const workspace = window.app?.extensionManager as
        | WorkspaceStore
        | undefined
      return (
        workspace?.workflow.tabsRestored === true &&
        workspace.workflow.activeWorkflow != null
      )
    })
    const tabName = await this.page.evaluate(
      async ({ id, workflowName }) => {
        const app = window.app!
        const workspace = app.extensionManager as WorkspaceStore
        const active = workspace.workflow.activeWorkflow
        const target =
          workflowName ??
          (active?.path === 'workflows/Unsaved Workflow.json' &&
          active.isTemporary &&
          !active.isModified
            ? active
            : null)
        await app.loadGraphData(
          {
            id,
            last_node_id: 0,
            last_link_id: 0,
            nodes: [],
            links: [],
            groups: [],
            config: {},
            extra: {},
            version: 0.4
          },
          true,
          true,
          target
        )
        const node = window.LiteGraph?.createNode('Note')
        if (!node) {
          throw new Error('Expected Note node')
        }
        app.graph.add(node)
        const loaded = workspace.workflow.activeWorkflow
        loaded?.changeTracker.captureCanvasState()
        if (!loaded) {
          throw new Error('Expected active temporary workflow')
        }
        return loaded.filename
      },
      { id: graphId, workflowName: name ?? null }
    )
    await expect(
      this.topbar.getWorkflowTab(tabName).and(this.topbar.getActiveTab())
    ).toBeVisible()
    await expect
      .poll(() =>
        this.page.evaluate(() => {
          const active = (window.app!.extensionManager as WorkspaceStore)
            .workflow.activeWorkflow
          return Boolean(active?.isTemporary && active.isModified)
        })
      )
      .toBe(true)
    return tabName
  }

  duplicateWorkflowName(name: string, index: number): string {
    return enMessages.agent.historyDuplicateWorkflowName
      .replace('{name}', name)
      .replace('{index}', String(index))
  }

  async expectCollapsedWorkflowGroupContainsOnly(
    groupName: string,
    expectedTitles: string | readonly string[],
    absentTitles: readonly string[]
  ): Promise<void> {
    const expected =
      typeof expectedTitles === 'string' ? [expectedTitles] : expectedTitles
    const header = this.workflowHeader(groupName)
    await expect(header).toBeVisible()
    await expect(header).toHaveAttribute('aria-expanded', 'false')

    await header.click()
    await expect(header).toHaveAttribute('aria-expanded', 'true')
    await expect(header).toHaveAttribute('aria-controls', /.+/)
    const controlsId = await header.getAttribute('aria-controls')
    const groupContent = this.panel.historyWorkflowsRegion.locator(
      `[id="${controlsId}"]`
    )
    for (const expectedTitle of expected) {
      await expect(
        groupContent.getByRole('button', { name: expectedTitle, exact: true })
      ).toBeVisible()
    }
    for (const absentTitle of absentTitles) {
      await expect(
        groupContent.getByRole('button', { name: absentTitle, exact: true })
      ).toHaveCount(0)
    }

    await header.click()
    await expect(header).toHaveAttribute('aria-expanded', 'false')
  }

  async expectFlatWorkflowRow(
    title: string,
    workflowName: string,
    excludedSubtitles: readonly string[] = []
  ): Promise<void> {
    await expect(this.workflowHeader(workflowName)).toHaveCount(0)
    const row = this.workflowChatButton(title)
    await expect(row).toBeVisible()
    await expect(row).not.toHaveAttribute('aria-expanded')
    await expect(row).toContainText(workflowName)
    for (const excluded of excludedSubtitles) {
      await expect(row).not.toContainText(excluded)
    }
  }

  async startNewChatInActiveWorkflow(prompt: string): Promise<string> {
    await this.panel.root
      .getByRole('button', { name: enMessages.agent.newChat, exact: true })
      .click()
    await expect(this.panel.userMessageBubbles).toHaveCount(0)
    return this.startChatInActiveWorkflow(prompt)
  }

  async startChatInActiveWorkflow(prompt: string): Promise<string> {
    const previousCount = this.acceptedCount
    await this.panel.sendMessage(prompt)
    await expect(this.panel.stopButton).toBeVisible()
    await expect.poll(() => this.acceptedCount).toBeGreaterThan(previousCount)
    const threadId = this.lastAcceptedThreadId
    if (!threadId) throw new Error('Expected accepted thread id')
    await this.completeAgentTurn(threadId)
    await expect(this.panel.stopButton).toHaveCount(0)
    await expect(this.panel.userMessageBubbles).toHaveText([prompt])
    return threadId
  }

  async closeUnsavedWorkflowByDiscarding(name: string): Promise<void> {
    await this.topbar.closeWorkflowTab(name)
    const dialog = this.page.getByRole('dialog', {
      name: enMessages.sideToolbar.workflowTab.dirtyCloseTitle,
      exact: true
    })
    await expect(dialog).toBeVisible()
    await dialog
      .getByRole('button', {
        name: enMessages.sideToolbar.workflowTab.dirtyCloseAnyway,
        exact: true
      })
      .click()
    await expect(dialog).toBeHidden()
    await expect(this.topbar.getWorkflowTab(name)).toHaveCount(0)
  }

  async openHistory(): Promise<void> {
    await this.panel.historyButton.click()
    await expect(
      this.panel.root.getByRole('heading', { name: enMessages.agent.history })
    ).toBeVisible()
  }

  async closeHistory(): Promise<void> {
    await this.panel.root
      .getByRole('button', {
        name: enMessages.agent.backToPreviousChat,
        exact: true
      })
      .click()
    await expect(this.panel.historyButton).toBeVisible()
  }

  async openWorkflowFromHistory(
    threadTitle: string,
    workflowName: string
  ): Promise<void> {
    await this.openHistory()
    const recentRow = this.panel.historyRecentRegion.getByRole('button', {
      name: threadTitle,
      exact: true
    })
    if ((await recentRow.count()) > 0) {
      await recentRow.click()
    } else {
      const groupHeader = this.workflowHeader(workflowName)
      if (
        (await groupHeader.count()) > 0 &&
        (await groupHeader.getAttribute('aria-expanded')) === 'false'
      )
        await groupHeader.click()
      await this.panel.historyWorkflowsRegion
        .getByRole('button', { name: threadTitle, exact: true })
        .click()
    }
    await expect(this.topbar.getWorkflowTab(workflowName)).toBeVisible()
    await expect(this.topbar.getActiveTab()).toContainText(workflowName)
  }

  workflowHeader(name: string): Locator {
    return this.panel.historyWorkflowsRegion.getByRole('button', {
      name,
      exact: true
    })
  }

  workflowPrimaryButtons(): Locator {
    return this.panel.historyWorkflowsRegion.getByRole('button', {
      name: new RegExp(
        `^(?!${enMessages.agent.copyMarkdown}$|${enMessages.agent.chatOptions}$).+`
      )
    })
  }

  workflowFlatRowContainer(title: string): Locator {
    return this.workflowChatButton(title).locator('..').locator('..')
  }

  async openWorkflowFlatRowMenu(title: string): Promise<void> {
    const row = this.workflowFlatRowContainer(title)
    await row.hover()
    await row
      .getByRole('button', { name: enMessages.agent.chatOptions, exact: true })
      .click()
  }

  recentChatButton(title: string): Locator {
    return this.panel.historyRecentRegion.getByRole('button', {
      name: title,
      exact: true
    })
  }

  workflowChatButton(title: string): Locator {
    return this.panel.historyWorkflowsRegion.getByRole('button', {
      name: title,
      exact: true
    })
  }

  statusIcon(row: Locator): Locator {
    return row.getByTestId(TestIds.topbar.workflowTabStatus)
  }

  async sendWaitingApprovalOnCurrent(prompt: string): Promise<void> {
    await this.panel.sendMessage(prompt)
    await expect(this.panel.stopButton).toBeVisible()
    const threadId = GROUPED_HISTORY_THREADS.portraitCurrent.id
    await expect
      .poll(() => this.lastAssistantMessageId.get(threadId))
      .toBeTruthy()
    const messageId = this.lastAssistantMessageId.get(threadId)
    if (!messageId || !this.agentSocket)
      throw new Error('Expected accepted turn and connected agent socket')
    const event: AgentWsEvent = {
      type: 'agent_ask',
      data: {
        thread_id: threadId,
        message_id: messageId,
        ask_id: `${messageId}:ask-1`,
        kind: 'run_approval',
        prompt: 'Run the updated portrait upscaler?',
        options: [
          { id: 'run', label: 'Run' },
          { id: 'cancel', label: 'Cancel' }
        ],
        min_selections: 1,
        max_selections: 1,
        allow_other: false
      }
    }
    this.agentSocket.send(JSON.stringify(event))
    await expect(
      this.topbar
        .getWorkflowTab(GROUPED_HISTORY_WORKFLOWS.portrait.name)
        .getByTestId(TestIds.topbar.workflowTabStatus)
    ).toHaveAttribute('data-status', 'waiting')
  }

  async completeAgentTurn(threadId: string): Promise<void> {
    await expect
      .poll(() => this.lastAssistantMessageId.get(threadId))
      .toBeTruthy()
    const messageId = this.lastAssistantMessageId.get(threadId)
    if (!messageId || !this.agentSocket)
      throw new Error(`No active turn for thread ${threadId}`)
    const assistant = this.data.transcripts[threadId]?.findLast(
      (message) => message.role === 'assistant'
    )
    if (assistant) assistant.status = 'complete'
    const event: AgentWsEvent = {
      type: 'agent_message_done',
      data: { message_id: messageId, thread_id: threadId }
    }
    this.agentSocket.send(JSON.stringify(event))
  }

  async queueActiveWorkflowRun(jobId: string): Promise<void> {
    let promptResolved!: () => void
    const prompted = new Promise<void>((resolve) => {
      promptResolved = resolve
    })
    await this.page.route(
      '**/api/prompt',
      async (route) => {
        if (route.request().method() !== 'POST') return route.fallback()
        await route.fulfill(jsonRoute({ prompt_id: jobId, node_errors: {} }))
        promptResolved()
      },
      { times: 1 }
    )
    await this.page.evaluate(() =>
      window.app!.extensionManager.command.execute('Comfy.QueuePrompt')
    )
    await prompted
  }

  async emitWorkflowRunError(jobId: string): Promise<void> {
    if (!this.comfySocket) throw new Error('Expected connected Comfy socket')
    const errorMessage: ExecutionErrorWsMessage = {
      prompt_id: jobId,
      timestamp: Date.now(),
      node_id: '1',
      node_type: 'GroupedHistoryOutput',
      executed: [],
      exception_type: 'RuntimeError',
      exception_message: 'Out of memory on white backdrop pass',
      traceback: ['RuntimeError: Out of memory on white backdrop pass']
    }
    this.comfySocket.send(
      JSON.stringify({ type: 'execution_error', data: errorMessage })
    )
    const errorDialog = this.page.getByTestId(TestIds.dialogs.errorDialog)
    if (await errorDialog.isVisible()) {
      await this.page
        .getByRole('dialog')
        .getByRole('button', { name: enMessages.g.close, exact: true })
        .click()
      await expect(errorDialog).toBeHidden()
    }
  }

  async openMixedWorkflowTabsWithStatuses(): Promise<void> {
    await this.openWorkflowFromHistory(
      GROUPED_HISTORY_THREADS.musicCurrent.title,
      GROUPED_HISTORY_WORKFLOWS.music.name
    )
    await this.panel.sendMessage('Finish syncing beat markers')
    await expect(this.panel.stopButton).toBeVisible()

    await this.openWorkflowFromHistory(
      GROUPED_HISTORY_THREADS.logoCurrent.title,
      GROUPED_HISTORY_WORKFLOWS.logo.name
    )
    await this.panel.sendMessage('Keep refining bounce curve')
    await expect(this.panel.stopButton).toBeVisible()

    await this.completeAgentTurn(GROUPED_HISTORY_THREADS.musicCurrent.id)
    await expect(
      this.topbar
        .getWorkflowTab(GROUPED_HISTORY_WORKFLOWS.music.name)
        .getByTestId(TestIds.topbar.workflowTabStatus)
    ).toHaveAttribute('data-status', 'unseen')

    const failedJobId = 'job-grouped-history-failed'
    await this.openWorkflowFromHistory(
      GROUPED_HISTORY_THREADS.productCurrent.title,
      GROUPED_HISTORY_WORKFLOWS.product.name
    )
    await this.queueActiveWorkflowRun(failedJobId)

    await this.openWorkflowFromHistory(
      GROUPED_HISTORY_THREADS.portraitCurrent.title,
      GROUPED_HISTORY_WORKFLOWS.portrait.name
    )
    await this.emitWorkflowRunError(failedJobId)

    await expect(
      this.topbar
        .getWorkflowTab(GROUPED_HISTORY_WORKFLOWS.product.name)
        .getByTestId(TestIds.topbar.workflowTabStatus)
    ).toHaveAttribute('data-status', 'failed')
    await expect(
      this.topbar
        .getWorkflowTab(GROUPED_HISTORY_WORKFLOWS.logo.name)
        .getByTestId(TestIds.topbar.workflowTabStatus)
    ).toHaveAttribute('data-status', 'busy')

    await this.sendWaitingApprovalOnCurrent('Apply lower denoise pass')
  }
}

export const groupedHistoryTest = agentTest.extend<{
  groupedHistory: GroupedChatHistoryHarness
}>({
  groupedHistory: async ({ page, agentFlagEnabled }, use) => {
    const harness = new GroupedChatHistoryHarness(page)
    await harness.install()
    await bootAgentApp(page, agentFlagEnabled, {
      objectInfo: GROUPED_HISTORY_NODE_DEFS,
      beforeNavigate: (navPage) => harness.routeBeforeNavigate(navPage)
    })
    await harness.panel.open(30_000)
    await use(harness)
  }
})
