import type { Locator, Page } from '@playwright/test'
import { expect } from '@playwright/test'

import type {
  AgentRunMode,
  AgentTurnAccepted,
  JobsListResponse,
  WorkflowListResponse,
} from '@comfyorg/ingest-types'
import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import type { ObjectInfoResponse } from '@comfyorg/object-info-parser'
import { parseAgentWsEvent } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import type { GraphOperation } from '@/workbench/extensions/agent/crdt/graphOperations'
import { mintWireOps } from '@/workbench/extensions/agent/crdt/opEnvelope'

import { agentTest, bootAgentApp } from '@e2e/fixtures/agentPanelFixture'
import type {
  HostFrame,
  WireApplyResult,
} from '@e2e/fixtures/agentConversationHostDoc'
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import type { WireOpEnvelope } from '@e2e/fixtures/agentWireFrame'
import { ContextMenu } from '@e2e/fixtures/components/ContextMenu'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import { emptyAgentThreadList } from '@e2e/fixtures/data/agent/agentThreadList'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { AGENT_COMPOSER_LABEL } from '@e2e/fixtures/utils/agentComposerLabel'

const WORKFLOW_ID = 'a2f6e9c4-9b7d-4a3d-9e12-idcollision01'
const SEED_NODE_ID = '1'
const SUBSCRIBE_TIMEOUT = 15_000
const THREAD_ID = 'e9a2f3d1-7c44-4b2e-9a01-idcollision01'
const MESSAGE_ID = 'id-collision-repro-message-0'
const SEND_LABEL = enMessages.agent.send

const CATALOG: WidgetCatalog = {
  types: {
    CLIPTextEncode: { widget_order: ['text'] },
    SaveImage: { widget_order: ['filename_prefix'] },
  },
}

const OBJECT_INFO: ObjectInfoResponse = {
  CLIPTextEncode: {
    input: {
      required: {
        clip: ['CLIP', {}],
        text: ['STRING', { multiline: true }],
      },
    },
    output: ['CONDITIONING'],
    output_name: ['CONDITIONING'],
    output_node: false,
    name: 'CLIPTextEncode',
    display_name: 'CLIP Text Encode (Prompt)',
    description: '',
    category: 'conditioning',
    python_module: 'nodes',
  },
  SaveImage: {
    input: {
      required: {
        images: ['IMAGE', {}],
        filename_prefix: ['STRING', { default: 'ComfyUI' }],
      },
    },
    output: [],
    output_name: [],
    output_node: true,
    name: 'SaveImage',
    display_name: 'Save Image',
    description: '',
    category: 'image',
    python_module: 'nodes',
  },
}

const SEED: WorkflowJSON = {
  nodes: [
    {
      id: SEED_NODE_ID,
      type: 'CLIPTextEncode',
      pos: [100, 100],
      size: [300, 200],
      flags: {},
      order: 0,
      mode: 0,
      inputs: [
        { name: 'clip', type: 'CLIP', link: null },
        { name: 'text', type: 'STRING', widget: { name: 'text' }, link: null },
      ],
      outputs: [{ name: 'CONDITIONING', type: 'CONDITIONING', links: [] }],
      properties: {},
      widgets_values: ['seed node, duplicate me'],
    },
  ],
  links: [],
}

const POS_FRAMED_WITH_SEED_BY_DEFAULT_VIEWPORT: [number, number] = [100, 350]

function agentCollisionOp(nodeId: string | number): GraphOperation {
  return {
    op: 'add_node',
    node_id: nodeId,
    class_type: 'SaveImage',
    pos: POS_FRAMED_WITH_SEED_BY_DEFAULT_VIEWPORT,
    node: {
      id: nodeId,
      type: 'SaveImage',
      pos: POS_FRAMED_WITH_SEED_BY_DEFAULT_VIEWPORT,
      size: [280, 320],
      flags: {},
      order: 1,
      mode: 0,
      inputs: [{ name: 'images', type: 'IMAGE', link: null }],
      outputs: [],
      properties: {},
      widgets_values: ['ComfyUI'],
    },
  }
}

const AGENT_ACTOR = 'agent:comfy:id-collision-repro'

export class IdCollisionHarness {
  readonly panel: Locator
  readonly vueNodes: VueNodeHelpers
  readonly contextMenu: ContextMenu
  readonly topbar: Topbar
  readonly host: HostDoc

  private readonly hostSocket: AgentFollowerHostSocket

  constructor(readonly page: Page) {
    this.panel = page.locator('#agent-panel-root')
    this.vueNodes = new VueNodeHelpers(page)
    this.contextMenu = new ContextMenu(page)
    this.topbar = new Topbar(page)
    this.host = new HostDoc(WORKFLOW_ID, SEED, CATALOG)
    const humanBatchStaysUnackedSoAgentWriteLandsFirst = 'hold'
    this.hostSocket = new AgentFollowerHostSocket(
      page,
      WORKFLOW_ID,
      this.host,
      humanBatchStaysUnackedSoAgentWriteLandsFirst,
    )
  }

  async boot(): Promise<void> {
    await this.mockAgentApi()
    await this.page.route('**/api/object_info', (route) =>
      route.fulfill(jsonRoute(OBJECT_INFO)),
    )
    await this.hostSocket.install()
    await bootAgentApp(this.page, true, {
      settings: {
        'Comfy.Graph.CanvasInfo': false,
      },
      objectInfo: 'server',
    })
    await new AgentPanel(this.page).open(30_000)
    await this.sendMinimalPrompt()
    await this.waitForSubscribe(1)
    await expect(
      this.vueNodes.getNodeLocator(SEED_NODE_ID),
      "the seed's one node materializes from the doc's catch-up frame",
    ).toBeVisible()
  }

  private async waitForSubscribe(count: number): Promise<void> {
    await expect
      .poll(() => this.hostSocket.subscribeCount(), {
        timeout: SUBSCRIBE_TIMEOUT,
      })
      .toBeGreaterThanOrEqual(count)
  }

  async forceReconcile(): Promise<void> {
    const before = this.hostSocket.subscribeCount()
    await this.topbar.newWorkflowButton.click()
    await expect(this.vueNodes.nodes).toHaveCount(0)
    await this.topbar.getTab(0).click()
    await this.waitForSubscribe(before + 1)
  }

  private async sendMinimalPrompt(): Promise<void> {
    const content = 'id-collision repro: bind the doc'
    const composer = this.panel.getByRole('textbox', {
      name: AGENT_COMPOSER_LABEL,
    })
    await composer.fill(content)
    await this.panel.getByRole('button', { name: SEND_LABEL }).click()
    await expect(this.panel.getByText(content).first()).toBeVisible()
    this.sendAgentEvent({
      type: 'agent_active_tab',
      data: { workflow_id: WORKFLOW_ID, name: 'Unsaved Workflow' },
    })
    this.sendAgentEvent({ type: 'agent_message_done', data: {} })
  }

  private sendAgentEvent(event: {
    type: string
    data: Record<string, unknown>
  }): void {
    const stamped = {
      type: event.type,
      data: { ...event.data, message_id: MESSAGE_ID, thread_id: THREAD_ID },
    }
    const parsed = parseAgentWsEvent(stamped)
    if (!parsed.success)
      throw new Error(
        `${event.type} frame is not a valid agent event: ${parsed.error.message}`,
      )
    this.hostSocket.send(parsed.data)
  }

  async duplicateSeedNode(): Promise<{
    nodeId: string
    op: WireOpEnvelope
  }> {
    const header = this.page.locator(
      `[data-node-id="${SEED_NODE_ID}"] .lg-node-header`,
    )
    for (let attempt = 0; attempt < 6; attempt++) {
      const before = await this.vueNodes.nodes.count()
      const idsBefore = new Set(
        await this.page.evaluate(() =>
          window.app!.graph.nodes.map((node) => String(node.id)),
        ),
      )
      await this.contextMenu.openForVueNode(header)
      await this.contextMenu.clickMenuItemExact('Duplicate')
      await expect(this.vueNodes.nodes).toHaveCount(before + 1)

      const nodeId = await this.page.evaluate(
        (idsBeforeArray) => {
          const before = new Set(idsBeforeArray)
          return window
            .app!.graph.nodes.map((node) => String(node.id))
            .find((id) => !before.has(id))
        },
        [...idsBefore],
      )
      if (!nodeId) throw new Error('duplicate produced no new node id')
      const op = await this.pollForOutboundAddNode(nodeId, 2_000)
      if (op) return { nodeId, op }
      await this.page.evaluate((id) => {
        const node = window.app!.graph.nodes.find(
          (candidate) => String(candidate.id) === id,
        )
        if (!node) return
        node.pos[0] += 2000
        node.pos[1] += 2000
        window.app!.graph.setDirtyCanvas(true, true)
      }, nodeId)
    }
    throw new Error(
      'duplicate never produced an outbound add_node op after retries',
    )
  }

  private async pollForOutboundAddNode(
    nodeId: string,
    timeoutMs: number,
  ): Promise<WireOpEnvelope | undefined> {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      const op = this.findCapturedAddNode(nodeId)
      if (op) return op
      if (Date.now() >= deadline) return undefined
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }

  private findCapturedAddNode(nodeId: string): WireOpEnvelope | undefined {
    return this.hostSocket
      .heldClientOps()
      .find(
        (op) =>
          op.op === 'add_node' &&
          'node_id' in op &&
          String(op.node_id) === nodeId,
      )
  }

  mintAgentCollision(
    nodeId: string | number,
    baseVersion: number,
  ): WireOpEnvelope {
    return mintWireOps([agentCollisionOp(nodeId)], {
      actor: AGENT_ACTOR,
      baseVersion,
    })[0]
  }

  applyWire(ops: WireOpEnvelope[]): WireApplyResult {
    const applied = this.host.applyWire(ops)
    const heldOpIds = new Set(
      this.hostSocket.heldClientOps().map((op) => op.op_id),
    )
    if (ops.some((op) => heldOpIds.has(op.op_id))) this.deliver(applied.result)
    return applied
  }

  deliver(frame: HostFrame): void {
    this.hostSocket.send(frame)
  }

  private async mockAgentApi(): Promise<void> {
    const { page } = this
    const threads = emptyAgentThreadList()
    await page.route('**/api/agent/threads?*', (route) =>
      route.fulfill(jsonRoute(threads)),
    )
    await page.route('**/api/agent/threads/*/messages', (route) => {
      if (route.request().method() !== 'POST')
        return route.fulfill(jsonRoute([]))
      const accepted = {
        thread_id: THREAD_ID,
        message_id: MESSAGE_ID,
        workflow_id: WORKFLOW_ID,
      } satisfies AgentTurnAccepted & { workflow_id: string }
      return route.fulfill({
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify(accepted),
      })
    })
    await page.route('**/api/workflows**', (route) => {
      const workflows: WorkflowListResponse = {
        data: [],
        pagination: { has_more: false, limit: 100, offset: 0, total: 0 },
      }
      return route.fulfill(jsonRoute(workflows))
    })
    const runMode: AgentRunMode = { credit_limit: null, mode: 'ask_approval' }
    await page.route('**/api/agent/run-mode', (route) =>
      route.fulfill(jsonRoute(runMode)),
    )
    await page.route('**/api/jobs**', (route) => {
      const jobs: JobsListResponse = {
        jobs: [],
        pagination: { offset: 0, limit: 0, total: 0, has_more: false },
      }
      return route.fulfill(jsonRoute(jobs))
    })
    await page.route('**/api/internal/cloud_analytics', (route) =>
      route.fulfill(jsonRoute({})),
    )
    await page.route('**/api/experiment/models', (route) =>
      route.fulfill(jsonRoute([])),
    )
  }
}

function baseVersionOf(op: WireOpEnvelope): number {
  const baseVersion = 'base_version' in op ? op.base_version : undefined
  if (typeof baseVersion !== 'number' || !Number.isInteger(baseVersion))
    throw new Error(
      `captured op ${op.op_id} carries no integer base_version: ${String(baseVersion)}`,
    )
  return baseVersion
}

export async function driveCollision(idCollision: IdCollisionHarness) {
  const { nodeId, op: humanOp } = await idCollision.duplicateSeedNode()
  expect(nodeId).not.toBe(SEED_NODE_ID)

  const baseVersionWinningLwwInAnyArrivalOrder = baseVersionOf(humanOp) + 1
  const agentOp = idCollision.mintAgentCollision(
    nodeId,
    baseVersionWinningLwwInAnyArrivalOrder,
  )
  const agentApply = idCollision.applyWire([agentOp])
  expect(agentApply.outcomes).toEqual([
    { op_id: agentOp.op_id, outcome: 'applied' },
  ])
  const agentUpdate = agentApply.update
  if (agentUpdate === null)
    throw new Error('the agent write applied but produced no doc delta')

  const humanApply = idCollision.applyWire([humanOp])
  expect(
    humanApply.outcomes,
    'the human write reaches the real applier second and silently loses the shared register',
  ).toEqual([{ op_id: humanOp.op_id, outcome: 'lww-dropped' }])

  return { nodeId, humanOp, agentApply, agentUpdate, humanApply }
}

interface IdCollisionFixtures {
  idCollision: IdCollisionHarness
}

export const idCollisionTest = agentTest.extend<IdCollisionFixtures>({
  idCollision: async ({ page }, use) => {
    const harness = new IdCollisionHarness(page)
    await harness.boot()
    await use(harness)
  },
})
