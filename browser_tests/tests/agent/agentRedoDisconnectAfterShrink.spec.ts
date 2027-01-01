import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockWorkflowPersistence,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { emptyAgentThreadList } from '@e2e/fixtures/data/agent/agentThreadList'
import { AGENT_COMPOSER_LABEL } from '@e2e/fixtures/utils/agentComposerLabel'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { nextFrame } from '@e2e/fixtures/utils/timing'
import type { WorkspaceStore } from '@e2e/types/globals'
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { DOC_PROTOCOL_VERSION } from '@/workbench/extensions/agent/crdt/docFrameClient'

const SOURCE_URL =
  'https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#discussion_r5079944164'

const SOURCE_TYPE = 'TestImageSource'
const TEXT_GENERATE_TYPE = 'TextGenerateV2'
const SOURCE_ID = 1
const TEXT_GENERATE_ID = 2

const WORKFLOW_ID = '0f9d3c1a-6b2e-4c8d-9a7f-1e5b3d7c9a26'
const THREAD_ID = '7b2c4d6e-8f1a-4b3c-9d5e-6f7a8b9c0d1e'
const MESSAGE_ID = '2e4f6a8b-1c3d-4e5f-8a7b-9c0d1e2f3a4b'

const sourceDef: ComfyNodeDef = {
  name: SOURCE_TYPE,
  display_name: 'Test Image Source',
  description: '',
  category: 'test',
  python_module: 'test',
  output_node: false,
  output: ['IMAGE'],
  output_is_list: [false],
  output_name: ['IMAGE'],
  input: { required: {} },
  input_order: { required: [] },
}

const textGenerateDef: ComfyNodeDef = {
  name: TEXT_GENERATE_TYPE,
  display_name: 'Generate Text',
  description: '',
  category: 'advanced/conditioning',
  python_module: 'comfy_extras.nodes_textgen',
  output_node: false,
  output: ['STRING'],
  output_is_list: [false],
  output_name: ['STRING'],
  input: {
    required: { clip: ['CLIP', {}] },
    optional: {
      images: [
        'COMFY_AUTOGROW_V3',
        {
          template: {
            input: { required: { image: ['IMAGE', {}] } },
            names: ['image1', 'image2', 'image3', 'image4'],
            min: 0,
          },
        },
      ],
      videos: [
        'COMFY_AUTOGROW_V3',
        {
          template: {
            input: { required: { video: ['IMAGE', {}] } },
            names: ['video1', 'video2', 'video3', 'video4'],
            min: 0,
          },
        },
      ],
      audios: [
        'COMFY_AUTOGROW_V3',
        {
          template: {
            input: { required: { audio: ['AUDIO', {}] } },
            names: ['audio1', 'audio2', 'audio3', 'audio4'],
            min: 0,
          },
        },
      ],
      model_state: ['MODEL_STATE', {}],
    },
  },
  input_order: {
    required: ['clip'],
    optional: ['images', 'videos', 'audios', 'model_state'],
  },
}

const catalog: WidgetCatalog = {
  types: {
    [SOURCE_TYPE]: { widget_order: [] },
    [TEXT_GENERATE_TYPE]: { widget_order: [] },
  },
}

const seed: WorkflowJSON = {
  nodes: [
    {
      id: SOURCE_ID,
      type: SOURCE_TYPE,
      pos: [0, 0],
      size: [210, 60],
      flags: {},
      order: 0,
      mode: 0,
      inputs: [],
      outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [] }],
      properties: {},
      widgets_values: [],
    },
    {
      id: TEXT_GENERATE_ID,
      type: TEXT_GENERATE_TYPE,
      pos: [400, 0],
      size: [300, 200],
      flags: {},
      order: 1,
      mode: 0,
      inputs: [
        { name: 'clip', type: 'CLIP', link: null },
        { name: 'model_state', type: 'MODEL_STATE', link: null },
      ],
      outputs: [{ name: 'STRING', type: 'STRING', links: [] }],
      properties: {},
      widgets_values: [],
    },
  ],
  links: [],
  groups: [],
  config: {},
  extra: {},
  version: 0.4,
}

type InputLinks = Record<string, boolean>

function canvasInputLinks(page: Page): Promise<InputLinks> {
  return page.evaluate((id) => {
    const node = window.app!.graph.getNodeById(id)
    return Object.fromEntries(
      (node?.inputs ?? []).map((input) => [input.name, input.link != null]),
    )
  }, toNodeId(TEXT_GENERATE_ID))
}

function sortedNames(names: readonly string[]): string[] {
  return names.toSorted((a, b) => a.localeCompare(b))
}

function linkedNames(links: InputLinks): string[] {
  return sortedNames(
    Object.entries(links)
      .filter(([, linked]) => linked)
      .map(([name]) => name),
  )
}

const EXTRA_INPUT_SOURCE_URL =
  'https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#discussion_r5081410254'

const TWO_INPUTS_TYPE = 'TestTwoImageInputs'

const twoInputsDef: ComfyNodeDef = {
  name: TWO_INPUTS_TYPE,
  display_name: 'Test Two Image Inputs',
  description: '',
  category: 'test',
  python_module: 'test',
  output_node: true,
  output: [],
  output_is_list: [],
  output_name: [],
  input: { required: { a: ['IMAGE', {}], b: ['IMAGE', {}] } },
  input_order: { required: ['a', 'b'] },
}

const twoInputsSeed: WorkflowJSON = {
  ...seed,
  nodes: [
    seed.nodes[0],
    {
      ...seed.nodes[1],
      type: TWO_INPUTS_TYPE,
      inputs: [
        { name: 'a', type: 'IMAGE', link: null },
        { name: 'b', type: 'IMAGE', link: null },
      ],
      outputs: [],
    },
  ],
}

const twoInputsCatalog: WidgetCatalog = {
  types: {
    [SOURCE_TYPE]: { widget_order: [] },
    [TWO_INPUTS_TYPE]: { widget_order: [] },
  },
}

async function setUp(
  page: Page,
  graph: { seed: WorkflowJSON; catalog: WidgetCatalog } = { seed, catalog },
) {
  await page.route('**/api/object_info', (route) =>
    route.fulfill(
      jsonRoute({
        [SOURCE_TYPE]: sourceDef,
        [TEXT_GENERATE_TYPE]: textGenerateDef,
        [TWO_INPUTS_TYPE]: twoInputsDef,
      }),
    ),
  )
  const host = new HostDoc(WORKFLOW_ID, graph.seed, graph.catalog)
  const hostSocket = new AgentFollowerHostSocket(
    page,
    WORKFLOW_ID,
    host,
    'apply',
  )
  await hostSocket.install()
  await page.route('**/api/agent/threads?*', (route) =>
    route.fulfill(jsonRoute(emptyAgentThreadList())),
  )
  await page.route('**/api/agent/run-mode', (route) =>
    route.fulfill(jsonRoute({ mode: 'ask_approval', credit_limit: null })),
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
    settings: { 'Comfy.Graph.CanvasInfo': false },
  })
  await mockWorkflowPersistence(page, WORKFLOW_ID)
  await loadSeedIntoActiveTab(page, graph.seed)

  const panel = page.locator('#agent-panel-root')
  await new AgentPanel(page).open()
  await panel.getByRole('textbox', { name: AGENT_COMPOSER_LABEL }).fill('hi')
  await panel.getByRole('button', { name: enMessages.agent.send }).click()
  await hostSocket.waitForSubscribe()
  hostSocket.send({
    type: 'agent_message_done',
    data: { message_id: MESSAGE_ID, thread_id: THREAD_ID },
  })
  await expect(
    panel.getByRole('button', { name: enMessages.agent.stop }),
  ).toHaveCount(0)
  return { host, hostSocket }
}

function hostLinkedNames(host: HostDoc): string[] {
  const workflow = host.projection()
  const node = workflow.nodes.find(
    (candidate) => String(candidate.id) === String(TEXT_GENERATE_ID),
  )
  const inputs: unknown[] = Array.isArray(node?.inputs) ? node.inputs : []
  return sortedNames(
    inputs.flatMap((input) =>
      typeof input === 'object' &&
      input !== null &&
      'name' in input &&
      typeof input.name === 'string' &&
      'link' in input &&
      input.link != null
        ? [input.name]
        : [],
    ),
  )
}

async function connectByName(page: Page, name: string): Promise<void> {
  await page.evaluate(
    ({ source, target, name }) => {
      const graph = window.app!.graph
      const node = graph.getNodeById(target)!
      graph.getNodeById(source)!.connect(
        0,
        node,
        node.inputs.findIndex((input) => input.name === name),
      )
    },
    {
      source: toNodeId(SOURCE_ID),
      target: toNodeId(TEXT_GENERATE_ID),
      name,
    },
  )
  await nextFrame(page)
}

async function connectEach(
  page: Page,
  names: readonly string[],
): Promise<void> {
  await names.reduce(
    (previous, name) => previous.then(() => connectByName(page, name)),
    Promise.resolve(),
  )
}

async function recordUndoStep(page: Page): Promise<void> {
  await page.evaluate(() => {
    const store = window.app!.extensionManager as WorkspaceStore
    store.workflow.activeWorkflow!.changeTracker.checkState()
  })
}

async function pressOnCanvas(page: Page, key: string): Promise<void> {
  await page.locator('#graph-canvas').press(key)
  await nextFrame(page)
}

test.describe(
  'Redo of a disconnect that shrinks autogrow inputs',
  {
    tag: ['@cloud', '@agent'],
    annotation: { type: 'issue', description: SOURCE_URL },
  },
  () => {
    test.describe.configure({ timeout: 120000 })

    for (const { label, targets } of [
      {
        label: 'every input fed by one output',
        targets: ['images.image1', 'images.image2', 'videos.video1'],
      },
      { label: 'a single named input', targets: ['videos.video1'] },
    ]) {
      test(`keeps ${label} disconnected in the shared document and after a document reset`, async ({
        page,
      }) => {
        const { host, hostSocket } = await setUp(page)

        await test.step('the user connects one source to each input', async () => {
          await connectEach(page, targets)
          await recordUndoStep(page)
          await expect
            .poll(async () => linkedNames(await canvasInputLinks(page)))
            .toEqual(sortedNames(targets))
          await expect
            .poll(() => hostLinkedNames(host))
            .toEqual(sortedNames(targets))
        })

        await test.step('breaking every link from the output reaches the document', async () => {
          await page.evaluate(
            (id) => window.app!.graph.getNodeById(id)!.disconnectOutput(0),
            toNodeId(SOURCE_ID),
          )
          await recordUndoStep(page)
          await expect.poll(() => hostLinkedNames(host)).toEqual([])
        })

        await test.step('undo brings every cable back in the document', async () => {
          await pressOnCanvas(page, 'Control+KeyZ')
          await expect
            .poll(async () => linkedNames(await canvasInputLinks(page)))
            .toEqual(sortedNames(targets))
          await expect
            .poll(() => hostLinkedNames(host))
            .toEqual(sortedNames(targets))
        })

        await test.step('redo removes every cable from the document', async () => {
          await pressOnCanvas(page, 'Control+KeyY')
          await expect
            .poll(async () => linkedNames(await canvasInputLinks(page)))
            .toEqual([])
          await expect.soft.poll(() => hostLinkedNames(host)).toEqual([])
        })

        await test.step('a document reset rebuilds the canvas without the removed cables', async () => {
          const subscribes = hostSocket.subscribeCount()
          hostSocket.send({
            type: 'doc_reset',
            data: {
              v: DOC_PROTOCOL_VERSION,
              workflow_id: WORKFLOW_ID,
              seq: 1,
              lineage_seq: 1,
              actor: 'system:test-reset',
            },
          })
          await expect
            .poll(() => hostSocket.subscribeCount())
            .toBeGreaterThan(subscribes)
          await hostSocket.waitForDelivery()
          await nextFrame(page)
          expect(linkedNames(await canvasInputLinks(page))).toEqual([])
          expect(hostLinkedNames(host)).toEqual([])
        })
      })
    }
  },
)

test.describe(
  'Undo and redo of a disconnect on a node with an input the document lacks',
  {
    tag: ['@cloud', '@agent'],
    annotation: { type: 'issue', description: EXTRA_INPUT_SOURCE_URL },
  },
  () => {
    test.describe.configure({ timeout: 120000 })

    test('keeps a named input disconnected and shows no rejected edit', async ({
      page,
    }) => {
      const { host, hostSocket } = await setUp(page, {
        seed: twoInputsSeed,
        catalog: twoInputsCatalog,
      })
      const rejected = page
        .getByText(enMessages.agent.editRejected.generic)
        .or(page.getByText(enMessages.agent.editRejected.genericPartial))

      await test.step('an extension appends an input the document does not hold', async () => {
        await page.evaluate((id) => {
          const node = window.app!.graph.getNodeById(id)!
          if (node.isSubgraphNode()) throw new Error('unexpected subgraph')
          node.addInput('extra', 'IMAGE')
        }, toNodeId(TEXT_GENERATE_ID))
        await expect
          .poll(async () => Object.keys(await canvasInputLinks(page)))
          .toEqual(['a', 'b', 'extra'])
      })

      await test.step('the user connects one source to the extra input, then to a', async () => {
        await connectEach(page, ['extra', 'a'])
        await recordUndoStep(page)
        await expect
          .poll(async () => linkedNames(await canvasInputLinks(page)))
          .toEqual(['a', 'extra'])
        await expect.poll(() => hostLinkedNames(host)).toEqual(['a'])
      })

      await test.step('breaking every link from the output reaches the document', async () => {
        await page.evaluate(
          (id) => window.app!.graph.getNodeById(id)!.disconnectOutput(0),
          toNodeId(SOURCE_ID),
        )
        await recordUndoStep(page)
        await expect.poll(() => hostLinkedNames(host)).toEqual([])
      })

      await test.step('undo brings the cables back', async () => {
        await pressOnCanvas(page, 'Control+KeyZ')
        await expect
          .poll(async () => linkedNames(await canvasInputLinks(page)))
          .toEqual(['a', 'extra'])
        await expect.poll(() => hostLinkedNames(host)).toEqual(['a'])
      })

      await test.step('redo removes the cable on a from the document', async () => {
        await pressOnCanvas(page, 'Control+KeyY')
        await expect
          .poll(async () => linkedNames(await canvasInputLinks(page)))
          .toEqual([])
        await expect.soft.poll(() => hostLinkedNames(host)).toEqual([])
        await expect.soft(rejected).toHaveCount(0)
      })

      await test.step('a document reset rebuilds the canvas without the removed cable', async () => {
        const subscribes = hostSocket.subscribeCount()
        hostSocket.send({
          type: 'doc_reset',
          data: {
            v: DOC_PROTOCOL_VERSION,
            workflow_id: WORKFLOW_ID,
            seq: 1,
            lineage_seq: 1,
            actor: 'system:test-reset',
          },
        })
        await expect
          .poll(() => hostSocket.subscribeCount())
          .toBeGreaterThan(subscribes)
        await hostSocket.waitForDelivery()
        await nextFrame(page)
        expect(linkedNames(await canvasInputLinks(page))).not.toContain('a')
        expect(hostLinkedNames(host)).toEqual([])
      })
    })
  },
)
