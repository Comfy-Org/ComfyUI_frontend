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

// The follower's bound on a held workflow once another one is bound.
const HELD_WORKFLOW_LIMIT_MS = 5 * 60_000
const SECOND_WORKFLOW_ID = '0b7e5d2c-3f4a-4e1b-9c6d-8a2f1e3b5c7d'
const SECOND_WORKFLOW_NAME = 'Second workflow'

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

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/25898
test.describe(
  'Delayed undo versus lost edits',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.use({ controlledClock: true })
    test.describe.configure({ timeout: 120000 })

    function hostHasAgentSource(ctx: AutogrowHandWiredLinkContext): boolean {
      return Object.keys(ctx.host.graph().nodes).includes(
        String(SOURCE_AGENT_ID),
      )
    }

    async function passWaitingThreshold(ctx: AutogrowHandWiredLinkContext) {
      await ctx.page.clock.fastForward(WAITING_EDIT_THRESHOLD_MS + 1)
      await nextFrame(ctx.page)
    }

    async function deleteNode(ctx: AutogrowHandWiredLinkContext, id: number) {
      const node = ctx.vueNodes.getNodeLocator(String(id))
      await node.click()
      await ctx.page.keyboard.press('Delete')
      await expect(node).toBeHidden()
      return node
    }

    async function deliverDeletion(
      ctx: AutogrowHandWiredLinkContext,
      id: number,
    ) {
      await deleteNode(ctx, id)
      await expect
        .poll(() => Object.keys(ctx.host.graph().nodes))
        .not.toContain(String(id))
      // The host answers before the poll resolves, so this includes the ack.
      await ctx.hostSocket.waitForDelivery()
      await nextFrame(ctx.page)
    }

    async function undo(ctx: AutogrowHandWiredLinkContext) {
      const { page } = ctx
      await page.locator('#graph-canvas').focus()
      await page.keyboard.down('Control')
      await page.keyboard.down('KeyZ')
      await nextFrame(page)
      await page.keyboard.up('KeyZ')
      await page.keyboard.up('Control')
    }

    async function returnToFirstTab(ctx: AutogrowHandWiredLinkContext) {
      const { topbar } = ctx
      await topbar.getTab(1).click()
      await expect(topbar.getTab(1).and(topbar.getActiveTab())).toBeVisible()
      await topbar.getTab(0).click()
      await expect(topbar.getTab(0).and(topbar.getActiveTab())).toBeVisible()
    }

    /** An undo made on return to the tab while its subscribe stays unanswered. */
    async function holdUndo(ctx: AutogrowHandWiredLinkContext) {
      const { hostSocket, topbar, vueNodes } = ctx
      await deliverDeletion(ctx, SOURCE_AGENT_ID)
      await passWaitingThreshold(ctx)
      await expect(editNotSentMark(ctx)).toHaveCount(0)
      hostSocket.pauseSubscribes(WORKFLOW_ID)
      await topbar.openBlankTabAndReturn()
      await expect(vueNodes.getNodeLocator(ctx.gptNodeId)).toBeVisible()
      await undo(ctx)
      const node = vueNodes.getNodeLocator(String(SOURCE_AGENT_ID))
      await expect(node).toBeVisible()
      // One catch-up interval: a delayed undo is not yet a warning.
      await passWaitingThreshold(ctx)
      await expect(editNotSentMark(ctx)).toHaveCount(0)
      expect(hostHasAgentSource(ctx)).toBe(false)
      return node
    }

    test('warns when a first deletion waits on an unanswered subscribe', async ({
      autogrowHandWiredLink: ctx,
    }) => {
      ctx.hostSocket.pauseSubscribes(WORKFLOW_ID)
      await ctx.topbar.openBlankTabAndReturn()
      await deleteNode(ctx, SOURCE_AGENT_ID)
      await passWaitingThreshold(ctx)
      await expect(editNotSentMark(ctx)).toHaveCount(0)
      await passWaitingThreshold(ctx)
      await expect(editNotSentMark(ctx)).toHaveCount(1)
      expect(hostHasAgentSource(ctx)).toBe(true)
    })

    test('warns when an undo stays unanswered past the catch-up interval', async ({
      autogrowHandWiredLink: ctx,
    }) => {
      const node = await holdUndo(ctx)
      await passWaitingThreshold(ctx)
      await expect(editNotSentMark(ctx)).toHaveCount(1)
      await expect(node).toBeVisible()
      expect(hostHasAgentSource(ctx)).toBe(false)
    })

    test('rapid tab changes do not hide an unanswered undo', async ({
      autogrowHandWiredLink: ctx,
    }) => {
      const node = await holdUndo(ctx)
      await returnToFirstTab(ctx)
      await returnToFirstTab(ctx)
      await returnToFirstTab(ctx)
      await expect(node).toBeVisible()
      await passWaitingThreshold(ctx)
      await passWaitingThreshold(ctx)
      await expect(editNotSentMark(ctx)).toHaveCount(1)
      expect(hostHasAgentSource(ctx)).toBe(false)
    })

    test('warns when the undo resubscription is refused', async ({
      autogrowHandWiredLink: ctx,
    }) => {
      const node = await holdUndo(ctx)
      ctx.hostSocket.refuseSubscribes()
      ctx.hostSocket.resumeSubscribe(WORKFLOW_ID)
      await expect
        .poll(() => ctx.hostSocket.refusedSubscribeCount())
        .toBeGreaterThan(0)
      await ctx.hostSocket.waitForDelivery()
      await expect(node).toBeVisible()
      await passWaitingThreshold(ctx)
      await expect(editNotSentMark(ctx)).toHaveCount(1)
      expect(hostHasAgentSource(ctx)).toBe(false)
    })

    test('warns when the undo resubscription is abandoned', async ({
      autogrowHandWiredLink: ctx,
    }) => {
      const node = await holdUndo(ctx)
      await ctx.topbar.getTab(1).click()
      await expect(node).toBeHidden()
      await passWaitingThreshold(ctx)
      await expect(editNotSentMark(ctx)).toHaveCount(1)
      expect(hostHasAgentSource(ctx)).toBe(false)
    })

    test('a deliberate document reset discards the held undo without a warning', async ({
      autogrowHandWiredLink: ctx,
    }) => {
      const node = await holdUndo(ctx)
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
      await ctx.hostSocket.waitForDelivery()
      await passWaitingThreshold(ctx)
      await passWaitingThreshold(ctx)
      await expect(editNotSentMark(ctx)).toHaveCount(0)
      await expect(node).toBeVisible()
      expect(hostHasAgentSource(ctx)).toBe(false)
    })

    test('keeps the warning clear once the delayed undo arrives, including after a tab return', async ({
      autogrowHandWiredLink: ctx,
    }) => {
      const { hostSocket, topbar } = ctx
      const node = await holdUndo(ctx)
      hostSocket.resumeSubscribe(WORKFLOW_ID)
      await expect.poll(() => hostHasAgentSource(ctx)).toBe(true)
      await hostSocket.waitForDelivery()
      await passWaitingThreshold(ctx)
      await expect(editNotSentMark(ctx)).toHaveCount(0)
      await topbar.getTab(1).click()
      await expect(topbar.getTab(1).and(topbar.getActiveTab())).toBeVisible()
      await expect(node).toBeHidden()
      await topbar.getTab(0).click()
      await expect(topbar.getTab(0).and(topbar.getActiveTab())).toBeVisible()
      await expect(node).toBeVisible()
      // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25898#discussion_r5044572373
      await hostSocket.waitForDelivery()
      await passWaitingThreshold(ctx)
      await passWaitingThreshold(ctx)
      await expect(editNotSentMark(ctx)).toHaveCount(0)
    })

    test('warns about a deletion discarded after a refused subscription', async ({
      autogrowHandWiredLink: ctx,
    }) => {
      const { hostSocket, topbar } = ctx
      hostSocket.refuseSubscribes()
      await topbar.openBlankTabAndReturn()
      await expect
        .poll(() => hostSocket.refusedSubscribeCount())
        .toBeGreaterThan(0)
      await hostSocket.waitForDelivery()
      await deleteNode(ctx, SOURCE_AGENT_ID)
      await passWaitingThreshold(ctx)
      await expect(editNotSentMark(ctx)).toHaveCount(1)
      expect(hostHasAgentSource(ctx)).toBe(true)
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25898#discussion_r5044572385
    test('keeps a lost deletion visible after a later successful edit and a tab return', async ({
      autogrowHandWiredLink: ctx,
    }) => {
      const { hostSocket } = ctx
      // The send and its one resend both go unanswered.
      hostSocket.leaveHumanBatchesUnanswered(2)
      await deleteNode(ctx, SOURCE_AGENT_ID)
      await passWaitingThreshold(ctx)
      await passWaitingThreshold(ctx)
      await expect(editNotSentMark(ctx)).toHaveCount(1)
      expect(hostHasAgentSource(ctx)).toBe(true)

      await deliverDeletion(ctx, SOURCE_HAND_ID)
      await passWaitingThreshold(ctx)
      await expect(editNotSentMark(ctx)).toHaveCount(1)
      expect(hostHasAgentSource(ctx)).toBe(true)

      await ctx.topbar.openBlankTabAndReturn()
      await hostSocket.waitForDelivery()
      await passWaitingThreshold(ctx)
      await passWaitingThreshold(ctx)
      await expect(editNotSentMark(ctx)).toHaveCount(1)
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25898#discussion_r5046220298
    test('keeps an unconfirmed deletion visible after it expires in a background tab', async ({
      autogrowHandWiredLink: ctx,
    }) => {
      const { hostSocket, topbar } = ctx
      hostSocket.leaveHumanBatchesUnanswered(1)
      await deleteNode(ctx, SOURCE_AGENT_ID)

      ctx.serveEmptyWorkflow(SECOND_WORKFLOW_ID)
      hostSocket.send({
        type: 'agent_active_tab',
        data: { workflow_id: SECOND_WORKFLOW_ID, name: SECOND_WORKFLOW_NAME },
      })
      await expect(topbar.getActiveTab()).toContainText(SECOND_WORKFLOW_NAME)
      await expect
        .poll(() => hostSocket.subscribeCount(SECOND_WORKFLOW_ID))
        .toBeGreaterThan(0)
      await hostSocket.waitForDelivery()

      // The original tab's held deletion settles after the five-minute bound.
      await ctx.page.clock.fastForward(HELD_WORKFLOW_LIMIT_MS + 1)
      await passWaitingThreshold(ctx)
      await expect(editNotSentMark(ctx)).toHaveCount(1)
      expect(hostHasAgentSource(ctx)).toBe(true)

      // The agent moves back to the original workflow.
      const originalName = (await topbar.getTab(0).innerText()).trim()
      const subscribes = hostSocket.subscribeCount(WORKFLOW_ID)
      hostSocket.send({
        type: 'agent_active_tab',
        data: { workflow_id: WORKFLOW_ID, name: originalName },
      })
      await expect(topbar.getTab(0).and(topbar.getActiveTab())).toBeVisible()
      await expect
        .poll(() => hostSocket.subscribeCount(WORKFLOW_ID))
        .toBeGreaterThan(subscribes)
      await hostSocket.waitForDelivery()
      await deliverDeletion(ctx, SOURCE_HAND_ID)
      await passWaitingThreshold(ctx)
      await passWaitingThreshold(ctx)
      await expect(editNotSentMark(ctx)).toHaveCount(1)
      expect(hostHasAgentSource(ctx)).toBe(true)
    })
  },
)
