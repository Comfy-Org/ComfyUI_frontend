import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { expect } from '@playwright/test'

// https://linear.app/comfyorg/issue/BE-30525
// Use the integration harness with --target cloud. Supply an owned job that
// was accepted on the free plan, failed on a missing video and has no
// restoration record. The test asks about that job without submitting another.
const job = process.env.AGENT_MISSING_VIDEO_JOB_ID
if (job) {
  test(
    'explains an accepted free run with a missing video',
    { tag: '@agent-harness' },
    async ({ comfyPage }) => {
      const panel = new AgentPanel(comfyPage.page)
      const root = await panel.open()
      await panel.sendMessage(
        `Check job ${job} with wait_for_job. Why did it fail? I was on the free plan. What happened to my allowance and what should I do next? Do not run anything.`,
      )
      const reply = root.getByTestId('markdown-stream').last()
      await expect(reply).toContainText(
        /missing|not found|doesn.t exist|could not find/i,
        { timeout: 150_000 },
      )
      await panel.expectTurnSettled()
      await expect(reply).toContainText(/upload|attach|relink/i)
      await expect(reply).toContainText(
        /(?:used|consumed|cost|counted as) (?:up )?(?:a|one|1) free run|free run (?:was )?(?:used|consumed)/i,
      )
      await expect(reply).not.toContainText(
        /(?:probably|likely|may have|might have) (?:been )?(?:used|consumed|cost|counted)/i,
      )
      await expect(reply).toContainText(
        /(?:cannot|can.t|couldn.t|not|no|unconfirmed|unknown)[^.]{0,65}(?:restor|refund|credit)|(?:restor|refund|credit)[^.]{0,65}(?:unconfirmed|unknown|not confirmed)/i,
      )
      await expect(reply).not.toContainText(
        /(?:retry|next run|it) will (?:work|succeed)/i,
      )
    },
  )
}
