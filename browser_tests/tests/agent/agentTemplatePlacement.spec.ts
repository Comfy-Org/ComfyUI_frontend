import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

import type {
  AgentCancelAccepted,
  AgentMessages,
  AgentWsEvent,
} from '@/workbench/extensions/agent/schemas/agentApiSchema'
import { parseAgentWsEvent } from '@/workbench/extensions/agent/schemas/agentApiSchema'

import {
  agentTest as test,
  bootAgentApp,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import type { HostFrame } from '@e2e/fixtures/agentConversationHostDoc'
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { emptyAgentThreadList } from '@e2e/fixtures/data/agent/agentThreadList'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { nextFrame } from '@e2e/fixtures/utils/timing'
import { AGENT_COMPOSER_LABEL } from '@e2e/fixtures/utils/agentComposerLabel'

const THREAD_ID = 'a1b2c3d4-0000-4000-8000-000000000001'
const MESSAGE_ID = 'a1b2c3d4-0000-4000-8000-000000000002'
const WORKFLOW_ID = 'a1b2c3d4-0000-4000-8000-000000000003'
const WORKFLOW_NAME = 'Image edit'

const EXISTING_NODE_ID = 1
const EXISTING_NODE_POS: [number, number] = [200, 200]

const TEMPLATE_NODE_IDS = [101, 102, 103] as const
const TEMPLATE_ORIGIN: [number, number] = [7000, 6500]
const TEMPLATE_NODE_POSITIONS: Record<number, [number, number]> = {
  101: [TEMPLATE_ORIGIN[0], TEMPLATE_ORIGIN[1]],
  102: [TEMPLATE_ORIGIN[0] + 350, TEMPLATE_ORIGIN[1]],
  103: [TEMPLATE_ORIGIN[0] + 700, TEMPLATE_ORIGIN[1]],
}

const REASONABLE_PLACEMENT_MARGIN_PX = 2500

function markdownNode(id: number, pos: [number, number], text: string) {
  return {
    id,
    type: 'MarkdownNote',
    pos,
    size: [300, 120],
    mode: 0,
    order: 0,
    flags: {},
    inputs: [],
    outputs: [],
    properties: {},
    widgets_values: [text],
  }
}

const SEED_WORKFLOW = {
  id: WORKFLOW_ID,
  name: WORKFLOW_NAME,
  catalog: { types: { MarkdownNote: { widget_order: ['text'] } } },
  seed: {
    nodes: [
      markdownNode(
        EXISTING_NODE_ID,
        EXISTING_NODE_POS,
        'Existing node (e.g. Load Image) the user just placed',
      ),
    ],
    links: [],
  },
}

function templateAddNodeOps() {
  return TEMPLATE_NODE_IDS.map((id) => {
    const pos = TEMPLATE_NODE_POSITIONS[id]
    const node = markdownNode(id, pos, `Template node ${id}`)
    return {
      op: 'add_node' as const,
      pos,
      node,
      node_id: id,
      class_type: 'MarkdownNote',
    }
  })
}

class TemplatePlacementHarness {
  private readonly host: HostDoc
  private readonly hostSocket: AgentFollowerHostSocket

  constructor(private readonly page: Page) {
    this.host = new HostDoc(
      SEED_WORKFLOW.id,
      SEED_WORKFLOW.seed,
      SEED_WORKFLOW.catalog,
    )
    this.hostSocket = new AgentFollowerHostSocket(page, WORKFLOW_ID, this.host)
  }

  async boot(): Promise<void> {
    await this.mockAgentApi()
    await this.hostSocket.install()

    await bootAgentApp(this.page, true, {
      settings: {
        'Comfy.VueNodes.Enabled': true,
        'Comfy.Graph.CanvasInfo': false,
      },
    })

    await new AgentPanel(this.page).open()
    const panel = this.page.locator('#agent-panel-root')
    await expect(panel).toBeVisible({ timeout: 30_000 })
  }

  async sendPrompt(content: string): Promise<void> {
    const panel = this.page.locator('#agent-panel-root')
    const composer = panel.getByRole('textbox', { name: AGENT_COMPOSER_LABEL })
    await composer.fill(content)
    await panel.getByRole('button', { name: 'Send' }).click()
    await expect(panel.getByText(content).first()).toBeVisible()
  }

  async insertTemplate(): Promise<void> {
    this.send(
      this.stampEvent({
        type: 'agent_active_tab',
        data: { workflow_id: WORKFLOW_ID, name: WORKFLOW_NAME },
      }),
    )
    await this.hostSocket.waitForSubscribe()
    await this.page.waitForFunction(
      (id) =>
        !!window.app &&
        window.app.graph.nodes.some((node) => String(node.id) === id),
      String(EXISTING_NODE_ID),
    )
    this.send(this.host.apply(templateAddNodeOps()))
    this.send(
      this.stampEvent({
        type: 'agent_message_done',
        data: { message_id: MESSAGE_ID, thread_id: THREAD_ID },
      }),
    )
  }

  async waitForTurnComplete(): Promise<void> {
    const panel = this.page.locator('#agent-panel-root')
    await expect(panel.getByRole('button', { name: 'Send' })).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Stop' })).toHaveCount(0)
  }

  private async mockAgentApi(): Promise<void> {
    const { page } = this
    await page.route('**/api/agent/threads?*', (route) =>
      route.fulfill(jsonRoute(emptyAgentThreadList())),
    )
    await page.route('**/api/agent/threads/*/messages', (route) => {
      if (route.request().method() === 'POST') {
        return route.fulfill({
          status: 202,
          contentType: 'application/json',
          body: JSON.stringify({
            thread_id: THREAD_ID,
            message_id: MESSAGE_ID,
            workflow_id: WORKFLOW_ID,
          }),
        })
      }
      const history: AgentMessages = []
      return route.fulfill(jsonRoute(history))
    })
    await page.route('**/api/agent/threads/*/messages/*/cancel', (route) => {
      const canceled: AgentCancelAccepted = { status: 'cancelling' }
      return route.fulfill(jsonRoute(canceled))
    })
    await page.route('**/api/workflows**', (route) =>
      route.fulfill(
        jsonRoute({
          data: [],
          pagination: { has_more: false, limit: 100, offset: 0, total: 0 },
        }),
      ),
    )
  }

  private stampEvent(event: {
    type: string
    data: Record<string, unknown>
  }): AgentWsEvent {
    const stamped = {
      type: event.type,
      data: { ...event.data, message_id: MESSAGE_ID, thread_id: THREAD_ID },
    }
    const parsed = parseAgentWsEvent(stamped)
    if (!parsed.success)
      throw new Error(
        `hand-built ${event.type} frame is not a valid agent event: ${parsed.error.message}`,
      )
    return parsed.data
  }

  private send(frame: AgentWsEvent | HostFrame): void {
    this.hostSocket.send(frame)
  }
}

test.describe(
  'Agent template placement onto a non-empty canvas',
  { tag: ['@cloud', '@agent'] },
  () => {
    test('positions inserted template nodes relative to the existing node, not at the raw template coordinates', async ({
      page,
    }, testInfo) => {
      test.setTimeout(60_000)
      const harness = new TemplatePlacementHarness(page)
      await harness.boot()
      await harness.sendPrompt('Add the Image Edit template to this canvas')
      await harness.insertTemplate()
      await harness.waitForTurnComplete()

      const positions = await page.evaluate((ids: string[]) => {
        const graph = window.app!.graph
        return Object.fromEntries(
          ids.map((id) => [
            id,
            graph.nodes.find((node) => String(node.id) === id)?.pos,
          ]),
        )
      }, TEMPLATE_NODE_IDS.map(String))

      for (const id of TEMPLATE_NODE_IDS)
        expect(
          positions[id],
          `template node ${id} should be on the canvas`,
        ).toBeDefined()

      await test.step('visual proof: the existing node and the template fit left of the Agent panel', async () => {
        await page.evaluate((pos: [number, number]) => {
          const canvas = window.app!.canvas
          canvas.ds.scale = 0.5
          canvas.ds.offset = [
            200 - pos[0],
            window.innerHeight / 2 / canvas.ds.scale - pos[1],
          ]
          canvas.setDirty(true, true)
        }, EXISTING_NODE_POS)
        await nextFrame(page)
        await testInfo.attach('existing-node-viewport.png', {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      })

      await test.step("visual proof: the template's raw baked-in origin is left empty", async () => {
        await page.evaluate((pos: [number, number]) => {
          const canvas = window.app!.canvas
          canvas.ds.scale = 0.5
          canvas.ds.offset = [
            window.innerWidth / 2 / canvas.ds.scale - pos[0],
            window.innerHeight / 2 / canvas.ds.scale - pos[1],
          ]
          canvas.setDirty(true, true)
        }, TEMPLATE_ORIGIN)
        await nextFrame(page)
        await testInfo.attach('template-origin-viewport.png', {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      })

      for (const id of TEMPLATE_NODE_IDS) {
        const pos = positions[id]!
        const distance = Math.hypot(
          pos[0] - EXISTING_NODE_POS[0],
          pos[1] - EXISTING_NODE_POS[1],
        )
        expect(
          distance,
          `template node ${id} landed ${distance.toFixed(0)}px from the ` +
            `existing node; expected the frontend to keep it within ` +
            `${REASONABLE_PLACEMENT_MARGIN_PX}px instead of forwarding the ` +
            `template's raw absolute coordinates verbatim`,
        ).toBeLessThan(REASONABLE_PLACEMENT_MARGIN_PX)
      }
    })
  },
)
