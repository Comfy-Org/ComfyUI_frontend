import { expect } from '@playwright/test'

import {
  agentErrorReportTest as test,
  UPLOADED_REPORT
} from '@e2e/fixtures/agentErrorReportFixture'
import { sentTurn } from '@e2e/tests/agent/agentPanelMocks'

// Source: https://github.com/Comfy-Org/ComfyUI_frontend/pull/24977
// With the full report attached as a file, the chat message carries a one-line
// summary per problem and leaves the traceback to the attachment. Removing the
// report from the draft restores the inline details.
const SUMMARY_LINE =
  /^1\. \[Execution failure\][^\n]*: Synthetic sampler failure[^\n]*$/m
const INLINE_DETAILS = /^ {3}Details: RuntimeError: Synthetic sampler failure/m

test.describe(
  'Ask agent about errors: inline summary beside the report',
  { tag: ['@cloud', '@ui'] },
  () => {
    test.use({
      initialSettings: { 'Comfy.RightSidePanel.ShowErrorsTab': true },
      connectWebSocketToServer: false
    })

    test('an attached report keeps the traceback out of the chat message', async ({
      comfyPage,
      agentPanel,
      uploads,
      failKSampler,
      askAgentFromErrorsTab,
      postedMessages
    }) => {
      const page = comfyPage.page

      await test.step('fail the sampler and ask the agent', async () => {
        await failKSampler()
        await askAgentFromErrorsTab()
        await expect(agentPanel.reportAttachmentChips).toHaveCount(1)
        await expect.poll(() => uploads.length).toBe(1)
        const report = uploads[0].postDataBuffer()?.toString('utf8') ?? ''
        expect(report).toContain('RuntimeError: Synthetic sampler failure')
      })

      await test.step('send the turn', async () => {
        await page.keyboard.type('why did this fail?')
        await agentPanel.sendButton.click()
        await expect.poll(() => postedMessages.length).toBe(1)
      })

      await test.step('the chat shows one summary line, not the traceback', async () => {
        const bubble = agentPanel.userMessageBubbles.last()
        await expect(bubble).toContainText('why did this fail?')
        await expect(bubble).toContainText(SUMMARY_LINE)
        await expect(bubble).not.toContainText('Details:')
      })

      const turn = sentTurn(postedMessages)
      expect(turn.attachments).toEqual([UPLOADED_REPORT])
      expect(turn.content).toMatch(SUMMARY_LINE)
      expect(turn.content).not.toMatch(INLINE_DETAILS)
    })

    test('removing the report restores the inline details', async ({
      comfyPage,
      agentPanel,
      uploads,
      failKSampler,
      askAgentFromErrorsTab,
      postedMessages
    }) => {
      const page = comfyPage.page

      await test.step('fail the sampler and ask the agent', async () => {
        await failKSampler()
        await askAgentFromErrorsTab()
        await expect(agentPanel.reportAttachmentChips).toHaveCount(1)
        await expect.poll(() => uploads.length).toBe(1)
      })

      await test.step('remove the report from the draft', async () => {
        await agentPanel.removeAllAttachments()
        await expect(agentPanel.reportAttachmentChips).toHaveCount(0)
        await expect(page.getByTestId('error-reference-chip')).toBeVisible()
      })

      await test.step('send the turn', async () => {
        await agentPanel.composer.click()
        await page.keyboard.type('why did this fail?')
        await agentPanel.sendButton.click()
        await expect.poll(() => postedMessages.length).toBe(1)
      })

      await test.step('the chat shows the bounded inline details', async () => {
        const bubble = agentPanel.userMessageBubbles.last()
        await expect(bubble).toContainText('why did this fail?')
        await expect(bubble).toContainText(INLINE_DETAILS)
      })

      const turn = sentTurn(postedMessages)
      expect(turn.attachments ?? []).toEqual([])
      expect(turn.content).toMatch(INLINE_DETAILS)
      expect(turn.content).not.toMatch(SUMMARY_LINE)
    })
  }
)
