import {
  autogrowHandWiredLinkTest as test,
  GPT_NODE_ID,
  SOURCE_HAND_ID,
  IMAGE_2_NAME,
} from '@e2e/fixtures/agentAutogrowHandWiredLinkFixture'
import type { WorkspaceStore } from '@e2e/types/globals'
import { expect } from '@playwright/test'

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
