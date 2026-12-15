import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

import workflow from '@e2e/assets/subgraphs/agent-promoted-reorder.json' with { type: 'json' }
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi,
  mockWorkflowPersistence
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { agentSubgraphNodeDefs } from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { TestIds } from '@e2e/fixtures/selectors'
import { dragByIndex } from '@e2e/fixtures/utils/dragAndDrop'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'

async function setupSubgraph(page: Page, agentFlagEnabled: boolean) {
  const workflowId = workflow.id
  const nodeId = workflow.nodes[0].id
  const host = new HostDoc(workflowId, workflow, { types: {} })
  const socket = new AgentFollowerHostSocket(page, workflowId, host)
  await socket.install()
  await bootAgentApp(page, agentFlagEnabled, {
    objectInfo: agentSubgraphNodeDefs,
    beforeNavigate: async (page) => {
      await mockAgentTurnApi(page, {
        thread_id: 'a4cd869f-13b4-4fc5-bae6-83676868766f',
        message_id: '665c4c38-f29f-4f84-9b78-b84228336a70',
        workflow_id: workflowId
      })
      await mockWorkflowPersistence(page, workflowId)
    }
  })
  await loadSeedIntoActiveTab(page, workflow)
  const nodes = new VueNodeHelpers(page)
  const node = nodes.getNodeLocator(String(nodeId))
  const labels = node.getByTestId(TestIds.widgets.layoutFieldLabel)
  await expect(labels).toHaveText(['seed', 'steps'])
  async function sendRemoteValues() {
    const panel = new AgentPanel(page)
    await panel.open()
    await panel.sendMessage('Inspect the workflow')
    await socket.waitForSubscribe()
    socket.send(host.replaceOpaqueWidgetValues(nodeId, [42, 35]))
  }
  return { nodes, node, labels, sendRemoteValues }
}

test.describe(
  'Remote values on a root subgraph',
  {
    tag: ['@cloud', '@agent', '@subgraph', '@widget', '@vue-nodes'],
    annotation: {
      type: 'source',
      description: 'https://github.com/Comfy-Org/ComfyUI_frontend/pull/25583'
    }
  },
  () => {
    test('seed and steps keep their values with reordered inputs', async ({
      page,
      agentFlagEnabled
    }) => {
      const { nodes, node, labels, sendRemoteValues } = await setupSubgraph(
        page,
        agentFlagEnabled
      )
      await (await nodes.getFixtureByTitle('New Subgraph')).select()
      await page.getByRole('button', { name: 'Edit Subgraph Widgets' }).click()
      await dragByIndex(
        page.getByTestId(TestIds.subgraphEditor.widgetItem),
        0,
        1
      )
      await expect(labels).toHaveText(['steps', 'seed'])

      await sendRemoteValues()
      await expect
        .soft(node.getByRole('spinbutton', { name: 'seed', exact: true }))
        .toHaveValue('42')
      await expect
        .soft(node.getByRole('spinbutton', { name: 'steps', exact: true }))
        .toHaveValue('35')

      await expect(labels).toHaveText(['steps', 'seed'])
      await expect(labels.first()).toBeVisible()
      await expect(labels.last()).toBeVisible()
    })

    test('seed and steps keep their values with unchanged inputs', async ({
      page,
      agentFlagEnabled
    }) => {
      const { node, labels, sendRemoteValues } = await setupSubgraph(
        page,
        agentFlagEnabled
      )

      await sendRemoteValues()
      await expect
        .soft(node.getByRole('spinbutton', { name: 'seed', exact: true }))
        .toHaveValue('42')
      await expect
        .soft(node.getByRole('spinbutton', { name: 'steps', exact: true }))
        .toHaveValue('35')

      await expect(labels).toHaveText(['seed', 'steps'])
      await expect(labels.first()).toBeVisible()
      await expect(labels.last()).toBeVisible()
    })
  }
)
