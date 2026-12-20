import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'
import type { ComfyNodeDef, InputSpec } from '@comfyorg/object-info-parser'
import type { AgentRunModePreference } from '@/workbench/extensions/agent/schemas/agentApiSchema'

import {
  agentTest as test,
  bootAgentApp,
  mockWorkflowPersistence,
} from '@e2e/fixtures/agentPanelFixture'
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import type { RecordedGraphOperation } from '@e2e/fixtures/data/agent/recordedGraphOperation'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import { emptyAgentThreadList } from '@e2e/fixtures/data/agent/agentThreadList'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import enMessages from '@/locales/en/main.json' with { type: 'json' }

/**
 * FRONT-5195 (Sentry CLOUD-FRONTEND-PROD-3T1): an Agent turn added a Pad Image
 * set to "pad by multiplier" and then set its fill color. The node came up
 * with no fill-color controls, so the color was dropped. Two DynamicCombos sit
 * side by side; the first one switching option during node creation shifted
 * the second one's value off its widget.
 *
 * FRONT-5195: https://linear.app/comfyorg/issue/FRONT-5195
 */

const NODE_TYPE = 'TestPadImageNode'
const NODE_ID = 611
const WORKFLOW_ID = '6a1f3c2e-8b4d-4f7a-9c1e-2d3b4a5c6e7f'
const THREAD_ID = 'b1c2d3e4-f5a6-4b7c-8d9e-0f1a2b3c4d5e'
const MESSAGE_ID = 'e5d4c3b2-a1f0-4e9d-8c7b-6a5f4e3d2c1b'
const PAD_BY = 'pad by multiplier'
const FILL = '#ff8800'

function int(value: number): InputSpec {
  return ['INT', { default: value, min: 0, max: 4096, step: 1 }]
}

const nodeDef: ComfyNodeDef = {
  name: NODE_TYPE,
  display_name: 'Test Pad Image',
  description: '',
  category: 'test',
  python_module: 'test',
  output_node: false,
  output: ['IMAGE'],
  output_is_list: [false],
  output_name: ['IMAGE'],
  input: {
    required: {
      padding_type: [
        'COMFY_DYNAMICCOMBO_V3',
        {
          options: [
            {
              key: 'pad dimensions',
              inputs: {
                required: {
                  left: int(0),
                  top: int(0),
                  right: int(0),
                  bottom: int(0),
                },
              },
            },
            {
              key: PAD_BY,
              inputs: {
                required: {
                  multiplier: [
                    'FLOAT',
                    { default: 1, min: 1, max: 8, step: 0.01 },
                  ],
                },
              },
            },
          ],
        },
      ],
      padding_style: [
        'COMFY_DYNAMICCOMBO_V3',
        {
          options: [
            {
              key: 'color',
              inputs: {
                required: {
                  color: ['COLOR', { default: '#000000' }],
                  feathering: int(0),
                },
              },
            },
            { key: 'mirror image', inputs: { required: {} } },
          ],
        },
      ],
    },
  },
  input_order: { required: ['padding_type', 'padding_style'] },
}

const catalog: WidgetCatalog = {
  types: {
    [NODE_TYPE]: {
      widget_order: ['padding_type', 'padding_style'],
      dynamic_combos: {
        padding_type: {
          default: 'pad dimensions',
          options: {
            'pad dimensions': {
              widgets: [
                'padding_type.left',
                'padding_type.top',
                'padding_type.right',
                'padding_type.bottom',
              ],
              defaults: {
                'padding_type.left': 0,
                'padding_type.top': 0,
                'padding_type.right': 0,
                'padding_type.bottom': 0,
              },
            },
            [PAD_BY]: {
              widgets: ['padding_type.multiplier'],
              defaults: { 'padding_type.multiplier': 1 },
            },
          },
        },
        padding_style: {
          default: 'color',
          options: {
            color: {
              widgets: ['padding_style.color', 'padding_style.feathering'],
              defaults: {
                'padding_style.color': '#000000',
                'padding_style.feathering': 0,
              },
            },
            'mirror image': { widgets: [], defaults: {} },
          },
        },
      },
    },
  },
}

const seed: WorkflowJSON = {
  nodes: [],
  links: [],
  groups: [],
  config: {},
  extra: {},
  version: 0.4,
}

function addPadImage(
  size: [number, number],
  widgetsValues: unknown[],
): RecordedGraphOperation {
  return {
    op: 'add_node',
    node_id: NODE_ID,
    class_type: NODE_TYPE,
    pos: [0, 0],
    node: {
      id: NODE_ID,
      type: NODE_TYPE,
      pos: [0, 0],
      size,
      mode: 0,
      flags: {},
      order: 0,
      inputs: [],
      outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [] }],
      properties: {},
      widgets_values: widgetsValues,
    },
  }
}

async function bootWithAgentHost(page: Page) {
  await page.route('**/api/object_info', (route) =>
    route.fulfill(jsonRoute({ [NODE_TYPE]: nodeDef })),
  )

  const host = new HostDoc(WORKFLOW_ID, seed, catalog)
  const hostSocket = new AgentFollowerHostSocket(page, WORKFLOW_ID, host)
  await hostSocket.install()

  const threadList = emptyAgentThreadList()
  await page.route('**/api/agent/threads?*', (route) =>
    route.fulfill(jsonRoute(threadList)),
  )
  const runModePreference: AgentRunModePreference = {
    mode: 'ask_approval',
    credit_limit: null,
  }
  await page.route('**/api/agent/run-mode', (route) =>
    route.fulfill(jsonRoute(runModePreference)),
  )
  await page.route('**/api/agent/threads/*/messages', (route) => {
    if (route.request().method() !== 'POST') return route.fulfill(jsonRoute([]))
    return route.fulfill({
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({
        thread_id: THREAD_ID,
        message_id: MESSAGE_ID,
        workflow_id: WORKFLOW_ID,
      }),
    })
  })

  await bootAgentApp(page, true, {
    objectInfo: 'server',
    settings: {
      'Comfy.VueNodes.Enabled': true,
      'Comfy.Graph.CanvasInfo': false,
    },
  })

  await mockWorkflowPersistence(page, WORKFLOW_ID)

  const vueNodes = new VueNodeHelpers(page)
  const agentPanel = new AgentPanel(page)
  const panel = agentPanel.root

  await test.step('send a turn so the session binds the workflow', async () => {
    await agentPanel.open()
    await agentPanel.composer.fill('pad this image with an orange border')
    await panel.getByRole('button', { name: enMessages.agent.send }).click()
    await hostSocket.waitForSubscribe()
  })

  return { host, hostSocket, vueNodes }
}

test.describe(
  'Agent turn that adds Pad Image and sets its fill color',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test('shows the fill color the Agent set', async ({ page }) => {
      test.setTimeout(60_000)
      const { host, hostSocket, vueNodes } = await bootWithAgentHost(page)

      await test.step('the Agent adds Pad Image and sets the fill color', async () => {
        hostSocket.send(
          host.apply([
            addPadImage([300, 200], [PAD_BY, 1.5, 'color', '#000000', 0]),
            {
              op: 'set_widget',
              node_id: NODE_ID,
              widget: 'padding_style.color',
              value: FILL,
            },
          ]),
        )
      })

      const node = vueNodes.getNodeLocator(String(NODE_ID))
      await expect(node).toBeVisible()
      await expect(
        node.getByRole('combobox', { name: 'padding_type' }),
      ).toContainText(PAD_BY)
      await expect(
        node.getByRole('spinbutton', { name: 'multiplier' }),
      ).toHaveValue('1.50')
      await expect(
        node.getByRole('combobox', { name: 'padding_style' }),
      ).toContainText('color')
      await expect(
        node.getByRole('button', { name: 'color', exact: true }),
      ).toContainText(FILL)
    })

    test('keeps the height the Agent gave a node created on a non-default padding style', async ({
      page,
    }) => {
      test.setTimeout(60_000)
      const { host, hostSocket, vueNodes } = await bootWithAgentHost(page)

      await test.step('the Agent adds a tall Pad Image set to mirror image', async () => {
        hostSocket.send(
          host.apply([addPadImage([300, 600], [PAD_BY, 1.5, 'mirror image'])]),
        )
      })

      const node = vueNodes.getNodeLocator(String(NODE_ID))
      await expect(
        node.getByRole('combobox', { name: 'padding_style' }),
      ).toContainText('mirror image')
      await expect
        .poll(async () => (await node.boundingBox())?.height ?? 0)
        .toBeGreaterThan(500)
    })
  },
)
