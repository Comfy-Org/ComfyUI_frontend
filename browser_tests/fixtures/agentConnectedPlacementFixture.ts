import { expect, mergeTests } from '@playwright/test'
import type { Page } from '@playwright/test'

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
import {
  COLLIDING,
  SOURCE,
  TURN_IDS,
  WORKFLOW_ID,
  addConnectedOutput,
  catalog,
  seed
} from '@e2e/fixtures/data/agentConnectedPlacement'
import { subscribeAgentWorkflow } from '@e2e/fixtures/utils/subscribeAgentWorkflow'
import { webSocketFixture } from '@e2e/fixtures/ws'

function readNodes(page: Page) {
  return page.evaluate(() =>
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
}

type Nodes = Awaited<ReturnType<typeof readNodes>>

export function existingPositions(before: Nodes, after: Nodes) {
  return Object.fromEntries(
    Object.keys(before).map((id) => [id, after[id]?.pos])
  )
}

export function collisionGeometry(nodes: Nodes) {
  const [x, y, width, height] = nodes[COLLIDING].box
  const [sx, sy] = nodes[SOURCE].pos
  const entries = Object.entries(nodes)
  return {
    unmeasured: entries
      .filter(
        ([
          ,
          {
            box: [, , w, h]
          }
        ]) => !(w > 0 && h > 0)
      )
      .map(([id]) => id),
    overlapping: entries
      .filter(
        ([
          id,
          {
            box: [ox, oy, ow, oh]
          }
        ]) =>
          id !== String(COLLIDING) &&
          x < ox + ow &&
          ox < x + width &&
          y < oy + oh &&
          oy < y + height
      )
      .map(([id]) => id),
    distance: Math.hypot(x - sx, y - sy)
  }
}

const test = mergeTests(agentTest, webSocketFixture)

export const connectedPlacementTest = test.extend<{
  connectedTab: {
    readNodes: () => Promise<Nodes>
    addOutput: (id: number, position: [number, number]) => void
  }
}>({
  connectWebSocketToServer: false,
  connectedTab: async ({ page, getAgentSocket }, use) => {
    await bootAgentApp(page, true, {
      beforeNavigate: async (page) => {
        await mockAgentTurnApi(page, TURN_IDS)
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

    await expect
      .poll(async () => Object.keys(await readNodes(page)))
      .toHaveLength(seed.nodes.length)
    await use({
      readNodes: () => readNodes(page),
      addOutput: (id, position) => {
        socket.send(
          JSON.stringify(host.apply(addConnectedOutput(id, position)))
        )
      }
    })
  }
})
