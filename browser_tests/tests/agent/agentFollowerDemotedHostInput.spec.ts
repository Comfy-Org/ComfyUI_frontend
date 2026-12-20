import { expect } from '@playwright/test'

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
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import {
  removeSubgraphInput,
  subgraphHostWidgets,
} from '@e2e/fixtures/utils/subgraphHostInputs'

test.describe(
  'PM-2827: Agent follower on a subgraph host whose seed input was removed',
  {
    tag: ['@cloud', '@agent', '@subgraph', '@widget'],
    annotation: {
      type: 'source',
      description: 'https://linear.app/comfyorg/issue/PM-2827',
    },
  },
  () => {
    let host: HostDoc
    let hostSocket: AgentFollowerHostSocket

    test.beforeEach(async ({ page, agentFlagEnabled }) => {
      host = new HostDoc(
        demotedHostWorkflowId,
        declaredHostSeed(),
        demotedHostCatalog,
      )
      hostSocket = new AgentFollowerHostSocket(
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
    })

    test('a stale seed value is dropped quietly and the next turn still sends the canvas', async ({
      page,
    }) => {
      test.setTimeout(90_000)
      await removeSubgraphInput(page, AGENT_SUBGRAPH_HOST_ID, 'seed')
      expect(
        (await subgraphHostWidgets(page, AGENT_SUBGRAPH_HOST_ID)).map(
          ([name]) => name,
        ),
      ).toEqual(['text'])

      const missingWidgetReports: string[] = []
      page.on('console', (message) => {
        if (/\bagent_graph_widget_missing(?!\w)/.test(message.text()))
          missingWidgetReports.push(message.text())
      })
      const postedTurns: { draft?: unknown }[] = []
      page.on('request', (request) => {
        if (
          request.method() === 'POST' &&
          /\/api\/agent\/threads\/[^/]+\/messages$/.test(request.url())
        )
          postedTurns.push(request.postDataJSON() as { draft?: unknown })
      })

      const agentPanel = new AgentPanel(page)

      await test.step('the agent binds and catches up on the saved document', async () => {
        await agentPanel.open()
        await agentPanel.sendMessage('Have a look at this workflow')
        await expect(
          agentPanel.root.getByText('Have a look at this workflow').first(),
        ).toBeVisible()
        hostSocket.send({
          type: 'agent_message_done',
          data: {
            message_id: demotedHostMessageId,
            thread_id: demotedHostThreadId,
          },
        })
        await hostSocket.waitForSubscribe()
      })

      await test.step('a later write to the remaining promoted widget lands', async () => {
        hostSocket.send(
          host.setDocumentWidget(
            AGENT_SUBGRAPH_HOST_ID,
            'text',
            demotedHostEditedText,
          ),
        )
        await expect
          .poll(() => subgraphHostWidgets(page, AGENT_SUBGRAPH_HOST_ID))
          .toEqual([['text', demotedHostEditedText]])
      })

      await test.step('the removed seed is not reported as a missing widget', () => {
        expect.soft(missingWidgetReports).toEqual([])
      })

      await test.step('the next turn still sends the canvas to the agent', async () => {
        const before = postedTurns.length
        await agentPanel.sendMessage('Now change the prompt')
        await expect.poll(() => postedTurns.length).toBe(before + 1)
        expect(postedTurns.at(-1)?.draft).toBeDefined()
      })
    })

    test('positive control: the document values land on an intact host', async ({
      page,
    }) => {
      test.setTimeout(60_000)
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
  },
)
