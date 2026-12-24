import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { AutogrowHandWiredLinkContext } from '@e2e/fixtures/agentAutogrowHandWiredLinkFixture'
import {
  autogrowHandWiredLinkTest as test,
  GPT_NODE_ID,
  IMAGE_2_NAME,
  SOURCE_AGENT_ID,
  WORKFLOW_ID,
} from '@e2e/fixtures/agentAutogrowHandWiredLinkFixture'
import { TestIds } from '@e2e/fixtures/selectors'
import { nextFrame } from '@e2e/fixtures/utils/timing'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { DOC_PROTOCOL_VERSION } from '@/workbench/extensions/agent/crdt/docFrameClient'
import {
  SUBSCRIBE_ACK_MAX_TIMEOUTS,
  SUBSCRIBE_ACK_TIMEOUT_MS,
} from '@/workbench/extensions/agent/crdt/lifecycleTiming'
import { WAITING_EDIT_THRESHOLD_MS } from '@/workbench/extensions/agent/crdt/waitingEditTracker'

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

const GROW_CONFIRMATION_DEADLINE_MS =
  SUBSCRIBE_ACK_MAX_TIMEOUTS * SUBSCRIBE_ACK_TIMEOUT_MS

function editNotSentMark(ctx: AutogrowHandWiredLinkContext) {
  return ctx.topbar
    .getTab(0)
    .getByTestId(TestIds.topbar.workflowTabStatus)
    .and(ctx.page.getByLabel(enMessages.g.agentEditNotSent, { exact: true }))
}

test.describe('Dropped grown-slot edit warning', () => {
  test.use({ controlledClock: true })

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
      await ctx.page.clock.fastForward(WAITING_EDIT_THRESHOLD_MS + 1)
      await nextFrame(ctx.page)
      await expect(editNotSentMark(ctx)).toHaveCount(0)
    },
  )

  test.describe('when the host never confirms the grow', () => {
    test.use({ holdImageUpdates: true })
    test.describe.configure({ timeout: 90000 })

    test(
      'marks the tab once the dropped edit has waited past the threshold',
      { tag: ['@cloud', '@agent', '@vue-nodes'] },
      async ({ autogrowHandWiredLink: ctx }) => {
        await replaceImage2(ctx)
        await expect(editNotSentMark(ctx)).toHaveCount(0)
        await ctx.page.clock.fastForward(GROW_CONFIRMATION_DEADLINE_MS + 1)
        await nextFrame(ctx.page)
        await expect(editNotSentMark(ctx)).toHaveCount(0)
        await ctx.page.clock.fastForward(WAITING_EDIT_THRESHOLD_MS + 1)
        await expect(editNotSentMark(ctx)).toHaveCount(1)
      },
    )

    test(
      'clears the mark when the document resets',
      { tag: ['@cloud', '@agent', '@vue-nodes'] },
      async ({ autogrowHandWiredLink: ctx }) => {
        await replaceImage2(ctx)
        await ctx.page.clock.fastForward(GROW_CONFIRMATION_DEADLINE_MS + 1)
        await nextFrame(ctx.page)
        await ctx.page.clock.fastForward(WAITING_EDIT_THRESHOLD_MS + 1)
        await expect(editNotSentMark(ctx)).toHaveCount(1)

        ctx.hostSocket.send({
          type: 'doc_reset',
          data: {
            v: DOC_PROTOCOL_VERSION,
            workflow_id: WORKFLOW_ID,
            seq: 1,
            lineage_seq: 1,
            actor: 'system:test-reset',
          },
        })
        await expect(editNotSentMark(ctx)).toHaveCount(0)
        await ctx.page.clock.fastForward(WAITING_EDIT_THRESHOLD_MS + 1)
        await nextFrame(ctx.page)
        await expect(editNotSentMark(ctx)).toHaveCount(0)
      },
    )
  })
})
