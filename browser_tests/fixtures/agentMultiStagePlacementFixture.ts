import type {
  PointTuple,
  RectTuple,
} from '@comfyorg/shared-frontend-utils/geometry'
import { expect, mergeTests } from '@playwright/test'
import type { Page } from '@playwright/test'

import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import {
  agentTest,
  bootSubscribedAgentTab,
} from '@e2e/fixtures/agentPanelFixture'
import {
  TURN_IDS,
  WORKFLOW_ID,
  catalog,
  seed,
  turnOps,
} from '@e2e/fixtures/data/agentMultiStagePlacement'
import type { Turn } from '@e2e/fixtures/data/agentMultiStagePlacement'
import {
  overlappingBoxPairs,
  overlappingNodePairs,
} from '@e2e/fixtures/utils/nodeLayoutGeometry'
import { webSocketFixture } from '@e2e/fixtures/ws'

interface NodeGeometry {
  pos: PointTuple
  box: RectTuple
  from: string | null
}

function readGeometry(page: Page): Promise<Record<string, NodeGeometry>> {
  return page.evaluate(() =>
    Object.fromEntries(
      window.app!.graph.nodes.map((node) => {
        const link = node.inputs
          .map((input) => window.app!.graph.getLink(input.link))
          .find((candidate) => candidate != null)
        const bounds = node.boundingRect
        return [
          String(node.id),
          {
            pos: [node.pos[0], node.pos[1]],
            box: [bounds[0], bounds[1], bounds[2], bounds[3]],
            from: link ? String(link.origin_id) : null,
          } satisfies NodeGeometry,
        ]
      }),
    ),
  )
}

export function nodeId(node: Turn['nodes'][number]): string {
  return String(node.id)
}

export function sourceId(node: Turn['nodes'][number]): string {
  return String(node.from)
}

export function geometryBoxEntry([id, node]: [string, NodeGeometry]): [
  string,
  RectTuple,
] {
  return [id, node.box]
}

export function invalidDimensions([, box]: [string, RectTuple]): boolean {
  return !(box[2] > 0 && box[3] > 0)
}

export function entryId([id]: [string, RectTuple]): string {
  return id
}

function identifiedBox([id, [x, y, width, height]]: [string, RectTuple]) {
  return { id, x, y, width, height }
}

function pairIds({ a, b }: ReturnType<typeof overlappingBoxPairs>[number]) {
  return `${a}/${b}`
}

export function overlappingPairs(boxes: Record<string, RectTuple>): string[] {
  return overlappingBoxPairs(Object.entries(boxes).map(identifiedBox))
    .map(pairIds)
    .sort()
}

export const multiStagePlacementTest = mergeTests(
  agentTest,
  webSocketFixture,
).extend<{
  build: {
    sendTurn: (turn: Turn) => void
    readGeometry: () => Promise<Record<string, NodeGeometry>>
    readDomOverlaps: () => Promise<string[]>
  }
}>({
  connectWebSocketToServer: false,
  build: async ({ page, getAgentSocket }, use) => {
    const socket = await bootSubscribedAgentTab({
      page,
      getAgentSocket,
      turn: TURN_IDS,
      prompt: 'Build several restyle branches',
      objectInfo: 'server',
    })
    const host = new HostDoc(WORKFLOW_ID, seed, catalog)
    for (const frame of host.initialSync()) socket.send(JSON.stringify(frame))
    await expect
      .poll(async () => Object.keys(await readGeometry(page)))
      .toHaveLength(seed.nodes.length)
    const nodes = page.locator('[data-node-id]')
    await use({
      sendTurn: (turn) =>
        socket.send(JSON.stringify(host.apply(turnOps(turn)))),
      readGeometry: () => readGeometry(page),
      readDomOverlaps: () => overlappingNodePairs(nodes),
    })
  },
})
