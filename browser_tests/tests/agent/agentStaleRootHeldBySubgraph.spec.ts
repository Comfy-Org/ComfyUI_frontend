import { expect, mergeTests } from '@playwright/test'

import { webSocketFixture } from '@e2e/fixtures/ws'
import {
  agentTest,
  bootAgentApp,
  mockAgentTurnApi,
  mockWorkflowPersistence,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { pushHostFrames } from '@e2e/tests/agent/agentPanelMocks'
import {
  AGENT_STALE_ROOT_SOURCE_ID,
  AGENT_SUBGRAPH_HOST_ID,
  AGENT_SUBGRAPH_INTERIOR_TEXT_NODE_ID,
  AGENT_SUBGRAPH_WORKFLOW_ID,
  agentStaleRootFrames,
  agentStaleRootFramesBeforeAck,
  agentSubgraphNodeDefs,
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import subgraphWorkflow from '@e2e/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json' with { type: 'json' }

const test = mergeTests(agentTest, webSocketFixture)
const DEFINITION_ID = subgraphWorkflow.definitions.subgraphs[0].id

test.describe(
  'Agent catch-up of a document saved before a subgraph conversion',
  { tag: ['@cloud', '@agent', '@canvas', '@subgraph'] },
  () => {
    test.use({ connectWebSocketToServer: false })

    for (const { name, frames } of [
      { name: 'as the catch-up', frames: agentStaleRootFrames },
      {
        name: 'before its subscribe ack without a writer',
        frames: agentStaleRootFramesBeforeAck,
      },
    ]) {
      test(`keeps the converted node inside its subgraph without a root copy when the document arrives ${name}`, async ({
        page,
        getAgentSocket,
      }) => {
        await page.setViewportSize({ width: 1920, height: 1280 })
        await bootAgentApp(page, true, {
          onboardingCompleted: true,
          settings: { 'Comfy.VueNodes.Enabled': true },
          objectInfo: agentSubgraphNodeDefs,
          beforeNavigate: async (page) => {
            await mockAgentTurnApi(page, {
              message_id: '7c1f3b0e-52a4-4d0f-9a3b-1f1e5b8d2c41',
              thread_id: 'b0a6f6e2-0c1d-4c38-8f0e-6d7a2b9e3f15',
              workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
            })
            await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
          },
        })

        const outboundFrames: string[] = []
        await loadSeedIntoActiveTab(page, subgraphWorkflow)
        const agentPanel = new AgentPanel(page)
        await agentPanel.open()
        const socket = await getAgentSocket()
        socket.onMessage((message) => outboundFrames.push(String(message)))
        await agentPanel.composer.fill('Pick up where we left off')
        await agentPanel.root.getByRole('button', { name: 'Send' }).click()
        await expect
          .poll(() => outboundFrames, { timeout: 15_000 })
          .toContainEqual(
            expect.stringMatching(
              new RegExp(
                `doc_subscribe.*${AGENT_SUBGRAPH_WORKFLOW_ID}|${AGENT_SUBGRAPH_WORKFLOW_ID}.*doc_subscribe`,
              ),
            ),
          )

        pushHostFrames(socket, frames())

        await expect
          .poll(() =>
            page.evaluate(
              ({ promptId, definitionId }) => {
                const graph = window.app!.graph
                const definition = graph.subgraphs.get(definitionId)
                return {
                  root: graph.nodes
                    .map(({ id, type }) => `${String(id)}:${type}`)
                    .sort(),
                  interiorPrompt:
                    definition?.nodes.find(
                      ({ id }) => String(id) === String(promptId),
                    )?.type ?? null,
                }
              },
              {
                promptId: AGENT_SUBGRAPH_INTERIOR_TEXT_NODE_ID,
                definitionId: DEFINITION_ID,
              },
            ),
          )
          .toEqual({
            root: [
              `${AGENT_SUBGRAPH_HOST_ID}:${DEFINITION_ID}`,
              `${AGENT_STALE_ROOT_SOURCE_ID}:AgentClipSource`,
            ].sort(),
            interiorPrompt: 'CLIPTextEncode',
          })
      })
    }
  },
)
