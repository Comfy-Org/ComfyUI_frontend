import {
  TEMPLATE_NODE_IDS,
  TEMPLATE_NODE_POSITIONS,
  agentEmptyCanvasFramingTest as test,
  nodePositions,
  renderedNodeVisibility,
  nodeVisibility,
} from '@e2e/fixtures/helpers/AgentEmptyCanvasFramingHarness'
import { waitForCanvasViewToSettle } from '@e2e/fixtures/helpers/CanvasHelper'
import { expect } from '@playwright/test'

test.describe(
  'Agent batch on an empty canvas',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test(
      'brings the inserted nodes into view without moving them',
      {
        annotation: {
          type: 'issue',
          description: 'https://linear.app/comfyorg/issue/PM-2072',
        },
      },
      async ({ page, agentEmptyCanvasFraming }, testInfo) => {
        await agentEmptyCanvasFraming.sendPrompt(
          'Build me an image edit workflow',
        )
        await agentEmptyCanvasFraming.insertTemplate()
        await agentEmptyCanvasFraming.waitForTurnComplete()

        const expectedPositions = Object.fromEntries(
          TEMPLATE_NODE_IDS.map((id) => [
            String(id),
            TEMPLATE_NODE_POSITIONS[id],
          ]),
        )
        const expectedVisibility = Object.fromEntries(
          TEMPLATE_NODE_IDS.map((id) => [String(id), true]),
        )

        await expect
          .poll(async () => nodePositions(page, TEMPLATE_NODE_IDS), {
            message:
              'this decision moves the camera, never the batch: every template ' +
              'node must reach the canvas at the coordinates the template baked in',
            timeout: 10_000,
          })
          .toEqual(expectedPositions)

        await expect
          .poll(async () => nodeVisibility(page, TEMPLATE_NODE_IDS), {
            message:
              'the agent built the workflow onto an empty canvas and left the ' +
              'camera at the origin, so the user is looking at a canvas that ' +
              'is not empty and appears to be',
            timeout: 10_000,
          })
          .toEqual(expectedVisibility)

        await waitForCanvasViewToSettle(page)
        await expect
          .poll(() => renderedNodeVisibility(page, TEMPLATE_NODE_IDS))
          .toEqual(expectedVisibility)
        await expect
          .poll(() => nodePositions(page, TEMPLATE_NODE_IDS))
          .toEqual(expectedPositions)

        await testInfo.attach('framed-batch.png', {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      },
    )

    test('shows a first small node at 100% at most, then leaves the camera to the user', async ({
      page,
      agentEmptyCanvasFraming,
    }) => {
      const [first, second, third] = TEMPLATE_NODE_IDS
      const camera = () =>
        page.evaluate(() => {
          const { scale, offset } = window.app!.canvas.ds
          return { scale, offset: [...offset] }
        })
      await agentEmptyCanvasFraming.sendPrompt('Build it one node at a time')
      await agentEmptyCanvasFraming.openEmptyCanvas()

      await agentEmptyCanvasFraming.addNode(
        first,
        TEMPLATE_NODE_POSITIONS[first],
      )
      await expect
        .poll(() => nodeVisibility(page, [first]))
        .toEqual({ [first]: true })
      await waitForCanvasViewToSettle(page)
      expect((await camera()).scale).toBeLessThanOrEqual(1)

      await page.clock.install()
      await page.clock.pauseAt(Date.now() + 1000)
      await page.evaluate(() => {
        const { canvas } = window.app!
        canvas.ds.offset = [0, 0]
        canvas.setDirty(true, true)
      })
      const pannedAway = await camera()
      expect(await nodeVisibility(page, [first])).toEqual({ [first]: false })

      await agentEmptyCanvasFraming.addNode(
        second,
        TEMPLATE_NODE_POSITIONS[second],
      )
      await agentEmptyCanvasFraming.addNode(
        third,
        TEMPLATE_NODE_POSITIONS[third],
      )
      await page.clock.runFor(1000)
      expect(
        await camera(),
        'later nodes in the same turn must not take the camera back',
      ).toEqual(pannedAway)
    })

    test('keeps the camera still when the pending batch is removed', async ({
      page,
      agentEmptyCanvasFraming,
    }) => {
      await agentEmptyCanvasFraming.sendPrompt(
        'Build me an image edit workflow',
      )
      await page.clock.install()
      await page.clock.pauseAt(Date.now() + 1000)
      await agentEmptyCanvasFraming.insertTemplate()

      await expect
        .poll(() => page.evaluate(() => window.app!.graph.nodes.length))
        .toBe(TEMPLATE_NODE_IDS.length)
      await expect(
        page.getByRole('button', { name: 'View nodes' }),
      ).toBeVisible()

      const camera = () =>
        page.evaluate(() => {
          const { scale, offset } = window.app!.canvas.ds
          return [scale, ...offset]
        })
      const beforeRemoval = await camera()
      await page.evaluate((ids) => {
        const { graph } = window.app!
        for (const id of ids) {
          const node = graph.nodes.find((node) => String(node.id) === id)
          if (!node) throw new Error(`Cannot remove missing node ${id}`)
          graph.remove(node)
        }
      }, TEMPLATE_NODE_IDS.map(String))
      await expect
        .poll(() => page.evaluate(() => window.app!.graph.nodes.length))
        .toBe(0)
      await page.clock.runFor(1000)
      expect(await camera()).toEqual(beforeRemoval)
      await expect(page.getByTestId('agent-graph-activity-bar')).toHaveCount(0)
      await expect(page.getByTestId('agent-graph-added-toast')).toHaveCount(0)
    })
  },
)
