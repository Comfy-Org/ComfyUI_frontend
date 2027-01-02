import { readFile, writeFile } from 'node:fs/promises'

import type { Op, WidgetCatalog } from '@comfyorg/comfy-multi-player'
import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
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
import { QueuePanel } from '@e2e/fixtures/components/QueuePanel'
import { WorkflowsSidebarTab } from '@e2e/fixtures/components/SidebarTab'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  ASK_WORKFLOW_ID,
  RUN_ASK_ID,
  answerPath,
  askTurnIds,
  runApprovalAsk,
  askResolved,
} from '@e2e/fixtures/data/agent/agentAskFrames'
import type { ToastHelper } from '@e2e/fixtures/helpers/ToastHelper'
import { WorkflowImageExportHelper } from '@e2e/fixtures/helpers/WorkflowImageExportHelper'
import {
  createRouteMockJob,
  JobsRouteMocker,
} from '@e2e/fixtures/jobsRouteFixture'
import {
  nodesWithoutGeometry,
  overlappingNodePairs,
} from '@e2e/fixtures/utils/nodeLayoutGeometry'
import { subscribeAgentWorkflow } from '@e2e/fixtures/utils/subscribeAgentWorkflow'
import { nextFrame } from '@e2e/fixtures/utils/timing'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import { webSocketFixture } from '@e2e/fixtures/ws'
import { expect, mergeTests } from '@playwright/test'
import type { Locator, Page, WebSocketRoute } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { getFromPngBuffer } from '@/scripts/metadata/png'

const test = mergeTests(agentTest, webSocketFixture)

const WORKFLOW_ID = ASK_WORKFLOW_ID
const { message_id: MESSAGE_ID, thread_id: THREAD_ID } = askTurnIds

const EDITED_TEXT = 'a shiba inu in a blue hat'
const PROMPT_TEXT = 'a shiba inu wearing sunglasses, z-image-turbo'
const SEED_VALUE = 111111
const EDITED_SEED_VALUE = 222222

const nodeDefs: Record<string, ComfyNodeDef> = {
  AgentClipSource: {
    name: 'AgentClipSource',
    display_name: 'Agent Clip Source',
    description: '',
    category: 'testing',
    python_module: 'testing',
    output_node: false,
    input: { required: {} },
    output: ['CLIP'],
    output_is_list: [false],
    output_name: ['CLIP'],
  },
  CLIPTextEncode: {
    name: 'CLIPTextEncode',
    display_name: 'CLIP Text Encode',
    description: '',
    category: 'conditioning',
    python_module: 'nodes',
    output_node: false,
    input: {
      required: {
        clip: ['CLIP', { forceInput: true }],
        text: ['STRING', { default: '', multiline: true }],
      },
    },
    output: ['CONDITIONING'],
    output_is_list: [false],
    output_name: ['CONDITIONING'],
  },
  KSampler: {
    name: 'KSampler',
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
        control_after_generate: [
          ['fixed', 'increment', 'decrement', 'randomize'],
          { default: 'fixed' },
        ],
        steps: ['INT', { default: 20, min: 1, max: 10000 }],
        cfg: ['FLOAT', { default: 8, min: 0, max: 100 }],
        sampler_name: [['euler'], { default: 'euler' }],
        scheduler: [['simple'], { default: 'simple' }],
        denoise: ['FLOAT', { default: 1, min: 0, max: 1 }],
      },
    },
    output: ['LATENT'],
    output_is_list: [false],
    output_name: ['LATENT'],
  },
}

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
        'denoise',
      ],
    },
  },
}

// The z-image-turbo-shaped template: a CLIP source, a text-encode node
// carrying the prompt, and a sampler carrying the seed -- three nodes, same
// shape every time `insertOp` mints it, exactly like the same template
// inserted twice in the report.
function templateWorkflow(): Extract<
  Op,
  { op: 'insert_workflow' }
>['workflow'] {
  return {
    nodes: [
      {
        id: 1,
        type: 'AgentClipSource',
        pos: [40, 300],
        size: [180, 80],
        inputs: [],
        outputs: [{ name: 'CLIP', type: 'CLIP', links: [10] }],
      },
      {
        id: 2,
        type: 'CLIPTextEncode',
        pos: [260, 300],
        size: [240, 120],
        inputs: [{ name: 'clip', type: 'CLIP', link: 10 }],
        outputs: [{ name: 'CONDITIONING', type: 'CONDITIONING', links: [20] }],
        widgets_values: [PROMPT_TEXT],
      },
      {
        id: 3,
        type: 'KSampler',
        pos: [540, 300],
        size: [260, 260],
        inputs: [
          { name: 'model', type: 'MODEL', link: null },
          { name: 'positive', type: 'CONDITIONING', link: 20 },
          { name: 'negative', type: 'CONDITIONING', link: null },
          { name: 'latent_image', type: 'LATENT', link: null },
        ],
        outputs: [],
        widgets_values: [SEED_VALUE, 'fixed', 20, 8, 'euler', 'simple', 1],
      },
    ],
    links: [
      [10, 1, 0, 2, 0, 'CLIP'],
      [20, 2, 0, 3, 1, 'CONDITIONING'],
    ],
  }
}

function insertWorkflowOp(
  opId: string,
): Extract<Op, { op: 'insert_workflow' }> {
  return {
    op_id: opId.padEnd(32, '0'),
    actor: 'agent:e2e:turn-1',
    base_version: 1,
    stamp: [1, 'agent:e2e:turn-1'],
    op: 'insert_workflow',
    workflow: templateWorkflow(),
  }
}

/**
 * Applies one `insert_workflow` op directly to the host's real document (the
 * agent's own broadcast, never a client `doc_ops` batch) and returns the
 * resulting `doc_update` frame. `HostDoc.applyWire` is used only for its
 * looser `WireOpEnvelope[]` parameter typing -- the `doc_ops_result` half of
 * its return is discarded, since a client that never sent this op as
 * `doc_ops` would never receive one for it.
 */
function applyInsertWorkflow(host: HostDoc, opId: string) {
  const { update, outcomes } = host.applyWire([insertWorkflowOp(opId)])
  if (update === null || outcomes[0]?.outcome !== 'applied')
    throw new Error(`insert_workflow op ${opId} did not apply cleanly`)
  return update
}

interface DuplicateInsertHandles {
  vueNodes: VueNodeHelpers
  host: HostDoc
  socket: WebSocketRoute
  outboundFrames: string[]
  /** The `KSampler`-type node id materialized by the FIRST insert. */
  copyANodeId: string
  /** The `KSampler`-type node id materialized by the SECOND insert. */
  copyBNodeId: string
}

async function ksamplerNodeIds(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    window
      .app!.graph.nodes.filter((node) => node.type === 'KSampler')
      .map((node) => String(node.id)),
  )
}

async function driveThroughDuplicateInsert(
  page: Page,
  getAgentSocket: () => Promise<WebSocketRoute>,
  hostCatalog = catalog,
): Promise<DuplicateInsertHandles> {
  await page.setViewportSize({ width: 1920, height: 1280 })
  await page.addInitScript(() => {
    localStorage.setItem('Comfy.Agent.CrdtFollower', 'true')
  })
  await bootAgentApp(page, true, {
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
  await loadIntoBootWorkflow(page, BLANK_WORKFLOW)

  const agentPanel = new AgentPanel(page)
  await agentPanel.open()
  const socket = await getAgentSocket()
  const outboundFrames = await subscribeAgentWorkflow({
    agentPanel,
    socket,
    workflowId: WORKFLOW_ID,
    prompt: 'Create a z-turbo image workflow',
  })

  const host = new HostDoc(WORKFLOW_ID, { nodes: [], links: [] }, hostCatalog)
  for (const frame of host.initialSync()) socket.send(JSON.stringify(frame))

  await expect
    .poll(() => page.evaluate(() => window.app!.graph.nodes.length))
    .toBe(0)

  socket.send(JSON.stringify(applyInsertWorkflow(host, 'insert-zturbo-op-a')))
  await expect.poll(() => ksamplerNodeIds(page)).toHaveLength(1)
  const [copyANodeId] = await ksamplerNodeIds(page)

  socket.send(JSON.stringify(applyInsertWorkflow(host, 'insert-zturbo-op-b')))
  await expect.poll(() => ksamplerNodeIds(page)).toHaveLength(2)
  const copyBNodeId = (await ksamplerNodeIds(page)).find(
    (id) => id !== copyANodeId,
  )!

  return {
    vueNodes: new VueNodeHelpers(page),
    host,
    socket,
    outboundFrames,
    copyANodeId,
    copyBNodeId,
  }
}

async function holdOfflineSeedEdit(
  page: Page,
  getAgentSocket: () => Promise<WebSocketRoute>,
) {
  await page.clock.install()
  const { vueNodes, copyBNodeId, outboundFrames, socket } =
    await driveThroughDuplicateInsert(page, getAgentSocket)
  const seed = vueNodes
    .getNodeLocator(copyBNodeId)
    .getByRole('spinbutton', { name: 'seed', exact: true })
  await seed.fill(String(EDITED_SEED_VALUE))
  await seed.blur()
  await expect
    .poll(() =>
      outboundFrames.some(
        (frame) =>
          frame.includes('"op":"set_widget"') &&
          frame.includes(String(EDITED_SEED_VALUE)),
      ),
    )
    .toBe(true)
  await socket.close()
  return { vueNodes, seed }
}

function importDefaultWorkflow(page: Page) {
  return page
    .locator('#comfy-file-input')
    .setInputFiles('browser_tests/assets/default.json')
}

interface WidgetEditHandles extends DuplicateInsertHandles {
  accepted?: Awaited<ReturnType<typeof exportGraph>>
  seedInput: Locator
}

const scenarios = ['ordinary', 'decline', 'decline then Stop'] as const
type Scenario = (typeof scenarios)[number]

async function exportGraph(page: Page, name: string, image = false) {
  const download = page.waitForEvent('download')
  const topbar = new Topbar(page)
  if (image) await topbar.exportWorkflowImage(name)
  else await topbar.exportWorkflow(name)
  const file = test.info().outputPath(name + (image ? '.png' : '.json'))
  await (await download).saveAs(file)
  const bytes = await readFile(file)
  const json = image
    ? (await getFromPngBuffer(new Uint8Array(bytes).buffer)).workflow
    : bytes.toString('utf8')
  const workflow = zComfyWorkflow.parse(JSON.parse(json))
  expect(workflow.id).toBeDefined()
  // Fit View changes the viewport. Import creates a new workflow UUID,
  // but refusal in the original tab must preserve it.
  const { id, extra, ...graph } = workflow
  const { scale: _scale, offset: _offset, ...viewport } = extra?.ds ?? {}
  return { file, id, graph: { ...graph, extra: { ...extra, ds: viewport } } }
}

async function reopenExport(
  page: Page,
  { seedInput, vueNodes, copyBNodeId }: WidgetEditHandles,
  source: {
    file: string
    graph: { nodes: ReturnType<typeof zComfyWorkflow.parse>['nodes'] }
  },
  expectedSeed: number,
  expectedText = EDITED_TEXT,
) {
  const seed = source.graph.nodes.find(
    (n) => String(n.id) === copyBNodeId,
  )?.widgets_values
  expect(Array.isArray(seed) && seed[0]).toBe(expectedSeed)
  await page.reload()
  await new Topbar(page).newWorkflowButton.click()
  await expect(vueNodes.nodes).toHaveCount(0)
  await page.locator('#comfy-file-input').setInputFiles(source.file)
  await expect(vueNodes.nodes).toHaveCount(6)
  await page.getByRole('button', { name: 'Fit View (.)', exact: true }).click()
  await expect(seedInput).toHaveValue(String(expectedSeed))
  await expect(vueNodes.nodes.locator('textarea').first()).toHaveValue(
    expectedText,
  )
}

async function capturePromptSubmissions(page: Page) {
  const prompts: string[] = []
  await page.route('**/api/prompt', (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    prompts.push(route.request().url())
    return route.fulfill({ status: 400 })
  })
  return prompts
}

async function finishTurn(
  page: Page,
  socket: WebSocketRoute,
  scenario: Scenario | 'approve',
  getWebSocket: () => Promise<WebSocketRoute>,
) {
  const panel = new AgentPanel(page)
  const stop = panel.stopButton
  const answers: unknown[] = []
  await expect(stop).toBeVisible()
  if (scenario !== 'ordinary') {
    const path = (url: URL) =>
      decodeURIComponent(url.pathname) === answerPath(RUN_ASK_ID)
    await page.route(path, async (route) => {
      const { selected } = route.request().postDataJSON()
      answers.push(selected)
      if (selected?.length !== 1 || !['run', 'cancel'].includes(selected[0]))
        return route.fulfill({ status: 400 })
      await route.fulfill({ json: { status: 'answered' } })
      socket.send(JSON.stringify(askResolved(selected)))
    })
    socket.send(JSON.stringify(runApprovalAsk()))
    const choice = scenario === 'approve' ? 'run' : 'cancel'
    const button = panel.root.getByRole('button', {
      name: enMessages.agent.runApproval[choice],
      exact: true,
    })
    const response = page.waitForResponse((r) => path(new URL(r.url())))
    await button.click()
    const result = await response
    expect(result.ok()).toBe(true)
    expect(await result.json()).toMatchObject({ status: 'answered' })
    await expect(button).toBeHidden()
  }
  if (scenario === 'decline then Stop') {
    await page.route(
      '**/api/agent/threads/*/messages/*/cancel',
      async (route) => {
        await route.fulfill({ status: 202, json: { status: 'cancelling' } })
        socket.send(
          JSON.stringify({ type: 'agent_message_done', data: askTurnIds }),
        )
      },
    )
    await stop.click()
  } else {
    socket.send(
      JSON.stringify({ type: 'agent_message_done', data: askTurnIds }),
    )
  }
  await expect(stop).toBeHidden()
  await expect(panel.sendButton).toBeVisible()
  expect(answers).toEqual(
    scenario === 'ordinary'
      ? []
      : [[scenario === 'approve' ? 'run' : 'cancel']],
  )
  const jobs = new JobsRouteMocker(page)
  const prior = createRouteMockJob({ id: 'prior-job' })
  const ws = await getWebSocket()
  const notify = () =>
    ws.send(
      JSON.stringify({
        type: 'status',
        data: { status: { exec_info: { queue_remaining: 0 } } },
      }),
    )
  await jobs.mockJobsScenario({ history: [prior], queue: [] })
  notify()
  const queue = new QueuePanel(page)
  await queue.open()
  const rows = queue.jobAssetsList.locator('[data-job-id]')
  await expect(queue.jobRow('prior-job')).toBeVisible()
  await expect(rows).toHaveCount(1)

  // Independent backend snapshot. Even Cancel must render the unrelated
  // completion so a stale one-row panel cannot pass the negative check.
  const history = [createRouteMockJob({ id: 'background-job' }), prior]
  if (scenario === 'approve')
    history.unshift(createRouteMockJob({ id: 'approved-run' }))
  await jobs.mockJobsScenario({ history })
  notify()
  await expect(queue.jobRow('background-job')).toBeVisible()
  await expect(queue.jobRow('prior-job')).toBeVisible()
  await expect(rows).toHaveCount(scenario === 'approve' ? 3 : 2)
  return queue
}

async function driveThroughWidgetEdit(
  page: Page,
  getAgentSocket: () => Promise<WebSocketRoute>,
  turn?: { scenario: Scenario; getWebSocket: () => Promise<WebSocketRoute> },
  delayed?: {
    getWebSocket: () => Promise<WebSocketRoute>
    toast: ToastHelper
    command: 'Export' | 'Export (API)' | 'Export (Workflow Image)'
    outcome: 'accept' | 'refuse'
  },
): Promise<WidgetEditHandles> {
  const handles = await driveThroughDuplicateInsert(page, getAgentSocket)
  const accepted = turn ? await exportGraph(page, 'accepted') : undefined
  if (turn) {
    const queue = await finishTurn(
      page,
      handles.socket,
      turn.scenario,
      turn.getWebSocket,
    )
    await queue.overlayToggle.click()
  }
  const { vueNodes, socket, outboundFrames, copyBNodeId } = handles

  await page.getByRole('button', { name: 'Fit View (.)', exact: true }).click()
  const seedInput = vueNodes
    .getNodeLocator(copyBNodeId)
    .getByRole('spinbutton', { name: 'seed', exact: true })

  let pending: (() => void) | undefined
  if (delayed) {
    const prompt = vueNodes.nodes.locator('textarea').first()
    await expect(prompt).toHaveValue(PROMPT_TEXT)
    const start = outboundFrames.length
    await prompt.fill(EDITED_TEXT)
    await prompt.blur()
    const edit = () =>
      outboundFrames
        .slice(start)
        .find(
          (frame) =>
            frame.includes('"op":"set_widget"') && frame.includes(EDITED_TEXT),
        )
    await expect.poll(edit).toBeDefined()
    const { result, update } = handles.host.applyWire(
      JSON.parse(edit()!).data.ops,
    )
    expect(update).not.toBeNull()
    pending = () => {
      socket.send(JSON.stringify(result))
      socket.send(JSON.stringify(update))
    }
    await nextFrame(page)
    await expect(prompt).toHaveValue(EDITED_TEXT)
  }
  const framesBeforeEdit = outboundFrames.length
  await seedInput.fill(String(EDITED_SEED_VALUE))
  await seedInput.blur()
  if (pending && delayed) {
    await nextFrame(page)
    const queue = await finishTurn(
      page,
      socket,
      'decline then Stop',
      delayed.getWebSocket,
    )
    await expect(queue.jobRow('approved-run')).toHaveCount(0)
    await queue.overlayToggle.click()
    await expect(seedInput).toHaveValue(String(EDITED_SEED_VALUE))
    const topbar = new Topbar(page)
    const downloads: string[] = []
    page.on('download', (file) => downloads.push(file.suggestedFilename()))
    await topbar.triggerTopbarCommand(['File', delayed.command])
    await expect(
      delayed.toast.withText(enMessages.workflowService.pendingAgentExport),
    ).toBeVisible()
    await expect(topbar.getSaveDialog()).toBeHidden()
    expect(downloads).toEqual([])
    pending()
  }

  // Ignore retries of the held prompt while waiting for the seed edit.
  const seedFrame = () =>
    outboundFrames
      .slice(framesBeforeEdit)
      .map(
        (frame) => JSON.parse(frame) as { type: string; data: { ops: Op[] } },
      )
      .find(
        (frame) =>
          frame.type === 'doc_ops' &&
          frame.data.ops.some(
            (op) =>
              op.op === 'set_widget' &&
              String(op.node_id) === copyBNodeId &&
              op.widget === 'seed' &&
              op.value === EDITED_SEED_VALUE,
          ),
      )
  await expect.poll(seedFrame).toBeDefined()
  const opsFrame = seedFrame()
  if (!opsFrame) throw new Error('expected a doc_ops frame for the widget edit')
  if (delayed?.outcome === 'accept') {
    const { result, update } = handles.host.applyWire(opsFrame.data.ops)
    expect(update).not.toBeNull()
    socket.send(JSON.stringify(result))
    socket.send(JSON.stringify(update))
    await nextFrame(page)
    await nextFrame(page)
    return { ...handles, seedInput, accepted }
  }
  const rejectedOpId = opsFrame.data.ops[0].op_id

  socket.send(
    JSON.stringify({
      type: 'doc_ops_result',
      data: {
        v: 1,
        workflow_id: WORKFLOW_ID,
        ok: false,
        applied: [],
        skipped: [],
        failed: {
          index: 0,
          op_id: rejectedOpId,
          code: 'opaque_widgets',
          message: `${copyBNodeId} is absent from the pinned catalog, so its widgets_values is stored opaquely (schema §1.2) and is not name-addressable`,
        },
      },
    }),
  )

  await nextFrame(page)
  await nextFrame(page)

  return { ...handles, seedInput, accepted }
}

test.describe(
  'Agent duplicate insert_workflow + opaque widget-write rejection',
  {
    tag: ['@cloud', '@agent', '@canvas', '@node', '@widget', '@vue-nodes'],
  },
  () => {
    test.use({ connectWebSocketToServer: false })
    test.describe.configure({ timeout: 60_000 })

    test('FRONT-5441 refuses an edit the document cannot name without losing the next one', async ({
      page,
      getAgentSocket,
      toast,
    }) => {
      const { KSampler: _uncatalogued, ...types } = catalog.types
      const { vueNodes, host, socket, outboundFrames, copyBNodeId } =
        await driveThroughDuplicateInsert(page, getAgentSocket, { types })
      const start = outboundFrames.length
      const sentEdits = () =>
        outboundFrames
          .slice(start)
          .map(
            (frame) =>
              JSON.parse(frame) as { type: string; data: { ops: Op[] } },
          )
          .filter((frame) => frame.type === 'doc_ops')
          .flatMap((frame) => frame.data.ops)
      const seedInput = vueNodes
        .getNodeLocator(copyBNodeId)
        .getByRole('spinbutton', { name: 'seed', exact: true })
      const prompt = vueNodes.nodes.locator('textarea').first()

      await seedInput.fill(String(EDITED_SEED_VALUE))
      await seedInput.blur()
      await expect(
        toast.toastErrors.filter({
          hasText: enMessages.agent.editRejected.widgetWrite,
        }),
      ).toBeVisible()
      await expect(seedInput).toHaveValue(String(SEED_VALUE))

      await prompt.fill(EDITED_TEXT)
      await prompt.blur()
      await expect.poll(() => sentEdits().length).toBeGreaterThan(0)
      const edits = sentEdits()
      expect(edits).not.toContainEqual(
        expect.objectContaining({ widget: 'seed' }),
      )
      const { result, update } = host.applyWire(edits)
      expect(result).toMatchObject({ data: { ok: true } })
      expect(update).not.toBeNull()
      socket.send(JSON.stringify(result))
      socket.send(JSON.stringify(update))
      await nextFrame(page)
      await expect(prompt).toHaveValue(EDITED_TEXT)
      await expect(seedInput).toHaveValue(String(SEED_VALUE))
    })

    // https://linear.app/comfyorg/issue/FRONT-5440
    for (const [outcome, seed] of [
      ['accept', EDITED_SEED_VALUE],
      ['refuse', SEED_VALUE],
    ] as const) {
      test(`FRONT-5440 PNG export reopens confirmed seed (${outcome})`, async ({
        page,
        getAgentSocket,
        getWebSocket,
        toast,
      }) => {
        const prompts = await capturePromptSubmissions(page)
        const files: string[] = []
        page.on('download', (file) => files.push(file.suggestedFilename()))
        const handles = await driveThroughWidgetEdit(
          page,
          getAgentSocket,
          undefined,
          { getWebSocket, toast, command: 'Export (Workflow Image)', outcome },
        )
        await expect(handles.seedInput).toHaveValue(String(seed))
        const retry = await exportGraph(page, 'retry', true)
        await reopenExport(page, handles, retry, seed)
        expect(files).toEqual(['retry.png'])
        expect(prompts).toEqual([])
      })

      test(`FRONT-5440 API export waits for confirmation (${outcome})`, async ({
        page,
        getAgentSocket,
        getWebSocket,
        toast,
      }) => {
        const prompts = await capturePromptSubmissions(page)
        const files: string[] = []
        page.on('download', (file) => files.push(file.suggestedFilename()))
        const { seedInput, copyBNodeId } = await driveThroughWidgetEdit(
          page,
          getAgentSocket,
          undefined,
          { getWebSocket, toast, command: 'Export (API)', outcome },
        )
        await expect(seedInput).toHaveValue(String(seed))
        const download = page.waitForEvent('download')
        await new Topbar(page).exportWorkflowApi('confirmed')
        const api = JSON.parse(
          await readFile(await (await download).path(), 'utf8'),
        )
        expect(api[copyBNodeId]).toMatchObject({
          class_type: 'KSampler',
          inputs: { seed },
        })
        expect(files).toEqual(['confirmed.json'])
        expect(prompts).toEqual([])
      })
    }

    test(`FRONT-5440 waits after Stop and reopens the confirmed seed (accept)`, async ({
      page,
      toast,
      getAgentSocket,
      getWebSocket,
    }) => {
      test.info().annotations.push({
        type: 'issue',
        description: 'https://linear.app/comfyorg/issue/FRONT-5440',
      })
      const downloads: string[] = []
      page.on('download', (file) => downloads.push(file.suggestedFilename()))
      const prompts = await capturePromptSubmissions(page)
      const handles = await driveThroughWidgetEdit(
        page,
        getAgentSocket,
        undefined,
        {
          getWebSocket,
          toast,
          command: 'Export',
          outcome: 'accept',
        },
      )
      await expect(handles.seedInput).toHaveValue(String(EDITED_SEED_VALUE))
      const retry = await exportGraph(page, 'retry')
      await reopenExport(page, handles, retry, EDITED_SEED_VALUE)
      expect(downloads).toHaveLength(1)
      expect(prompts).toEqual([])
    })

    test(`FRONT-5440 waits after Stop and reopens the confirmed seed (refuse)`, async ({
      page,
      getAgentSocket,
      getWebSocket,
      toast,
    }) => {
      test.info().annotations.push({
        type: 'issue',
        description: 'https://linear.app/comfyorg/issue/FRONT-5440',
      })
      const downloads: string[] = []
      page.on('download', (file) => downloads.push(file.suggestedFilename()))
      const prompts = await capturePromptSubmissions(page)
      const handles = await driveThroughWidgetEdit(
        page,
        getAgentSocket,
        undefined,
        {
          getWebSocket,
          toast,
          command: 'Export',
          outcome: 'refuse',
        },
      )
      await expect(
        toast.toastErrors.filter({
          hasText: 'Widget edit was rejected and was not saved',
        }),
      ).toBeVisible()
      await expect(handles.seedInput).toHaveValue(String(SEED_VALUE))
      await expect(
        handles.vueNodes.nodes.locator('textarea').first(),
      ).toHaveValue(EDITED_TEXT)
      const retry = await exportGraph(page, 'retry')
      const save = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          decodeURIComponent(new URL(response.url()).pathname).endsWith(
            '/userdata/workflows/AfterStop.json',
          ),
      )
      await new Topbar(page).saveWorkflow('AfterStop')
      const response = await save
      expect(response.ok()).toBe(true)
      const saved = zComfyWorkflow.parse(response.request().postDataJSON())
      const widgets = (nodes: typeof saved.nodes) =>
        nodes
          .map(({ id, widgets_values }) => ({ id, widgets_values }))
          .sort((a, b) => String(a.id).localeCompare(String(b.id)))
      expect(widgets(saved.nodes)).toStrictEqual(widgets(retry.graph.nodes))
      const settled = await exportGraph(page, 'settled')
      expect(retry.graph).toEqual(settled.graph)
      await reopenExport(page, handles, retry, SEED_VALUE)
      await reopenExport(page, handles, settled, SEED_VALUE)
      const file = test.info().outputPath('AfterStop.json')
      await writeFile(file, response.request().postDataBuffer()!)
      await reopenExport(page, handles, { file, graph: saved }, SEED_VALUE)
      expect(downloads).toHaveLength(2)
      expect(prompts).toEqual([])
    })

    test('FRONT-5482 stops PNG export when the workflow changes during filename entry', async ({
      page,
      getAgentSocket,
      toast,
    }) => {
      const { vueNodes } = await holdOfflineSeedEdit(page, getAgentSocket)
      await page.clock.fastForward(31_000)
      const png = new WorkflowImageExportHelper(page, toast)
      await png.enterFilename('original')
      await importDefaultWorkflow(page)
      await expect(vueNodes.nodes).toHaveCount(7)
      await png.confirmAndExpectWorkflowChangedCancel()
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26160#pullrequestreview-6541944574
    test('FRONT-5482 cancels PNG export after a same-name file replaces the graph', async ({
      page,
      toast,
    }) => {
      await bootAgentApp(page, true, { objectInfo: nodeDefs })
      const nodes = new VueNodeHelpers(page).nodes
      const input = page.locator('#comfy-file-input')
      await input.setInputFiles({
        name: 'workflow.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(BLANK_WORKFLOW)),
      })
      await expect(nodes).toHaveCount(0)
      const png = new WorkflowImageExportHelper(page, toast)
      await png.enterFilename('original')
      await input.setInputFiles({
        name: 'workflow.json',
        mimeType: 'application/json',
        buffer: await readFile('browser_tests/assets/default.json'),
      })
      await expect(nodes).toHaveCount(7)
      await png.confirmAndExpectWorkflowChangedCancel()
    })

    test('FRONT-5482 stops PNG export while the incoming canvas awaits workflow activation', async ({
      page,
      getAgentSocket,
      toast,
    }) => {
      const { vueNodes } = await holdOfflineSeedEdit(page, getAgentSocket)
      await page.clock.fastForward(31_000)
      const png = new WorkflowImageExportHelper(page, toast)

      await page.evaluate(() => {
        const pause = (event: string) =>
          new Promise<void>((resolve) => {
            window.addEventListener(event, () => resolve(), { once: true })
            document.body.setAttribute('data-export-phase', event)
          })
        window.app!.registerExtension({
          name: 'e2e.pngExportDuringLoad',
          beforeLoadGraph: () => pause('resumeLoad'),
          afterConfigureGraph: () => pause('finishLoad'),
          afterLoadGraph: () => {
            document.body.setAttribute('data-export-phase', 'loaded')
          },
        })
      })
      await importDefaultWorkflow(page)
      await expect(page.locator('body')).toHaveAttribute(
        'data-export-phase',
        'resumeLoad',
      )
      await png.enterFilename('original')

      await page.evaluate(() => window.dispatchEvent(new Event('resumeLoad')))
      await expect(page.locator('body')).toHaveAttribute(
        'data-export-phase',
        'finishLoad',
      )
      try {
        await expect(vueNodes.nodes).toHaveCount(7)
        await png.confirmAndExpectWorkflowChangedCancel()
      } finally {
        await page.evaluate(() => window.dispatchEvent(new Event('finishLoad')))
      }
      await expect(page.locator('body')).toHaveAttribute(
        'data-export-phase',
        'loaded',
      )
      await png.expectNoDownloads()
    })

    test('a second pending edit does not restart the offline export deadline', async ({
      page,
      getAgentSocket,
      toast,
    }) => {
      test.info().annotations.push({
        type: 'issue',
        description:
          'https://github.com/Comfy-Org/ComfyUI_frontend/pull/26124#discussion_r5068589619',
      })
      const { seed } = await holdOfflineSeedEdit(page, getAgentSocket)
      await page.clock.fastForward(20_000)
      const nextSeed = String(EDITED_SEED_VALUE + 1)
      await seed.fill(nextSeed)
      await seed.blur()
      await expect(seed).toHaveValue(nextSeed)
      const topbar = new Topbar(page)
      await topbar.triggerTopbarCommand(['File', 'Export'])
      await expect(
        toast.withText(enMessages.workflowService.pendingAgentExport),
      ).toBeVisible()
      await expect(topbar.getSaveDialog()).toBeHidden()
      // Neither edit settled. Only the first has reached its 30-second limit.
      await page.clock.fastForward(11_000)
      await topbar.triggerTopbarCommand(['File', 'Export'])
      await expect(topbar.getSaveDialog()).toBeVisible()
    })

    test('FRONT-5440 Save As twice keeps the pending export hold on the renamed original', async ({
      page,
      getAgentSocket,
      toast,
    }) => {
      test.info().annotations.push({
        type: 'issue',
        description:
          'https://github.com/Comfy-Org/ComfyUI_frontend/pull/26124#discussion_r5066963997',
      })
      const prompts = await capturePromptSubmissions(page)
      const topbar = new Topbar(page)
      test.setTimeout(180_000)
      const handles = await driveThroughDuplicateInsert(page, getAgentSocket)
      const beforeSave = handles.outboundFrames.length
      await topbar.saveWorkflow('Original')
      // Saving renames the tab, so the page subscribes to the document again.
      const resubscribe = () =>
        handles.outboundFrames
          .slice(beforeSave)
          .map(
            (frame) =>
              JSON.parse(frame) as {
                type: string
                data: { state_vector_b64?: string }
              },
          )
          .find((frame) => frame.type === 'doc_subscribe')
      await expect.poll(resubscribe).toBeDefined()
      const vector = resubscribe()?.data.state_vector_b64
      expect(vector, 'doc_subscribe requires state_vector_b64').toBeTruthy()
      expect(Buffer.from(vector!, 'base64').length).toBeGreaterThan(0)
      handles.socket.send(JSON.stringify(handles.host.subscribed()))
      handles.socket.send(JSON.stringify(handles.host.catchUp(vector!)))
      const start = handles.outboundFrames.length
      const seedInput = handles.vueNodes
        .getNodeLocator(handles.copyBNodeId)
        .getByRole('spinbutton', { name: 'seed', exact: true })
      // Date controls export expiry, but the sender also retires the edit
      // after two 10s result timeouts. Defer that timeout past the test
      // budget only while sending the edit. Leave UI timers running.
      const started = Date.now()
      await page.clock.setFixedTime(started)
      const restoreTimeout = await page.evaluateHandle((budget) => {
        const original = window.setTimeout
        window.setTimeout = new Proxy(original, {
          apply(target, receiver, args) {
            if (args[1] === 10_000) args[1] = budget
            return Reflect.apply(target, receiver, args)
          },
        })
        return () => {
          window.setTimeout = original
        }
      }, test.info().timeout)
      await seedInput.fill(String(EDITED_SEED_VALUE))
      await seedInput.blur()
      const seedFrame = () =>
        handles.outboundFrames
          .slice(start)
          .map(
            (frame) =>
              JSON.parse(frame) as { type: string; data: { ops: Op[] } },
          )
          .find(
            (frame) =>
              frame.type === 'doc_ops' &&
              frame.data.ops.some(
                (op) =>
                  op.op === 'set_widget' && op.value === EDITED_SEED_VALUE,
              ),
          )
      await expect.poll(seedFrame).toBeDefined()
      await restoreTimeout.evaluate((restore) => restore())

      await expect(seedInput).toHaveValue(String(EDITED_SEED_VALUE))
      const saveCopy = async (name: string) => {
        await topbar.saveWorkflowAs(name)
        await expect.poll(() => topbar.getActiveTabName()).toBe(name)
        await expect(seedInput).toHaveValue(String(EDITED_SEED_VALUE))
        const file = await exportGraph(page, name)
        await expect(
          toast.withText(enMessages.workflowService.pendingAgentExport),
        ).toBeHidden()
        await topbar.getWorkflowTab('Original').click()
        await expect.poll(() => topbar.getActiveTabName()).toBe('Original')
        return file
      }
      const first = await saveCopy('First copy')
      const second = await saveCopy('Second copy')

      const held = toast.withText(enMessages.workflowService.pendingAgentExport)
      const assertHeld = async () => {
        await topbar.triggerTopbarCommand(['File', 'Export'])
        await expect(held).toBeVisible()
        await expect(topbar.getSaveDialog()).toBeHidden()
      }
      await assertHeld()
      await toast.dismiss(held)
      await expect(held).toBeHidden()
      const sidebar = new WorkflowsSidebarTab(page)
      await sidebar.open()
      // Advance past the sidebar mount so Vue accepts the context-menu event.
      await page.clock.setFixedTime(started + 500)
      await sidebar.renameWorkflow(
        sidebar.getPersistedItem('Original'),
        'Renamed',
      )
      await sidebar.close()
      await expect.poll(() => topbar.getActiveTabName()).toBe('Renamed')
      await assertHeld()
      await toast.dismiss(held)
      await expect(held).toBeHidden()

      const { result, update } = handles.host.applyWire(seedFrame()!.data.ops)
      expect(update).not.toBeNull()
      handles.socket.send(JSON.stringify(result))
      handles.socket.send(JSON.stringify(update))
      const original = await exportGraph(page, 'confirmed-owner')
      // The pending hold also clears on expiry, so check browser time after download.
      const finished = await page.evaluate(() => Date.now())
      expect(finished - started).toBe(500)
      await expect(held).toBeHidden()
      const verify = async (file: typeof original) => {
        await reopenExport(
          page,
          { ...handles, seedInput },
          file,
          EDITED_SEED_VALUE,
          PROMPT_TEXT,
        )
        const unchanged = handles.vueNodes
          .getNodeLocator(handles.copyANodeId)
          .getByRole('spinbutton', { name: 'seed', exact: true })
        await expect(unchanged).toHaveValue(String(SEED_VALUE))
      }
      await verify(first)
      await verify(second)
      await verify(original)
      expect(prompts).toEqual([])
    })

    test('two insert_workflow calls with different op ids leave two copies of the template clear of each other', async ({
      page,
      getAgentSocket,
    }) => {
      const { vueNodes, copyANodeId, copyBNodeId } =
        await driveThroughDuplicateInsert(page, getAgentSocket)

      expect(
        await page.evaluate(
          () =>
            window.app!.graph.nodes.filter((n) => n.type === 'AgentClipSource')
              .length,
        ),
      ).toBe(2)
      expect(
        await page.evaluate(
          () =>
            window.app!.graph.nodes.filter((n) => n.type === 'CLIPTextEncode')
              .length,
        ),
      ).toBe(2)

      await page
        .getByRole('button', { name: 'Fit View (.)', exact: true })
        .click()

      let previousBoxA: Awaited<ReturnType<Locator['boundingBox']>> = null
      await expect
        .poll(async () => {
          const box = await vueNodes.getNodeLocator(copyANodeId).boundingBox()
          const settled =
            previousBoxA !== null &&
            box !== null &&
            JSON.stringify(box) === JSON.stringify(previousBoxA)
          previousBoxA = box
          return settled
        })
        .toBe(true)

      const boxA = await vueNodes.getNodeLocator(copyANodeId).boundingBox()
      const boxB = await vueNodes.getNodeLocator(copyBNodeId).boundingBox()
      expect(boxA).not.toBeNull()
      expect(boxB).not.toBeNull()
      expect(boxB!.width).toBeCloseTo(boxA!.width, 0)
      await expect(vueNodes.nodes).toHaveCount(6)
      await expect.poll(() => nodesWithoutGeometry(vueNodes.nodes)).toEqual([])
      await expect.poll(() => overlappingNodePairs(vueNodes.nodes)).toEqual([])
    })

    // https://linear.app/comfyorg/issue/FRONT-5440
    test('FRONT-5440: Run refreshes synthetic history in the open queue', async ({
      page,
      getAgentSocket,
      getWebSocket,
    }) => {
      const { socket } = await driveThroughDuplicateInsert(page, getAgentSocket)
      const queue = await finishTurn(page, socket, 'approve', getWebSocket)
      await expect(queue.jobRow('approved-run')).toBeVisible()
    })

    for (const scenario of scenarios) {
      test(`FRONT-5440: ${scenario} preserves the accepted graph after refusal`, async ({
        page,
        getAgentSocket,
        getWebSocket,
        toast,
      }) => {
        const prompts = await capturePromptSubmissions(page)
        const { vueNodes, seedInput, accepted } = await driveThroughWidgetEdit(
          page,
          getAgentSocket,
          {
            scenario,
            getWebSocket,
          },
        )
        await expect(
          toast.toastErrors.filter({
            hasText: 'Widget edit was rejected and was not saved',
          }),
        ).toBeVisible()
        await expect(seedInput).toHaveValue(String(SEED_VALUE))
        await expect(vueNodes.nodes).toHaveCount(6)
        const topbar = new Topbar(page)
        const { file, id, graph } = await exportGraph(page, 'refusal')
        expect(accepted?.graph.links).toHaveLength(4)
        expect(id).toEqual(accepted?.id)
        expect(graph).toEqual(accepted?.graph)
        await topbar.newWorkflowButton.click()
        await expect(vueNodes.nodes).toHaveCount(0)
        await page.locator('#comfy-file-input').setInputFiles(file)
        await expect(vueNodes.nodes).toHaveCount(6)
        await page
          .getByRole('button', { name: 'Fit View (.)', exact: true })
          .click()
        await expect(seedInput).toHaveValue(String(SEED_VALUE))
        await expect(seedInput).toBeEditable()
        expect((await exportGraph(page, 'reopened')).graph).toEqual(graph)
        expect(prompts).toEqual([])
      })
    }

    test('a rejected widget edit is reported and rolled back to the value the shared document kept', async ({
      page,
      toast,
      getAgentSocket,
    }) => {
      const { host, seedInput, copyBNodeId } = await driveThroughWidgetEdit(
        page,
        getAgentSocket,
      )

      // The refused register is put back from the document, so the widget
      // the human is looking at and the document a subsequent run would read
      // from agree again.
      await expect(seedInput).toHaveValue(String(SEED_VALUE))

      const projected = host.projection()
      const sampler = projected.nodes.find(
        (node) => String(node.id) === copyBNodeId,
      )
      expect(sampler?.widgets_values).toEqual(
        expect.arrayContaining([SEED_VALUE]),
      )

      // `toastErrors` is not filtered on `:visible` (only `visibleToasts` is)
      // and `toContainText` passes on any node in the collection, so either
      // alone would accept a message the user never sees. Filter to the text
      // and require it on screen.
      const rejectionToast = toast.toastErrors.filter({
        hasText: 'Widget edit was rejected and was not saved',
      })
      await expect(rejectionToast).toBeVisible({ timeout: 3_000 })
    })
  },
)
