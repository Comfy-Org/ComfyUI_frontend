import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { AutogrowHandWiredLinkContext } from '@e2e/fixtures/agentAutogrowHandWiredLinkFixture'
import {
  autogrowHandWiredLinkTest as test,
  GPT_NODE_ID,
  IMAGE_1_NAME,
  IMAGE_2_NAME,
  SOURCE_AGENT_ID,
  SOURCE_HAND_ID,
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
  await connectInput(ctx, SOURCE_AGENT_ID, IMAGE_2_NAME)
}

async function connectInput(
  ctx: AutogrowHandWiredLinkContext,
  sourceId: number,
  inputName: string,
) {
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
      source: toNodeId(sourceId),
      target: toNodeId(GPT_NODE_ID),
      name: inputName,
    },
  )
  await nextFrame(ctx.page)
}

/** Whether the host's document links `sourceId` into the GPT node's `inputName`. */
function hostLinkInto(
  ctx: AutogrowHandWiredLinkContext,
  sourceId: number,
  inputName: string,
): boolean {
  const workflow = ctx.host.projection()
  const target = workflow.nodes.find(
    (node) => String(node.id) === String(GPT_NODE_ID),
  )
  const inputs: unknown[] = Array.isArray(target?.inputs) ? target.inputs : []
  const slot = inputs.findIndex(
    (input) =>
      typeof input === 'object' &&
      input !== null &&
      'name' in input &&
      input.name === inputName,
  )
  return workflow.links.some(
    (link: unknown) =>
      Array.isArray(link) &&
      String(link[1]) === String(sourceId) &&
      String(link[3]) === String(GPT_NODE_ID) &&
      link[4] === slot,
  )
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
      'keeps the mark through a refused redo and an unrelated edit, and clears it once the redo reaches the Agent',
      { tag: ['@cloud', '@agent', '@vue-nodes'] },
      async ({ autogrowHandWiredLink: ctx }) => {
        // Review: https://github.com/Comfy-Org/ComfyUI_frontend/pull/25877#discussion_r5042359131
        await replaceImage2(ctx)
        await ctx.page.clock.fastForward(GROW_CONFIRMATION_DEADLINE_MS + 1)
        await nextFrame(ctx.page)
        await ctx.page.clock.fastForward(WAITING_EDIT_THRESHOLD_MS + 1)
        await expect(editNotSentMark(ctx)).toHaveCount(1)

        // The host catches up, so the grown slot is now in the document.
        ctx.releaseUpdates()
        await ctx.hostSocket.waitForDelivery()

        await test.step('a redo the host refuses keeps the mark', async () => {
          ctx.hostSocket.rejectHumanBatches(1, { held: true })
          await connectInput(ctx, SOURCE_HAND_ID, IMAGE_2_NAME)
          await expect.poll(() => ctx.hostSocket.heldRejectionCount()).toBe(1)
          ctx.hostSocket.releaseRejections()
          await ctx.page.clock.fastForward(WAITING_EDIT_THRESHOLD_MS + 1)
          await nextFrame(ctx.page)
          await expect(editNotSentMark(ctx)).toHaveCount(1)
        })

        await test.step('an acknowledged edit on another input keeps the mark', async () => {
          await connectInput(ctx, SOURCE_AGENT_ID, IMAGE_1_NAME)
          await expect
            .poll(() => hostLinkInto(ctx, SOURCE_AGENT_ID, IMAGE_1_NAME))
            .toBe(true)
          await ctx.page.clock.fastForward(WAITING_EDIT_THRESHOLD_MS + 1)
          await nextFrame(ctx.page)
          await expect(editNotSentMark(ctx)).toHaveCount(1)
        })

        await test.step('an acknowledged redo on the dropped input clears it', async () => {
          await replaceImage2(ctx)
          await expect
            .poll(() => hostLinkInto(ctx, SOURCE_AGENT_ID, IMAGE_2_NAME))
            .toBe(true)
          await expect(editNotSentMark(ctx)).toHaveCount(0)
          await ctx.page.clock.fastForward(WAITING_EDIT_THRESHOLD_MS + 1)
          await nextFrame(ctx.page)
          await expect(editNotSentMark(ctx)).toHaveCount(0)
        })
      },
    )

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25877#discussion_r5043059744
    for (const action of ['delete', 'clear'] as const) {
      test(
        `clears the mark after an acknowledged ${action} removes the affected node`,
        { tag: ['@cloud', '@agent', '@vue-nodes'] },
        async ({ autogrowHandWiredLink: ctx }) => {
          await replaceImage2(ctx)
          await ctx.page.clock.fastForward(GROW_CONFIRMATION_DEADLINE_MS + 1)
          await nextFrame(ctx.page)
          await ctx.page.clock.fastForward(WAITING_EDIT_THRESHOLD_MS + 1)
          await expect(editNotSentMark(ctx)).toHaveCount(1)
          ctx.releaseUpdates()
          await ctx.hostSocket.waitForDelivery()
          await ctx.page.evaluate(
            ({ action, id }) => {
              const graph = window.app!.graph
              if (action === 'clear') graph.clear()
              else graph.remove(graph.getNodeById(id)!)
            },
            { action, id: toNodeId(GPT_NODE_ID) },
          )
          await expect
            .poll(() =>
              ctx.host
                .projection()
                .nodes.some((node) => String(node.id) === String(GPT_NODE_ID)),
            )
            .toBe(false)
          await ctx.page.clock.fastForward(WAITING_EDIT_THRESHOLD_MS + 1)
          await nextFrame(ctx.page)
          await expect(editNotSentMark(ctx)).toHaveCount(0)
        },
      )
    }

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
