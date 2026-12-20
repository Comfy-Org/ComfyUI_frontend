import { expect } from '@playwright/test'

import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import { agentTest as test } from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import {
  CATALOG,
  WORKFLOW_ID,
  savedWorkflow,
} from '@e2e/fixtures/data/legacySubgraphLinks'
import {
  closeSavedSubgraph,
  openSavedSubgraph,
  expectedImageSubmission,
  enterAndCheckImageLinks,
  importWorkflow,
} from '@e2e/fixtures/utils/legacySubgraphLinkInteractions'

test.describe(
  'Saved subgraph links (FRONT-5262)',
  {
    tag: ['@cloud', '@agent', '@canvas', '@subgraph', '@vue-nodes'],
    annotation: {
      type: 'issue',
      description: 'https://linear.app/comfyorg/issue/FRONT-5262',
    },
  },
  () => {
    for (const linkFormat of ['object', 'array', 'mixed'] as const) {
      test(`reopens and runs ${linkFormat}-form links in the editor alone`, async ({
        page,
      }) => {
        const file = {
          page,
          name: `Saved subgraph ${linkFormat}`,
          saved: savedWorkflow(linkFormat),
        }
        const submitted = await openSavedSubgraph({
          ...file,
          attachAgent: false,
        })
        await enterAndCheckImageLinks(page)
        await closeSavedSubgraph(file)
        await importWorkflow(file)
        await enterAndCheckImageLinks(page)
        await page.getByRole('button', { name: 'Run', exact: true }).click()
        await expect.poll(() => submitted).toEqual([expectedImageSubmission()])
      })

      test(`reopens and runs ${linkFormat}-form links with Agent attached`, async ({
        page,
      }) => {
        const file = {
          page,
          name: `Saved subgraph ${linkFormat}`,
          saved: savedWorkflow(linkFormat),
        }
        const socket = new AgentFollowerHostSocket(
          page,
          WORKFLOW_ID,
          new HostDoc(WORKFLOW_ID, file.saved, CATALOG),
          'apply',
        )
        await socket.install()
        const submitted = await openSavedSubgraph({
          ...file,
          attachAgent: true,
        })
        const panel = new AgentPanel(page)
        await panel.open()
        await panel.sendMessage('Take a look at this workflow')
        await socket.waitForSubscribe()
        await enterAndCheckImageLinks(page)

        await closeSavedSubgraph(file)
        const subscribesBeforeReopen = socket.subscribeCount(WORKFLOW_ID)
        await importWorkflow(file)
        await expect(panel.root).toBeVisible()
        await panel.sendMessage('Take a look at the reopened workflow')
        await expect
          .poll(() => socket.subscribeCount(WORKFLOW_ID), {
            message: 'Agent subscribes to the reopened workflow',
          })
          .toBeGreaterThan(subscribesBeforeReopen)
        await enterAndCheckImageLinks(page)
        await page.getByRole('button', { name: 'Run', exact: true }).click()
        await expect.poll(() => submitted).toEqual([expectedImageSubmission()])
      })
    }
  },
)
