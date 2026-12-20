import { expect, mergeTests } from '@playwright/test'

import type { WorkflowJSON } from '@comfyorg/comfy-multi-player'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'

import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import {
  BLANK_WORKFLOW,
  agentTest,
  bootAgentApp,
  loadIntoBootWorkflow,
  mockAgentTurnApi,
  mockWorkflowPersistence,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { subscribeAgentWorkflow } from '@e2e/fixtures/utils/subscribeAgentWorkflow'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import { webSocketFixture } from '@e2e/fixtures/ws'

const test = mergeTests(agentTest, webSocketFixture)
test.use({ connectWebSocketToServer: false })

const NODE_TYPE = 'TestEmptySamplerCombo'
const NODE_ID = 501
const WORKFLOW_ID = '24862000-0000-4000-8000-000000000001'

const nodeDef: ComfyNodeDef = {
  name: NODE_TYPE,
  display_name: 'Test Empty Sampler Combo',
  description: '',
  category: 'testing',
  python_module: 'test',
  output_node: false,
  input: {
    required: {
      sampler: [[], { forceInput: true }],
      steps: ['INT', { default: 20, min: 1, max: 100 }],
    },
  },
  output: [],
  output_is_list: [],
  output_name: [],
}

const savedWorkflow: WorkflowJSON = {
  nodes: [
    {
      id: NODE_ID,
      type: NODE_TYPE,
      pos: [80, 120],
      size: [270, 120],
      flags: {},
      order: 0,
      mode: 0,
      inputs: [{ name: 'sampler', type: [], link: null }],
      outputs: [],
      properties: {},
      widgets_values: [37],
    },
  ],
  links: [],
  groups: [],
  config: {},
  extra: {},
  version: 0.4,
}

test(
  'keeps a node with an empty combo input when Agent opens a saved workflow',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  async ({ page, getAgentSocket, agentFlagEnabled }) => {
    test.setTimeout(60_000)

    await page.addInitScript(() => {
      localStorage.setItem('Comfy.Agent.CrdtFollower', 'true')
    })
    await bootAgentApp(page, agentFlagEnabled, {
      objectInfo: { [NODE_TYPE]: nodeDef },
      settings: { 'Comfy.VueNodes.Enabled': true },
      beforeNavigate: async (page) => {
        await mockAgentTurnApi(page, {
          workflow_id: WORKFLOW_ID,
          thread_id: '24862000-0000-4000-8000-000000000002',
          message_id: '24862000-0000-4000-8000-000000000003',
        })
        await mockWorkflowPersistence(page, WORKFLOW_ID)
      },
    })
    await loadIntoBootWorkflow(page, BLANK_WORKFLOW)

    const agentPanel = new AgentPanel(page)
    await agentPanel.open()
    const socket = await getAgentSocket()
    await subscribeAgentWorkflow({
      agentPanel,
      socket,
      workflowId: WORKFLOW_ID,
      prompt: 'Open my saved sampler workflow.',
    })
    const host = new HostDoc(WORKFLOW_ID, savedWorkflow, {
      types: { [NODE_TYPE]: { widget_order: ['steps'] } },
    })
    for (const frame of host.initialSync()) socket.send(JSON.stringify(frame))

    const node = new VueNodeHelpers(page).getNodeLocator(String(NODE_ID))
    await expect(
      node.getByText(nodeDef.display_name, { exact: true }),
    ).toBeVisible()
    await expect(node.getByText('sampler', { exact: true })).toBeVisible()
    await expect(node.getByRole('spinbutton', { name: 'steps' })).toHaveValue(
      '37',
    )
  },
)
