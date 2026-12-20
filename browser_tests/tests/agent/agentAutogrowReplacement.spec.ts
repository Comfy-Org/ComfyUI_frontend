import { expect } from '@playwright/test'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { AutogrowHandWiredLinkContext } from '@e2e/fixtures/agentAutogrowHandWiredLinkFixture'
import {
  autogrowHandWiredLinkTest as test,
  GPT_NODE_ID,
  IMAGE_1_NAME,
  IMAGE_2_NAME,
  IMAGE_3_NAME,
  SOURCE_A_ID,
  SOURCE_AGENT_ID,
  SOURCE_HAND_ID,
} from '@e2e/fixtures/agentAutogrowHandWiredLinkFixture'

import { nextFrame } from '@e2e/fixtures/utils/timing'

const connected = /lg-slot--connected/

function slots({ vueNodes, gptNodeId }: AutogrowHandWiredLinkContext) {
  return {
    original: vueNodes.getOutputSlotRow(String(SOURCE_HAND_ID), 0),
    replacement: vueNodes.getOutputSlotRow(String(SOURCE_AGENT_ID), 0),
    image2: vueNodes.getInputSlotRow(gptNodeId, 2),
    image3: vueNodes.getInputSlotRow(gptNodeId, 3),
  }
}

async function connectImage(
  ctx: AutogrowHandWiredLinkContext,
  source: number,
  name: string,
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
    { source: toNodeId(source), target: toNodeId(GPT_NODE_ID), name },
  )
  await nextFrame(ctx.page)
}

async function replaceImage2(ctx: AutogrowHandWiredLinkContext) {
  await connectImage(ctx, SOURCE_AGENT_ID, IMAGE_2_NAME)
}

async function disconnectImage2(ctx: AutogrowHandWiredLinkContext) {
  await ctx.page.evaluate(
    ({ target, name }) => {
      const node = window.app!.graph.getNodeById(target)!
      node.disconnectInput(node.inputs.findIndex((slot) => slot.name === name))
    },
    { target: toNodeId(GPT_NODE_ID), name: IMAGE_2_NAME },
  )
  await nextFrame(ctx.page)
}

function hostImageSources(
  ctx: AutogrowHandWiredLinkContext,
  slot: number,
): string[] {
  return Object.values(ctx.host.graph().links).flatMap((link) =>
    Array.isArray(link) &&
    String(link[3]) === String(GPT_NODE_ID) &&
    link[4] === slot
      ? [String(link[1])]
      : [],
  )
}

function hostImage2Sources(ctx: AutogrowHandWiredLinkContext): string[] {
  return hostImageSources(ctx, 1)
}

function docOpsBatches(ctx: AutogrowHandWiredLinkContext): number {
  return ctx.hostSocket
    .clientDocFrames()
    .filter((frame) => frame.type === 'doc_ops').length
}

async function crossStaleProbe(
  ctx: AutogrowHandWiredLinkContext,
  delayed: boolean,
  expectedSource: number | null,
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
      },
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
            ctx.vueNodes.getOutputSlotRow(String(SOURCE_A_ID), 0),
          ).toHaveClass(connected)
        }
        await checkCanvas()
        await exportAndReopen(ctx)
        await checkCanvas()
      },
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
            link_type: 'IMAGE',
          },
        ]),
      )
      await expect(replacement).not.toHaveClass(connected)
      await expect(image2).toHaveClass(connected)
      await expect
        .poll(() => ctx.readImageInputs())
        .toContainEqual({
          name: IMAGE_2_NAME,
          originNodeId: String(SOURCE_A_ID),
        })
    },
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
        await expect
          .poll(() => hostImage2Sources(ctx))
          .toEqual([String(SOURCE_HAND_ID)])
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
              originNodeId: String(SOURCE_HAND_ID),
            })
        }
        await checkCanvas()
        await exportAndReopen(ctx)
        await checkCanvas()
      },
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
            link_type: 'IMAGE',
          },
        ]),
      )
      await crossStaleProbe(ctx, true, null)

      async function checkCanvas() {
        await expect(image2).not.toHaveClass(connected)
        await expect(original).not.toHaveClass(connected)
        await expect
          .poll(() => ctx.readImageInputs())
          .not.toContainEqual({
            name: IMAGE_2_NAME,
            originNodeId: String(SOURCE_A_ID),
          })
      }
      await checkCanvas()
      await exportAndReopen(ctx)
      await checkCanvas()
    },
  )
})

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
        await ctx.hostSocket.waitForDelivery()
        await nextFrame(ctx.page)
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
            originNodeId: String(SOURCE_HAND_ID),
          })
      }

      await test.step('A shows the host link on image_2', checkCanvas)

      await test.step('A keeps it after export and reopen', async () => {
        await exportAndReopen(ctx)
        await checkCanvas()
        expect(hostImage2Sources(ctx)).toEqual([String(SOURCE_HAND_ID)])
        expect(sentDocOps(ctx)).toEqual(opsBefore)
      })
    },
  )
})

async function armHeldRejection(ctx: AutogrowHandWiredLinkContext) {
  await expect
    .poll(() => hostImage2Sources(ctx))
    .toEqual([String(SOURCE_HAND_ID)])
  ctx.hostSocket.rejectHumanBatches(1, { held: true })
  return docOpsBatches(ctx)
}

async function releaseRejection(
  ctx: AutogrowHandWiredLinkContext,
  batchesBefore: number,
) {
  ctx.hostSocket.releaseRejections()
  await expect
    .poll(() => docOpsBatches(ctx), { timeout: 20_000 })
    .toBe(batchesBefore + 2)
}

async function catchUpAndReopen(
  ctx: AutogrowHandWiredLinkContext,
  checkCanvas: () => Promise<void>,
) {
  await test.step('the canvas shows the host links', checkCanvas)

  await test.step('the canvas keeps them after a catch-up', async () => {
    const subscribes = ctx.hostSocket.subscribeCount()
    await ctx.hostSocket.disconnect()
    await expect
      .poll(() => ctx.hostSocket.subscribeCount(), { timeout: 20_000 })
      .toBeGreaterThan(subscribes)
    await ctx.hostSocket.waitForDelivery()
    await checkCanvas()
  })

  await test.step('the canvas keeps them after export and reopen', async () => {
    await exportAndReopen(ctx)
    await checkCanvas()
  })
}

test.describe('Image edit made while an earlier one awaits rejection', () => {
  test.describe.configure({ timeout: 90000 })

  test(
    'keeps the newer image_2 source when the earlier replacement is rejected',
    { tag: ['@cloud', '@agent', '@vue-nodes'] },
    async ({ autogrowHandWiredLink: ctx }) => {
      const { original, replacement } = slots(ctx)
      const batchesBefore = await armHeldRejection(ctx)

      await test.step('the user replaces image_2 and the host holds its refusal', async () => {
        await replaceImage2(ctx)
        await expect.poll(() => ctx.hostSocket.heldRejectionCount()).toBe(1)
      })

      await test.step('the user replaces image_2 again before the refusal', async () => {
        await connectImage(ctx, SOURCE_A_ID, IMAGE_2_NAME)
        await expect(replacement).not.toHaveClass(connected)
      })

      await test.step('the host refuses the first and accepts the second', async () => {
        await releaseRejection(ctx, batchesBefore)
        await expect
          .poll(() => hostImage2Sources(ctx), { timeout: 20_000 })
          .toEqual([String(SOURCE_A_ID)])
      })

      await catchUpAndReopen(ctx, async () => {
        await expect(original).not.toHaveClass(connected)
        await expect(replacement).not.toHaveClass(connected)
        await expect
          .poll(() => ctx.readImageInputs())
          .toContainEqual({
            name: IMAGE_2_NAME,
            originNodeId: String(SOURCE_A_ID),
          })
        expect(hostImage2Sources(ctx)).toEqual([String(SOURCE_A_ID)])
      })
    },
  )

  test(
    'keeps a newer image_1 source and image_2 when an image_3 grow is rejected',
    { tag: ['@cloud', '@agent', '@vue-nodes'] },
    async ({ autogrowHandWiredLink: ctx }) => {
      const { original } = slots(ctx)
      const batchesBefore = await armHeldRejection(ctx)

      await test.step('the user wires image_3 and the host holds its refusal', async () => {
        await connectImage(ctx, SOURCE_A_ID, IMAGE_3_NAME)
        await expect.poll(() => ctx.hostSocket.heldRejectionCount()).toBe(1)
      })

      await test.step('the user replaces image_1 before the refusal', async () => {
        await connectImage(ctx, SOURCE_AGENT_ID, IMAGE_1_NAME)
        await expect
          .poll(() => ctx.readImageInputs())
          .toContainEqual({
            name: IMAGE_1_NAME,
            originNodeId: String(SOURCE_AGENT_ID),
          })
      })

      await test.step('the host refuses the grow and accepts the replacement', async () => {
        await releaseRejection(ctx, batchesBefore)
        await expect
          .poll(() => hostImageSources(ctx, 0), { timeout: 20_000 })
          .toEqual([String(SOURCE_AGENT_ID)])
      })

      await catchUpAndReopen(ctx, async () => {
        await expect(original).toHaveClass(connected)
        await expect
          .poll(() => ctx.readImageInputs())
          .toEqual(
            expect.arrayContaining([
              { name: IMAGE_1_NAME, originNodeId: String(SOURCE_AGENT_ID) },
              { name: IMAGE_2_NAME, originNodeId: String(SOURCE_HAND_ID) },
            ]),
          )
        expect(await ctx.readImageInputs()).not.toContainEqual({
          name: IMAGE_3_NAME,
          originNodeId: String(SOURCE_A_ID),
        })
        expect(hostImageSources(ctx, 0)).toEqual([String(SOURCE_AGENT_ID)])
        expect(hostImage2Sources(ctx)).toEqual([String(SOURCE_HAND_ID)])
      })
    },
  )
})
