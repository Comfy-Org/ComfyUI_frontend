import subgraphWorkflow from '@e2e/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json' with { type: 'json' }
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi,
  mockWorkflowPersistence,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import {
  declaredHostSeed,
  demotedHostCatalog,
  demotedHostDocSeed,
  demotedHostDocText,
  demotedHostEditedText,
  demotedHostMessageId,
  demotedHostThreadId,
  demotedHostWorkflowId,
} from '@e2e/fixtures/data/agent/agentFollowerDemotedHostInput'
import {
  AGENT_SUBGRAPH_HOST_ID,
  agentSubgraphNodeDefs,
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { withPositionalHostValues } from '@e2e/fixtures/data/agent/promotedExtraStoredValue'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { subgraphHostWidgets } from '@e2e/fixtures/utils/subgraphHostInputs'
import { expect } from '@playwright/test'

const MISMATCH = /\bagent_graph_host_widgets_mismatch(?!\w)/
const EDITED_SEED = 8

test.describe(
  'FRONT-5458: Agent follower refuses a subgraph host value array far longer than its promoted widgets',
  {
    tag: ['@cloud', '@agent', '@subgraph', '@widget'],
    annotation: [
      {
        type: 'issue',
        description: 'https://linear.app/comfyorg/issue/FRONT-5458',
      },
      {
        type: 'source',
        description:
          'https://github.com/Comfy-Org/ComfyUI_frontend/pull/25973#discussion_r5038585161',
      },
    ],
  },
  () => {
    test('a 200-value host array leaves the promoted widgets unchanged', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90_000)
      const host = new HostDoc(
        demotedHostWorkflowId,
        withPositionalHostValues(declaredHostSeed(), 2),
        demotedHostCatalog,
      )
      const hostSocket = new AgentFollowerHostSocket(
        page,
        demotedHostWorkflowId,
        host,
      )
      await hostSocket.install()
      await bootAgentApp(page, agentFlagEnabled, {
        objectInfo: agentSubgraphNodeDefs,
        beforeNavigate: async (page) => {
          await mockAgentTurnApi(page, {
            message_id: demotedHostMessageId,
            thread_id: demotedHostThreadId,
            workflow_id: demotedHostWorkflowId,
          })
          await mockWorkflowPersistence(page, demotedHostWorkflowId)
        },
      })
      await loadSeedIntoActiveTab(page, subgraphWorkflow)

      const mismatchReports: string[] = []
      page.on('console', (message) => {
        if (MISMATCH.test(message.text())) mismatchReports.push(message.text())
      })

      await test.step('the agent binds and the document values land', async () => {
        const agentPanel = new AgentPanel(page)
        await agentPanel.open()
        await agentPanel.sendMessage('Have a look at this workflow')
        await hostSocket.waitForSubscribe()
        await expect
          .poll(() => subgraphHostWidgets(page, AGENT_SUBGRAPH_HOST_ID))
          .toEqual([
            ['text', demotedHostDocText],
            ['seed', demotedHostDocSeed],
          ])
      })

      await test.step('control: a two-value host array lands on both widgets', async () => {
        hostSocket.send(
          host.replaceOpaqueWidgetValues(AGENT_SUBGRAPH_HOST_ID, [
            demotedHostEditedText,
            EDITED_SEED,
          ]),
        )
        await expect
          .poll(() => subgraphHostWidgets(page, AGENT_SUBGRAPH_HOST_ID))
          .toEqual([
            ['text', demotedHostEditedText],
            ['seed', EDITED_SEED],
          ])
        expect(mismatchReports).toEqual([])
      })

      await test.step('a 200-value host array is refused and reported once', async () => {
        hostSocket.send(
          host.replaceOpaqueWidgetValues(
            AGENT_SUBGRAPH_HOST_ID,
            Array.from({ length: 200 }, (_, index) => 987_000 + index),
          ),
        )
        await expect.poll(() => mismatchReports.length).toBe(1)
        expect(await subgraphHostWidgets(page, AGENT_SUBGRAPH_HOST_ID)).toEqual(
          [
            ['text', demotedHostEditedText],
            ['seed', EDITED_SEED],
          ],
        )
        expect(mismatchReports).toHaveLength(1)
      })
    })
  },
)
