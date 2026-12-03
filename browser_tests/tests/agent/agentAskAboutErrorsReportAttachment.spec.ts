import type { Page, Request, Route, WebSocketRoute } from '@playwright/test'
import { expect, mergeTests } from '@playwright/test'

import type { UploadImageResponse } from '@comfyorg/ingest-types'

import type { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { ExecutionHelper } from '@e2e/fixtures/helpers/ExecutionHelper'
import { openErrorsTab } from '@e2e/fixtures/helpers/ErrorsTabHelper'
import { TestIds } from '@e2e/fixtures/selectors'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { webSocketFixture } from '@e2e/fixtures/ws'
import { agentTest, sentTurn } from '@e2e/tests/agent/agentPanelMocks'

/**
 * BE-27149, https://github.com/Comfy-Org/ComfyUI_frontend/pull/24768
 *
 * Ask Agent on a runtime error stages the full diagnostic report as a readable `.md`
 * attachment beside the inline error summary; a summary-only error stages none. Diagnostics
 * are synthetic and carry a fake secret so the report's redaction is observable.
 */
const test = mergeTests(agentTest, webSocketFixture)

const UPLOADED_REPORT = 'ksampler-report.md'
const SYNTHETIC_SECRET = 'e2e-synthetic-secret-24768'
const SYNTHETIC_MESSAGE = `Synthetic sampler failure token=${SYNTHETIC_SECRET}`

async function recordUploads(page: Page): Promise<Request[]> {
  const uploads: Request[] = []
  await page.route('**/api/upload/image', async (route) => {
    uploads.push(route.request())
    const response: UploadImageResponse = {
      name: UPLOADED_REPORT,
      subfolder: '',
      type: 'input'
    }
    return route.fulfill(jsonRoute(response))
  })
  return uploads
}

const SYNTHETIC_LOG_LINE = 'synthetic-server-log-24768'
const SYNTHETIC_LOG_SECRET = 'e2e-synthetic-log-secret-24768'

async function serveLogsWithSecret(page: Page): Promise<void> {
  await page.route('**/api/logs', (route) =>
    route.fulfill({
      contentType: 'text/plain',
      body: `${SYNTHETIC_LOG_LINE}\nupstream request failed token=${SYNTHETIC_LOG_SECRET}\n`
    })
  )
}

async function holdServerLogs(page: Page): Promise<() => Promise<void>> {
  const held: Route[] = []
  let released = false
  const fulfill = (route: Route) =>
    route.fulfill({ contentType: 'text/plain', body: SYNTHETIC_LOG_LINE })
  await page.route('**/api/logs', (route) =>
    released ? fulfill(route) : held.push(route)
  )
  return async () => {
    await expect.poll(() => held.length).toBeGreaterThan(0)
    released = true
    await Promise.all(held.splice(0).map(fulfill))
  }
}

async function failKSampler(
  comfyPage: ComfyPage,
  getWebSocket: () => Promise<WebSocketRoute>
) {
  const ws = await getWebSocket()
  const jobId = await new ExecutionHelper(comfyPage, ws).run()
  ws.send(
    JSON.stringify({
      type: 'execution_error',
      data: {
        prompt_id: jobId,
        timestamp: Date.now(),
        node_id: '3',
        node_type: 'KSampler',
        executed: [],
        exception_type: 'RuntimeError',
        exception_message: SYNTHETIC_MESSAGE,
        traceback: [`RuntimeError: ${SYNTHETIC_MESSAGE}`],
        current_inputs: {},
        current_outputs: {}
      }
    })
  )
  await expect(
    comfyPage.page.getByTestId(TestIds.dialogs.errorOverlay)
  ).toBeVisible()
  await openErrorsTab(comfyPage)
}

function reportChipOf(page: Page, agentPanel: AgentPanel) {
  return agentPanel.attachmentChips.and(
    page.locator('[data-attachment-name$="-report.md"]')
  )
}

async function askAgentFromErrorsTab(page: Page, agentPanel: AgentPanel) {
  await page.getByTestId('errors-footer-ask-agent').click()
  await expect(agentPanel.root).toBeVisible()
  await expect(page.getByTestId('error-reference-chip')).toBeVisible()
}

test.describe(
  'Ask agent about errors: report attachment',
  { tag: ['@cloud', '@ui'] },
  () => {
    test.use({
      initialSettings: { 'Comfy.RightSidePanel.ShowErrorsTab': true },
      connectWebSocketToServer: false
    })

    test('a runtime error stages a readable, redacted report beside the summary', async ({
      comfyPage,
      agentPanel,
      getWebSocket,
      postedMessages
    }) => {
      const page = comfyPage.page
      const uploads = await recordUploads(page)

      await failKSampler(comfyPage, getWebSocket)
      await askAgentFromErrorsTab(page, agentPanel)

      const reportChip = reportChipOf(page, agentPanel)
      await expect(reportChip).toHaveCount(1)
      await expect(reportChip).toHaveAccessibleName(/-report\.md$/)

      await expect.poll(() => uploads.length).toBe(1)
      const body = uploads[0].postDataBuffer()?.toString('utf8') ?? ''
      expect(body).toContain('Content-Type: text/markdown')
      expect(body).toContain('# ComfyUI Error Report')
      expect(body).toContain('Synthetic sampler failure')
      expect(body).not.toContain(SYNTHETIC_SECRET)

      await page.keyboard.type('why did this fail?')
      await agentPanel.sendButton.click()
      await expect.poll(() => postedMessages.length).toBe(1)
      const turn = sentTurn(postedMessages)
      expect(turn.attachments).toEqual([UPLOADED_REPORT])
      expect(turn.content).toContain('Ref: ')
    })

    test('plain-text server logs are redacted in the attached report', async ({
      comfyPage,
      agentPanel,
      getWebSocket
    }) => {
      const page = comfyPage.page
      const uploads = await recordUploads(page)
      await serveLogsWithSecret(page)

      await failKSampler(comfyPage, getWebSocket)
      await askAgentFromErrorsTab(page, agentPanel)

      await expect(reportChipOf(page, agentPanel)).toHaveCount(1)
      await expect.poll(() => uploads.length).toBe(1)
      const body = uploads[0].postDataBuffer()?.toString('utf8') ?? ''
      expect(body).toContain(SYNTHETIC_LOG_LINE)
      expect(body).toContain('upstream request failed token=')
      expect(body).not.toContain(SYNTHETIC_LOG_SECRET)
    })

    test('the report keeps the errored workflow when the user switches tabs while it builds', async ({
      comfyPage,
      agentPanel,
      getWebSocket
    }) => {
      const page = comfyPage.page
      const uploads = await recordUploads(page)
      const releaseLogs = await holdServerLogs(page)

      await failKSampler(comfyPage, getWebSocket)
      await askAgentFromErrorsTab(page, agentPanel)
      await expect
        .poll(() => comfyPage.workflow.getGraphNodeIds())
        .not.toEqual([])

      await comfyPage.workflow.newBlankWorkflow()
      await releaseLogs()

      await expect.poll(() => uploads.length).toBe(1)
      const body = uploads[0].postDataBuffer()?.toString('utf8') ?? ''
      expect(body).toContain('Synthetic sampler failure')
      expect(body).toContain('"type":"KSampler"')
    })

    test('a summary-only error leaves the composer without a report attachment', async ({
      comfyPage,
      agentPanel,
      postedMessages
    }) => {
      const page = comfyPage.page
      const uploads = await recordUploads(page)

      await comfyPage.workflow.loadWorkflow('missing/missing_nodes')
      await expect(page.getByTestId(TestIds.dialogs.errorOverlay)).toBeVisible()
      await openErrorsTab(comfyPage)
      await askAgentFromErrorsTab(page, agentPanel)

      await page.keyboard.type('why did this fail?')
      await agentPanel.sendButton.click()
      await expect.poll(() => postedMessages.length).toBe(1)
      const turn = sentTurn(postedMessages)
      expect(turn.attachments ?? []).toEqual([])
      expect(turn.content).toContain('Ref: ')
      await expect(agentPanel.attachmentChips).toHaveCount(0)
      expect(uploads).toHaveLength(0)
    })

    test('a delayed report still attaches to the chat that asked for it', async ({
      comfyPage,
      agentPanel,
      getWebSocket
    }) => {
      const page = comfyPage.page
      const uploads = await recordUploads(page)
      const releaseLogs = await holdServerLogs(page)

      await failKSampler(comfyPage, getWebSocket)
      await askAgentFromErrorsTab(page, agentPanel)
      await expect(reportChipOf(page, agentPanel)).toHaveCount(0)

      await releaseLogs()

      await expect(reportChipOf(page, agentPanel)).toHaveCount(1)
      await expect.poll(() => uploads.length).toBe(1)
      const body = uploads[0].postDataBuffer()?.toString('utf8') ?? ''
      expect(body).toContain(SYNTHETIC_LOG_LINE)
      expect(body).not.toContain(SYNTHETIC_SECRET)
    })

    test('a report that finishes after the user starts a new chat stays out of it', async ({
      comfyPage,
      agentPanel,
      getWebSocket
    }) => {
      const page = comfyPage.page
      const uploads = await recordUploads(page)
      const releaseLogs = await holdServerLogs(page)

      await failKSampler(comfyPage, getWebSocket)
      await askAgentFromErrorsTab(page, agentPanel)
      await agentPanel.newChatButton.click()
      await expect(page.getByTestId('error-reference-chip')).toHaveCount(0)

      await releaseLogs()
      await askAgentFromErrorsTab(page, agentPanel)

      await expect(reportChipOf(page, agentPanel)).toHaveCount(1)
      await expect(agentPanel.attachmentChips).toHaveCount(1)
      expect(uploads).toHaveLength(1)
    })
  }
)
