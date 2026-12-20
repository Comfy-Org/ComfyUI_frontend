import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'

import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  loadIntoBootWorkflow,
  mockAgentTurnApi,
  mockWorkflowPersistence,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { TestIds } from '@e2e/fixtures/selectors'
import { pinCanvasTransform } from '@e2e/fixtures/utils/pinCanvasTransform'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'

const WORKFLOW_ID = 'f18210000-0000-4000-8000-000000000001'
const MESSAGE_ID = 'f18210000-0000-4000-8000-000000000003'
const THREAD_ID = 'f18210000-0000-4000-8000-000000000004'

async function emptyCanvasPointBelow(
  page: Page,
  node: Locator,
): Promise<{ x: number; y: number }> {
  const box = await node.boundingBox()
  if (!box) throw new Error('the seed node is not on screen')
  const point = { x: box.x + box.width / 2, y: box.y + box.height + 160 }
  const viewport = page.viewportSize()
  if (!viewport) throw new Error('this spec needs a sized viewport')
  if (point.y > viewport.height - 80 || point.x > viewport.width - 80)
    throw new Error(
      `no empty canvas below the seed node: the aimed point is (${point.x}, ${point.y}) in a ${viewport.width}x${viewport.height}px viewport`,
    )
  return point
}

const ADDED_CLASS = 'UncataloguedDynamicGroup'
const SEED_CLASS = 'KSampler'
const SEED_NODE_ID = '1'

const nodeDefs: Record<string, ComfyNodeDef> = {
  [ADDED_CLASS]: {
    name: ADDED_CLASS,
    display_name: 'Uncatalogued Dynamic Group',
    description: '',
    category: 'testing',
    python_module: 'browser_tests.agent_crdt_rejected_node_add',
    output_node: false,
    input: {
      required: {
        rows: [
          'COMFY_DYNAMICGROUP_V3',
          {
            min: 1,
            max: 2,
            group_name: 'Row',
            template: {
              required: {
                value: ['STRING', { default: 'uncatalogued' }],
              },
            },
          },
        ],
      },
    },
    output: ['STRING'],
    output_is_list: [false],
    output_name: ['STRING'],
  },
  [SEED_CLASS]: {
    name: SEED_CLASS,
    display_name: 'KSampler',
    description: '',
    category: 'sampling',
    python_module: 'nodes',
    output_node: false,
    input: {
      required: {
        model: ['MODEL', { forceInput: true }],
        positive: ['CONDITIONING', { forceInput: true }],
        negative: ['CONDITIONING', { forceInput: true }],
        latent_image: ['LATENT', { forceInput: true }],
        seed: ['INT', { default: 0, min: 0, max: 2147483647 }],
        steps: ['INT', { default: 20, min: 1, max: 10000 }],
      },
    },
    output: ['LATENT'],
    output_is_list: [false],
    output_name: ['LATENT'],
  },
}

const catalog: WidgetCatalog = {
  types: { [SEED_CLASS]: { widget_order: ['seed', 'steps'] } },
}

const hostSeed: WorkflowJSON = {
  nodes: [
    {
      id: Number(SEED_NODE_ID),
      type: SEED_CLASS,
      pos: [120, 120],
      size: [260, 140],
      inputs: [
        { name: 'model', type: 'MODEL', link: null },
        { name: 'positive', type: 'CONDITIONING', link: null },
        { name: 'negative', type: 'CONDITIONING', link: null },
        { name: 'latent_image', type: 'LATENT', link: null },
      ],
      outputs: [{ name: 'LATENT', type: 'LATENT', links: [] }],
      widgets_values: [0, 20],
    },
  ],
  links: [],
}

const canvasSeed: ComfyWorkflowJSON = {
  last_node_id: Number(SEED_NODE_ID),
  last_link_id: 0,
  nodes: [
    {
      id: Number(SEED_NODE_ID),
      type: SEED_CLASS,
      pos: [120, 120],
      size: [260, 140],
      flags: {},
      order: 0,
      mode: 0,
      inputs: [
        { name: 'model', type: 'MODEL', link: null },
        { name: 'positive', type: 'CONDITIONING', link: null },
        { name: 'negative', type: 'CONDITIONING', link: null },
        { name: 'latent_image', type: 'LATENT', link: null },
      ],
      outputs: [{ name: 'LATENT', type: 'LATENT', links: [] }],
      properties: {},
      widgets_values: [0, 20],
    },
  ],
  links: [],
  version: 0.4,
}

function nodeIdsOfType(page: Page, type: string): Promise<string[]> {
  return page.evaluate(
    (nodeType) =>
      window
        .app!.graph.nodes.filter((node) => node.type === nodeType)
        .map((node) => String(node.id)),
    type,
  )
}

async function addThroughSearchBox(
  page: Page,
  type: string,
  at: { x: number; y: number },
): Promise<string> {
  const displayName = nodeDefs[type]?.display_name
  if (!displayName)
    throw new Error(
      `no mocked node def for ${type}, so its result row is unverifiable`,
    )
  await page.mouse.dblclick(at.x, at.y, { delay: 5 })
  const dialog = page.getByRole('search')
  const input = dialog.getByRole('combobox', { name: enMessages.g.addNode })
  await input.waitFor({ state: 'visible' })
  await input.fill(type)
  const results = dialog.getByTestId(TestIds.searchBoxV2.resultItem)
  await expect(results.first()).toContainText(displayName)
  await page.keyboard.press('Enter')
  await expect(dialog).toBeHidden()
  await page.mouse.click(at.x, at.y)

  const added = await nodeIdsOfType(page, type)
  if (added.length !== 1)
    throw new Error(
      `the search box add produced ${added.length} ${type} nodes, expected 1`,
    )
  return added[0]
}

test.describe(
  'a human node add the agent doc host refuses',
  { tag: ['@cloud', '@agent', '@canvas', '@node', '@vue-nodes'] },
  () => {
    test.describe.configure({ timeout: 90_000 })

    test('leaves the canvas and tells the person it was refused', async ({
      page,
      agentFlagEnabled,
      toast,
    }) => {
      const host = new HostDoc(WORKFLOW_ID, hostSeed, catalog)
      const hostSocket = new AgentFollowerHostSocket(
        page,
        WORKFLOW_ID,
        host,
        'hold',
      )
      await hostSocket.install()

      await page.setViewportSize({ width: 1920, height: 1280 })
      await bootAgentApp(page, agentFlagEnabled, {
        settings: {
          'Comfy.Graph.CanvasInfo': false,
          'Comfy.NodeSearchBoxImpl': 'default',
          'Comfy.NodeSearchBoxImpl.FollowCursor': true,
        },
        objectInfo: nodeDefs,
        beforeNavigate: async (page) => {
          await mockAgentTurnApi(page, {
            message_id: MESSAGE_ID,
            thread_id: THREAD_ID,
            workflow_id: WORKFLOW_ID,
          })
          await mockWorkflowPersistence(page, WORKFLOW_ID)
        },
      })
      await loadIntoBootWorkflow(page, canvasSeed)

      const vueNodes = new VueNodeHelpers(page)
      const agentPanel = new AgentPanel(page)
      await agentPanel.open()
      await agentPanel.sendMessage('Have a look at this workflow')
      await hostSocket.waitForSubscribe()
      const seedNode = vueNodes.getNodeLocator(SEED_NODE_ID)
      await expect(seedNode).toBeVisible()
      await pinCanvasTransform(page)
      const addAt = await emptyCanvasPointBelow(page, seedNode)

      const addedNodeId =
        await test.step('the person adds a node and sees it on the canvas', async () => {
          const addedNodeId = await addThroughSearchBox(
            page,
            ADDED_CLASS,
            addAt,
          )
          await expect(vueNodes.getNodeLocator(addedNodeId)).toBeVisible()
          await expect
            .poll(() =>
              hostSocket
                .heldClientOps()
                .map((op) => op.op)
                .filter((op) => op === 'add_node'),
            )
            .toEqual(['add_node'])
          return addedNodeId
        })

      await test.step('the host refuses the add', async () => {
        const released = hostSocket.releaseHeldClientOps()
        expect(released.map((op) => op.op)).toContain('add_node')
        await expect
          .poll(() => hostSocket.humanOpOutcomes())
          .toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                outcome: 'rejected',
                reason: expect.objectContaining({
                  code: 'uncatalogued_widget_write',
                }),
              }),
            ]),
          )
      })

      await test.step('the person is told the edit was refused', async () => {
        const rejectionToast = toast.withText(
          `${enMessages.agent.editRejected.generic} Rejected: ${ADDED_CLASS} (uncatalogued_widget_write)`,
        )
        await expect(rejectionToast).toBeVisible({ timeout: 10_000 })
      })

      await test.step('the refused node is gone from the canvas and the seed node is still there', async () => {
        await expect(vueNodes.getNodeLocator(addedNodeId)).toBeHidden()
        await expect.poll(() => nodeIdsOfType(page, ADDED_CLASS)).toEqual([])
        await expect(vueNodes.getNodeLocator(SEED_NODE_ID)).toBeVisible()
      })
    })
  },
)
