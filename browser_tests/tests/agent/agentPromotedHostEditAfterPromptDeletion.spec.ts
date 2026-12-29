// Source: https://linear.app/comfyorg/issue/FRONT-5492
import {
  promotedHostTest as test,
  EDITED_SEED,
  hostWidgets,
  savedHostValues,
  savedWorkflow,
} from '@e2e/fixtures/agentPromotedHostFixture'
import { AGENT_SUBGRAPH_INITIAL_TEXT } from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { expect } from '@playwright/test'

test.describe(
  'Agent promoted host edit after an interior prompt is deleted',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  () => {
    for (const { arm, deletePrompt } of [
      { arm: 'both prompts survive', deletePrompt: false },
      { arm: 'the agent deleted the prompt', deletePrompt: true },
    ])
      test(`a seed edit reaches the other tab and the document when ${arm}`, async ({
        promotedHost,
      }) => {
        test.setTimeout(120000)
        const run = await promotedHost.editSeedAfter(deletePrompt)
        const values = run.after.map(({ value }) => value)
        let saved: unknown
        try {
          await expect
            .poll(() => Promise.all(run.pages.map(hostWidgets)))
            .toEqual([run.after, run.after])
          await expect
            .poll(() => Promise.all(run.pages.map(savedHostValues)))
            .toEqual([values, values])
          expect(run.docHostValues()).toEqual([
            AGENT_SUBGRAPH_INITIAL_TEXT,
            EDITED_SEED,
          ])
          expect(run.reports).toEqual([])
          saved = await savedWorkflow(run.pages[0])
        } finally {
          await run.close()
        }

        const reopened = await promotedHost.reopen(run.doc, saved)
        try {
          await expect
            .poll(() => Promise.all(reopened.pages.map(hostWidgets)))
            .toEqual([run.after, run.after])
          await expect
            .poll(() => Promise.all(reopened.pages.map(savedHostValues)))
            .toEqual([values, values])
          expect(reopened.reports).toEqual([])
        } finally {
          await reopened.close()
        }
      })
  },
)
