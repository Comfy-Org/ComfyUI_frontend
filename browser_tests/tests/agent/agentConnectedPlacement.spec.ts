import { expect, mergeTests } from '@playwright/test'

import type {
  Op,
  WidgetCatalog,
  WorkflowJSON
} from '@comfyorg/comfy-multi-player'

import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import {
  BLANK_WORKFLOW,
  agentTest,
  bootAgentApp,
  loadIntoBootWorkflow,
  mockAgentTurnApi,
  mockWorkflowPersistence
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { waitForCanvasViewToSettle } from '@e2e/fixtures/helpers/CanvasHelper'
import { subscribeAgentWorkflow } from '@e2e/fixtures/utils/subscribeAgentWorkflow'
import { webSocketFixture } from '@e2e/fixtures/ws'

const test = mergeTests(agentTest, webSocketFixture)
const WORKFLOW_ID = 'c4f8e0d2-0000-4000-8000-000000000040'
const SOURCE = 1
const CONTROL = 4
const COLLIDING = 5

const catalog: WidgetCatalog = {
  types: {
    EmptyImage: { widget_order: ['width', 'height', 'batch_size', 'color'] },
    SaveImage: { widget_order: ['filename_prefix'] },
    MarkdownNote: { widget_order: ['text'] }
  }
}

const seed: WorkflowJSON = {
  nodes: [
    {
      id: SOURCE,
      type: 'EmptyImage',
      pos: [0, 200],
      size: [280, 160],
      outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [] }],
      widgets_values: [512, 512, 1, 0]
    },
    {
      id: 2,
      type: 'MarkdownNote',
      pos: [400, 200],
      size: [300, 180],
      widgets_values: ['User note']
    },
    {
      id: 3,
      type: 'MarkdownNote',
      pos: [8000, 200],
      size: [300, 180],
      widgets_values: ['Unrelated user note']
    }
  ],
  links: []
}

function addConnectedOutput(id: number, pos: [number, number]) {
  const actor = 'agent:e2e:placement'
  return [
    {
      op_id: String(id).padStart(32, '0'),
      actor,
      base_version: id * 2,
      stamp: [id * 2, actor],
      op: 'add_node',
      node_id: id,
      class_type: 'SaveImage',
      pos,
      node: {
        id,
        type: 'SaveImage',
        pos,
        size: [260, 100],
        inputs: [{ name: 'images', type: 'IMAGE', link: null }],
        widgets_values: ['ComfyUI']
      }
    },
    {
      op_id: String(id + 10).padStart(32, '0'),
      actor,
      base_version: id * 2 + 1,
      stamp: [id * 2 + 1, actor],
      op: 'connect',
      link_id: id,
      from_node: SOURCE,
      from_slot: 0,
      to_node: id,
      to_slot: 0,
      link_type: 'IMAGE'
    }
  ] satisfies Op[]
}

test.use({ connectWebSocketToServer: false })

test(
  'keeps a connected Agent addition near its source when its planned spot overlaps',
  {
    tag: ['@cloud', '@agent', '@canvas', '@vue-nodes'],
    annotation: {
      type: 'issue',
      description: 'https://linear.app/comfyorg/issue/PM-965'
    }
  },
  async ({ page, getAgentSocket }) => {
    await bootAgentApp(page, true, {
      beforeNavigate: async (page) => {
        await mockAgentTurnApi(page, {
          message_id: 'c4f8e0d2-0000-4000-8000-000000000041',
          thread_id: 'c4f8e0d2-0000-4000-8000-000000000042',
          workflow_id: WORKFLOW_ID
        })
        await mockWorkflowPersistence(page, WORKFLOW_ID)
      }
    })
    await loadIntoBootWorkflow(page, BLANK_WORKFLOW)

    const agentPanel = new AgentPanel(page)
    await agentPanel.open()
    const socket = await getAgentSocket()
    await subscribeAgentWorkflow({
      agentPanel,
      socket,
      workflowId: WORKFLOW_ID,
      prompt: 'Add connected image outputs'
    })

    const host = new HostDoc(WORKFLOW_ID, seed, catalog)
    for (const frame of host.initialSync()) socket.send(JSON.stringify(frame))

    const readNodes = () =>
      page.evaluate(() =>
        Object.fromEntries(
          window.app!.graph.nodes.map((node) => [
            String(node.id),
            {
              pos: [...node.pos],
              box: [...node.boundingRect],
              linkedFrom: String(
                window.app!.graph.getLink(node.inputs[0]?.link)?.origin_id
              )
            }
          ])
        )
      )
    await expect
      .poll(async () => Object.keys(await readNodes()))
      .toHaveLength(3)
    const before = await readNodes()

    const clearPosition: [number, number] = [400, 550]
    socket.send(
      JSON.stringify(host.apply(addConnectedOutput(CONTROL, clearPosition)))
    )
    await expect
      .poll(async () => (await readNodes())[CONTROL]?.linkedFrom)
      .toBe(String(SOURCE))
    expect((await readNodes())[CONTROL].pos).toEqual(clearPosition)

    socket.send(
      JSON.stringify(host.apply(addConnectedOutput(COLLIDING, [400, 200])))
    )
    await expect
      .poll(async () => (await readNodes())[COLLIDING]?.linkedFrom)
      .toBe(String(SOURCE))

    await waitForCanvasViewToSettle(page)
    await expect(async () => {
      const after = await readNodes()
      for (const [id, node] of Object.entries(before))
        expect(after[id].pos).toEqual(node.pos)
      expect(after[CONTROL].pos).toEqual(clearPosition)
      const [x, y, width, height] = after[COLLIDING].box
      expect(width).toBeGreaterThan(0)
      expect(height).toBeGreaterThan(0)
      for (const [id, other] of Object.entries(after)) {
        if (id === String(COLLIDING)) continue
        const [ox, oy, ow, oh] = other.box
        expect(ow).toBeGreaterThan(0)
        expect(oh).toBeGreaterThan(0)
        expect(
          x < ox + ow && ox < x + width && y < oy + oh && oy < y + height,
          `overlap with node ${id}`
        ).toBe(false)
      }
      const [sx, sy] = after[SOURCE].pos
      expect(
        Math.hypot(x - sx, y - sy),
        'distance from connected source'
      ).toBeLessThan(800)
    }).toPass({ timeout: 10_000 })
  }
)
