import { expect, mergeTests } from '@playwright/test'
import type { Page } from '@playwright/test'

import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import {
  agentTest,
  bootSubscribedAgentTab
} from '@e2e/fixtures/agentPanelFixture'
import {
  FAR_USER_NOTE,
  SOURCE,
  TURNS,
  TURN_IDS,
  USER_NOTE,
  WORKFLOW_ID,
  catalog,
  seed,
  turnOps
} from '@e2e/fixtures/data/agentMultiStagePlacement'
import type { Turn } from '@e2e/fixtures/data/agentMultiStagePlacement'
import { waitForCanvasViewToSettle } from '@e2e/fixtures/helpers/CanvasHelper'
import { overlappingNodePairs } from '@e2e/fixtures/utils/nodeLayoutGeometry'
import { webSocketFixture } from '@e2e/fixtures/ws'

/**
 * PM-965: Agent-built nodes drift further from their neighbours with each turn
 * and Partner nodes overlap after rendering. This builds four linked clusters
 * over four turns and records every node's graph position and rendered bounds
 * after each turn.
 */

type Box = [number, number, number, number]

interface NodeGeometry {
  pos: [number, number]
  box: Box
  from: string | null
}

function readGeometry(page: Page): Promise<Record<string, NodeGeometry>> {
  return page.evaluate(() =>
    Object.fromEntries(
      window.app!.graph.nodes.map((node) => {
        const link = node.inputs
          .map((input) => window.app!.graph.getLink(input.link))
          .find((candidate) => candidate != null)
        return [
          String(node.id),
          {
            pos: [node.pos[0], node.pos[1]] as [number, number],
            box: [...node.boundingRect] as [number, number, number, number],
            from: link ? String(link.origin_id) : null
          }
        ]
      })
    )
  )
}

function intersect(a: Box, b: Box): boolean {
  return (
    a[0] < b[0] + b[2] - 1 &&
    b[0] < a[0] + a[2] - 1 &&
    a[1] < b[1] + b[3] - 1 &&
    b[1] < a[1] + a[3] - 1
  )
}

function overlappingPairs(boxes: Record<string, Box>): string[] {
  const ids = Object.keys(boxes)
  const found: string[] = []
  for (let i = 0; i < ids.length; i++)
    for (let j = i + 1; j < ids.length; j++)
      if (intersect(boxes[ids[i]], boxes[ids[j]]))
        found.push(`${ids[i]}/${ids[j]}`)
  return found.sort()
}

/** Edge-to-edge distance between two boxes; zero when they touch. */
function gap(a: Box, b: Box): number {
  const dx = Math.max(0, b[0] - (a[0] + a[2]), a[0] - (b[0] + b[2]))
  const dy = Math.max(0, b[1] - (a[1] + a[3]), a[1] - (b[1] + b[3]))
  return Math.hypot(dx, dy)
}

/**
 * How much further from its input a node may end up than the Agent planned:
 * one Partner body height plus a gutter, enough to step clear of one node.
 */
const MAX_DRIFT = 400
/** Absolute ceiling on the gap between a node and the node feeding it. */
const MAX_NEIGHBOUR_GAP = 1000

const test = mergeTests(agentTest, webSocketFixture).extend<{
  build: {
    sendTurn: (turn: Turn) => void
    readGeometry: () => Promise<Record<string, NodeGeometry>>
  }
}>({
  connectWebSocketToServer: false,
  build: async ({ page, getAgentSocket }, use) => {
    const socket = await bootSubscribedAgentTab(
      page,
      getAgentSocket,
      TURN_IDS,
      'Build several restyle branches',
      // Real definitions, so Partner nodes render their full widget bodies.
      { objectInfo: 'server' }
    )
    const host = new HostDoc(WORKFLOW_ID, seed, catalog)
    for (const frame of host.initialSync()) socket.send(JSON.stringify(frame))
    await expect
      .poll(async () => Object.keys(await readGeometry(page)))
      .toHaveLength(seed.nodes.length)
    await use({
      sendTurn: (turn) =>
        socket.send(JSON.stringify(host.apply(turnOps(turn)))),
      readGeometry: () => readGeometry(page)
    })
  }
})

test(
  'keeps successive Agent clusters near their neighbours without rendered overlap',
  {
    tag: ['@cloud', '@agent', '@canvas', '@vue-nodes'],
    annotation: {
      type: 'issue',
      description: 'https://linear.app/comfyorg/issue/PM-965'
    }
  },
  async ({ page, build }, testInfo) => {
    test.setTimeout(120_000)
    const userIds = [SOURCE, USER_NOTE, FAR_USER_NOTE].map(String)
    const initial = await build.readGeometry()
    const userPositions = Object.fromEntries(
      userIds.map((id) => [id, initial[id].pos])
    )
    const settledPositions: Record<string, [number, number]> = {
      ...userPositions
    }
    const perTurn: unknown[] = []
    const plannedOverlaps: string[] = []

    for (const turn of TURNS) {
      build.sendTurn(turn)
      const ids = turn.nodes.map((node) => String(node.id))
      await expect
        .poll(async () => {
          const geometry = await build.readGeometry()
          return ids.map((id) => geometry[id]?.from ?? null)
        })
        .toEqual(turn.nodes.map((node) => String(node.from)))
      await waitForCanvasViewToSettle(page)

      let record:
        | { plannedOverlaps: string[]; [key: string]: unknown }
        | undefined
      await expect(async () => {
        const geometry = await build.readGeometry()
        const boxes = Object.fromEntries(
          Object.entries(geometry).map(([id, node]) => [id, node.box])
        )
        const unmeasured = Object.entries(boxes)
          .filter(([, box]) => !(box[2] > 0 && box[3] > 0))
          .map(([id]) => id)
        expect(unmeasured, `${turn.label}: unmeasured`).toEqual([])

        // Nothing placed earlier, by the user or the Agent, has moved.
        for (const [id, pos] of Object.entries(settledPositions))
          expect(geometry[id]?.pos, `${turn.label}: node ${id} moved`).toEqual(
            pos
          )

        expect(
          overlappingPairs(boxes),
          `${turn.label}: rendered overlap`
        ).toEqual([])

        const gaps = Object.fromEntries(
          turn.nodes.map((node) => [
            node.id,
            Math.round(gap(boxes[String(node.id)], boxes[String(node.from)]))
          ])
        )
        // Negative control: the Agent's planned spots, at rendered size. A
        // placement path that kept them would fail the overlap check above.
        const planned: Record<string, Box> = { ...boxes }
        for (const node of turn.nodes) {
          const [x, y, w, h] = boxes[String(node.id)]
          const [px, py] = geometry[String(node.id)].pos
          planned[String(node.id)] = [
            x - px + node.pos[0],
            y - py + node.pos[1],
            w,
            h
          ]
        }
        for (const node of turn.nodes) {
          const id = String(node.id)
          const drift =
            gaps[node.id] - gap(planned[id], planned[String(node.from)])
          expect(
            drift,
            `${turn.label}: node ${id} drifted from its input`
          ).toBeLessThanOrEqual(MAX_DRIFT)
          expect(
            gaps[node.id],
            `${turn.label}: node ${id} gap to its input`
          ).toBeLessThanOrEqual(MAX_NEIGHBOUR_GAP)
        }
        record = {
          turn: turn.label,
          added: Object.fromEntries(
            turn.nodes.map((node) => [
              node.id,
              {
                planned: node.pos,
                placed: geometry[String(node.id)].pos,
                rendered: boxes[String(node.id)].map(Math.round),
                gapToInput: gaps[node.id]
              }
            ])
          ),
          plannedOverlaps: overlappingPairs(planned)
        }
      }).toPass({ timeout: 10_000 })
      perTurn.push(record)
      plannedOverlaps.push(...(record?.plannedOverlaps ?? []))

      for (const id of ids)
        settledPositions[id] = (await build.readGeometry())[id].pos
    }

    // The planned spots really did collide, so the pass above is the
    // placement path's work rather than a vacuous layout.
    expect(plannedOverlaps.length).toBeGreaterThan(0)

    // Rendered DOM boxes agree with the graph-coordinate check.
    await expect
      .poll(() => overlappingNodePairs(page.locator('[data-node-id]')))
      .toEqual([])

    await testInfo.attach('per-turn-geometry.json', {
      body: JSON.stringify(perTurn, null, 2),
      contentType: 'application/json'
    })
  }
)
