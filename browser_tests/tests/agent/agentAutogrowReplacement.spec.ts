import { expect } from '@playwright/test'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { AutogrowHandWiredLinkContext } from '@e2e/fixtures/agentAutogrowHandWiredLinkFixture'
import {
  autogrowHandWiredLinkTest as test,
  GPT_NODE_ID,
  IMAGE_2_NAME,
  SOURCE_A_ID,
  SOURCE_AGENT_ID,
  SOURCE_HAND_ID
} from '@e2e/fixtures/agentAutogrowHandWiredLinkFixture'

import { nextFrame } from '@e2e/fixtures/utils/timing'

const connected = /lg-slot--connected/

function slots({ vueNodes, gptNodeId }: AutogrowHandWiredLinkContext) {
  return {
    original: vueNodes.getOutputSlotRow(String(SOURCE_HAND_ID), 0),
    replacement: vueNodes.getOutputSlotRow(String(SOURCE_AGENT_ID), 0),
    image2: vueNodes.getInputSlotRow(gptNodeId, 2),
    image3: vueNodes.getInputSlotRow(gptNodeId, 3)
  }
}

async function replaceImage2(ctx: AutogrowHandWiredLinkContext) {
  await ctx.page.evaluate(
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
  await nextFrame(ctx.page)
}

async function disconnectImage2(ctx: AutogrowHandWiredLinkContext) {
  await ctx.page.evaluate(
    ({ target, name }) => {
      const node = window.app!.graph.getNodeById(target)!
      node.disconnectInput(node.inputs.findIndex((slot) => slot.name === name))
    },
    { target: toNodeId(GPT_NODE_ID), name: IMAGE_2_NAME }
  )
  await nextFrame(ctx.page)
}

function hostImage2Sources(ctx: AutogrowHandWiredLinkContext): string[] {
  return Object.values(ctx.host.graph().links).flatMap((link) =>
    Array.isArray(link) &&
    String(link[3]) === String(GPT_NODE_ID) &&
    link[4] === 1
      ? [String(link[1])]
      : []
  )
}

function docOpsBatches(ctx: AutogrowHandWiredLinkContext): number {
  return ctx.hostSocket
    .clientDocFrames()
    .filter((frame) => frame.type === 'doc_ops').length
}

async function crossStaleProbe(
  ctx: AutogrowHandWiredLinkContext,
  delayed: boolean,
  expectedSource: number | null
) {
  if (!delayed) return
  await expect
    .poll(() => ctx.hostSocket.subscribeCount(), { timeout: 60000 })
    .toBeGreaterThan(1)
  ctx.releaseUpdates()
  await expect
    .poll(() => hostImage2Sources(ctx), { timeout: 20_000 })
    .toEqual(expectedSource === null ? [] : [String(expectedSource)])
}

async function exportAndReopen(ctx: AutogrowHandWiredLinkContext) {
  const { page, vueNodes, topbar } = ctx
  const download = page.waitForEvent('download')
  await topbar.exportWorkflow('replacement')
  const path = test.info().outputPath('replacement.json')
  await (await download).saveAs(path)
  await topbar.newWorkflowButton.click()
  await expect(vueNodes.nodes).toHaveCount(0)
  await page.locator('#comfy-file-input').setInputFiles(path)
}

for (const delayed of [false, true]) {
  test.describe(`${delayed ? 'Delayed' : 'Immediate'} image echo`, () => {
    test.use({ holdImageUpdates: delayed })
    test.describe.configure({ timeout: 90000 })

    test(
      'keeps the replacement on image_2 after export and reopen',
      { tag: ['@cloud', '@agent', '@vue-nodes'] },
      async ({ autogrowHandWiredLink: ctx }) => {
        const { original, replacement, image2, image3 } = slots(ctx)
        await expect(original).toHaveClass(connected)
        await replaceImage2(ctx)
        await expect(replacement).toHaveClass(connected)
        await expect(original).not.toHaveClass(connected)

        await crossStaleProbe(ctx, delayed, SOURCE_AGENT_ID)
        async function checkCanvas() {
          await expect(image2).toContainText('image_2')
          await expect(image2).toHaveClass(connected)
          await expect(image3).not.toHaveClass(connected)
          await expect(replacement).toHaveClass(connected)
          await expect(original).not.toHaveClass(connected)
        }
        await checkCanvas()
        await exportAndReopen(ctx)
        await checkCanvas()
      }
    )

    test(
      'keeps image_2 disconnected after export and reopen',
      { tag: ['@cloud', '@agent', '@vue-nodes'] },
      async ({ autogrowHandWiredLink: ctx }) => {
        const { original, replacement } = slots(ctx)
        await expect(original).toHaveClass(connected)
        await disconnectImage2(ctx)
        await expect(original).not.toHaveClass(connected)

        await crossStaleProbe(ctx, delayed, null)
        async function checkCanvas() {
          await expect(original).not.toHaveClass(connected)
          await expect(replacement).not.toHaveClass(connected)
          await expect(
            ctx.vueNodes.getOutputSlotRow(String(SOURCE_A_ID), 0)
          ).toHaveClass(connected)
        }
        await checkCanvas()
        await exportAndReopen(ctx)
        await checkCanvas()
      }
    )
  })
}

test.describe('Delayed image echo', () => {
  test.use({ holdImageUpdates: true })
  test.describe.configure({ timeout: 90000 })

  test(
    'applies a later agent edit to image_2 after the replacement is sent',
    { tag: ['@cloud', '@agent', '@vue-nodes'] },
    async ({ autogrowHandWiredLink: ctx }) => {
      const { replacement, image2 } = slots(ctx)
      await replaceImage2(ctx)
      await expect(replacement).toHaveClass(connected)
      await crossStaleProbe(ctx, true, SOURCE_AGENT_ID)
      await expect(replacement).toHaveClass(connected)

      ctx.hostSocket.send(
        ctx.host.apply([
          {
            op: 'connect',
            link_id: 9005,
            from_node: SOURCE_A_ID,
            from_slot: 0,
            to_node: GPT_NODE_ID,
            to_slot: 1,
            link_type: 'IMAGE'
          }
        ])
      )
      await expect(replacement).not.toHaveClass(connected)
      await expect(image2).toHaveClass(connected)
      await expect
        .poll(() => ctx.readImageInputs())
        .toContainEqual({
          name: IMAGE_2_NAME,
          originNodeId: String(SOURCE_A_ID)
        })
    }
  )
})

for (const delayed of [false, true]) {
  test.describe(`${delayed ? 'Delayed' : 'Immediate'} image echo, rejected replacement`, () => {
    test.use({ holdImageUpdates: delayed })
    test.describe.configure({ timeout: 90000 })

    test(
      'shows the document link on image_2 after the host rejects the replacement',
      { tag: ['@cloud', '@agent', '@vue-nodes'] },
      async ({ autogrowHandWiredLink: ctx }) => {
        const { original, replacement, image2 } = slots(ctx)
        const batchesBefore = docOpsBatches(ctx)
        ctx.hostSocket.rejectHumanBatches(1)
        await replaceImage2(ctx)

        if (delayed) {
          await expect(replacement).toHaveClass(connected)
          await expect
            .poll(() => ctx.hostSocket.subscribeCount(), { timeout: 60000 })
            .toBeGreaterThan(1)
          ctx.releaseUpdates()
        }
        await expect
          .poll(() => docOpsBatches(ctx), { timeout: 20_000 })
          .toBeGreaterThan(batchesBefore)
        expect(hostImage2Sources(ctx)).toEqual([String(SOURCE_HAND_ID)])

        async function checkCanvas() {
          await expect(image2).toHaveClass(connected)
          await expect(original).toHaveClass(connected)
          await expect(replacement).not.toHaveClass(connected)
          await expect
            .poll(() => ctx.readImageInputs())
            .toContainEqual({
              name: IMAGE_2_NAME,
              originNodeId: String(SOURCE_HAND_ID)
            })
        }
        await checkCanvas()
        await exportAndReopen(ctx)
        await checkCanvas()
      }
    )
  })
}

test.describe('Delayed image echo with an agent edit during the wait', () => {
  test.use({ holdImageUpdates: true })
  test.describe.configure({ timeout: 90000 })

  test(
    'keeps image_2 matching the host when an agent link arrives before a waiting disconnect',
    { tag: ['@cloud', '@agent', '@vue-nodes'] },
    async ({ autogrowHandWiredLink: ctx }) => {
      const { original, image2 } = slots(ctx)
      await disconnectImage2(ctx)
      await expect(original).not.toHaveClass(connected)

      ctx.deliverUpdate(
        ctx.host.apply([
          {
            op: 'connect',
            link_id: 9005,
            from_node: SOURCE_A_ID,
            from_slot: 0,
            to_node: GPT_NODE_ID,
            to_slot: 1,
            link_type: 'IMAGE'
          }
        ])
      )
      await crossStaleProbe(ctx, true, null)

      async function checkCanvas() {
        await expect(image2).not.toHaveClass(connected)
        await expect(original).not.toHaveClass(connected)
        await expect
          .poll(() => ctx.readImageInputs())
          .not.toContainEqual({
            name: IMAGE_2_NAME,
            originNodeId: String(SOURCE_A_ID)
          })
      }
      await checkCanvas()
      await exportAndReopen(ctx)
      await checkCanvas()
    }
  )
})

/** Every op the page has sent to the host, in order, as `op:node_id`. */
function sentDocOps(ctx: AutogrowHandWiredLinkContext): string[] {
  return ctx.hostSocket
    .clientDocFrames()
    .filter((frame) => frame.type === 'doc_ops')
    .flatMap((frame) => frame.ops)
}

async function readActiveGraph(ctx: AutogrowHandWiredLinkContext) {
  return ctx.page.evaluate(() => {
    const graph = window.app!.graph.serialize()
    return { nodes: graph.nodes.length, links: graph.links.length }
  })
}

/**
 * A workflow switch while a replacement on a newly grown input is waiting for
 * the host to confirm the grow drops that replacement: it is never sent. The
 * tab restores A with the replacement drawn, so A's canvas must come back to
 * the host's link when the follower catches up on return, with no further
 * host operation. Distinct from the rejected case (sent, refused) and the
 * accepted case (sent, applied) above.
 */
test.describe('Delayed image echo, workflow switch before release', () => {
  test.use({ holdImageUpdates: true })
  test.describe.configure({ timeout: 90000 })

  test(
    'shows the host link on image_2 after a switch drops the waiting replacement',
    { tag: ['@cloud', '@agent', '@vue-nodes'] },
    async ({ autogrowHandWiredLink: ctx }) => {
      const { topbar, vueNodes } = ctx
      const { original, replacement, image2, image3 } = slots(ctx)
      await expect
        .poll(() => hostImage2Sources(ctx))
        .toEqual([String(SOURCE_HAND_ID)])
      const opsBefore = sentDocOps(ctx)

      await test.step('the user replaces image_2 while its grow is unconfirmed', async () => {
        await replaceImage2(ctx)
        await expect(replacement).toHaveClass(connected)
        await expect(original).not.toHaveClass(connected)
      })

      await test.step('the user switches to a new workflow B before the host echo', async () => {
        await topbar.newWorkflowButton.click()
        await expect(topbar.tabs).toHaveCount(2)
        await expect(topbar.getTab(1).and(topbar.getActiveTab())).toBeVisible()
        await expect(vueNodes.nodes).toHaveCount(0)
        ctx.releaseUpdates()
        await expect
          .poll(() => readActiveGraph(ctx))
          .toEqual({ nodes: 0, links: 0 })
      })

      await test.step("B never received A's link", async () => {
        await expect(vueNodes.nodes).toHaveCount(0)
        expect(await readActiveGraph(ctx)).toEqual({ nodes: 0, links: 0 })
      })

      await test.step('the user returns to A', async () => {
        await topbar.getTab(0).click()
        await expect(topbar.getTab(0).and(topbar.getActiveTab())).toBeVisible()
        await expect(vueNodes.getNodeLocator(ctx.gptNodeId)).toBeVisible()
      })

      await test.step('the replacement was dropped, not sent', async () => {
        await expect
          .poll(() => hostImage2Sources(ctx), { timeout: 20_000 })
          .toEqual([String(SOURCE_HAND_ID)])
        expect(sentDocOps(ctx)).toEqual(opsBefore)
      })

      async function checkCanvas() {
        await expect(image2).toContainText('image_2')
        await expect(image2).toHaveClass(connected)
        await expect(image3).not.toHaveClass(connected)
        await expect(original).toHaveClass(connected)
        await expect(replacement).not.toHaveClass(connected)
        await expect
          .poll(() => ctx.readImageInputs())
          .toContainEqual({
            name: IMAGE_2_NAME,
            originNodeId: String(SOURCE_HAND_ID)
          })
      }

      await test.step('A shows the host link on image_2', checkCanvas)

      await test.step('A keeps it after export and reopen', async () => {
        await exportAndReopen(ctx)
        await checkCanvas()
        expect(hostImage2Sources(ctx)).toEqual([String(SOURCE_HAND_ID)])
        expect(sentDocOps(ctx)).toEqual(opsBefore)
      })
    }
  )
})
