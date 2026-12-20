import { expect } from '@playwright/test'

import { sendDuringPagingTest } from '@e2e/fixtures/agentSendDuringPagingFixture'
import { Topbar } from '@e2e/fixtures/components/Topbar'

const PROMPT = 'Describe this workflow'

// PM-2743: https://github.com/Comfy-Org/ComfyUI_frontend/pull/24868
sendDuringPagingTest(
  'keeps the reply on the saved tab when workflow paging finishes before the deadline',
  { tag: ['@cloud', '@agent'] },
  async ({ pagedSend }) => {
    const { panel, nextPage } = pagedSend
    await pagedSend.openWhilePaging()
    await panel.sendMessage(PROMPT)
    await expect(panel.userMessageBubbles).toHaveText([PROMPT])
    nextPage.release()
    await pagedSend.expectReplyOnlyOnTarget()
  },
)

sendDuringPagingTest(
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
          (await panel.retryPendingButton.isVisible()),
      )
      .toBe(true)
    expect(postedWorkflowIds).toHaveLength(0)
    await expect(panel.retryPendingButton).toBeEnabled()
    await expect(panel.pendingSendError).toContainText(
      "ComfyUI couldn't identify this saved workflow",
    )
    await expect(targetTab.and(new Topbar(page).getActiveTab())).toBeVisible()
    nextPage.release()
    releaseRestart.release()
    await panel.retryPendingButton.click()
    await pagedSend.expectReplyOnlyOnTarget()
  },
)
