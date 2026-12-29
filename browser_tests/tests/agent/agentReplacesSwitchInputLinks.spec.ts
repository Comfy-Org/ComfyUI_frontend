import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  BLANK_WORKFLOW,
  agentTest as test,
  bootAgentApp,
  loadIntoBootWorkflow,
  mockAgentTurnApi,
  mockWorkflowPersistence,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import type { RecordedGraphOperation } from '@e2e/fixtures/data/agent/recordedGraphOperation'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import { expect } from '@playwright/test'

const WORKFLOW_ID = '0d0f6a3e-4c1b-4b51-8f0e-7a2f5c9d1e10'
const THREAD_ID = '0d0f6a3e-4c1b-4b51-8f0e-7a2f5c9d1e11'
const MESSAGE_ID = '0d0f6a3e-4c1b-4b51-8f0e-7a2f5c9d1e12'

const INT_TYPE = 'AgentSwitchInt'
const FLOAT_TYPE = 'AgentSwitchFloat'
const SWITCH_TYPE = 'AgentSwitch'
const INT_NODES = [1, 2]
const FLOAT_NODES = [3, 4]
const SWITCH_NODE = 9
const SWITCH_INPUTS = ['on_false', 'on_true']

const catalog: WidgetCatalog = {
  types: {
    [INT_TYPE]: { widget_order: [] },
    [FLOAT_TYPE]: { widget_order: [] },
    [SWITCH_TYPE]: { widget_order: [] },
  },
}

function nodeDef(name: string, output: string): ComfyNodeDef {
  return {
    name,
    display_name: name,
    description: '',
    category: 'testing',
    python_module: 'testing',
    output_node: false,
    output: [output],
    output_is_list: [false],
    output_name: [output],
    input: {},
    input_order: {},
  }
}

const matchTypeInput: [string, Record<string, unknown>] = [
  'COMFY_MATCHTYPE_V3',
  { template: { template_id: 'switch', allowed_types: '*' } },
]

const nodeDefs: Record<string, ComfyNodeDef> = {
  [INT_TYPE]: nodeDef(INT_TYPE, 'INT'),
  [FLOAT_TYPE]: nodeDef(FLOAT_TYPE, 'FLOAT'),
  [SWITCH_TYPE]: {
    ...nodeDef(SWITCH_TYPE, 'COMFY_MATCHTYPE_V3'),
    output_matchtypes: ['switch'],
    input: {
      required: { on_false: matchTypeInput, on_true: matchTypeInput },
    },
    input_order: { required: SWITCH_INPUTS },
  },
}

const intLinkId = (slot: number) => 21 + slot
const floatLinkId = (slot: number) => 31 + slot

function sourceNode(
  id: number,
  type: string,
  output: string,
  links: number[] = [],
) {
  return {
    id,
    type,
    pos: [80, 120 * id],
    size: [200, 60],
    flags: {},
    order: 0,
    mode: 0,
    inputs: [],
    outputs: [{ name: output, type: output, links }],
    properties: {},
    widgets_values: [],
  }
}

const seed: WorkflowJSON = {
  nodes: [
    ...INT_NODES.map((id, slot) =>
      sourceNode(id, INT_TYPE, 'INT', [intLinkId(slot)]),
    ),
    ...FLOAT_NODES.map((id) => sourceNode(id, FLOAT_TYPE, 'FLOAT')),
    {
      id: SWITCH_NODE,
      type: SWITCH_TYPE,
      pos: [480, 280],
      size: [240, 100],
      flags: {},
      order: 1,
      mode: 0,
      inputs: SWITCH_INPUTS.map((name, slot) => ({
        name,
        type: 'INT',
        link: intLinkId(slot),
      })),
      outputs: [{ name: 'output', type: 'INT', links: [] }],
      properties: {},
      widgets_values: [],
    },
  ],
  links: INT_NODES.map((id, slot) => [
    intLinkId(slot),
    id,
    0,
    SWITCH_NODE,
    slot,
    'INT',
  ]),
  groups: [],
  config: {},
  extra: {},
  version: 0.4,
}

const connectFloats: RecordedGraphOperation[] = FLOAT_NODES.map((id, slot) => ({
  op: 'connect',
  link_id: floatLinkId(slot),
  from_node: id,
  from_slot: 0,
  to_node: SWITCH_NODE,
  to_slot: slot,
  link_type: 'FLOAT',
}))

test(
  'an agent edit that moves both Switch inputs from INT to FLOAT keeps them connected',
  { tag: ['@cloud', '@agent', '@canvas', '@vue-nodes'] },
  async ({ page, agentFlagEnabled }) => {
    const host = new HostDoc(WORKFLOW_ID, seed, catalog)
    const hostSocket = new AgentFollowerHostSocket(page, WORKFLOW_ID, host)
    await hostSocket.install()
    await bootAgentApp(page, agentFlagEnabled, {
      objectInfo: nodeDefs,
      beforeNavigate: async (page) => {
        await mockAgentTurnApi(page, {
          thread_id: THREAD_ID,
          message_id: MESSAGE_ID,
          workflow_id: WORKFLOW_ID,
        })
        await mockWorkflowPersistence(page, WORKFLOW_ID)
      },
    })
    await loadIntoBootWorkflow(page, BLANK_WORKFLOW)
    const agentPanel = new AgentPanel(page)
    await agentPanel.open()
    await agentPanel.sendMessage('feed the switch from the Float nodes')
    await hostSocket.waitForSubscribe()

    const vueNodes = new VueNodeHelpers(page)
    const connectedSourceIds = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('[data-node-id]')]
          .filter((node) =>
            node.querySelector('.lg-slot--output.lg-slot--connected'),
          )
          .map((node) => Number(node.getAttribute('data-node-id')))
          .toSorted((a, b) => a - b),
      )
    const connectedSwitchInputs = vueNodes
      .getNodeLocator(String(SWITCH_NODE))
      .locator('.lg-slot--input.lg-slot--connected')
    await expect(connectedSwitchInputs).toHaveCount(SWITCH_INPUTS.length)
    await expect.poll(connectedSourceIds).toEqual(INT_NODES)

    hostSocket.send(host.apply(connectFloats))

    await expect.poll(connectedSourceIds).toEqual(FLOAT_NODES)
    await expect(connectedSwitchInputs).toHaveCount(SWITCH_INPUTS.length)
  },
)
