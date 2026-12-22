import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { AutogrowHandWiredLinkContext } from '@e2e/fixtures/agentAutogrowHandWiredLinkFixture'
import {
  autogrowHandWiredLinkTest as test,
  GPT_NODE_ID,
  IMAGE_2_NAME,
  SOURCE_AGENT_ID,
} from '@e2e/fixtures/agentAutogrowHandWiredLinkFixture'
import { TestIds } from '@e2e/fixtures/selectors'
import { nextFrame } from '@e2e/fixtures/utils/timing'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

const connected = /lg-slot--connected/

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

test.describe('Dropped grown-slot edit warning', () => {
  test.describe.configure({ timeout: 120_000 })

  test.describe('host never confirms the grow', () => {
    test.use({ holdImageUpdates: true })

    test(
      'marks the tab as edit not sent once the grow times out',
      { tag: ['@cloud', '@agent', '@vue-nodes'] },
      async ({ autogrowHandWiredLink: ctx }) => {
        await replaceImage2(ctx)
        await expect(
          ctx.vueNodes.getOutputSlotRow(String(SOURCE_AGENT_ID), 0),
        ).toHaveClass(connected)

        await expect(tabStatus(ctx)).toHaveAttribute(
          'aria-label',
          enMessages.g.agentEditNotSent,
          { timeout: 90_000 },
        )
      },
    )
  })

  test(
    'shows no warning when the host confirms the grow',
    { tag: ['@cloud', '@agent', '@vue-nodes'] },
    async ({ autogrowHandWiredLink: ctx }) => {
      await replaceImage2(ctx)
      await ctx.hostSocket.waitForDelivery()
      await expect
        .poll(() =>
          Object.values(ctx.host.graph().links).some(
            (link) =>
              Array.isArray(link) &&
              String(link[1]) === String(SOURCE_AGENT_ID) &&
              String(link[3]) === String(GPT_NODE_ID),
          ),
        )
        .toBe(true)
      await expect(
        tabStatus(ctx).and(
          ctx.page.getByLabel(enMessages.g.agentEditNotSent, { exact: true }),
        ),
      ).toHaveCount(0)
    },
  )
})
