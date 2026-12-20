import { expect } from '@playwright/test'

import { pagedWorkflowLibraryTest as test } from '@e2e/fixtures/agentPagedWorkflowLibraryFixture'
import { CLOUD_WORKFLOW_PAGE_SIZE } from '@e2e/fixtures/helpers/agentWorkflowChats'

// PM-2742: https://github.com/Comfy-Org/ComfyUI_frontend/pull/24817
// Cloud lists workflows 100 per `offset` page with no cursor. A tab listed
// after the first page must still open its chat when the user switches to it.
for (const library of [
  {
    title: 'listed beyond the first page',
    fillerCount: CLOUD_WORKFLOW_PAGE_SIZE,
    // Each offset page re-reads the previous page's last row.
    listOffsets: [0, CLOUD_WORKFLOW_PAGE_SIZE - 1],
  },
  { title: 'in a single-page library', fillerCount: 0, listOffsets: [0] },
]) {
  test.describe(
    `Workflow tabs ${library.title}`,
    { tag: ['@cloud', '@agent'] },
    () => {
      test.use({ workflowLibraryFillerCount: library.fillerCount })

      test('switching tabs opens the chat of each workflow', async ({
        workflowLibrary,
      }) => {
        const { chatted, neverChatted, panel } = workflowLibrary

        await workflowLibrary.tab(chatted.name).click()

        await expect(workflowLibrary.activeTab(chatted.name)).toBeVisible()
        await expect(panel.userMessageBubbles).toHaveText([
          workflowLibrary.chattedRequest,
        ])
        await expect(workflowLibrary.chatOpenFailure(chatted.name)).toHaveCount(
          0,
        )
        await expect(panel.composer).toBeEditable()

        await workflowLibrary.tab(neverChatted.name).click()

        await expect(workflowLibrary.activeTab(neverChatted.name)).toBeVisible()
        await expect(panel.suggestedPrompts.first()).toBeVisible()
        await expect(panel.userMessageBubbles).toHaveCount(0)
        await expect(
          workflowLibrary.chatOpenFailure(neverChatted.name),
        ).toHaveCount(0)
        expect(new Set(workflowLibrary.chats.workflowListOffsets)).toEqual(
          new Set(library.listOffsets),
        )
      })
    },
  )
}
