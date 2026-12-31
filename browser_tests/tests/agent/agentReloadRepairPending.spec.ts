import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import {
  autogrowHandWiredLinkTest as test,
  GPT_NODE_ID,
  SOURCE_HAND_ID,
  SOURCE_AGENT_ID,
  IMAGE_1_NAME,
  IMAGE_2_NAME,
  IMAGE_3_NAME,
} from '@e2e/fixtures/agentAutogrowHandWiredLinkFixture'
import type { AutogrowHandWiredLinkContext } from '@e2e/fixtures/agentAutogrowHandWiredLinkFixture'
import type { WorkspaceStore } from '@e2e/types/globals'
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

async function saveAndReopen(
  page: Page,
  expected: { name: string; originNodeId: string }[],
) {
  const saved = await page.evaluate(async () => {
    const app = window.app!
    const active = (app.extensionManager as WorkspaceStore).workflow
      .activeWorkflow
    if (!active) throw new Error('No active workflow')
    const { workflow } = await app.graphToPrompt()
    const snapshot = structuredClone(workflow)
    await app.loadGraphData(workflow, true, true, active)
    return snapshot
  })
  const target = saved.nodes.find(
    (node) => String(node.id) === String(GPT_NODE_ID),
  )
  for (const { name, originNodeId } of expected) {
    const slot = target?.inputs?.findIndex((input) => input.name === name)
    expect(saved.links).toContainEqual([
      target?.inputs?.[slot ?? -1]?.link,
      Number(originNodeId),
      0,
      GPT_NODE_ID,
      slot,
      'IMAGE',
    ])
  }
  return saved
}

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/25931#pullrequestreview-6557009574
for (const holdConnect of [true, false]) {
  test.describe(
    `reload before ${holdConnect ? 'acknowledgement' : 'echo'}`,
    { tag: ['@cloud', '@agent', '@vue-nodes'] },
    () => {
      test.use({ holdConnect, holdImageUpdates: true })

      test('reload restores the hand-wired image in the canvas and saved workflow', async ({
        autogrowHandWiredLink: ctx,
      }) => {
        const { page, hostSocket, vueNodes, gptNodeId, beforeConnect } = ctx
        const output = vueNodes.getOutputSlotRow(String(SOURCE_HAND_ID), 0)
        await expect(output).toHaveClass(/lg-slot--connected/)
        await expect
          .poll(() =>
            holdConnect
              ? hostSocket.heldClientOps().length
              : hostSocket.humanOpOutcomes().length,
          )
          .toBeGreaterThan(0)
        await page.evaluate(async (workflow) => {
          const app = window.app!
          const active = (app.extensionManager as WorkspaceStore).workflow
            .activeWorkflow
          if (!active) throw new Error('No active workflow')
          await app.loadGraphData(workflow, true, true, active)
        }, beforeConnect)
        await expect(output).not.toHaveClass(/lg-slot--connected/)
        hostSocket.releaseEveryHeldClientOp()
        ctx.releaseUpdates()
        await expect(output).toHaveClass(/lg-slot--connected/, {
          timeout: 10000,
        })
        await expect(vueNodes.getInputSlotRow(gptNodeId, 2)).toHaveClass(
          /lg-slot--connected/,
        )
        const saved = await page.evaluate(
          async () => (await window.app!.graphToPrompt()).workflow,
        )
        const target = saved.nodes.find(
          (node) => String(node.id) === String(GPT_NODE_ID),
        )
        const slot = target?.inputs?.findIndex(
          (input) => input.name === IMAGE_2_NAME,
        )
        expect(saved.links).toContainEqual([
          target?.inputs?.[slot ?? -1]?.link,
          SOURCE_HAND_ID,
          0,
          GPT_NODE_ID,
          slot,
          'IMAGE',
        ])
      })
    },
  )
}

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/25931#discussion_r5098069060
test.describe(
  'concurrent grows during reload',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.use({ holdConnect: true, holdImageUpdates: true })

    for (const peerFirst of [true, false]) {
      const order = peerFirst ? 'peer' : 'local'
      const expected = [
        {
          name: IMAGE_2_NAME,
          originNodeId: String(peerFirst ? SOURCE_AGENT_ID : SOURCE_HAND_ID),
        },
        {
          name: IMAGE_3_NAME,
          originNodeId: String(peerFirst ? SOURCE_HAND_ID : SOURCE_AGENT_ID),
        },
      ]

      test(`restores both cables with the ${order} grow first`, async ({
        autogrowHandWiredLink: ctx,
      }) => {
        const output = await reloadWithPeerGrow(ctx, order)
        const { page, hostSocket, vueNodes } = ctx
        hostSocket.releaseEveryHeldClientOp()
        ctx.releaseUpdates()
        await expect.poll(ctx.readImageInputs).toHaveLength(4)
        await expect(output).toHaveClass(/lg-slot--connected/, {
          timeout: 10000,
        })
        await expect(
          vueNodes.getOutputSlotRow(String(SOURCE_AGENT_ID), 0),
        ).toHaveClass(/lg-slot--connected/)
        const grown = async () => (await ctx.readImageInputs()).slice(1, 3)
        await expect.poll(grown).toEqual(expected)
        await saveAndReopen(page, expected)
        await expect.poll(grown).toEqual(expected)
        await expect(output).toHaveClass(/lg-slot--connected/)
        await expect(
          vueNodes.getOutputSlotRow(String(SOURCE_AGENT_ID), 0),
        ).toHaveClass(/lg-slot--connected/)
      })
    }

    test('keeps only the peer cable after rejection', async ({
      autogrowHandWiredLink: ctx,
    }) => {
      const output = await reloadWithPeerGrow(ctx, 'rejected')
      ctx.hostSocket.rejectHeldClientOps()
      await ctx.hostSocket.waitForDelivery()
      const peer = { name: IMAGE_2_NAME, originNodeId: String(SOURCE_AGENT_ID) }
      const check = async () => {
        await expect
          .poll(async () => (await ctx.readImageInputs()).slice(1))
          .toEqual([peer, { name: IMAGE_3_NAME, originNodeId: null }])
        await expect(output).not.toHaveClass(/lg-slot--connected/)
        await expect(
          ctx.vueNodes.getOutputSlotRow(String(SOURCE_AGENT_ID), 0),
        ).toHaveClass(/lg-slot--connected/)
      }
      await check()
      const saved = await saveAndReopen(ctx.page, [peer])
      expect(
        saved.links?.filter(
          (link) =>
            link[3] === GPT_NODE_ID &&
            [SOURCE_HAND_ID, SOURCE_AGENT_ID].includes(Number(link[1])),
        ),
      ).toHaveLength(1)

      await check()
    })
  },
)

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/25931#discussion_r5098069053
test.describe(
  'separate disconnect and reconnect batches',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.use({ holdConnect: true })

    test('reload keeps the reconnect after the disconnect echoes', async ({
      autogrowHandWiredLink: ctx,
    }) => {
      const { page, hostSocket, vueNodes } = ctx
      await expect
        .poll(() => hostSocket.heldClientOps().length)
        .toBeGreaterThan(0)
      hostSocket.releaseEveryHeldClientOp()
      await expect
        .poll(() => hostSocket.humanOpOutcomes().length)
        .toBeGreaterThan(0)
      const target = toNodeId(GPT_NODE_ID)
      const { slot, disconnected } = await page.evaluate(
        ({ target, name }) => {
          const node = window.app!.graph.getNodeById(target)!
          const index = node.inputs.findIndex((input) => input.name === name)
          node.disconnectInput(index)
          // Autogrow packs image_2 into the gap on the next animation frame.
          // Capture the empty input before waiting for the disconnect batch.
          return { slot: index, disconnected: window.app!.graph.serialize() }
        },
        { target, name: IMAGE_1_NAME },
      )
      await expect
        .poll(() =>
          hostSocket.heldClientOps().some((op) => op.op === 'disconnect'),
        )
        .toBe(true)
      await page.evaluate(
        ({ source, target, slot }) => {
          const graph = window.app!.graph
          graph.getNodeById(source)!.connect(0, graph.getNodeById(target), slot)
        },
        { source: toNodeId(SOURCE_AGENT_ID), target, slot },
      )
      const output = vueNodes.getOutputSlotRow(String(SOURCE_AGENT_ID), 0)
      await expect(output).toHaveClass(/lg-slot--connected/)
      await page.evaluate(async (workflow) => {
        const app = window.app!
        const active = (app.extensionManager as WorkspaceStore).workflow
          .activeWorkflow
        if (!active) throw new Error('No active workflow')
        await app.loadGraphData(workflow, true, true, active)
      }, zComfyWorkflow.parse(disconnected))
      await expect(output).not.toHaveClass(/lg-slot--connected/)
      hostSocket.releaseHeldClientOps()
      await expect
        .poll(() =>
          hostSocket.heldClientOps().some((op) => op.op === 'connect'),
        )
        .toBe(true)
      hostSocket.releaseEveryHeldClientOp()
      await expect(output).toHaveClass(/lg-slot--connected/, { timeout: 10000 })
      const expected = [
        { name: IMAGE_1_NAME, originNodeId: String(SOURCE_AGENT_ID) },
        { name: IMAGE_2_NAME, originNodeId: String(SOURCE_HAND_ID) },
      ]
      const checkCables = async () => {
        await expect(output).toHaveClass(/lg-slot--connected/)
        await expect(
          vueNodes.getOutputSlotRow(String(SOURCE_HAND_ID), 0),
        ).toHaveClass(/lg-slot--connected/)
        for (const index of [1, 2]) {
          await expect(
            vueNodes.getInputSlotRow(ctx.gptNodeId, index),
          ).toHaveClass(/lg-slot--connected/)
        }
        await expect
          .poll(ctx.readImageInputs)
          .toEqual([...expected, { name: IMAGE_3_NAME, originNodeId: null }])
      }
      await checkCables()
      await saveAndReopen(page, expected)
      await checkCables()
    })
  },
)

async function reloadWithPeerGrow(
  ctx: AutogrowHandWiredLinkContext,
  order: 'peer' | 'local' | 'rejected',
) {
  const { page, hostSocket, vueNodes, beforeConnect } = ctx
  await expect.poll(() => hostSocket.heldClientOps().length).toBeGreaterThan(0)
  if (order === 'local') hostSocket.releaseEveryHeldClientOp()
  ctx.deliverUpdate(
    ctx.host.apply([
      {
        op: 'connect',
        link_id: 9004,
        from_node: SOURCE_AGENT_ID,
        from_slot: 0,
        to_node: GPT_NODE_ID,
        to_slot: null,
        grow: { name: IMAGE_2_NAME, type: 'IMAGE' },
        link_type: 'IMAGE',
      },
    ]),
  )
  if (order === 'rejected') {
    ctx.releaseUpdates()
    await expect(
      vueNodes.getOutputSlotRow(String(SOURCE_AGENT_ID), 0),
    ).toHaveClass(/lg-slot--connected/)
  }
  await page.evaluate(async (workflow) => {
    const app = window.app!
    const active = (app.extensionManager as WorkspaceStore).workflow
      .activeWorkflow
    if (!active) throw new Error('No active workflow')
    await app.loadGraphData(workflow, true, true, active)
  }, beforeConnect)
  const output = vueNodes.getOutputSlotRow(String(SOURCE_HAND_ID), 0)
  await expect(output).not.toHaveClass(/lg-slot--connected/)
  return output
}
