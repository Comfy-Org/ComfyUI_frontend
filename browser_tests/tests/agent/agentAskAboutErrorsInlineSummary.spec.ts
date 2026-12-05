import { expect } from '@playwright/test'

import {
  agentErrorReportTest as test,
  INLINE_DETAILS,
  PROMPT_VALIDATION_ERRORS,
  SUMMARY_LINE,
  UPLOADED_REPORT,
  VALIDATION_DETAILS,
  VALIDATION_INLINE_DETAILS
} from '@e2e/fixtures/agentErrorReportFixture'
import { sentTurn } from '@e2e/tests/agent/agentPanelMocks'

test.describe(
  'Ask agent about errors: inline summary beside the report',
  {
    tag: ['@cloud', '@ui'],
    annotation: {
      type: 'source',
      description: 'https://github.com/Comfy-Org/ComfyUI_frontend/pull/24977'
    }
  },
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

    test('validation details the report does not cover stay in the chat message', async ({
      comfyPage,
      agentPanel,
      uploads,
      failKSampler,
      askAgentFromErrorsTab,
      postedMessages
    }) => {
      const page = comfyPage.page

      await test.step('fail the sampler beside a validation error and ask the agent about all issues', async () => {
        await failKSampler(undefined, PROMPT_VALIDATION_ERRORS)
        await askAgentFromErrorsTab()
        await expect(agentPanel.reportAttachmentChips).toHaveCount(1)
        await expect.poll(() => uploads.length).toBe(1)
        const report = uploads[0].postDataBuffer()?.toString('utf8') ?? ''
        expect(report).toContain('RuntimeError: Synthetic sampler failure')
        expect(report).not.toContain(VALIDATION_DETAILS)
      })

      await test.step('send the turn', async () => {
        await page.keyboard.type('why did this fail?')
        await agentPanel.sendButton.click()
        await expect.poll(() => postedMessages.length).toBe(1)
      })

      await test.step('the chat summarizes the runtime failure and keeps the validation details', async () => {
        const bubble = agentPanel.userMessageBubbles.last()
        await expect(bubble).toContainText(SUMMARY_LINE)
        await expect(bubble).toContainText(VALIDATION_INLINE_DETAILS)
        await expect(bubble).not.toContainText(INLINE_DETAILS)
      })

      const turn = sentTurn(postedMessages)
      expect(turn.attachments).toEqual([UPLOADED_REPORT])
      expect(turn.content).toMatch(SUMMARY_LINE)
      expect(turn.content).toMatch(VALIDATION_INLINE_DETAILS)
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
