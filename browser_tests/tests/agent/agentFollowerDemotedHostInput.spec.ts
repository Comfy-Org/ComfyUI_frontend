import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'

import subgraphWorkflow from '@e2e/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json' with { type: 'json' }
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi,
  mockWorkflowPersistence
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import {
  AGENT_SUBGRAPH_HOST_ID,
  AGENT_SUBGRAPH_INITIAL_TEXT,
  agentSubgraphNodeDefs
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'

const WORKFLOW_ID = 'c2827000-0000-4000-8000-000000000001'
const MESSAGE_ID = 'c2827000-0000-4000-8000-000000000002'
const THREAD_ID = 'c2827000-0000-4000-8000-000000000003'
const EDITED_TEXT = 'a photo of a lighthouse'

const catalog: WidgetCatalog = {
  types: {
    AgentClipSource: { widget_order: [] },
    CLIPTextEncode: { widget_order: ['text'] },
    KSampler: {
      widget_order: [
        'seed',
        'control_after_generate',
        'steps',
        'cfg',
        'sampler_name',
        'scheduler',
        'denoise'
      ]
    }
  }
}

/**
 * The saved workflow as the cloud doc host mints it: the subgraph host is
 * uncatalogued, so the host declares its promoted values by name (schema A24),
 * keyed `text` and `seed`.
 */
function declaredHostSeed(): WorkflowJSON {
  const seed = structuredClone(subgraphWorkflow) as WorkflowJSON
  for (const node of seed.nodes) {
    if (String(node.id) === String(AGENT_SUBGRAPH_HOST_ID))
      Object.assign(node, { widgets_values_form: { order: ['text', 'seed'] } })
  }
  return seed
}

/** The person removes the `seed` input from the subgraph after the save. */
function demoteSeed(page: Page): Promise<void> {
  return page.evaluate((hostId) => {
    const host = window.app!.graph.nodes.find(
      ({ id }) => String(id) === String(hostId)
    )
    if (!host?.isSubgraphNode()) throw new Error('no subgraph host')
    const seed = host.subgraph.inputs.find(({ name }) => name === 'seed')
    if (!seed) throw new Error('subgraph has no seed input')
    host.subgraph.removeInput(seed)
  }, AGENT_SUBGRAPH_HOST_ID)
}

function hostWidgets(page: Page): Promise<[string, unknown][]> {
  return page.evaluate(
    (hostId) =>
      (
        window.app!.graph.nodes.find(({ id }) => String(id) === String(hostId))
          ?.widgets ?? []
      ).map((widget): [string, unknown] => [widget.name, widget.value]),
    AGENT_SUBGRAPH_HOST_ID
  )
}

test.describe(
  'PM-2827: Agent follower on a subgraph host whose seed input was removed',
  {
    tag: ['@cloud', '@agent', '@subgraph', '@widget'],
    annotation: {
      type: 'source',
      description: 'https://linear.app/comfyorg/issue/PM-2827'
    }
  },
  () => {
    test('a stale seed value is dropped quietly and the next turn still sends the canvas', async ({
      page,
      agentFlagEnabled
    }) => {
      test.setTimeout(90_000)
      const host = new HostDoc(WORKFLOW_ID, declaredHostSeed(), catalog)
      const hostSocket = new AgentFollowerHostSocket(page, WORKFLOW_ID, host)
      await hostSocket.install()

      await bootAgentApp(page, agentFlagEnabled, {
        objectInfo: agentSubgraphNodeDefs,
        beforeNavigate: async (page) => {
          await mockAgentTurnApi(page, {
            message_id: MESSAGE_ID,
            thread_id: THREAD_ID,
            workflow_id: WORKFLOW_ID
          })
          await mockWorkflowPersistence(page, WORKFLOW_ID)
        }
      })
      await loadSeedIntoActiveTab(page, subgraphWorkflow)
      await demoteSeed(page)
      expect((await hostWidgets(page)).map(([name]) => name)).toEqual(['text'])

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
          agentPanel.root.getByText('Have a look at this workflow').first()
        ).toBeVisible()
        hostSocket.send({
          type: 'agent_message_done',
          data: { message_id: MESSAGE_ID, thread_id: THREAD_ID }
        })
        await hostSocket.waitForSubscribe()
      })

      await test.step('a later write to the remaining promoted widget lands', async () => {
        hostSocket.send(
          host.setDocumentWidget(AGENT_SUBGRAPH_HOST_ID, 'text', EDITED_TEXT)
        )
        await expect
          .poll(() => hostWidgets(page))
          .toEqual([['text', EDITED_TEXT]])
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

    test('positive control: the initial text still applies and stays intact', async ({
      page,
      agentFlagEnabled
    }) => {
      test.setTimeout(60_000)
      const host = new HostDoc(WORKFLOW_ID, declaredHostSeed(), catalog)
      const hostSocket = new AgentFollowerHostSocket(page, WORKFLOW_ID, host)
      await hostSocket.install()
      await bootAgentApp(page, agentFlagEnabled, {
        objectInfo: agentSubgraphNodeDefs,
        beforeNavigate: async (page) => {
          await mockAgentTurnApi(page, {
            message_id: MESSAGE_ID,
            thread_id: THREAD_ID,
            workflow_id: WORKFLOW_ID
          })
          await mockWorkflowPersistence(page, WORKFLOW_ID)
        }
      })
      await loadSeedIntoActiveTab(page, subgraphWorkflow)
      const agentPanel = new AgentPanel(page)
      await agentPanel.open()
      await agentPanel.sendMessage('Have a look at this workflow')
      await hostSocket.waitForSubscribe()
      await expect
        .poll(() => hostWidgets(page))
        .toEqual([
          ['text', AGENT_SUBGRAPH_INITIAL_TEXT],
          ['seed', 0]
        ])
    })
  }
)
