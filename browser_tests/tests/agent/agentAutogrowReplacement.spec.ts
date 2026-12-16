import { setTimeout as delay } from 'node:timers/promises'
import { expect } from '@playwright/test'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import {
  autogrowHandWiredLinkTest as test,
  GPT_NODE_ID,
  IMAGE_2_NAME,
  SOURCE_AGENT_ID,
  SOURCE_HAND_ID
} from '@e2e/fixtures/agentAutogrowHandWiredLinkFixture'

// https://linear.app/comfyorg/issue/FRONT-5261
for (const delayed of [false, true]) {
  test.describe(`${delayed ? 'Delayed' : 'Immediate'} image echo`, () => {
    test.use({ holdImageUpdates: delayed })
    test.describe.configure({ timeout: 90000 })

    test(
      'keeps the replacement on image_2 after export and reopen',
      { tag: ['@cloud', '@agent', '@vue-nodes'] },
      async ({ autogrowHandWiredLink: ctx }) => {
        const { page, vueNodes, topbar, gptNodeId } = ctx
        const original = vueNodes.getOutputSlotRow(String(SOURCE_HAND_ID), 0)
        const replacement = vueNodes.getOutputSlotRow(
          String(SOURCE_AGENT_ID),
          0
        )
        const input = vueNodes.getInputSlotRow(gptNodeId, 2)
        const connected = /lg-slot--connected/
        await expect(original).toHaveClass(connected)
        await page.evaluate(
          ({ source, target, name }) => {
            const graph = window.app!.graph
            const node = graph.getNodeById(target)!
            graph.getNodeById(source)!.connect(
              0,
              node,
              node.inputs.findIndex((slot) => slot.name === name)
            )
          },
          {
            source: toNodeId(SOURCE_AGENT_ID),
            target: toNodeId(GPT_NODE_ID),
            name: IMAGE_2_NAME
          }
        )
        await expect(replacement).toHaveClass(connected)
        await expect(original).not.toHaveClass(connected)

        // Model a delayed relay across the 30s stale probe. Subscribe replies
        // still flow normally while incremental updates wait in delivery order.
        if (delayed) {
          await delay(35000)
          ctx.releaseUpdates()
        }
        async function checkCanvas() {
          await expect(input).toContainText('image_2')
          await expect(input).toHaveClass(connected)
          await expect(vueNodes.getInputSlotRow(gptNodeId, 3)).not.toHaveClass(
            connected
          )
          await expect.soft(replacement).toHaveClass(connected)
          await expect.soft(original).not.toHaveClass(connected)
        }
        await checkCanvas()
        const download = page.waitForEvent('download')
        await topbar.exportWorkflow('replacement')
        const path = test.info().outputPath('replacement.json')
        await (await download).saveAs(path)
        await topbar.newWorkflowButton.click()
        await expect(vueNodes.nodes).toHaveCount(0)
        await page.locator('#comfy-file-input').setInputFiles(path)
        await checkCanvas()
      }
    )
  })
}
