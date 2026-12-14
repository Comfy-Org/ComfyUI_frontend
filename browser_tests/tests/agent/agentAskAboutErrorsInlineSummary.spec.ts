import { expect } from '@playwright/test'

import {
  agentErrorReportTest as test,
  INLINE_DETAILS,
  PROMPT_VALIDATION_ERRORS,
  SUMMARY_LINE,
  SYNTHETIC_SECRET,
  UPLOADED_REPORT,
  VALIDATION_DETAILS,
  VALIDATION_INLINE_DETAILS,
  readCompletedErrorReport,
  readPendingErrorReport
} from '@e2e/fixtures/agentErrorReportFixture'
import { sentTurn } from '@e2e/tests/agent/agentPanelMocks'

import { REDACTED } from '@/platform/telemetry/redact'

test.describe(
  'Ask agent about errors: inline summary beside the report',
  {
    tag: ['@cloud', '@ui'],
    annotation: {
      type: 'source',
      description:
        'https://github.com/Comfy-Org/ComfyUI_frontend/pull/25376#discussion_r4890910509'
    }
  },
  () => {
    test.use({
      initialSettings: { 'Comfy.RightSidePanel.ShowErrorsTab': true },
      viewport: { width: 1440, height: 1000 },
      connectWebSocketToServer: false
    })

    test('validation details the report does not cover stay in the chat message', async ({
      comfyPage,
      agentPanel,
      uploads,
      failKSampler,
      askAgentFromErrorsTab,
      postedMessages
    }, testInfo) => {
      const page = comfyPage.page

      const workflowPath = await comfyPage.workflow.getActiveWorkflowPath()
      let releaseUpload!: () => void
      const heldUpload = new Promise<void>((resolve) => {
        releaseUpload = resolve
      })
      await page.route('**/api/upload/image', async (route) => {
        await heldUpload
        return route.fallback()
      })

      await test.step('fail the sampler beside a validation error and ask the agent about all issues', async () => {
        await failKSampler(undefined, PROMPT_VALIDATION_ERRORS)
        const uploadRequest = page.waitForRequest('**/api/upload/image')
        try {
          await askAgentFromErrorsTab()
          await uploadRequest
          const pendingReport = await readPendingErrorReport(page)
          await comfyPage.workflow.newBlankWorkflow()
          await expect(page.getByTestId('error-reference-chip')).toHaveCount(0)
          releaseUpload()
          await expect
            .poll(() => readCompletedErrorReport(page, pendingReport))
            .toBe(UPLOADED_REPORT)
        } finally {
          releaseUpload()
        }
        await expect.poll(() => uploads.length).toBe(1)
        const report = uploads[0].postDataBuffer()?.toString('utf8') ?? ''
        expect(report).toContain('RuntimeError: Synthetic sampler failure')
        expect(report).not.toContain(VALIDATION_DETAILS)
      })

      await test.step('return to the original draft and send the turn', async () => {
        await comfyPage.command.executeCommand(
          'Workspace.PreviousOpenedWorkflow'
        )
        await expect
          .poll(() => comfyPage.workflow.getActiveWorkflowPath())
          .toBe(workflowPath)
        await expect(agentPanel.reportAttachmentChips).toHaveCount(1)
        await agentPanel.composer.click()
        await page.keyboard.type('why did this fail?')
        await agentPanel.sendButton.click()
        await expect.poll(() => postedMessages.length).toBe(1)
      })

      await test.step('the chat summarizes the runtime failure and keeps the validation details', async () => {
        const bubble = agentPanel.userMessageBubbles.last()
        await expect(bubble).toContainText('why did this fail?')
        await expect(bubble).toContainText(SUMMARY_LINE)
        await expect(bubble).toContainText(VALIDATION_INLINE_DETAILS)
        await expect(bubble).not.toContainText(INLINE_DETAILS)
        await expect(bubble).toContainText(REDACTED)
        await expect(bubble).not.toContainText(SYNTHETIC_SECRET)

        await bubble.evaluate((element) =>
          element.scrollIntoView({ block: 'start', behavior: 'instant' })
        )
        await testInfo.attach(
          'Attached report with runtime summary and validation details',
          {
            body: await page.screenshot(),
            contentType: 'image/png'
          }
        )
      })

      const turn = sentTurn(postedMessages)
      expect(turn.attachments).toEqual([UPLOADED_REPORT])
      expect(turn.content).toMatch(SUMMARY_LINE)
      expect(turn.content).toMatch(VALIDATION_INLINE_DETAILS)
      expect(turn.content).not.toMatch(INLINE_DETAILS)
      expect(turn.content).not.toContain(SYNTHETIC_SECRET)
    })

    test('removing the report restores the inline details', async ({
      comfyPage,
      agentPanel,
      uploads,
      failKSampler,
      askAgentFromErrorsTab,
      postedMessages
    }, testInfo) => {
      const page = comfyPage.page
      const typed = 'why does /home/synthetic/model.bin fail?'
      const diagnosticPath = '/home/synthetic/private models/checkpoint.bin'
      const redactedDiagnostic = `Could not open [${REDACTED}] before retry`

      await test.step('fail the sampler and ask the agent', async () => {
        await failKSampler(
          `Synthetic sampler failure. Could not open [${diagnosticPath}] before retry token=${SYNTHETIC_SECRET}`
        )
        await askAgentFromErrorsTab()
        await expect(agentPanel.reportAttachmentChips).toHaveCount(1)
        await expect.poll(() => uploads.length).toBe(1)
      })

      await test.step('remove the report from the draft', async () => {
        await agentPanel.removeAllAttachments()
        await expect(page.getByTestId('error-reference-chip')).toBeVisible()
      })

      await test.step('send the turn', async () => {
        await agentPanel.composer.click()
        await page.keyboard.type(typed)
        await agentPanel.sendButton.click()
        await expect.poll(() => postedMessages.length).toBe(1)
      })

      await test.step('the chat shows the bounded inline details', async () => {
        const bubble = agentPanel.userMessageBubbles.last()
        await expect(bubble).toContainText(typed)
        await expect(bubble).toContainText(redactedDiagnostic)
        await expect(bubble).not.toContainText(diagnosticPath)
        await expect(bubble).toContainText(INLINE_DETAILS)
        await expect(bubble).toContainText(REDACTED)
        await expect(bubble).not.toContainText(SYNTHETIC_SECRET)

        await bubble.evaluate((element) =>
          element.scrollIntoView({ block: 'start', behavior: 'instant' })
        )
        await testInfo.attach(
          'Removed report with restored inline runtime details',
          {
            body: await page.screenshot(),
            contentType: 'image/png'
          }
        )
      })

      const turn = sentTurn(postedMessages)
      expect(turn.attachments ?? []).toEqual([])
      expect(turn.content).toContain(typed)
      expect(turn.content).toContain(redactedDiagnostic)
      expect(turn.content).not.toContain(diagnosticPath)
      expect(turn.content).toMatch(INLINE_DETAILS)
      expect(turn.content).not.toMatch(SUMMARY_LINE)
      expect(turn.content).not.toContain(SYNTHETIC_SECRET)
    })
  }
)
