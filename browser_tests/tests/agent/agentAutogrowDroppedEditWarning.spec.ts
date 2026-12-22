import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { AutogrowHandWiredLinkContext } from '@e2e/fixtures/agentAutogrowHandWiredLinkFixture'
import {
  autogrowHandWiredLinkTest as test,
  GPT_NODE_ID,
  WORKFLOW_ID,
  SOURCE_HAND_ID,
  IMAGE_2_NAME,
  SOURCE_AGENT_ID,
} from '@e2e/fixtures/agentAutogrowHandWiredLinkFixture'
import { TestIds } from '@e2e/fixtures/selectors'
import { nextFrame } from '@e2e/fixtures/utils/timing'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

async function replaceImage2(ctx: AutogrowHandWiredLinkContext) {
  await ctx.page.evaluate(
    ({ source, target, name }) => {
      const graph = window.app!.graph
      const node = graph.getNodeById(target)!
      graph.getNodeById(source)!.connect(
        0,
        node,
        node.inputs.findIndex((slot) => slot.name === name),
      )
    },
    {
      source: toNodeId(SOURCE_AGENT_ID),
      target: toNodeId(GPT_NODE_ID),
      name: IMAGE_2_NAME,
    },
  )
  await nextFrame(ctx.page)
}

function tabStatus(ctx: AutogrowHandWiredLinkContext) {
  return ctx.topbar.getTab(0).getByTestId(TestIds.topbar.workflowTabStatus)
}

function warning(ctx: AutogrowHandWiredLinkContext) {
  return tabStatus(ctx).and(
    ctx.page.getByLabel(enMessages.g.agentEditNotSent, { exact: true }),
  )
}

function image2Sources(ctx: AutogrowHandWiredLinkContext) {
  return Object.values(ctx.host.graph().links).flatMap((link) =>
    Array.isArray(link) &&
    String(link[3]) === String(GPT_NODE_ID) &&
    link[4] === 1
      ? [String(link[1])]
      : [],
  )
}

test.describe(
  'Workflow warnings (#25877)',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.describe.configure({ timeout: 120000 })
    test.use({
      page: async ({ page }, use) => {
        await page.clock.install()
        await use(page)
      },
    })

    test('shows no warning when the host confirms the grow', async ({
      autogrowHandWiredLink: ctx,
    }) => {
      await replaceImage2(ctx)
      await ctx.hostSocket.waitForDelivery()
      await expect
        .poll(() => image2Sources(ctx))
        .toEqual([String(SOURCE_AGENT_ID)])
      await ctx.page.clock.fastForward(11000)
      await nextFrame(ctx.page)
      await expect(warning(ctx)).toHaveCount(0)
    })

    test.describe('Dropped edit', () => {
      test.use({ holdImageUpdates: true })

      test('warns after the replacement expires', async ({
        autogrowHandWiredLink: ctx,
      }) => {
        ctx.hostSocket.pauseSubscribes(WORKFLOW_ID)
        await replaceImage2(ctx)
        await expect(
          ctx.vueNodes.getOutputSlotRow(String(SOURCE_AGENT_ID), 0),
        ).toHaveClass(/lg-slot--connected/)
        await expect
          .poll(() => image2Sources(ctx))
          .toEqual([String(SOURCE_HAND_ID)])
        await ctx.page.clock.fastForward(46000)
        ctx.releaseUpdates()
        ctx.hostSocket.resumeSubscribe(WORKFLOW_ID)
        await ctx.hostSocket.waitForDelivery()
        await ctx.page.clock.fastForward(12000)
        await expect.soft(warning(ctx)).toBeVisible({ timeout: 1500 })
        await ctx.topbar.openBlankTabAndReturn()
        await expect(ctx.vueNodes.getNodeLocator(ctx.gptNodeId)).toBeVisible()
        expect(image2Sources(ctx)).toEqual([String(SOURCE_HAND_ID)])
        await expect.soft(warning(ctx)).toBeVisible({ timeout: 1500 })
      })
    })

    test('keeps the warning hidden while undo is held, after delivery and on return', async ({
      autogrowHandWiredLink: ctx,
    }) => {
      const { page, hostSocket, topbar, vueNodes } = ctx
      await expect
        .poll(() => image2Sources(ctx))
        .toEqual([String(SOURCE_HAND_ID)])
      const node = vueNodes.getNodeLocator(String(SOURCE_AGENT_ID))
      await node.click()
      await page.keyboard.press('Delete')
      await expect(node).toBeHidden()
      await expect
        .poll(() => Object.keys(ctx.host.graph().nodes))
        .not.toContain(String(SOURCE_AGENT_ID))
      await hostSocket.waitForDelivery()
      await nextFrame(page)
      await page.clock.fastForward(11000)
      await expect(warning(ctx)).toHaveCount(0)
      hostSocket.pauseSubscribes(WORKFLOW_ID)
      await topbar.openBlankTabAndReturn()
      await expect(vueNodes.getNodeLocator(ctx.gptNodeId)).toBeVisible()
      await page.locator('#graph-canvas').focus()
      await page.keyboard.down('Control')
      await page.keyboard.down('KeyZ')
      await nextFrame(page)
      await page.keyboard.up('KeyZ')
      await page.keyboard.up('Control')
      await expect(node).toBeVisible()
      await expect(topbar.getTab(0).and(topbar.getActiveTab())).toBeVisible()
      await page.clock.fastForward(11000)
      await nextFrame(page)
      await expect.soft(warning(ctx)).toHaveCount(0, { timeout: 500 })
      expect(Object.keys(ctx.host.graph().nodes)).not.toContain(
        String(SOURCE_AGENT_ID),
      )
      hostSocket.resumeSubscribe(WORKFLOW_ID)
      await expect
        .poll(() => Object.keys(ctx.host.graph().nodes))
        .toContain(String(SOURCE_AGENT_ID))
      await page.clock.fastForward(11000)
      await nextFrame(page)
      await expect.soft(warning(ctx)).toHaveCount(0, { timeout: 500 })
      await topbar.getTab(1).click()
      await expect(topbar.getTab(1).and(topbar.getActiveTab())).toBeVisible()
      await expect(node).toBeHidden()
      await topbar.getTab(0).click()
      await expect(node).toBeVisible()
      await expect(topbar.getTab(0).and(topbar.getActiveTab())).toBeVisible()
      await expect.soft(warning(ctx)).toHaveCount(0, { timeout: 500 })
    })
  },
)
