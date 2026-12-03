import type { Page, Request, WebSocketRoute } from '@playwright/test'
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

async function serveServerLogs(page: Page): Promise<void> {
  await page.route('**/api/logs', (route) =>
    route.fulfill({ contentType: 'text/plain', body: SYNTHETIC_LOG_LINE })
  )
}

const REPORT_UNAVAILABLE =
  'The full error report could not be attached. The agent will get the error summary only.'

const OVERSIZED_MESSAGE = `Synthetic sampler failure ${'x'.repeat(2_200_000)}`

async function failKSampler(
  comfyPage: ComfyPage,
  getWebSocket: () => Promise<WebSocketRoute>,
  message = SYNTHETIC_MESSAGE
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
        exception_message: message,
        traceback: [`RuntimeError: ${message}`],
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
      await serveServerLogs(page)

      await test.step('fail the sampler', async () => {
        await failKSampler(comfyPage, getWebSocket)
      })

      await test.step('ask the agent and upload the report', async () => {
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
        expect(body).not.toContain(SYNTHETIC_LOG_LINE)
        await expect(page.getByText(REPORT_UNAVAILABLE)).toHaveCount(0)
      })

      await test.step('send the turn', async () => {
        await page.keyboard.type('why did this fail?')
        await agentPanel.sendButton.click()
        await expect.poll(() => postedMessages.length).toBe(1)
        const turn = sentTurn(postedMessages)
        expect(turn.attachments).toEqual([UPLOADED_REPORT])
        expect(turn.content).toContain('Ref: ')
      })
    })

    test('a summary-only error leaves the composer without a report attachment', async ({
      comfyPage,
      agentPanel,
      postedMessages
    }) => {
      const page = comfyPage.page
      const uploads = await recordUploads(page)

      await test.step('load a workflow with missing nodes', async () => {
        await comfyPage.workflow.loadWorkflow('missing/missing_nodes')
        await expect(
          page.getByTestId(TestIds.dialogs.errorOverlay)
        ).toBeVisible()
        await openErrorsTab(comfyPage)
      })

      await test.step('ask the agent', async () => {
        await askAgentFromErrorsTab(page, agentPanel)
      })

      await test.step('send the summary', async () => {
        await page.keyboard.type('why did this fail?')
        await agentPanel.sendButton.click()
        await expect.poll(() => postedMessages.length).toBe(1)
        const turn = sentTurn(postedMessages)
        expect(turn.attachments ?? []).toEqual([])
        expect(turn.content).toContain('Ref: ')
        await expect(agentPanel.attachmentChips).toHaveCount(0)
        expect(uploads).toHaveLength(0)
        await expect(page.getByText(REPORT_UNAVAILABLE)).toHaveCount(0)
      })
    })

    test('a runtime error whose report cannot be attached says so and keeps the summary', async ({
      comfyPage,
      agentPanel,
      getWebSocket,
      postedMessages
    }) => {
      const page = comfyPage.page
      const uploads = await recordUploads(page)

      await test.step('fail the sampler', async () => {
        await failKSampler(comfyPage, getWebSocket, OVERSIZED_MESSAGE)
      })

      await test.step('ask the agent and see the report refused', async () => {
        await askAgentFromErrorsTab(page, agentPanel)

        await expect(
          page.getByRole('status').filter({ hasText: REPORT_UNAVAILABLE })
        ).toBeVisible()
        await expect(reportChipOf(page, agentPanel)).toHaveCount(0)
      })

      await test.step('send the summary', async () => {
        await page.keyboard.type('why did this fail?')
        await agentPanel.sendButton.click()
        await expect.poll(() => postedMessages.length).toBe(1)
        const turn = sentTurn(postedMessages)
        expect(turn.attachments ?? []).toEqual([])
        expect(turn.content).toContain('Ref: ')
        expect(uploads).toHaveLength(0)
        await expect(page.getByText(REPORT_UNAVAILABLE)).toHaveCount(0)
      })
    })
  }
)
