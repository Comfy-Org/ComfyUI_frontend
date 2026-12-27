import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import type { VueNodeFixture } from '@e2e/fixtures/utils/vueNodeFixtures'
import type { Locator } from '@playwright/test'

import { getSlotKey } from '@/renderer/core/layout/slots/slotIdentifier'

const DRAG = { x: 80, y: 60 }

async function centerOf(locator: Locator) {
  const box = await locator.boundingBox()
  if (!box) throw new Error('Locator has no bounding box')
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

async function drag(
  comfyPage: ComfyPage,
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
  const { mouse } = comfyPage.page
  await mouse.move(from.x, from.y)
  await mouse.down()
  await mouse.move(to.x, to.y, { steps: 5 })
  await mouse.up()
  await comfyPage.nextFrame()
}

async function dragBy(comfyPage: ComfyPage, handle: Locator) {
  const start = await centerOf(handle)
  await drag(comfyPage, start, { x: start.x + DRAG.x, y: start.y + DRAG.y })
}

async function panDistance(comfyPage: ComfyPage, before: readonly number[]) {
  const [offset, scale] = await Promise.all([
    comfyPage.canvasOps.getOffset(),
    comfyPage.canvasOps.getScale(),
  ])
  return {
    x: Math.round((offset[0] - before[0]) * scale),
    y: Math.round((offset[1] - before[1]) * scale),
  }
}

async function renderedWidth(node: VueNodeFixture) {
  const box = await node.boundingBox()
  if (!box) throw new Error('Node has no bounding box')
  return box.width
}

async function setInteraction(
  comfyPage: ComfyPage,
  nodeId: NodeId,
  nodeAllowsInteraction: boolean,
) {
  await comfyPage.page.evaluate(
    ([id, allowed]) => {
      const canvas = window.app!.canvas
      canvas.allow_interaction = false
      const node = canvas.graph!.getNodeById(id)!
      node.flags.allow_interaction = allowed || undefined
    },
    [nodeId, nodeAllowsInteraction] as const,
  )
}

test.describe(
  'Vue nodes on a non-interactive canvas',
  { tag: ['@vue-nodes', '@canvas'] },
  () => {
    test.use({
      initialSettings: {
        'Comfy.Minimap.Visible': false,
        'Comfy.Canvas.NavigationMode': 'legacy',
      },
    })

    test('dragging a node body pans the canvas instead of moving the node', async ({
      comfyPage,
    }) => {
      const sampler = await comfyPage.nodeOps.getNodeRefByTitle('KSampler')
      await setInteraction(comfyPage, sampler.id, false)
      const node = await comfyPage.vueNodes.getFixtureByTitle('KSampler')
      const offsetBefore = await comfyPage.canvasOps.getOffset()

      await dragBy(comfyPage, node.title)

      await expect
        .poll(() => panDistance(comfyPage, offsetBefore))
        .toEqual(DRAG)
    })

    test('dragging an output slot pans the canvas instead of starting a link', async ({
      comfyPage,
    }) => {
      const sampler = await comfyPage.nodeOps.getNodeRefByTitle('KSampler')
      await setInteraction(comfyPage, sampler.id, false)
      const slot = comfyPage.page.locator(
        `[data-slot-key="${getSlotKey(sampler.id, 0, false)}"]`,
      )
      const offsetBefore = await comfyPage.canvasOps.getOffset()

      await dragBy(comfyPage, slot)

      await expect
        .poll(() => panDistance(comfyPage, offsetBefore))
        .toEqual(DRAG)
    })

    test('dragging a resize corner pans the canvas instead of resizing', async ({
      comfyPage,
    }) => {
      const sampler = await comfyPage.nodeOps.getNodeRefByTitle('KSampler')
      await setInteraction(comfyPage, sampler.id, false)
      const node = await comfyPage.vueNodes.getFixtureByTitle('KSampler')
      const widthBefore = await renderedWidth(node)
      const offsetBefore = await comfyPage.canvasOps.getOffset()

      await node.resizeFromCorner('SE', DRAG.x, DRAG.y)

      await expect
        .poll(() => panDistance(comfyPage, offsetBefore))
        .toEqual(DRAG)
      expect(await renderedWidth(node)).toBe(widthBefore)
    })

    test('a node that allows interaction still links from its slot', async ({
      comfyPage,
    }) => {
      const sampler = await comfyPage.nodeOps.getNodeRefByTitle('KSampler')
      const decoder = await comfyPage.nodeOps.getNodeRefByType('VAEDecode')
      await setInteraction(comfyPage, sampler.id, true)
      await comfyPage.page.evaluate(
        (id) => window.app!.canvas.graph!.getNodeById(id)!.disconnectOutput(0),
        sampler.id,
      )
      const slot = comfyPage.page.locator(
        `[data-slot-key="${getSlotKey(sampler.id, 0, false)}"]`,
      )
      const decoderInput = comfyPage.page.locator(
        `[data-slot-key="${getSlotKey(decoder.id, 0, true)}"]`,
      )
      const offsetBefore = await comfyPage.canvasOps.getOffset()

      await drag(comfyPage, await centerOf(slot), await centerOf(decoderInput))

      await expect
        .poll(() =>
          comfyPage.page.evaluate(
            ([decoderId, samplerId]) => {
              const graph = window.app!.canvas.graph!
              const linkId = graph.getNodeById(decoderId)!.inputs[0].link
              return (
                linkId != null && graph.getLink(linkId)?.origin_id === samplerId
              )
            },
            [decoder.id, sampler.id] as const,
          ),
        )
        .toBe(true)
      expect(await comfyPage.canvasOps.getOffset()).toEqual(offsetBefore)
    })

    test('a node that allows interaction still resizes', async ({
      comfyPage,
    }) => {
      const sampler = await comfyPage.nodeOps.getNodeRefByTitle('KSampler')
      await setInteraction(comfyPage, sampler.id, true)
      const node = await comfyPage.vueNodes.getFixtureByTitle('KSampler')
      const widthBefore = await renderedWidth(node)

      await node.resizeFromCorner('SE', DRAG.x, DRAG.y)

      await expect.poll(() => renderedWidth(node)).toBeGreaterThan(widthBefore)
    })
  },
)
