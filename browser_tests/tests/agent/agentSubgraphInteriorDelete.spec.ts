import { expect } from '@playwright/test'

import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'

import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi,
  mockWorkflowPersistence
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import {
  AGENT_SUBGRAPH_HOST_ID,
  AGENT_SUBGRAPH_INTERIOR_TEXT_NODE_ID,
  AGENT_SUBGRAPH_WORKFLOW_ID,
  agentSubgraphHostDoc,
  agentSubgraphNodeDefs
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import subgraphWorkflow from '@e2e/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json' with { type: 'json' }

const HOST_ID = String(AGENT_SUBGRAPH_HOST_ID)
const INTERIOR_ID = String(AGENT_SUBGRAPH_INTERIOR_TEXT_NODE_ID)

// Source: https://github.com/Comfy-Org/ComfyUI_frontend/pull/25187
// (review https://github.com/Comfy-Org/ComfyUI_frontend/pull/25187#discussion_r4849027453).
// Before that PR a node deleted inside a subgraph had no wire op: it vanished
// from the canvas but stayed in the shared document, so the next sync or
// reload brought it back.
test.describe(
  'Agent subgraph-interior node delete',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  () => {
    test('a node deleted inside the sole host reaches the shared document', async ({
      page,
      agentFlagEnabled
    }) => {
      test.setTimeout(60_000)
      const host = agentSubgraphHostDoc()
      const hostSocket = new AgentFollowerHostSocket(
        page,
        AGENT_SUBGRAPH_WORKFLOW_ID,
        host,
        'hold'
      )
      await hostSocket.install()
      const nodes = new VueNodeHelpers(page)

      function documentInteriorIds(): string[] {
        const { definitions } = zComfyWorkflow.parse(host.projection())
        return (definitions?.subgraphs ?? []).flatMap((definition) =>
          definition.nodes.map(({ id }) => String(id))
        )
      }
      expect(documentInteriorIds()).toContain(INTERIOR_ID)

      await test.step('open the bound workflow', async () => {
        await page.setViewportSize({ width: 1920, height: 1280 })
        await bootAgentApp(page, agentFlagEnabled, {
          onboardingCompleted: true,
          settings: { 'Comfy.VueNodes.Enabled': true },
          objectInfo: agentSubgraphNodeDefs,
          beforeNavigate: async (page) => {
            await mockAgentTurnApi(page, {
              message_id: '25187000-0000-4000-8000-000000000002',
              thread_id: '25187000-0000-4000-8000-000000000003',
              workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID
            })
            await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
          }
        })
        await loadSeedIntoActiveTab(page, subgraphWorkflow)
        const agentPanel = new AgentPanel(page)
        await agentPanel.open()
        await agentPanel.sendMessage('Edit inside the subgraph')
        await hostSocket.waitForSubscribe()
        await expect(nodes.getNodeLocator(HOST_ID)).toBeVisible()
      })

      await test.step('the user deletes a node inside the subgraph', async () => {
        await nodes.enterSubgraph(HOST_ID)
        await expect(nodes.getNodeLocator(INTERIOR_ID)).toBeVisible()
        await nodes.deleteNode(INTERIOR_ID)
        await expect(nodes.getNodeLocator(INTERIOR_ID)).toBeHidden()
      })

      await test.step('the delete is sent routed through the host', async () => {
        await expect
          .poll(() =>
            hostSocket
              .heldClientOps()
              .filter(({ op }) => op === 'delete_node')
              .map((op) => ({
                node_id: 'node_id' in op ? String(op.node_id) : null,
                path: 'path' in op ? op.path : undefined
              }))
          )
          .toEqual([{ node_id: INTERIOR_ID, path: [HOST_ID] }])
      })

      await test.step('the document accepts it and drops the node', async () => {
        while (hostSocket.heldClientOps().length > 0)
          hostSocket.releaseHeldClientOps()
        expect(
          hostSocket
            .humanOpOutcomes()
            .filter(({ outcome }) => outcome === 'rejected')
        ).toEqual([])
        expect(documentInteriorIds()).not.toContain(INTERIOR_ID)
        await expect(nodes.getNodeLocator(INTERIOR_ID)).toBeHidden()
      })
    })
  }
)
