import { expect } from '@playwright/test'

import {
  collisionGeometry,
  connectedPlacementTest as test,
  existingPositions,
} from '@e2e/fixtures/agentConnectedPlacementFixture'
import {
  COLLIDING,
  CONTROL,
  SOURCE,
} from '@e2e/fixtures/data/agentConnectedPlacement'
import { waitForCanvasViewToSettle } from '@e2e/fixtures/helpers/CanvasHelper'

test(
  'keeps a connected Agent addition near its source when its planned spot overlaps',
  {
    tag: ['@cloud', '@agent', '@canvas', '@vue-nodes'],
    annotation: {
      type: 'issue',
      description: 'https://linear.app/comfyorg/issue/PM-965',
    },
  },
  async ({ page, connectedTab: { readNodes, addOutput } }) => {
    const before = await readNodes()
    const clearPosition: [number, number] = [400, 550]

    addOutput(CONTROL, clearPosition)
    await expect
      .poll(async () => (await readNodes())[CONTROL]?.linkedFrom)
      .toBe(String(SOURCE))
    expect((await readNodes())[CONTROL].pos).toEqual(clearPosition)

    addOutput(COLLIDING, [400, 200])
    await expect
      .poll(async () => (await readNodes())[COLLIDING]?.linkedFrom)
      .toBe(String(SOURCE))

    await waitForCanvasViewToSettle(page)
    await expect(async () => {
      const after = await readNodes()
      expect(existingPositions(before, after)).toEqual(
        existingPositions(before, before),
      )
      expect([after[CONTROL].linkedFrom, after[COLLIDING].linkedFrom]).toEqual([
        String(SOURCE),
        String(SOURCE),
      ])
      expect(after[CONTROL].pos).toEqual(clearPosition)
      const { unmeasured, overlapping, distance } = collisionGeometry(after)
      expect(unmeasured).toEqual([])
      expect(overlapping).toEqual([])
      expect(distance, 'distance from connected source').toBeLessThan(800)
    }).toPass({ timeout: 10_000 })
  },
)
