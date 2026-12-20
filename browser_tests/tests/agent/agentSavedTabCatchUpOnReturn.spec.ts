import { expect } from '@playwright/test'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'

import type { WorkflowListResponse } from '@comfyorg/ingest-types'

import { agentConversationTest as test } from '@e2e/fixtures/agentConversationFixture'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

// https://github.com/Comfy-Org/cloud/issues/21455#issuecomment-7403462366
// Production sequence: the user saves workflow A, sends the first Agent turn
// from it, then imports workflow B (a new tab) before the Agent writes. The
// Agent builds on A while B is on screen. Returning to A must show the build
// without another send; in production A stayed empty until the next message.
const ISSUE = 'https://github.com/Comfy-Org/cloud/issues/21455'
const TAB_A_NAME = 'Text to image'
const TAB_B_NAME = 'Imported second workflow'
const TAB_B_ID = 'c1e2b3a4-0000-4000-8000-0000000000b2'

const TAB_B = {
  last_node_id: 1,
  last_link_id: 0,
  nodes: [
    {
      id: 1,
      type: 'MarkdownNote',
      pos: [100, 100],
      size: [300, 120],
      flags: {},
      order: 0,
      mode: 0,
      inputs: [],
      outputs: [],
      properties: {},
      widgets_values: ['Second imported workflow'],
    },
  ],
  links: [],
  groups: [],
  config: {},
  extra: { ds: { scale: 1, offset: [0, 0] } },
  version: 0.4,
} satisfies ComfyWorkflowJSON

test.describe(
  'Agent build on a saved tab while an imported tab is on screen',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.use({ conversationCase: 'agent-rec-three-sequential-adds' })

    for (const { delivery, withholdGraphOpsFrames } of [
      { delivery: 'reached the page live', withholdGraphOpsFrames: false },
      {
        delivery: 'were held by the host for the unsubscribed tab',
        withholdGraphOpsFrames: true,
      },
    ])
      for (const saveB of [false, true])
        test(
          `shows the build when the user returns, before any further send, when edits ${delivery}${saveB ? ' and B was saved' : ''}`,
          { annotation: { type: 'issue', description: ISSUE } },
          async ({ agentConversation, page }, testInfo) => {
            test.setTimeout(120_000)
            const { topbar } = agentConversation
            const tabs = topbar.tabs
            const addedIds = agentConversation.addedNodeIds()

            const { workflow } = agentConversation.conversation
            const savedWorkflows: WorkflowListResponse['data'] = []
            const listSaved = (id: string, name: string) =>
              savedWorkflows.push({
                id,
                name,
                created_at: '2026-12-03T22:29:33Z',
                updated_at: '2026-12-03T22:29:33Z',
                created_by: 'test-user-e2e',
                latest_version: 1,
              })

            await test.step('user saves workflow A', async () => {
              await agentConversation.persistSavedWorkflow()
              await page.route('**/api/workflows?*', (route) =>
                route.fulfill(
                  jsonRoute({
                    data: savedWorkflows,
                    pagination: {
                      has_more: false,
                      limit: 100,
                      offset: 0,
                      total: savedWorkflows.length,
                    },
                  } satisfies WorkflowListResponse),
                ),
              )
              listSaved(workflow.id, TAB_A_NAME)
              await topbar.saveWorkflowAs(TAB_A_NAME)
              await expect(topbar.getWorkflowTab(TAB_A_NAME)).toBeVisible()
              await expect(tabs).toHaveCount(1)
            })

            await test.step('user sends the first Agent turn from A', () =>
              agentConversation.sendPrompt(0))

            await test.step('user imports B before the Agent writes; the Agent builds on A', async () => {
              await agentConversation.replayResponse(0, {
                withholdGraphOpsFrames,
                beforeFirstGraphOps: async () => {
                  await page.evaluate(
                    async ({ json, name }) => {
                      await window.app!.loadGraphData(json, true, true, name)
                    },
                    { json: TAB_B, name: TAB_B_NAME },
                  )
                  await expect(tabs).toHaveCount(2)
                  await expect(topbar.getActiveTab()).toContainText(TAB_B_NAME)
                  if (!saveB) return
                  agentConversation.serveWorkflow(TAB_B_ID, {
                    ...workflow.seed,
                    nodes: [],
                    links: [],
                  })
                  listSaved(TAB_B_ID, TAB_B_NAME)
                  await topbar.saveWorkflow(TAB_B_NAME)
                  await expect(
                    topbar
                      .getWorkflowTab(TAB_B_NAME)
                      .and(topbar.getActiveTab()),
                  ).toBeVisible()
                },
              })
              await agentConversation.waitForTurnComplete()
              await expect(topbar.getActiveTab()).toContainText(TAB_B_NAME)
              for (const id of addedIds)
                await expect(
                  agentConversation.vueNodes.getNodeLocator(id),
                  'the build on A must not land on the imported tab B',
                ).toHaveCount(0)
            })

            await test.step('user returns to A; the build is there without a send', async () => {
              const postsBeforeReturn = agentConversation.postedTurnCount()
              await topbar.getWorkflowTab(TAB_A_NAME).click()
              await expect(
                topbar.getWorkflowTab(TAB_A_NAME).and(topbar.getActiveTab()),
              ).toBeVisible()
              for (const id of addedIds)
                await expect(
                  agentConversation.vueNodes.getNodeLocator(id),
                  'every node the Agent built on A while B was shown must be on A ' +
                    'when the user returns, without another send',
                ).toHaveCount(1)
              await agentConversation.expectCanvasReplayed(0)
              expect(
                agentConversation.postedTurnCount(),
                'the catch-up must not depend on another message being sent',
              ).toBe(postsBeforeReturn)
              await testInfo.attach('client-doc-frames.json', {
                body: JSON.stringify(
                  agentConversation
                    .clientDocFrames()
                    .map(({ type, workflowId }) => ({ type, workflowId })),
                  null,
                  2,
                ),
                contentType: 'application/json',
              })
              await testInfo.attach('returned-to-saved-tab-a.png', {
                body: await page.screenshot(),
                contentType: 'image/png',
              })
            })
          },
        )
  },
)
