import type {
  PointTuple,
  RectTuple,
} from '@comfyorg/shared-frontend-utils/geometry'
import { expect } from '@playwright/test'

import {
  entryId,
  geometryBoxEntry,
  invalidDimensions,
  multiStagePlacementTest as test,
  nodeId,
  overlappingPairs,
  sourceId,
} from '@e2e/fixtures/agentMultiStagePlacementFixture'
import {
  FAR_USER_NOTE,
  MAX_DRIFT,
  MAX_NEIGHBOR_GAP,
  SOURCE,
  TURNS,
  USER_NOTE,
} from '@e2e/fixtures/data/agentMultiStagePlacement'
import { waitForCanvasViewToSettle } from '@e2e/fixtures/helpers/CanvasHelper'
import { gap } from '@e2e/fixtures/utils/nodeLayoutGeometry'

test(
  'keeps successive Agent clusters near their neighbours without rendered overlap',
  {
    tag: ['@cloud', '@agent', '@canvas', '@vue-nodes'],
    annotation: {
      type: 'issue',
      description: 'https://linear.app/comfyorg/issue/PM-965',
    },
  },
  async ({ page, build }, testInfo) => {
    const userIds = [SOURCE, USER_NOTE, FAR_USER_NOTE].map(String)
    const initial = await build.readGeometry()
    const userPositions = Object.fromEntries(
      userIds.map((id) => [id, initial[id].pos]),
    )
    const settledPositions: Record<string, PointTuple> = {
      ...userPositions,
    }
    const perTurn: unknown[] = []
    const plannedOverlaps: string[] = []

    for (const turn of TURNS) {
      await test.step(turn.label, async () => {
        build.sendTurn(turn)
        const ids = turn.nodes.map(nodeId)
        await expect
          .poll(async () => {
            const geometry = await build.readGeometry()
            return ids.map((id) => geometry[id]?.from ?? null)
          })
          .toEqual(turn.nodes.map(sourceId))
        await waitForCanvasViewToSettle(page)

        let record:
          | { plannedOverlaps: string[]; [key: string]: unknown }
          | undefined
        await expect(async () => {
          const geometry = await build.readGeometry()
          const boxes = Object.fromEntries(
            Object.entries(geometry).map(geometryBoxEntry),
          )
          const unmeasured = Object.entries(boxes)
            .filter(invalidDimensions)
            .map(entryId)
          expect(unmeasured, `${turn.label}: unmeasured`).toEqual([])

          for (const [id, pos] of Object.entries(settledPositions))
            expect(
              geometry[id]?.pos,
              `${turn.label}: node ${id} moved`,
            ).toEqual(pos)

          expect(
            overlappingPairs(boxes),
            `${turn.label}: rendered overlap`,
          ).toEqual([])

          const gaps = Object.fromEntries(
            turn.nodes.map((node) => [
              node.id,
              Math.round(gap(boxes[String(node.id)], boxes[String(node.from)])),
            ]),
          )
          const planned: Record<string, RectTuple> = { ...boxes }
          for (const node of turn.nodes) {
            const [x, y, w, h] = boxes[String(node.id)]
            const [px, py] = geometry[String(node.id)].pos
            planned[String(node.id)] = [
              x - px + node.pos[0],
              y - py + node.pos[1],
              w,
              h,
            ]
          }
          for (const node of turn.nodes) {
            const id = String(node.id)
            const drift =
              gaps[node.id] - gap(planned[id], planned[String(node.from)])
            expect(
              drift,
              `${turn.label}: node ${id} drifted from its input`,
            ).toBeLessThanOrEqual(MAX_DRIFT)
            expect(
              gaps[node.id],
              `${turn.label}: node ${id} gap to its input`,
            ).toBeLessThanOrEqual(MAX_NEIGHBOR_GAP)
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
                  gapToInput: gaps[node.id],
                },
              ]),
            ),
            plannedOverlaps: overlappingPairs(planned),
          }
        }).toPass({ timeout: 10_000 })
        perTurn.push(record)
        plannedOverlaps.push(...(record?.plannedOverlaps ?? []))

        for (const id of ids)
          settledPositions[id] = (await build.readGeometry())[id].pos
      })
    }

    expect(plannedOverlaps.length).toBeGreaterThan(0)

    await expect.poll(build.readDomOverlaps).toEqual([])

    await testInfo.attach('per-turn-geometry.json', {
      body: JSON.stringify(perTurn, null, 2),
      contentType: 'application/json',
    })
  },
)
