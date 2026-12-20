import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  TEMPLATE_NODE_IDS,
  agentEmptyCanvasFramingTest as test,
  nodeVisibility,
  renderedNodeVisibility,
} from '@e2e/fixtures/helpers/AgentEmptyCanvasFramingHarness'
import { waitForCanvasViewToSettle } from '@e2e/fixtures/helpers/CanvasHelper'
import { nextFrame } from '@e2e/fixtures/utils/timing'

const ISSUE = 'https://github.com/Comfy-Org/cloud/issues/21455'
const ALL_VISIBLE = Object.fromEntries(
  TEMPLATE_NODE_IDS.map((id) => [String(id), true]),
)
const OFF_SCREEN = Object.fromEntries(
  TEMPLATE_NODE_IDS.map((id) => [String(id), false]),
)

function camera(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const { scale, offset } = window.app!.canvas.ds
    return [scale, offset[0], offset[1]]
  })
}

async function openAnotherTab(page: Page): Promise<void> {
  const topbar = new Topbar(page)
  await topbar.newWorkflowButton.click()
  await expect(topbar.tabs).toHaveCount(2)
  await expect(topbar.getTab(1).and(topbar.getActiveTab())).toBeVisible()
}

async function returnToBoundTab(page: Page): Promise<void> {
  const topbar = new Topbar(page)
  await topbar.getTab(0).click()
  await expect(topbar.getTab(0).and(topbar.getActiveTab())).toBeVisible()
}

async function returnToBatch(page: Page): Promise<void> {
  await returnToBoundTab(page)
  await expect
    .poll(() => page.evaluate(() => window.app!.graph.nodes.length), {
      message: 'the background batch must reach the bound workflow',
    })
    .toBeGreaterThanOrEqual(TEMPLATE_NODE_IDS.length)
}

test.describe(
  'Agent batch delivered while the user is on another tab',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    for (const { title, finishTurn } of [
      { title: 'after the turn finished', finishTurn: true },
      { title: 'while the turn is still open', finishTurn: false },
    ]) {
      test(
        `is on screen when the user returns ${title}`,
        { annotation: { type: 'issue', description: ISSUE } },
        async ({ page, agentEmptyCanvasFraming }, testInfo) => {
          await agentEmptyCanvasFraming.sendPrompt('Upscale this image 2x.')
          await agentEmptyCanvasFraming.insertTemplateWhileAway(
            () => openAnotherTab(page),
            { finishTurn },
          )
          if (finishTurn) await agentEmptyCanvasFraming.waitForTurnComplete()

          await returnToBatch(page)

          await expect
            .poll(() => nodeVisibility(page, TEMPLATE_NODE_IDS), {
              message:
                'the agent built the workflow while the user was on another ' +
                'tab; on return the camera must show it, not an empty-looking canvas',
              timeout: 10_000,
            })
            .toEqual(ALL_VISIBLE)
          await waitForCanvasViewToSettle(page)
          await expect
            .poll(() => renderedNodeVisibility(page, TEMPLATE_NODE_IDS))
            .toEqual(ALL_VISIBLE)

          await testInfo.attach('returned-to-bound-tab.png', {
            body: await page.screenshot(),
            contentType: 'image/png',
          })
        },
      )
    }

    test('keeps an intentionally panned view on a workflow that already had nodes', async ({
      page,
      agentEmptyCanvasFraming,
    }) => {
      let pannedAway: number[] = []

      await agentEmptyCanvasFraming.sendPrompt('Upscale this image 2x.')
      await agentEmptyCanvasFraming.insertTemplateWhileAway(async () => {
        await page.evaluate(() => {
          const app = window.app!
          const node = window.LiteGraph!.createNode('MarkdownNote')
          if (!node) throw new Error('MarkdownNote is not registered')
          node.pos = [0, 0]
          app.graph.add(node)
          app.canvas.ds.scale = 0.5
          app.canvas.ds.offset = [-20_000, -20_000]
          app.canvas.setDirty(true, true)
        })
        await waitForCanvasViewToSettle(page)
        pannedAway = await camera(page)
        await openAnotherTab(page)
      })
      await agentEmptyCanvasFraming.waitForTurnComplete()

      await returnToBoundTab(page)
      await expect
        .poll(() => nodeVisibility(page, TEMPLATE_NODE_IDS), {
          message: 'the background batch must reach the panned workflow',
        })
        .toEqual(OFF_SCREEN)
      await nextFrame(page)
      await nextFrame(page)
      await waitForCanvasViewToSettle(page)

      expect(
        await camera(page),
        'the user panned this workflow away from its nodes before leaving; ' +
          'returning must not reframe it',
      ).toEqual(pannedAway)
    })

    test('does not move the camera of the tab on screen', async ({
      page,
      agentEmptyCanvasFraming,
    }) => {
      let otherTabCamera: number[] = []

      await agentEmptyCanvasFraming.sendPrompt('Upscale this image 2x.')
      await agentEmptyCanvasFraming.insertTemplateWhileAway(async () => {
        await openAnotherTab(page)
        await waitForCanvasViewToSettle(page)
        otherTabCamera = await camera(page)
      })
      await agentEmptyCanvasFraming.waitForTurnComplete()
      await waitForCanvasViewToSettle(page)

      expect(
        await camera(page),
        'a batch for a background tab must not move the camera of the tab on screen',
      ).toEqual(otherTabCamera)
    })
  },
)
