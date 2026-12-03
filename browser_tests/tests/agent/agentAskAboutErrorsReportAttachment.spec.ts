import { expect } from '@playwright/test'

import {
  agentErrorReportTest as test,
  OVERSIZED_MESSAGE,
  REPORT_UNAVAILABLE,
  SYNTHETIC_LOG_LINE,
  SYNTHETIC_SECRET,
  UPLOADED_REPORT
} from '@e2e/fixtures/agentErrorReportFixture'
import { openErrorsTab } from '@e2e/fixtures/helpers/ErrorsTabHelper'
import { TestIds } from '@e2e/fixtures/selectors'
import { sentTurn } from '@e2e/tests/agent/agentPanelMocks'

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
      uploads,
      failKSampler,
      askAgentFromErrorsTab,
      postedMessages
    }) => {
      const page = comfyPage.page

      await test.step('fail the sampler', async () => {
        await failKSampler()
      })

      await test.step('ask the agent and upload the report', async () => {
        await askAgentFromErrorsTab()

        const reportChip = agentPanel.reportAttachmentChips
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
      uploads,
      askAgentFromErrorsTab,
      postedMessages
    }) => {
      const page = comfyPage.page

      await test.step('load a workflow with missing nodes', async () => {
        await comfyPage.workflow.loadWorkflow('missing/missing_nodes')
        await expect(
          page.getByTestId(TestIds.dialogs.errorOverlay)
        ).toBeVisible()
        await openErrorsTab(comfyPage)
      })

      await test.step('ask the agent', async () => {
        await askAgentFromErrorsTab()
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
      uploads,
      failKSampler,
      askAgentFromErrorsTab,
      postedMessages
    }) => {
      const page = comfyPage.page

      await test.step('fail the sampler', async () => {
        await failKSampler(OVERSIZED_MESSAGE)
      })

      await test.step('ask the agent and see the report refused', async () => {
        await askAgentFromErrorsTab()

        await expect(
          page.getByRole('status').filter({ hasText: REPORT_UNAVAILABLE })
        ).toBeVisible()
        await expect(agentPanel.reportAttachmentChips).toHaveCount(0)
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
