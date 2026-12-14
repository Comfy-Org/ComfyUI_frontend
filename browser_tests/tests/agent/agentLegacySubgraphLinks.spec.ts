import { expect } from '@playwright/test'
import type { PromptResponse } from '@comfyorg/api-client/types'

import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi,
  mockWorkflowPersistence
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  CATALOG,
  NODE_DEFS,
  WORKFLOW_ID,
  savedWorkflow
} from '@e2e/fixtures/data/legacySubgraphLinks'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import {
  enterAndCheckImageLinks,
  importWorkflow
} from '@e2e/fixtures/utils/legacySubgraphLinkInteractions'

test.describe(
  'Saved subgraph links (FRONT-5262)',
  {
    tag: ['@cloud', '@agent', '@canvas', '@subgraph', '@vue-nodes'],
    annotation: {
      type: 'issue',
      description: 'https://linear.app/comfyorg/issue/FRONT-5262'
    }
  },
  () => {
    const cases = [
      { linkFormat: 'object', attachAgent: false },
      { linkFormat: 'array', attachAgent: false },
      { linkFormat: 'mixed', attachAgent: false },
      { linkFormat: 'object', attachAgent: true },
      { linkFormat: 'array', attachAgent: true },
      { linkFormat: 'mixed', attachAgent: true }
    ] as const

    for (const { linkFormat, attachAgent } of cases) {
      const mode = attachAgent ? 'with Agent attached' : 'in the editor alone'

      test(`reopens and runs ${linkFormat}-form links ${mode}`, async ({
        page
      }) => {
        const saved = savedWorkflow(linkFormat)
        const name = `Saved subgraph ${linkFormat}`
        const socket = attachAgent
          ? new AgentFollowerHostSocket(
              page,
              WORKFLOW_ID,
              new HostDoc(WORKFLOW_ID, saved, CATALOG),
              'apply'
            )
          : undefined
        await socket?.install()

        const submitted: unknown[] = []
        await page.setViewportSize({ width: 1920, height: 1280 })
        await bootAgentApp(page, attachAgent, {
          objectInfo: NODE_DEFS,
          beforeNavigate: async (page) => {
            await mockAgentTurnApi(page, {
              message_id: '52620000-0000-4000-8000-000000000002',
              thread_id: '52620000-0000-4000-8000-000000000003',
              workflow_id: WORKFLOW_ID
            })
            await mockWorkflowPersistence(page, WORKFLOW_ID)
            await page.route('**/api/prompt', async (route) => {
              if (route.request().method() !== 'POST') return route.fallback()
              submitted.push(route.request().postDataJSON())
              const accepted: PromptResponse = {
                prompt_id: '52620000-0000-4000-8000-000000000004',
                number: submitted.length,
                node_errors: {}
              }
              await route.fulfill(jsonRoute(accepted))
            })
          }
        })

        const panel = new AgentPanel(page)
        const topbar = new Topbar(page)

        await test.step('Open the saved file', async () => {
          await importWorkflow({ page, name, saved })
          if (socket) {
            await panel.open()
            await panel.sendMessage('Take a look at this workflow')
            await socket.waitForSubscribe()
          }
        })

        await test.step('The saved image connections are painted', async () => {
          await enterAndCheckImageLinks(page)
        })

        await test.step('Close and reopen the saved file', async () => {
          await topbar.closeWorkflowTab(name)
          await page.getByRole('button', { name: 'Close anyway' }).click()
          await expect(topbar.getWorkflowTab(name)).toHaveCount(0)
          const subscribesBeforeReopen =
            socket?.subscribeCount(WORKFLOW_ID) ?? 0
          await importWorkflow({ page, name, saved })
          if (socket) {
            await expect(panel.root).toBeVisible()
            await panel.sendMessage('Take a look at the reopened workflow')
            await expect
              .poll(() => socket.subscribeCount(WORKFLOW_ID), {
                message: 'Agent subscribes to the reopened workflow'
              })
              .toBeGreaterThan(subscribesBeforeReopen)
          }
          await enterAndCheckImageLinks(page)
        })

        await test.step('Run submits both Save Image inputs connected to Load Image', async () => {
          await page.getByRole('button', { name: 'Run', exact: true }).click()
          await expect
            .poll(() => submitted)
            .toEqual([
              expect.objectContaining({
                prompt: expect.objectContaining({
                  '5:10': expect.objectContaining({
                    class_type: 'SaveImage',
                    inputs: expect.objectContaining({ images: ['11', 0] })
                  }),
                  '5:12': expect.objectContaining({
                    class_type: 'SaveImage',
                    inputs: expect.objectContaining({ images: ['11', 0] })
                  }),
                  '11': expect.objectContaining({ class_type: 'LoadImage' })
                })
              })
            ])
        })
      })
    }
  }
)
