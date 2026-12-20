import { expect } from '@playwright/test'
import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'

import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'

import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  loadIntoBootWorkflow,
  mockAgentTurnApi,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import { WidgetSelectDefaultFixture } from '@e2e/fixtures/components/WidgetSelectDefault'
import { mockAgentSavedWorkflowSidebarFile } from '@e2e/fixtures/helpers/agentSavedWorkflowSidebarFile'
import {
  DYNAMIC_COMBO_CLASS,
  dynamicComboNodeDef,
} from '@e2e/fixtures/data/agent/dynamicComboNode'
import { pinCanvasTransform } from '@e2e/fixtures/utils/pinCanvasTransform'
import { mockSavedWorkflowPersistence } from '@e2e/fixtures/utils/savedWorkflowPersistence'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'

const WORKFLOW_ID = 'fe347000-0000-4000-8000-000000000001'
const MESSAGE_ID = 'fe347000-0000-4000-8000-000000000003'
const THREAD_ID = 'fe347000-0000-4000-8000-000000000004'

const ADDED_CLASS = DYNAMIC_COMBO_CLASS
const SEED_CLASS = 'KSampler'
const SEED_NODE_ID = 1

const nodeDefs: Record<string, ComfyNodeDef> = {
  [ADDED_CLASS]: dynamicComboNodeDef,
  [SEED_CLASS]: {
    name: SEED_CLASS,
    display_name: 'KSampler',
    description: '',
    category: 'sampling',
    python_module: 'nodes',
    output_node: false,
    input: {
      required: {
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
  types: {
    [SEED_CLASS]: { widget_order: ['seed', 'steps'] },
    [ADDED_CLASS]: {
      widget_order: ['mode', 'seed'],
      dynamic_combos: {
        mode: {
          default: 'creative',
          options: {
            creative: { widgets: [], defaults: {} },
            faithful: {
              widgets: ['mode.detail'],
              defaults: { 'mode.detail': 80 },
            },
          },
        },
      },
    },
  },
}

const seedNode = {
  id: SEED_NODE_ID,
  type: SEED_CLASS,
  pos: [120, 120] as [number, number],
  size: [260, 140] as [number, number],
  inputs: [],
  outputs: [{ name: 'LATENT', type: 'LATENT', links: [] }],
  widgets_values: [0, 20],
}

const hostSeed: WorkflowJSON = { nodes: [seedNode], links: [] }

const canvasSeed: ComfyWorkflowJSON = {
  last_node_id: SEED_NODE_ID,
  last_link_id: 0,
  nodes: [{ ...seedNode, flags: {}, order: 0, mode: 0, properties: {} }],
  links: [],
  version: 0.4,
}

test.describe(
  'Human widget writes on a catalogued dynamic combo node',
  { tag: ['@cloud', '@agent', '@widget', '@vue-nodes'] },
  () => {
    test('keeps the newly shown child writable after the selection changes', async ({
      page,
      request,
      agentFlagEnabled,
    }) => {
      const host = new HostDoc(WORKFLOW_ID, hostSeed, catalog)
      const hostSocket = new AgentFollowerHostSocket(
        page,
        WORKFLOW_ID,
        host,
        'apply',
      )
      await hostSocket.install()
      let saved!: Awaited<ReturnType<typeof mockSavedWorkflowPersistence>>

      await page.setViewportSize({ width: 1920, height: 1280 })
      await bootAgentApp(page, agentFlagEnabled, {
        settings: { 'Comfy.Graph.CanvasInfo': false },
        objectInfo: nodeDefs,
        beforeNavigate: async (page) => {
          saved = await mockSavedWorkflowPersistence(page, WORKFLOW_ID)
          await mockAgentSavedWorkflowSidebarFile(page, WORKFLOW_ID, saved)
          await mockAgentTurnApi(page, {
            message_id: MESSAGE_ID,
            thread_id: THREAD_ID,
            workflow_id: WORKFLOW_ID,
          })
        },
      })
      await loadIntoBootWorkflow(page, canvasSeed)

      const vueNodes = new VueNodeHelpers(page)
      const agentPanel = new AgentPanel(page)
      await agentPanel.open()
      await agentPanel.sendMessage('Have a look at this workflow')
      await hostSocket.waitForSubscribe()
      await expect(vueNodes.getNodeLocator(String(SEED_NODE_ID))).toBeVisible()
      await pinCanvasTransform(page)

      const hostNode = (id: string) =>
        host.projection().nodes.find((node) => String(node.id) === id)
      const appliedHumanOps = () =>
        hostSocket
          .humanOpOutcomes()
          .filter((outcome) => outcome.outcome === 'applied').length
      const rejectedHumanOps = () =>
        hostSocket
          .humanOpOutcomes()
          .filter((outcome) => outcome.outcome === 'rejected')

      const nodeId =
        await test.step('the person adds the catalogued node', async () => {
          const comfyPage = new ComfyPage(page, request)
          const nodeId = await comfyPage.searchBoxV2.addNodeAndGetId(
            dynamicComboNodeDef.display_name,
            { position: { x: 700, y: 500 } },
          )
          await expect(vueNodes.getNodeLocator(nodeId)).toBeVisible()

          await expect
            .poll(() => hostNode(nodeId))
            .toMatchObject({
              widgets_values: ['creative', 0, 'randomize'],
            })
          expect(rejectedHumanOps()).toEqual([])
          return nodeId
        })

      const node = vueNodes.getNodeLocator(nodeId)
      const detailRow = vueNodes.getWidgetRowByLabel(node, 'detail')
      const detail = detailRow.getByRole('spinbutton')
      const seedRow = vueNodes.getWidgetRowByLabel(node, 'seed')
      const valueControl = seedRow.getByTestId('value-control')

      await test.step('the person switches to the option that shows a child', async () => {
        const applied = appliedHumanOps()
        await new WidgetSelectDefaultFixture(node, 'mode').selectOption(
          'faithful',
        )
        await expect(detail).toBeVisible()
        await expect.poll(appliedHumanOps).toBeGreaterThan(applied)
        expect(rejectedHumanOps()).toEqual([])
      })

      await test.step('the person edits the newly shown child and the host keeps it', async () => {
        const applied = appliedHumanOps()
        await vueNodes.setInputNumberValue(detailRow, '42')
        await expect.poll(appliedHumanOps).toBeGreaterThan(applied)
        await expect
          .poll(() => hostNode(nodeId)?.widgets_values)
          .toEqual(['faithful', 42, 0, 'randomize'])
        expect(rejectedHumanOps()).toEqual([])
        await expect(detail).toHaveValue('42')
      })

      await test.step('the person fixes the extension-added seed control', async () => {
        const applied = appliedHumanOps()
        await valueControl.click()
        await page.getByText('Fixed Value', { exact: true }).click()
        await expect.poll(appliedHumanOps).toBeGreaterThan(applied)
        await expect
          .poll(() => hostNode(nodeId)?.widgets_values)
          .toEqual(['faithful', 42, 0, 'fixed'])
        expect(rejectedHumanOps()).toEqual([])
        await expect(valueControl).toHaveAccessibleName('Fixed Value')
      })

      await test.step('saving and reloading preserves the dynamic form', async () => {
        const savedName = 'Dynamic combo round trip'
        await new Topbar(page).saveWorkflowAs(savedName)
        const savedWorkflow = JSON.parse(
          saved.savedContent() ?? '{}',
        ) as ComfyWorkflowJSON
        expect(
          savedWorkflow.nodes.find(
            (candidate) => String(candidate.id) === nodeId,
          )?.widgets_values,
        ).toEqual(['faithful', 42, 0, 'fixed'])

        const restored = page.waitForResponse(
          (response) =>
            response.request().method() === 'GET' &&
            decodeURIComponent(new URL(response.url()).pathname) ===
              `/api/userdata/workflows/${savedName}.json`,
          { timeout: 60_000 },
        )
        await page.reload({ waitUntil: 'domcontentloaded' })
        await expect(new AgentPanel(page).root).toBeVisible({ timeout: 30_000 })
        const topbar = new Topbar(page)
        await expect(topbar.getWorkflowTab(savedName)).toBeVisible({
          timeout: 30_000,
        })
        await topbar.getWorkflowTab(savedName).click()
        expect((await restored).ok()).toBe(true)

        await expect(
          new WidgetSelectDefaultFixture(node, 'mode').trigger,
        ).toHaveText('faithful')
        await expect(detail).toHaveValue('42')
        await expect(valueControl).toHaveAccessibleName('Fixed Value')
        expect(saved.servedContentGets()).toBeGreaterThan(0)
      })
    })
  },
)
